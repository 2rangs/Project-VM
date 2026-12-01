#!/usr/bin/env python3
import json, math
from collections import Counter, defaultdict
import sys
PVM=sys.argv[1] if len(sys.argv)>1 else "."
EXT=f"{PVM}/datasets/external/open-aim/maps"
MAPS=["abyss","ascent","bind","haven","icebox","lotus","pearl","split","sunset"]

def navgraph(mp):
    return json.load(open(f"{PVM}/datasets/spatial/{mp}/{mp}.navgraph.json"))

print("="*70)
print("1) REAL DEFENDER-HOLD ZONES (from attacker-role drills) vs our zones")
print("="*70)
for mp in MAPS:
    data=json.load(open(f"{EXT}/{mp}.json"))
    ng=navgraph(mp)
    site_zones={z["id"] for z in ng["zones"] if z.get("zoneType")=="site"}
    hold_zc=Counter()
    for s in data["scenarios"]:
        if s["playerRole"]!="attacker": continue
        for e in s["enemies"]:
            if e["zone"]: hold_zc[e["zone"]]+=1
    total=sum(hold_zc.values())
    # fraction of real holds that sit in a NON-site zone (i.e. depth/off-site holds)
    offsite=sum(v for z,v in hold_zc.items() if z not in site_zones)
    top=", ".join(f"{z}:{v}" for z,v in hold_zc.most_common(6))
    print(f"\n{mp}: {total} real defender-hold pts across {len(hold_zc)} zones; off-site {offsite} ({100*offsite//max(1,total)}%)")
    print(f"   top: {top}")

print("\n"+"="*70)
print("2) POST-PLANT HOLDER GEOMETRY (retaker drills) — 38° guard diagnostic")
print("="*70)
for mp in MAPS:
    data=json.load(open(f"{EXT}/{mp}.json"))
    retake=[s for s in data["scenarios"] if s["playerRole"]=="retaker"]
    if not retake:
        print(f"\n{mp}: no retake drills"); continue
    print(f"\n{mp}: {len(retake)} retake drills")
    for s in retake:
        pl=s["player"]["uu"]
        if not pl: continue
        # guess site from most common enemy site-letter
        # spike reference: nearest site centroid to the cluster of enemies
        exy=[(e["uu"][0],e["uu"][1]) for e in s["enemies"] if e["uu"]]
        if not exy: continue
        mcx=sum(p[0] for p in exy)/len(exy); mcy=sum(p[1] for p in exy)/len(exy)
        # retaker approach bearing (player -> enemy cluster)
        appr=math.degrees(math.atan2(mcy-pl[1], mcx-pl[0]))
        # bearings of each guard from cluster centroid; spread
        bs=[math.degrees(math.atan2(p[1]-mcy,p[0]-mcx)) for p in exy]
        # angular spread of guards as seen by retaker (player)
        gb=[math.degrees(math.atan2(p[1]-pl[1],p[0]-pl[0])) for p in exy]
        gb.sort()
        spread=gb[-1]-gb[0]
        print(f"   {s['name'][:46]:46s} enemies={len(exy):2d} retakerApproach={appr:6.0f}° guardBearingSpread={spread:4.0f}°")

print("\n"+"="*70)
print("3) SABER-HUNT SEARCH ZONES — real off-site defender holds on big maps")
print("="*70)
for mp in ["haven","icebox","abyss","split","sunset","ascent"]:
    data=json.load(open(f"{EXT}/{mp}.json"))
    ng=navgraph(mp)
    site_zones={z["id"] for z in ng["zones"] if z.get("zoneType")=="site"}
    # defender holds (attacker drills) in zones that are not sites and not entries-adjacent -> lurk/depth
    zc=Counter()
    for s in data["scenarios"]:
        if s["playerRole"]!="attacker": continue
        for e in s["enemies"]:
            if e["zone"] and e["zone"] not in site_zones: zc[e["zone"]]+=1
    print(f"\n{mp}: off-site hold zones (hunt candidates): "+", ".join(f"{z}:{v}" for z,v in zc.most_common(8)))

print("\n"+"="*70)
print("4) ASCENT/BIND authored defenderStarts vs real hold zones")
print("="*70)
for mp in ["ascent","bind"]:
    try:
        t=json.load(open(f"{PVM}/datasets/spatial/{mp}/{mp}.tactics.json"))
        ds=t.get("defenderStarts")
    except: ds=None
    data=json.load(open(f"{EXT}/{mp}.json"))
    zc=Counter()
    for s in data["scenarios"]:
        if s["playerRole"]!="attacker": continue
        for e in s["enemies"]:
            if e["zone"]: zc[e["zone"]]+=1
    print(f"\n{mp}: authored defenderStarts = {ds}")
    print(f"   real hold zones (count): {dict(zc.most_common(10))}")
