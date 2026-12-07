#!/usr/bin/env python3
"""Resolve the community lineup library (datasets/community/lineups*.json — callouts + own-words placement,
with sources) into OUR map coordinates: packages/game-data/data/lineups.json.

Coordinates are derived, not copied: each callout is located by its valorant-api callout point
(datasets/spatial/<map>/valorant-api-<map>.raw.json, game units = our uu), then snapped to a roadmap
node of our nav (datasets/spatial/<map>/<map>.nav.json):
  zone(callout)   = zone of the roadmap node nearest the callout point
  stand position  = node of the stand zone minimising |n − callout| + 0.3·|n − target callout|
                    (the side of the stand region that faces the throw)
  target position = node of the target zone nearest the target callout point
  wallEnd         = node of the wallEnd zone nearest its callout point
Precision is callout-region level (a few metres), recorded as `coordinatePrecision: "region"`.

    python3 -I tools/lineups/resolve_lineups.py <repo-root>
"""
import json
import math
import pathlib
import sys

root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ".")
sources = [p for p in (root / "datasets/community").glob("lineups*.json")]
records = []
for p in sorted(sources):
    records += json.loads(p.read_text())["lineups"]

PURPOSES = {"entry-info", "retake-info", "execute-smoke", "retake-smoke", "post-plant-deny", "delay",
            "setup-trap", "flank-watch", "clear-angle", "wall-cut"}
maps: dict = {}
geo_cache: dict = {}


def geo(map_id):
    if map_id in geo_cache:
        return geo_cache[map_id]
    d = root / "datasets/spatial" / map_id
    navp, rawp = d / f"{map_id}.nav.json", d / f"valorant-api-{map_id}.raw.json"
    if not navp.exists() or not rawp.exists():
        geo_cache[map_id] = None
        return None
    nav = json.loads(navp.read_text())
    raw = json.loads(rawp.read_text())
    raw = raw.get("data", raw)
    callouts = {f"{c['superRegionName']} {c['regionName']}": c["location"] for c in raw.get("callouts") or []}
    geo_cache[map_id] = (nav["zones"], nav["nodes"], callouts)
    return geo_cache[map_id]


def nearest(nodes, pt, zone_idx=None, toward=None):
    best, bs = None, math.inf
    for n in nodes:
        if zone_idx is not None and n[4] != zone_idx:
            continue
        s = math.hypot(n[0] - pt["x"], n[1] - pt["y"]) + abs(n[2] - pt["z"]) * 0.5
        if toward is not None:
            s += 0.3 * math.hypot(n[0] - toward["x"], n[1] - toward["y"])
        if s < bs:
            best, bs = n, s
    return best


skipped = []
for r in records:
    g = geo(r["map"])
    if not g:
        skipped.append((r["id"], "no geometry")); continue
    zones, nodes, callouts = g

    def point(callout_name, toward=None):
        c = callouts.get(callout_name)
        if c is None:
            return None
        zi = nearest(nodes, c)[4]
        n = nearest(nodes, c, zi, toward)
        return {"zone": zones[zi], "position": {"x": n[0], "y": n[1], "z": n[2]}}

    tc = callouts.get(r["target"]["callout"])
    stand = point(r["stand"]["callout"], tc)
    target = point(r["target"]["callout"])
    if not stand or not target or r["purpose"] not in PURPOSES:
        skipped.append((r["id"], "unknown callout or purpose")); continue
    covers = sorted({p["zone"] for p in (point(c) for c in r.get("covers", [])) if p} | {target["zone"]})
    out = {
        "id": r["id"], "map": r["map"], "agent": r["agent"], "abilityId": r["abilityId"], "ability": r.get("ability"),
        "side": r["side"], "site": r.get("site"), "purpose": r["purpose"], "roundPhase": r.get("roundPhase"),
        "stand": stand, "target": target, "difficulty": r.get("difficulty") or "medium", "covers": covers,
        "confidence": r.get("confidence", "low"), "coordinatePrecision": "region",
        "describe": {"stand": r["stand"].get("placement"), "target": r["target"].get("placement"), "timing": r.get("timingNote")},
        "sources": r.get("sources", []),
    }
    if r.get("wallEnd"):
        we = point(r["wallEnd"]["callout"])
        if we:
            out["wallEnd"] = we
    maps.setdefault(r["map"], []).append(out)

doc = {
    "schemaVersion": "1.0.0", "generatedBy": "tools/lineups/resolve_lineups.py",
    "sourceTables": [str(p.relative_to(root)) for p in sorted(sources)],
    "note": "Positions are our own derived map coordinates (uu) at callout-region precision; descriptions are our own words. Sources listed per lineup (facts only).",
    "maps": {k: sorted(v, key=lambda x: x["id"]) for k, v in sorted(maps.items())},
}
(root / "packages/game-data/data/lineups.json").write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
print({k: len(v) for k, v in maps.items()}, "skipped:", skipped)
