#!/usr/bin/env python3
"""Offline wall-penetration oracle for PROJECT V line-of-sight.

Measures how often our engine's measured node-to-node sight table (<map>.vis.json)
disagrees with open-aim's detailed in-game collision geometry (<map>.collision.json,
"projectile" set = the mesh the game raycasts for bot sight and bullets).

Open-aim's collision mesh is NOT committed to this repo (game-derived geometry).
This script takes its path as an argument and is used as an in-session oracle only.

Coordinate bridge (verified in OPEN_AIM_ANALYSIS.md; offsets cancel because
open-aim's minimap offsetU/V equal our xScalarToAdd/yScalarToAdd):
    uu.x = -worldZ * 100 ; uu.y = worldX * 100 ; uu.z = worldY * 100
i.e. a pure axis-swap + metre->centimetre scale of the shared VALORANT world frame.

Usage:
    python3 collision_oracle.py --vis datasets/spatial/ascent/ascent.vis.json \\
        --nav datasets/spatial/ascent/ascent.nav.json \\
        --collision /path/to/ascent.collision.json [--set projectile] \\
        [--eye-uu 160] [--max-pairs 0] [--json out.json]
"""
import argparse, base64, json, sys
import numpy as np


def load_set_tris_uu(collision_path, set_name):
    """Return (N,3,3) float32 world-space triangles of the named collision set, in our uu."""
    d = json.load(open(collision_path))
    prims = d["prims"]
    # pre-decode each prim's local vertices (flat pos) and tri indices
    prim_pos = []
    prim_idx = []
    for p in prims:
        pos = np.asarray(p["pos"], dtype=np.float64).reshape(-1, 3)
        idx = np.asarray(p["idx"], dtype=np.int64).reshape(-1, 3)
        prim_pos.append(pos)
        prim_idx.append(idx)
    s = d["sets"][set_name]
    prim_ref = s["prim"]
    mats = np.asarray(s["m"], dtype=np.float64).reshape(-1, 3, 4)  # 3x4 row-major per instance
    tris = []
    for inst, pidx in enumerate(prim_ref):
        pos = prim_pos[pidx]
        idx = prim_idx[pidx]
        m = mats[inst]
        R = m[:, :3]
        t = m[:, 3]
        world = pos @ R.T + t  # (V,3) world-space metres (matrix already has 0.01 scale)
        tri = world[idx]       # (T,3,3)
        tris.append(tri)
    allt = np.concatenate(tris, axis=0)  # (N,3,3) metres, open-aim frame
    # open-aim world (m) -> our uu (cm): uu=(-Z*100, X*100, Y*100)
    uu = np.empty_like(allt)
    uu[..., 0] = -allt[..., 2] * 100.0
    uu[..., 1] = allt[..., 0] * 100.0
    uu[..., 2] = allt[..., 1] * 100.0
    return uu.astype(np.float64)


def ray_hits_any_tri(orig, dest, V0, E1, E2, eps=1e-6, skip_end=50.0):
    """Does segment orig->dest intersect any triangle? Moller-Trumbore, vectorised over tris.

    skip_end: ignore hits within skip_end uu of either endpoint (avoid self/standing geometry)."""
    d = dest - orig
    seg_len = np.linalg.norm(d)
    if seg_len < 1e-6:
        return False
    # Moller-Trumbore for one ray vs all tris
    pvec = np.cross(d, E2)                 # (N,3)
    det = np.einsum("ij,ij->i", E1, pvec)  # (N,)
    ok = np.abs(det) > eps
    inv = np.zeros_like(det)
    inv[ok] = 1.0 / det[ok]
    tvec = orig - V0                       # (N,3)
    u = np.einsum("ij,ij->i", tvec, pvec) * inv
    qvec = np.cross(tvec, E1)
    v = np.einsum("ij,ij->i", np.broadcast_to(d, E1.shape), qvec) * inv
    t = np.einsum("ij,ij->i", E2, qvec) * inv  # param along d (d not normalised: t in [0,1] within seg)
    hit = ok & (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6)
    # distance along the segment in uu
    dist = t * seg_len
    frac_skip = skip_end / seg_len
    hit &= (t > frac_skip) & (t < 1.0 - frac_skip)
    return bool(np.any(hit))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--vis", required=True)
    ap.add_argument("--nav", required=True)
    ap.add_argument("--collision", required=True)
    ap.add_argument("--set", default="projectile")
    ap.add_argument("--eye-uu", type=float, default=160.0)
    ap.add_argument("--max-pairs", type=int, default=0, help="0 = all visible pairs")
    ap.add_argument("--also-blocked", type=int, default=0, help="sample N blocked pairs for reverse check")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--json", default="")
    args = ap.parse_args()

    vis = json.load(open(args.vis))
    nav = json.load(open(args.nav))
    nodes = np.asarray([[n[0], n[1], n[2]] for n in nav["nodes"]], dtype=np.float64)
    zone = np.asarray([n[4] if len(n) > 4 else -1 for n in nav["nodes"]], dtype=np.int64)
    nnode = len(nodes)
    assert vis["nodes"] == nnode, f"node count mismatch {vis['nodes']} vs {nnode}"
    rng_uu = vis["rangeUnits"]
    bits = np.frombuffer(base64.b64decode(vis["bitsBase64"]), dtype=np.uint8)
    bitvals = np.unpackbits(bits)  # MSB first, upper triangle i<j row-major

    def pair_index(i, j):  # i<j, upper-triangle row-major over N nodes
        return i * nnode - (i * (i + 1)) // 2 + (j - i - 1)

    tris = load_set_tris_uu(args.collision, args.set)
    V0 = tris[:, 0, :]
    E1 = tris[:, 1, :] - V0
    E2 = tris[:, 2, :] - V0

    eye = np.array([0, 0, args.eye_uu])

    # collect visible pairs within range
    rng = np.random.default_rng(args.seed)
    vis_pairs = []
    for i in range(nnode):
        for j in range(i + 1, nnode):
            if bitvals[pair_index(i, j)]:
                vis_pairs.append((i, j))
    if args.max_pairs and len(vis_pairs) > args.max_pairs:
        sel = rng.choice(len(vis_pairs), args.max_pairs, replace=False)
        vis_pairs = [vis_pairs[k] for k in sel]

    false_sight = 0
    cz_total = 0
    cz_false = 0
    fs_dists = []
    fs_vertical = 0  # false_sight pairs that are cross-level (|dz| > 150uu): vertical see-through
    fs_samefloor = 0  # false_sight pairs on ~same level: same-floor missing wall
    for (i, j) in vis_pairs:
        a = nodes[i] + eye
        b = nodes[j] + eye
        cross = zone[i] != zone[j]
        if cross:
            cz_total += 1
        if ray_hits_any_tri(a, b, V0, E1, E2):
            false_sight += 1
            fs_dists.append(float(np.linalg.norm(nodes[i] - nodes[j]) / 100.0))  # metres
            if abs(nodes[i][2] - nodes[j][2]) > 150.0:
                fs_vertical += 1
            else:
                fs_samefloor += 1
            if cross:
                cz_false += 1
    n_vis = len(vis_pairs)
    fs_dists.sort()

    def pct(a, n):
        return (a / n) if n else 0.0

    out = {
        "map": vis["mapId"],
        "set": args.set,
        "eye_uu": args.eye_uu,
        "visible_pairs_tested": n_vis,
        "false_sight": false_sight,  # we say visible, open-aim collision blocks -> shoot-through-wall
        "false_sight_rate": pct(false_sight, n_vis),
        "cross_zone_visible": cz_total,
        "cross_zone_false_sight": cz_false,
        "cross_zone_false_sight_rate": pct(cz_false, cz_total),  # most engagement-like metric
        "false_sight_dist_m_median": (fs_dists[len(fs_dists) // 2] if fs_dists else None),
        "false_sight_dist_m_p90": (fs_dists[int(len(fs_dists) * 0.9)] if fs_dists else None),
        "false_sight_vertical": fs_vertical,   # |dz|>150uu: our table sees/shoots through a floor/ceiling
        "false_sight_samefloor": fs_samefloor,  # same level: our mesh missing a same-floor wall
        "tris": int(len(tris)),
    }

    if args.also_blocked:
        blocked = []
        for i in range(nnode):
            for j in range(i + 1, nnode):
                d = np.linalg.norm(nodes[i] - nodes[j])
                if d <= rng_uu and not bitvals[pair_index(i, j)]:
                    blocked.append((i, j))
        if len(blocked) > args.also_blocked:
            sel = rng.choice(len(blocked), args.also_blocked, replace=False)
            blocked = [blocked[k] for k in sel]
        false_block = 0
        for (i, j) in blocked:
            a = nodes[i] + eye
            b = nodes[j] + eye
            if not ray_hits_any_tri(a, b, V0, E1, E2):
                false_block += 1
        out["blocked_pairs_sampled"] = len(blocked)
        out["false_block"] = false_block  # we say blocked, open-aim collision clear -> over-conservative
        out["false_block_rate"] = (false_block / len(blocked)) if blocked else 0.0

    print(json.dumps(out, indent=2))
    if args.json:
        json.dump(out, open(args.json, "w"), indent=2)


if __name__ == "__main__":
    main()
