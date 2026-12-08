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

# ── v2 (docs/handoff/abilities2.md) ────────────────────────────────────────────────────────────

def rec(aid):
    return out.setdefault(aid, {})


# Flash pop telegraph (the turn-away race FT): the sourced pop / windup the target can react to.
for aid, src, field in [
    ("kay-o:Ability1", "kayo:Ability1", "popWindupTelegraph"),
    ("breach:Ability1", "breach:Ability1", "windupAfterWall"),
    ("skye:Ability2", "skye:Ability2", "popWindup"),
    ("gekko:Ability2", "gekko:Ability2", "targetWindup"),
    ("phoenix:Ability2", "phoenix:Ability2", "windup"),
    ("yoru:Ability1", "yoru:Ability1", "windup"),
    ("yoru:Grenade", "yoru:Grenade", "flashWindup"),
    ("vyse:Ability2", "vyse:Ability2", "windup"),
    ("reyna:Grenade", "reyna:Grenade", "arrivalWindup"),
]:
    rec(aid)["flash"] = {"telegraphMs": val(src, field, S, "flash.telegraphMs", pkey=aid)}
# Paranoia is a slow orb you see coming down the lane: telegraph = time it is in view before it
# reaches a player mid-way down its 25 m path at 20 m/s (12.5 m / 20 m/s = 0.625 s).
rec("omen:Ability1")["flash"] = {"telegraphMs": round(val("omen:Ability1", "travelLength", 1, "flash.travelLength") / 2 / val("omen:Ability1", "velocity", 1, "flash.velocity") * 1000)}

# Self-movement.
rec("jett:Ability2")["movement"] = {"kind": "dash", "distanceUnits": val("jett:Ability2", "dashDistance", M, "movement.distanceUnits"), "durationMs": val("jett:Ability2", "dashDuration", S, "movement.durationMs")}
rec("jett:Ability1")["movement"] = {"kind": "dash", "distanceUnits": val("jett:Ability1", "dashDistance", M, "movement.distanceUnits"), "durationMs": val("jett:Ability1", "duration", S, "movement.durationMs")}
rec("raze:Ability1")["movement"] = {"kind": "dash", "distanceUnits": approx("raze:Ability1", "movement.distanceUnits", 900, "satchel boost: no published launch distance (≈ a Tailwind's reach in the air)"), "durationMs": approx("raze:Ability1", "movement.durationMs", 600, "satchel flight")}
rec("neon:Ability2")["movement"] = {"kind": "sprint", "speedScale": round(val("neon:Ability2", "sprintSpeed", 1, "movement.sprintSpeed") / 6.75, 3), "durationMs": approx("neon:Ability2", "movement.durationMs", 6000, "High Gear fuel: no published duration in the stats table"), "distanceUnits": val("neon:Ability2", "slideDistance", M, "movement.slideDistanceUnits")}
rec("omen:Grenade")["movement"] = {"kind": "teleport", "rangeUnits": val("omen:Grenade", "maxCastDistance", M, "movement.rangeUnits"), "durationMs": val("omen:Grenade", "teleportWindup", S, "movement.windup") + val("omen:Grenade", "teleportArrival", S, "movement.arrival")}
rec("yoru:Ability2")["movement"] = {"kind": "teleport", "rangeUnits": approx("yoru:Ability2", "movement.rangeUnits", 2000, "the tether walks ahead for up to 20 s; a typical send-off of ~20 m"), "durationMs": val("yoru:Ability2", "teleportWindup", S, "movement.windup") + val("yoru:Ability2", "teleportArrival", S, "movement.arrival")}
rec("chamber:Ability2")["movement"] = {"kind": "teleport", "rangeUnits": val("chamber:Ability2", "anchorRadius", M, "movement.rangeUnits"), "durationMs": val("chamber:Ability2", "teleportDuration", S, "movement.durationMs")}

# Traps / alarms (placed by the defense, they wait for an enemy).
a = "killjoy:Ability1"  # Alarmbot: sees an enemy within 5.5 m, chases, makes it Vulnerable 4 s and tells Killjoy
rec(a)["trap"] = {"triggerUnits": val(a, "detectRange", M, "trap.triggerUnits"), "needsSight": True, "armMs": val(a, "windupMin", S, "trap.armMs"),
                  "revealMs": val(a, "vulnerableDuration", S, "trap.revealMs"), "effect": "none", "effectMs": 0, "hp": val(a, "hp", 1, "trap.hp"), "lifeMs": 0}
a = "killjoy:Ability2"  # Turret: locks on within its cone, tags (slows) and reveals the target to Killjoy
rec(a)["trap"] = {"triggerUnits": approx(a, "trap.triggerUnits", 2500, "40 m active range; a corner turret's open sightline is ~25 m"), "needsSight": True, "armMs": val(a, "deployTime", S, "trap.armMs"),
                  "revealMs": approx(a, "trap.revealMs", 1500, "turret keeps firing while it sees"), "effect": "slow", "effectMs": approx(a, "trap.effectMs", 1000, "tagging slow while shot"), "hp": val(a, "hp", 1, "trap.hp"), "lifeMs": 0}
a = "cypher:Grenade"  # Trapwire: a body crossing within 3 m is tethered (slowed), revealed 1 s
rec(a)["trap"] = {"triggerUnits": val(a, "detectionDistance", M, "trap.triggerUnits"), "needsSight": False, "armMs": val(a, "windup", S, "trap.armMs"),
                  "revealMs": val(a, "zapRevealDuration", S, "trap.revealMs"), "effect": "slow", "effectMs": val(a, "triggeredSlowDuration", S, "trap.effectMs"), "hp": val(a, "hp", 1, "trap.hp"), "lifeMs": 0}
a = "cypher:Ability2"  # Spycam: Cypher watches through it; enemies in its sight are called
rec(a)["trap"] = {"triggerUnits": val(a, "maxDeployDistance", M, "trap.triggerUnits"), "needsSight": True, "armMs": approx(a, "trap.armMs", 1000, "placement"),
                  "revealMs": approx(a, "trap.revealMs", 1000, "a glimpse through the camera"), "effect": "none", "effectMs": 0, "hp": val(a, "hp", 1, "trap.hp"), "lifeMs": 0}
a = "deadlock:Ability1"  # Sonic Sensor: a noise in its 9 × 8 m area concusses 2.5 s
rec(a)["trap"] = {"triggerUnits": val(a, "areaLength", M / 2, "trap.triggerUnits"), "needsSight": False, "armMs": val(a, "deployTime", S, "trap.armMs"),
                  "revealMs": approx(a, "trap.revealMs", 1000, "the sensor's alert"), "effect": "concuss", "effectMs": val(a, "concussDuration", S, "trap.effectMs"), "hp": val(a, "hp", 1, "trap.hp"), "lifeMs": 0}
a = "chamber:Grenade"  # Trademark: sees an enemy within 10 m → slow field 6 m, 4 s
rec(a)["trap"] = {"triggerUnits": val(a, "searchRadius", M, "trap.triggerUnits"), "needsSight": True, "armMs": val(a, "deployTime", S, "trap.armMs"),
                  "revealMs": approx(a, "trap.revealMs", 1000, "the trap's alert"), "effect": "slow", "effectMs": val(a, "slowDuration", S, "trap.effectMs"), "hp": approx(a, "trap.hp", 20, "small device"), "lifeMs": 0}

# Heals.
rec("sage:Ability2")["heal"] = {"amount": val("sage:Ability2", "heal", 1, "heal.amount"), "durationMs": val("sage:Ability2", "duration", S, "heal.durationMs"), "target": "ally", "rangeUnits": approx("sage:Ability2", "heal.rangeUnits", 1000, "orb thrown at an ally in reach")}
rec("skye:Grenade")["heal"] = {"amount": val("skye:Grenade", "healPool", 1, "heal.amount"), "durationMs": round(val("skye:Grenade", "healPool", 1, "heal.pool") / val("skye:Grenade", "healRate", 1, "heal.rate") * 1000), "target": "allies", "rangeUnits": val("skye:Grenade", "radius", M, "heal.rangeUnits")}
rec("reyna:Ability1")["heal"] = {"amount": val("reyna:Ability1", "heal", 1, "heal.amount"), "durationMs": val("reyna:Ability1", "duration", S, "heal.durationMs"), "target": "self", "rangeUnits": 0}

# Barriers across a doorway.
rec("sage:Grenade")["barrier"] = {"lengthUnits": val("sage:Grenade", "length", M, "barrier.lengthUnits"), "durationMs": val("sage:Grenade", "duration", S, "barrier.durationMs"),
                                  "hp": val("sage:Grenade", "segmentHpFortified", 2, "barrier.hp"), "opaque": True, "blocksMovement": True}
rec("deadlock:Grenade")["barrier"] = {"lengthUnits": val("deadlock:Grenade", "length", M, "barrier.lengthUnits"), "durationMs": val("deadlock:Grenade", "duration", S, "barrier.durationMs"),
                                      "hp": val("deadlock:Grenade", "centerHpFortified", 1, "barrier.hp"), "opaque": False, "blocksMovement": True}
rec("neon:Grenade")["barrier"] = {"lengthUnits": val("neon:Grenade", "length", M, "barrier.lengthUnits"), "durationMs": val("neon:Grenade", "duration", S, "barrier.durationMs"), "hp": None, "opaque": True, "blocksMovement": False}
rec("phoenix:Grenade")["barrier"] = {"lengthUnits": val("phoenix:Grenade", "length", M, "barrier.lengthUnits"), "durationMs": val("phoenix:Grenade", "duration", S, "barrier.durationMs"), "hp": None, "opaque": True, "blocksMovement": False}

# Charges and per-charge price for every ability (official wiki Abilities table, PV-1 ability_facts.json,
# the same table game-rules prices the kit from). The signature (Ability2) has one free charge a round.
facts = json.loads((root / "tools/catalog-builder/data/ability_facts.json").read_text())
FACTS_SRC = "https://wiki.playvalorant.com/en-us/Abilities"
for aid, fct in facts.items():
    if fct.get("charges") is None or aid.endswith(":Ultimate"):
        continue
    free = 1 if aid.endswith(":Ability2") else 0
    rec(aid)["buy"] = {"maxCharges": int(fct["charges"]), "costPerCharge": int(fct.get("cost") or 0), "freeCharges": free}
    prov.setdefault(aid, {})["buy"] = {"from": "ability_facts.json charges/cost", "value": [fct["charges"], fct.get("cost")], "source": FACTS_SRC, "confidence": "high", "patch": "release-13.10"}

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
