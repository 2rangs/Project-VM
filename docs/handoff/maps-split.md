# Split — own geometry diagnosis (session pv6-map-split, 2026-12-01)

Baseline (own geometry, saver hunt ON, 100 matches, seeds 1..100, 2132 rounds): detonation 0.301, elimination 0.570, defuse 0.101, time 0.029, attack 0.660. (Saver hunt OFF: 0.383 det.)

## 1. Map data is not a lever (measured)
`datasets/spatial/split/split.tactics.json` `defenderStarts` variants, same 100 matches:

| defenderStarts | det | elim | defuse | attack |
|---|---|---|---|---|
| derived (A,A,B,B,mid-top) | 0.301 | 0.570 | 0.101 | 0.660 |
| A,A,B,B,b-stairs | 0.302 | 0.550 | 0.123 | 0.661 |
| A,B,B,mid-top,b-stairs | 0.337 | 0.528 | 0.118 | 0.709 |
| A,A,B,b-stairs,mid-vent | 0.361 | 0.549 | 0.065 | 0.715 |

None beats the derived setup, so none is committed. (b-stairs is the zone nearest both sites, A 11.3 s / B 7.5 s, but a rotator there only shifts rounds from detonation to attack wins.)

## 2. Where the detonations come from
- 72% of rounds plant; ~45% of plants happen at 15–25 s with **no kill before the plant** — 5v5 planted rounds (11% of all rounds) end 77% detonation / 22% elimination / **1% defuse**. On Ascent the same 5v5 state ends 51% defuse / 7% detonation.
- Almost all of these are defence opening `aggroPush` rounds (≈30% of defence rounds, weight 1 vs `defaultHold` 2): the drawn individual action `MOVE` targets `primaryObjectiveZone` = `sites[0]` (A) for every defender (action-generator `generate.ts`), plus `peek`/`SAVE_RETREAT` draws. B defenders walk b-site → b-alley → b-stairs → spawn → A, so the attack plants B unopposed.
- The retake then walks a-site → a-main → a-lobby → a-sewer → mid → b-link → b-lobby → b-garage (~32 s, at the attack's pre-aimed holders) and all five stage on the single least-exposed entry (`retakeApproach`, `retakeGo`); contact at ~+30 s of the 45 s timer.
- Same aggroPush rounds on Ascent also plant early (30/37) but the defence wins 63% of them — the retake/aggroPush interplay is Ascent-calibrated.

## 3. Experiment (not committed): site guard
A `commitDefenseGuard` post-draw filter (a named guard per site holds instead of move/peek/save off its site when the other defenders' run to it is longer than the attack's `attackTravelMs`) did not move Split (det 0.315, 100 matches): the running mid defender counts as "cover" while it too drifts to A. A sound fix needs either (a) the generator's defender objective to be the defender's own post instead of `sites[0]` (changes Ascent aggroPush rounds — needs the 160×2 gate and recalibration), or (b) retake entry/pace changes. Both are shared logic; left for orchestrator coordination.

## 4. Re-measure on main 0f6177e (mover defuser fix), 100 matches, seeds 1..100, own geometry

| arm | det | elim | defuse | time | attack |
|---|---|---|---|---|---|
| saver hunt ON (default) | **0.219** | 0.549 | 0.205 | 0.027 | 0.570 |
| saver hunt OFF | 0.278 | 0.496 | 0.199 | 0.027 | 0.566 |
| before fix (ON, §1) | 0.301 | 0.570 | 0.101 | 0.029 | 0.660 |

5v5 planted rounds (244): 22% elimination / 50% detonation / 28% defuse (before: 77% / 1% defuse). The mover fix, not map data, moved Split: detonation 0.301 → 0.219 and attack 0.660 → 0.570 (towards defence). Still above the ≤0.15 band; remaining levers are shared (aggroPush defender objective, retake entry), no map-data lever (§1). No engine change in this branch.
