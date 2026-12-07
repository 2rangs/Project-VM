#!/usr/bin/env python3
"""Build packages/game-data/data/ability-mechanics.json (engine units) from the sourced research table
datasets/community/ability-constants.json. Every engine number either comes from a sourced field
(its source + confidence recorded under `provenance`) or is a labelled manual approximation.

    python3 -I tools/ability-mechanics/build_mechanics.py <repo-root>
"""
import json
import pathlib
import sys

root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ".")
src = json.loads((root / "datasets/community/ability-constants.json").read_text())
by = {a["abilityId"]: a for a in src["abilities"]}
prov: dict = {}
S, M = 1000.0, 100.0  # s -> ms, m -> uu


def val(aid, field, scale=1.0, key=None, pkey=None):
    a = by.get(aid)
    v = a and a["fields"].get(field)
    if not v or v.get("value") is None:
        raise KeyError(f"{aid}.{field} missing")
    prov.setdefault(pkey or aid, {})[key or field] = {
        "from": field, "value": v["value"], "unit": v.get("unit"), "source": v.get("source"),
        "confidence": v.get("confidence"), "patch": v.get("patch")}
    return float(v["value"]) * scale


def approx(aid, key, value, why):
    prov.setdefault(aid, {})[key] = {"value": value, "source": "manual-approx", "confidence": "low", "why": why}
    return value


out: dict = {}

a = "sova:Ability2"  # Recon Bolt: 2 pulses, LOS from the dart, 20 HP
out[a] = {"mechanic": {
    "kind": "pulse",
    "armMs": approx(a, "armMs", 500, "bolt flight + stick before the first scan (the 0.667 s windup is the caster's)"),
    "pulses": int(val(a, "scanPulses")), "pulseIntervalMs": val(a, "pulseInterval", S), "revealMs": val(a, "revealDurationPerPulse", S),
    "radiusUnits": val(a, "scanRadius", M), "needsSight": True, "destroyable": True, "hp": val(a, "hp")}}

a = "fade:Ability2"  # Haunt: 1.5 s active watch (sampled as 3 scans 0.5 s apart), LOS, 1 HP
out[a] = {"mechanic": {
    "kind": "pulse", "armMs": val(a, "maxAirTime", S, "armMs"),
    "pulses": approx(a, "pulses", 3, "continuous 1.5 s watch sampled every 0.5 s"), "pulseIntervalMs": 500,
    "revealMs": val(a, "activeDuration", S, "revealMs"), "radiusUnits": val(a, "radius", M), "needsSight": True,
    "destroyable": True, "hp": val(a, "hp")}}

a = "kay-o:Ability2"  # ZERO/point: arms 1 s, pierces terrain, suppresses 8 s, tells who (not where)
out[a] = {"mechanic": {
    "kind": "pulse", "armMs": val("kayo:Ability2", "armTime", S, pkey=a), "pulses": 1, "pulseIntervalMs": 0, "revealMs": 1000,
    "radiusUnits": val("kayo:Ability2", "radius", M, pkey=a), "needsSight": False, "destroyable": True,
    "hp": val("kayo:Ability2", "hp", pkey=a), "suppressMs": val("kayo:Ability2", "suppressDuration", S, pkey=a)}}

a = "sova:Grenade"  # Owl Drone: 7 s, 100 HP, marker dart pings twice
out[a] = {"mechanic": {
    "kind": "scout", "speedUnitsPerSec": approx(a, "speedUnitsPerSec", 700, "no published speed"),
    "lifeMs": val(a, "duration", S), "sightUnits": approx(a, "sightUnits", 3000, "camera range; no published value"),
    "destroyable": True, "hp": val(a, "hp"), "controlled": True, "tagRevealMs": val(a, "markerRevealPerPing", S, "tagRevealMs")}}

a = "skye:Ability1"  # Trailblazer
out[a] = {"mechanic": {
    "kind": "scout", "speedUnitsPerSec": approx(a, "speedUnitsPerSec", 650, "no published speed"),
    "lifeMs": val(a, "controlDuration", S), "sightUnits": val(a, "visionRadius", M), "destroyable": True, "hp": val(a, "hp"),
    "controlled": True,
    "contact": {"effect": "concuss", "radiusUnits": val(a, "concussRadius", M), "durationMs": val(a, "concussDurationMax", S)}}}

a = "fade:Grenade"  # Prowler
out[a] = {"mechanic": {
    "kind": "scout", "speedUnitsPerSec": val(a, "speedInitial", M), "lifeMs": val(a, "duration", S),
    "sightUnits": val(a, "detectionRange", M), "destroyable": True, "hp": val(a, "hp"), "controlled": False,
    "contact": {"effect": "flash", "radiusUnits": val(a, "biteRange", M), "durationMs": val(a, "nearsightDuration", S)}}}

a = "gekko:Ability1"  # Wingman
out[a] = {"mechanic": {
    "kind": "scout", "speedUnitsPerSec": val(a, "runSpeed", M), "lifeMs": val(a, "searchDuration", S),
    "sightUnits": val(a, "detectionRange", M), "destroyable": True, "hp": val(a, "hp"), "controlled": False,
    "contact": {"effect": "concuss", "radiusUnits": val(a, "blastTriggerRange", M), "durationMs": val(a, "concussDuration", S)}}}

a = "skye:Ability2"  # Guiding Light: Skye hears whether it flashed someone
val(a, "flashHitCallout")
out[a] = {"mechanic": {"kind": "hitFeedback"}}

a = "breach:Ability2"  # Fault Line
out[a] = {"mechanic": {
    "kind": "line", "lengthUnits": val(a, "rangeMax", M), "widthUnits": val(a, "width", M), "delayMs": val(a, "chargeUpTime", S),
    "effect": "concuss", "durationMs": val(a, "concussDuration", S)}}

a = "viper:Ability2"  # Toxic Screen
out[a] = {"mechanic": {
    "kind": "wallLine", "lengthUnits": val(a, "wallLength", M), "thicknessUnits": approx(a, "thicknessUnits", 150, "wall body"),
    "durationMs": val(a, "maxUptimeSingle", S)}}

a = "harbor:Ability1"  # High Tide
out[a] = {"mechanic": {
    "kind": "wallLine", "lengthUnits": val(a, "length", M), "thicknessUnits": approx(a, "thicknessUnits", 150, "wall body"),
    "durationMs": val(a, "duration", S)}}

# Map-placed smokes (aimed on the map, not bounced): smaller scatter
for a in ["omen:Ability2", "brimstone:Ability2", "astra:Ability2", "harbor:Ability2", "clove:Ability2"]:
    out[a] = {"mapPlaced": True}

# Catalog gaps the research fills (never overrides a catalogued value)
out["sova:Ability1"] = {"fill": {"radiusUnits": val("sova:Ability1", "outerRadius", M, "fill.radiusUnits")}}
out["kay-o:Grenade"] = {"fill": {"radiusUnits": val("kayo:Grenade", "outerRadius", M, "fill.radiusUnits", pkey="kay-o:Grenade")}}

for k, v in out.items():
    v["abilityId"] = k
    if k in prov:
        v["provenance"] = prov[k]

doc = {
    "schemaVersion": "1.0.0", "generatedBy": "tools/ability-mechanics/build_mechanics.py",
    "sourceTable": "datasets/community/ability-constants.json", "units": "uu (1 m = 100), ms",
    "attribution": "Values from the VALORANT Wiki (valorant.fandom.com, CC BY-SA 3.0) and Riot patch notes (facts); see docs/SOURCES.md §9.",
    "abilities": dict(sorted(out.items())),
}
(root / "packages/game-data/data/ability-mechanics.json").write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
print(len(out), "records")
