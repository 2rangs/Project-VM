#!/usr/bin/env python3
"""
PROJECT V — open-aim (openVaim) importer.

Converts the pre-aim / hold / retake drill positions published by
https://github.com/unkwsr/open-aim (MIT, (c) 2026 unkwsr) into Project V's
coordinate system (Unreal uu) and zone ids, for analysis only. The engine is
NOT modified by this tool.

We do NOT vendor open-aim's raw scenario files. This script reads a local clone
(path given on the command line) and writes only the DERIVED, converted data to
datasets/external/open-aim/. Re-run it to regenerate.

    git clone https://github.com/unkwsr/open-aim /tmp/open-aim
    python3 -I tools/open-aim-import/import_open_aim.py /tmp/open-aim .

Coordinate conversion (verified exact on 8/9 maps, <1 cm vs valorant-api callouts):
    open-aim world coords are Unreal uu / 100 (metres) with an axis swap.
    Routed through the shared valorant-api minimap UV so it is patch-robust:
      uu.y = (worldX*scaleU + offsetU - xScalarToAdd) / xMultiplier
      uu.x = (worldZ*scaleV + offsetV - yScalarToAdd) / yMultiplier
      uu.z =  worldY * 100
    scaleU/scaleV/offsetU/offsetV come from open-aim's <code>.minimap.json;
    xMultiplier/yMultiplier/xScalarToAdd/yScalarToAdd from our
    datasets/spatial/<map>/coordinate-system.json.

Stdlib only. Run with -I (reads an untrusted clone).
"""
import json, glob, os, sys, math

# open-aim scenario env.map codename -> Project V mapId (matched by shared minimap offsets)
CODE2MAP = {
    "ascent": "ascent", "bonsai": "split", "duality": "bind", "jam": "lotus",
    "juliett": "sunset", "pitt": "pearl", "port": "icebox", "triad": "haven",
    "infinity": "abyss",
}
# open-aim maps with no Project V counterpart (Corrode, Summit) — skipped.
OOS = {"rook": "corrode", "plummet": "summit"}


def load_pvm_transform(pvm, mp):
    return json.load(open(f"{pvm}/datasets/spatial/{mp}/coordinate-system.json"))["transform"]


def load_openaim_minimap(oa, code):
    for base in ("app/site/aim-maps", "base/aim-maps"):
        for f in glob.glob(f"{oa}/{base}/*.minimap.json"):
            d = json.load(open(f))
            if d.get("map") == code:
                return d
    return None


def load_pvm_zones(pvm, mp):
    d = json.load(open(f"{pvm}/datasets/spatial/{mp}/{mp}.navgraph.json"))
    return [(z["id"], z.get("zoneType"), z["position"]) for z in d["zones"]]


def load_pvm_callouts(pvm, mp):
    d = json.load(open(f"{pvm}/datasets/spatial/{mp}/valorant-api-{mp}.raw.json"))
    return [c["location"] for c in d.get("callouts", [])]


def make_converter(mm, t):
    sU, sV = mm["transform"]["scaleU"], mm["transform"]["scaleV"]
    oU, oV = mm["transform"]["offsetU"], mm["transform"]["offsetV"]
    xM, yM = t["xMultiplier"], t["yMultiplier"]
    xS, yS = t["xScalarToAdd"], t["yScalarToAdd"]

    def conv(wx, wy, wz):
        return ((wz * sV + oV - yS) / yM, (wx * sU + oU - xS) / xM, wy * 100.0)
    return conv


def nearest_zone(uu, zones):
    best, bd = None, 1e18
    for zid, ztype, pos in zones:
        d = math.hypot(uu[0] - pos["x"], uu[1] - pos["y"])
        if d < bd:
            bd, best = d, (zid, ztype, d)
    return best


def classify_role(name, item_type):
    n = (name or "").lower()
    if "retake" in n:
        return "retaker", "post-plant-holders"      # player retakes; enemies hold the plant
    if "hold" in n or item_type == "flash":
        return "defender-hold", "attacker-peekers"   # player holds; enemies peek in
    return "attacker", "defender-holds"              # player attacks; enemies are defenders holding


def verify(oa, pvm, code, mp):
    mm = load_openaim_minimap(oa, code)
    conv = make_converter(mm, load_pvm_transform(pvm, mp))
    gts = load_pvm_callouts(pvm, mp)
    errs = []
    for c in mm.get("callouts", []):
        uu = conv(c["x"], 0.0, c["z"])
        errs.append(min(math.hypot(uu[0] - g["x"], uu[1] - g["y"]) for g in gts) / 100.0)
    errs.sort()
    return {"code": code, "n_callouts": len(errs),
            "mean_err_m": round(sum(errs) / len(errs), 3) if errs else None,
            "max_err_m": round(errs[-1], 3) if errs else None,
            "note": "nearest valorant-api callout; low n => open-aim carries only coarse markers"}


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(2)
    oa, pvm = sys.argv[1], sys.argv[2]
    outdir = f"{pvm}/datasets/external/open-aim"
    os.makedirs(f"{outdir}/maps", exist_ok=True)

    verif = {}
    per_map = {}
    skipped = {}
    for f in sorted(glob.glob(f"{oa}/scenarios/*.json")):
        try:
            d = json.load(open(f))
        except Exception:
            continue
        if "scene" not in d:
            continue
        doc = d["scene"]["doc"]
        code = doc.get("environment", {}).get("map")
        item = d.get("item", {})
        if code in OOS:
            skipped[OOS[code]] = skipped.get(OOS[code], 0) + 1
            continue
        if code not in CODE2MAP:
            continue
        mp = CODE2MAP[code]
        if mp not in verif:
            verif[mp] = verify(oa, pvm, code, mp)
            per_map[mp] = {"mapId": mp, "openAimCode": code, "scenarios": []}
        mm = load_openaim_minimap(oa, code)
        conv = make_converter(mm, load_pvm_transform(pvm, mp))
        zones = load_pvm_zones(pvm, mp)

        role, enemy_meaning = classify_role(item.get("name"), item.get("type"))
        ps = doc.get("playerSpawn", {}) or {}
        pp = ps.get("position", {}) or {}
        ps_uu = conv(pp.get("x", 0), pp.get("y", 0), pp.get("z", 0)) if pp else None
        ps_zone = nearest_zone(ps_uu, zones) if ps_uu else None

        enemies = []
        for s in doc.get("spawners", []):
            p = s.get("position", {}) or {}
            uu = conv(p.get("x", 0), p.get("y", 0), p.get("z", 0))
            z = nearest_zone(uu, zones)
            ang = dist = None
            if ps_uu:
                dx, dy = uu[0] - ps_uu[0], uu[1] - ps_uu[1]
                ang = round(math.degrees(math.atan2(dy, dx)), 1)
                dist = round(math.hypot(dx, dy) / 100.0, 1)
            enemies.append({
                "label": s.get("name"),
                "uu": [round(uu[0]), round(uu[1]), round(uu[2])],
                "zone": z[0] if z else None,
                "zoneDistM": round(z[2] / 100.0, 1) if z else None,
                "bearingDeg": ang, "rangeM": dist,
            })
        difficulties = sorted({b["difficulty"] for a in doc.get("actors", [])
                               for b in a.get("behaviors", []) if b.get("kind") == "shooter" and b.get("difficulty")})
        per_map[mp]["scenarios"].append({
            "shareCode": item.get("shareCode"),
            "name": item.get("name"),
            "openAimType": item.get("type"),
            "playerRole": role,
            "enemyMeaning": enemy_meaning,
            "playCount": item.get("playCount"),
            "difficulties": difficulties,
            "endsOnDeath": doc.get("rules", {}).get("playerDeath") == "endRound",
            "player": {"uu": [round(ps_uu[0]), round(ps_uu[1]), round(ps_uu[2])] if ps_uu else None,
                       "zone": ps_zone[0] if ps_zone else None,
                       "yawRad": ps.get("yaw")},
            "enemyCount": len(enemies),
            "enemies": enemies,
        })

    # write per-map files + index
    index = {
        "source": {
            "name": "open-aim (openVaim)",
            "url": "https://github.com/unkwsr/open-aim",
            "license": "MIT",
            "copyright": "(c) 2026 unkwsr",
            "licenseNote": "MIT covers the repository code and the scenarios/ drill files used here. "
                           "It does NOT cover open-aim's bundled game files (app/site/, base/, site_meta.json); "
                           "those are not read or redistributed by this importer.",
            "attribution": "Pre-aim positions derived from open-aim scenarios by unkwsr (MIT).",
        },
        "generator": "tools/open-aim-import/import_open_aim.py",
        "whatThisIs": "open-aim drill enemy/player positions converted to Project V uu and zone ids. "
                      "Analysis input only; no engine code depends on it. Raw open-aim files are NOT vendored.",
        "conversion": {
            "formula": "uu.x=(worldZ*scaleV+offsetV-yScalarToAdd)/yMultiplier; "
                       "uu.y=(worldX*scaleU+offsetU-xScalarToAdd)/xMultiplier; uu.z=worldY*100",
            "zoneAssignment": "nearest navgraph zone centroid (region-level)",
        },
        "maps": {},
        "skippedMaps": skipped,
        "verificationM": verif,
    }
    for mp, data in sorted(per_map.items()):
        json.dump(data, open(f"{outdir}/maps/{mp}.json", "w"), indent=1)
        index["maps"][mp] = {
            "scenarios": len(data["scenarios"]),
            "enemyPoints": sum(s["enemyCount"] for s in data["scenarios"]),
            "file": f"maps/{mp}.json",
        }
    json.dump(index, open(f"{outdir}/index.json", "w"), indent=1)

    print("Wrote", outdir)
    for mp, m in sorted(index["maps"].items()):
        v = verif[mp]
        print(f"  {mp:8s} scenarios={m['scenarios']:2d} enemyPts={m['enemyPoints']:3d} "
              f"| convErr mean={v['mean_err_m']}m max={v['max_err_m']}m (n={v['n_callouts']})")
    print("  skipped (no PV map):", skipped)


if __name__ == "__main__":
    main()
