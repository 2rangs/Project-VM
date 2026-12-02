# PROJECT V — forward defensive hold candidates from open-aim (session U, pv6-forward-holds).
#
# open-aim attacker drills place the enemy bots on the REAL defensive hold angles a player checks
# when pushing a site (enemyMeaning "defender-holds"). Measured holds sit 61-92% OFF the site, on
# forward angles (main/mix/cover), yet our derived `defenderStarts` stack on the sites. This script
# aggregates those measured holds into, per site, a ranked list of FORWARD hold zones (off-site,
# on the attack's approach) with the bearing spread the bots actually held them at.
#
# Output: datasets/external/open-aim/forward-holds.json — zone-level candidates per map/site, the
# analysis input the engine wiring (tactics.ts forwardHolds) reads. Pure stdlib; reads only the
# already-converted derived dataset, never the upstream game files.
#
# Run:  python3 -I tools/open-aim-import/forward_holds.py
import json, glob, math, os, statistics as st

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MAPS = os.path.join(ROOT, "datasets/external/open-aim/maps")
OUT = os.path.join(ROOT, "datasets/external/open-aim/forward-holds.json")

def site_of(zone):
    # zone id prefix "a-" -> "A"; site zone itself is "<l>-site"
    if not zone or len(zone) < 2 or zone[1] != "-":
        return None
    return zone[0].upper()

def is_site_zone(zone):
    return zone.endswith("-site") or zone.endswith("-site-a") or zone.endswith("-site-b")

def circ_mean_deg(degs):
    s = sum(math.sin(math.radians(d)) for d in degs)
    c = sum(math.cos(math.radians(d)) for d in degs)
    return math.degrees(math.atan2(s, c))

def ang_diff(a, b):
    d = (a - b + 180) % 360 - 180
    return d

maps = {}
for f in sorted(glob.glob(os.path.join(MAPS, "*.json"))):
    d = json.load(open(f))
    # per zone: list of (bearing, range), and the set of drills (shareCode) it appears in
    zinfo = {}
    ndrills = 0
    for s in d["scenarios"]:
        if s["playerRole"] != "attacker" or s.get("enemyMeaning") != "defender-holds":
            continue
        ndrills += 1
        seen_zones = set()
        for e in s["enemies"]:
            z = e.get("zone")
            if not z:
                continue
            zi = zinfo.setdefault(z, {"points": 0, "drills": set(), "bearings": [], "ranges": []})
            zi["points"] += 1
            zi["drills"].add(s["shareCode"])
            if e.get("bearingDeg") is not None:
                zi["bearings"].append(e["bearingDeg"])
            if e.get("rangeM") is not None:
                zi["ranges"].append(e["rangeM"])
    # organise by site
    sites = {}
    total_points = sum(v["points"] for v in zinfo.values())
    off_points = 0
    for z, v in zinfo.items():
        site = site_of(z)
        if site is None:
            continue
        forward = not is_site_zone(z)
        if forward:
            off_points += v["points"]
        bearings = v["bearings"]
        cmean = round(circ_mean_deg(bearings), 1) if bearings else None
        spread = None
        if len(bearings) >= 2:
            diffs = [ang_diff(b, cmean) for b in bearings]
            spread = round(max(diffs) - min(diffs), 1)
        entry = sites.setdefault(site, [])
        entry.append({
            "zone": z,
            "site": site,
            "forward": forward,
            "points": v["points"],
            "drills": len(v["drills"]),
            "bearingMeanDeg": cmean,
            "bearingSpreadDeg": spread,
            "rangeMedianM": round(st.median(v["ranges"]), 1) if v["ranges"] else None,
        })
    for site in sites:
        sites[site].sort(key=lambda r: (-r["drills"], -r["points"], r["zone"]))
    maps[d["mapId"]] = {
        "drills": ndrills,
        "offSiteShare": round(off_points / total_points, 3) if total_points else None,
        "sites": sites,
    }

out = {
    "source": "open-aim attacker drills (defender-holds); derived by tools/open-aim-import/forward_holds.py",
    "note": "Zone-level forward (off-site) defensive hold candidates per map/site, drill-weighted. "
            "Engine aim for a forward zone is derived (the zone it is reached through), not taken from these bearings.",
    "maps": maps,
}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump(out, open(OUT, "w"), indent=1)
json.dump(out, open(OUT, "w"), indent=1)

# print a human table
for mid, m in maps.items():
    print(f"\n=== {mid}  drills={m['drills']}  off-site share={m['offSiteShare']}")
    for site, rows in sorted(m["sites"].items()):
        fwd = [r for r in rows if r["forward"]]
        top = ", ".join(f"{r['zone']}(d{r['drills']}/p{r['points']},{r['bearingMeanDeg']}±{r['bearingSpreadDeg']})" for r in fwd[:5])
        print(f"  {site}: {top}")
