# Handoff — map-aware retake execution

> Branch `claude/pv7-map-aware-retake` (from main @34d761b). Scope: the post-plant retake duel's
> dependence on **map geometry**, as flagged by `maps-own-geometry.md` §5 / §8.5 and `plant-gaze.md`
> §V-c. Owns the one lever those sessions could not: a retake that is **weaker on Ascent-like
> covered geometry and stronger on open geometry**, so the same global path stops being tuned to
> Ascent alone. New behaviour is behind `MatchConfig.mapAwareRetake` (sim-batch `--map-aware-retake`),
> **default OFF**; the default game and the `gaze`+`plantTactics` bundle are byte-identical without it.

## 0. The problem this addresses (why a global retake can't win)

The retake execution is a single global path (`team-engine/policy.ts` decides save↔retake and stages
the group; `round-simulator/simulator.ts` resolves the post-plant guard-vs-retaker duels). §8.5 and
§V-c proved it cannot be calibrated for every map at once:

- **Ascent (short, covered):** on the `gaze`+`plantTactics` bundle the round **defuse rate is
  0.214 / 0.217** (> 0.200 band) — `defuse/plant ≈ 0.33` vs VCT 0.266, `post_plant_attack_win 0.65–0.66`
  vs VCT 0.738. The naked retake **over-succeeds**; the guards win the duels they can and the rest are
  legitimate retakes. The guard-side levers (V's crosshair floors) bottom out here — only a weaker
  retake moves defuse past ~0.21.
- **Open maps (Split, Lotus, …):** detonation 0.19–0.22 (> 0.15) — the naked retake **under-succeeds**.

A single global knob trades one for the other (weaken → Ascent defuse down but open-map detonation
up; strengthen → the reverse). The fix has to read the map.

## 1. The physical lever — the guard's pre-aim quality is a geometric quantity

Post-plant, the decisive duel is the attacker **guard** (stationary, pre-aimed on the angle the spike
is retaken through) against the **retaker** (moving, swinging onto the site). The gaze duel model
(`simulator.ts toCombatant`) already prices this: a stationary holder pays the peeker's-advantage
penalty `peekerAdvantageMs`, scaled by how far its crosshair is off the peeker's line, down to a
**floor** it always pays because the shoulder physically clears first. Post-plant that floor is
`PREAIM_PEEK_FLOOR_POST = 0.55` — a guard pre-aimed with the spike down and full set-up time still
pays 55% of the peeker's advantage (a **lower** floor is a **stronger** guard — it pays less — and so
a **weaker** retake).

**That 0.55 is one number for every map — and that is the Ascent-tuning.** How much a pre-aimed guard
really pays depends on the site: if the retaker must show itself across one tight corner the guard is
already looking at, the guard clicks as the shoulder clears and pays almost nothing (a low floor → a
strong guard → a weak retake); if the retaker's swing is spread across a wide, open mouth that no
single crosshair covers, the guard is pre-aimed at one slice of it and pays the advantage on the rest
(a high floor → a weaker guard → a stronger retake).

So the floor should be a **function of the site's retake geometry**, not a constant.

### 1.1 The measured quantity — `retakeOpenness` (0..1)

For the planted spike's zone, `retakeOpennessFor` (simulator.ts) measures, over the site's **retake
entries** (`plantSpotsOf(...).retakeEntries` — the neighbours the defenders reach first, i.e. the ways
a retake actually comes in), the **mean share of each entry's roadmap standing points that have a
direct line of sight onto the planted spike**:

```
retakeOpenness(spike) = mean over retake entries r of  |{ n in nodes(r) : sees(n, spike) }| / |nodes(r)|
```

It is 0 for a tight doorway where only the corner sees the plant, ~1 for a wide front that looks onto
the spike from everywhere. It is read straight from the roadmap and the map's sight table (the same
`nav` visibility used everywhere else), **measured once per plant zone and cached for the round**
(O(nodes), no per-tick cost — low-spec principle). Nothing is keyed to a map name; the number falls
out of the map's own sightlines. Measured values (in-sim, real plants):

| site | retakeOpenness | reading |
|---|---|---|
| Ascent a-site | ~0.29 | a tight site; the retaker shows on a narrow front |
| Ascent b-site | ~0.00 | a covered plant; no retake-entry node sees the spike |
| Split a-site | ~0.54 | a wide, open main |
| Split b-site | ~0.00 | a covered plant |
| Lotus a/b/c | ~0.06–0.22 | tight mouths onto the spike |

### 1.2 The floor as a function of openness (`mapAwareRetakeFloor`)

```
floor(open) = clamp( PREAIM_PEEK_FLOOR_POST + GAIN·(REF − open),  FLOOR_MIN, FLOOR_MAX )
```

Linear in openness about a **neutral mouth-openness** `REF`, where the floor equals the global 0.55,
clamped to a physical band. Tighter than the reference → a **lower** floor → the guard pays less of
the peek → the naked retake is **weaker** (Ascent's covered sites, which the global constant
over-rewards). Opener → a **higher** floor → the guard pays the advantage → the retake digs the spike
out **more** (what open-map retakes do with the utility this abilities-off model cannot throw — §8.3
point 2). Monotonically increasing in openness; same function on every map. `REF / GAIN / band` are
model parameters (like `PREAIM_PEEK_FLOOR` itself), **not** a per-map table and **not** fitted to a
per-map result:

- `REF = <TBD>` — the neutral mouth-openness at which the floor is the unchanged global 0.55.
- `GAIN = <TBD>`, band `[FLOOR_MIN, FLOOR_MAX] = [<TBD>, <TBD>]` — a guard on a covered plant the
  retake cannot see negates most of the peek (a low floor) but never all of it (the shoulder clears
  first → FLOOR_MIN); a guard on a wide-open front pays the advantage like a pre-plant holder (~0.8)
  but no more (FLOOR_MAX).

Gaze-gated (it scales a gaze-only floor), so the default game is byte-identical; requires
`plantTactics` for the plant-spot-aware duel. The whole change lives in the post-plant guard duel.

## 2. Gate (real rosters, 160 matches/range; `--gaze --plant-tactics [--map-aware-retake]`)

<TBD — Ascent core-8 both ranges (incl. defuse ≤ 0.200), big-map own-geometry detonation, attack, ms/round>

## 3. What it does and does not fix (honest reading)

<TBD after measurement — expected: Ascent over-defuse is a genuine retake-openness problem and is
corrected; the big-map detonation is only partly retake-execution (the open main sites strengthen) and
partly upstream pre-plant man-count/rotation (thin 3-site defence on Lotus, the long B rotation on
Split), confirming maps-own-geometry §8.3/§8.4. Report which maps moved and which did not.>

## 4. Files
- `round-simulator/src/simulator.ts`: `retakeOpennessFor` (+ cache), `mapAwareRetakeFloor` (exported),
  `peekPenaltyMs` uses it under `cfg.mapAwareRetake`; `SimConfig.mapAwareRetake`.
- `match-runner/src/match.ts`: `MatchConfig.mapAwareRetake` threaded to the sim config.
- `tools/data-validator/scripts/sim-batch.mts`: `--map-aware-retake`.
- Tests: `round-simulator/test/map-aware-retake.test.ts` (floor monotonicity/band),
  `match-runner/test/map-aware-retake.test.ts` (default byte-identical, effect under the bundle).
