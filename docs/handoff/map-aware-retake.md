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

- `REF = 0.33` — the neutral mouth-openness. `GAIN = 1.0`.
- Band `[FLOOR_MIN, FLOOR_MAX] = [0.55, 0.82]`. **`FLOOR_MIN = PREAIM_PEEK_FLOOR_POST`** — the *ship*
  form is **strengthen-open-only** (§3): the floor only rises above the global 0.55, and only on sites
  opener than REF, so covered plants (openness ≤ REF, i.e. every Ascent plant) are byte-identical. A
  guard on a wide-open front pays the advantage like a pre-plant holder (~0.8) but no more (FLOOR_MAX).

Gaze-gated (it scales a gaze-only floor), so the default game is byte-identical; requires
`plantTactics` for the plant-spot-aware duel.

### 1.3 Second application — the save↔retake decision (`retakeViable`)

The guard-duel floor (§1.2) turned out to be **too weak on its own** (see §3), so the measured openness
is also read by the defence's **save↔retake decision** in `team-engine/policy.ts` — the more direct
"retake execution" knob. `retakeViable` plays the retake only when its Lanchester win chance
`D²/(D²+κ·A²) ≥ retakeMinWinChance`; the holder edge κ (`postPlantHolderEdge`, 1 globally) now scales
with the same `retakeOpenness`: `κ_eff = κ·(1 + GAIN_κ·(REF − open))`, clamped (`REF = 0.33`,
`GAIN_κ = 1.4`, clamp `[0.7, 1.0]`). **Strengthen-open-only (ship form, §3): the clamp max is 1, so a
covered plant keeps the base edge (byte-identical) and only an open site lowers κ → more of those
retakes are played.** Cached per plant zone, gated behind the flag and `pointSight` (plantTactics).

## 2. Gate (real rosters; Ascent 160 matches/range `--gaze --plant-tactics`, big maps own geometry 100/map)

Baseline = the `gaze`+`plantTactics` bundle (flag off, = plant-gaze.md §V-c). "flag" = `--map-aware-retake`
in its full (two-sided) form. Ascent bands: elim ≥~0.674, det ≤~0.13, **defuse ≤0.200**, attack
0.475–0.555, opening ≤~0.49, pistol/full-vs-full economy.

| Ascent | range | judged8 | defuse | deton | elim | attack | opening | pistol | full/full | pp-atk-win |
|---|---|---|---|---|---|---|---|---|---|---|
| baseline | 1–160 | 6/8 | **0.214**✗ | 0.084 | 0.686 | 0.506 | 0.497✗ | 0.534 | 0.470 | 0.662 |
| **flag** | 1–160 | 6/8 | **0.214**✗ | 0.083 | 0.688 | 0.509 | 0.503✗ | 0.534 | 0.474 | 0.663 |
| baseline | 161–320 | 6/8 | **0.217**✗ | 0.074 | 0.689 | 0.495 | 0.497✗ | 0.475 | 0.492 | 0.650 |
| **flag** | 161–320 | 6/8 | **0.216**✗ | 0.071 | 0.695 | 0.495 | 0.498✗ | 0.475 | 0.496 | 0.652 |

| big map (own, 100) | arm | detonation | defuse | elim | attack | pp-atk-win |
|---|---|---|---|---|---|---|
| Split | baseline | **0.186** | 0.296 | 0.503 | 0.496 | 0.605 |
| Split | flag (two-sided) | **0.225** ✗ worse | 0.281 | 0.479 | 0.500 | 0.618 |
| **Split** | **flag (open-only, shipped)** | **0.174** ✅ better | 0.299 | 0.510 | 0.489 | 0.598 |
| Lotus | baseline | **0.217** | 0.324 | 0.445 | 0.533 | 0.600 |
| Lotus | flag (two-sided) | 0.216 (≈flat) | 0.317 | 0.453 | 0.540 | 0.610 |
| Lotus | flag (open-only, shipped) | 0.217 (no-op — all tight sites) | — | — | — | — |

The **shipped (open-only)** form strengthens only the open-site retakes: **Split detonation 0.186 → 0.174**
(toward the ≤0.15 target), Ascent byte-identical (its sites are all covered, openness < REF — verified by
the match-runner test), Lotus a no-op (all three sites are tight, openness < REF, so they clamp to base).
It never worsens a map; it does not reach the big-map ≤0.15 target or the Ascent gate (§3).

Performance: `round-simulator/test/perf.test.ts` **28.8 ms/round** (default path; the perf test drives
`ScriptedPolicy`, which the flag does not touch, so it is unchanged vs main's ~25–28, container variance).
The flag's own cost is one O(retake-entries) openness precompute per plant zone, cached for the round — no
per-tick cost.

## 3. What it does and does not fix (the honest result — 8/8 NOT reached)

**The map-aware retake lever does not close the Ascent gate, and the two-sided form makes the big maps
worse. 8/8 is not reached.** The investigation is conclusive about *why*, and the reasons are not a bug
in this lever but the structure plant-gaze.md §V-c and maps-own-geometry.md §8.3 already pointed at:

1. **Ascent's over-defuse is the defence WINNING even-man retakes, not over-committing or losing a guard
   duel — so no retake-execution knob at a principled setting moves it.** Defuse is pinned at 0.214/0.216
   with the flag (= baseline 0.214/0.217); `post_plant_attack_win` 0.663/0.652 (= baseline 0.662/0.650).
   - The *guard-duel floor* (§1.2) is too weak: it scales the peeker's-advantage penalty
     (`peekerAdvantageMs = 180`), so even driving the guard's floor to its minimum shaves only ~80 ms off
     the guard's reaction — not enough to flip the 2v2 / 2v3 retakes that produce most defuses.
   - The *save↔retake κ* (§1.3) can only flip the retakes that are *already marginal* (1v2 and worse): to
     make the defence SAVE a 2v3 (`D²/(D²+κ·9) < 0.15`) needs κ ≳ 2.5 — a covered-plant holder edge 2.5×
     the base, which is both physically extreme and would bury the big maps (below). At a defensible κ
     (≤1.6) the 2v2 / 2v3 retakes the defence correctly takes, and wins ~half of by Lanchester, are
     untouched. The over-defuse (0.33 defuse/plant vs VCT 0.266) is those correct wins — a **duel-model /
     Lanchester** property, not a retake-execution decision. This is exactly §V-c's "the guards win the
     duels they can; the rest are legitimate retakes."

2. **The big-map detonation is pre-plant and save-round, not retake execution — so a retake lever cannot
   lower it, and the covered-site half of this lever RAISES it.** Split's detonation goes 0.186 → 0.225
   with the two-sided flag: Split's dominant plant is its covered B site (openness ≈ 0, ~60% of plants),
   and weakening a covered retake (higher κ → save; lower floor → stronger guard) turns save rounds into
   detonations. Lotus is flat (0.217 → 0.216) because its detonation is driven by a **plant rate of 0.81**
   (five defenders over three sites) — the attack reaches a plant far too often; of those, the covered
   retakes were never going to dig the spike out. Both confirm maps-own-geometry §8.3: the big-map
   over-shoot is pre-plant defence strength + save-round structure, which `saverHunt` (§6 there) and
   per-map `defenderStarts` address, not post-plant retake execution.

3. **The anti-correlation is the crux of §8.5, now proven.** The *only* thing that lowers Ascent's defuse
   is weakening the retake, and it only bites on covered plants; weakening covered-plant retakes is
   *exactly* what raises the big maps' detonation. Ascent is mostly covered plants whose retakes
   over-succeed; the big maps are mostly covered plants whose retakes already under-succeed (or never
   happen). The same geometric regime (a covered plant) needs **opposite** corrections on the two map
   sets, so no single monotone function of openness — or of any retake-execution quantity — satisfies
   both. maps-own-geometry §8.5's option (A) "map-aware retake execution, weaker on Ascent, stronger on
   open maps" does not exist as a lever, because the maps are not split "Ascent vs open" by retake
   geometry — both are covered-plant-dominated, and their retake problems point opposite ways.

4. **Opening duel (the other Ascent miss) is pre-plant and out of this scope.** Opening is 0.497–0.503
   (band ≤~0.49) with or without the flag — the first kill of the round is a pre-plant duel the PREAIM
   floor (`plant-gaze.md` §V-b/§V-c, V's scope) owns; a post-plant retake lever only ripples it.

### What is kept, and in which form
The flag ships **default OFF** in its **strengthen-open-only** form (covered plants left byte-identical —
`κ_eff ≤ 1`, floor `≥ PREAIM_PEEK_FLOOR_POST` — so only genuinely open sites get a stronger retake). In
that form it **never worsens a map and improves the open-site case**: Split detonation **0.186 → 0.174**
(its open A main; its covered B site, and all of Ascent and Lotus, are byte-identical). It is a small,
principled realism gain on open-site retakes, and it leaves the headline misses — Ascent defuse (even-man
Lanchester wins) and opening (pre-plant), and the big-map detonation (pre-plant / plant-rate) — to the
levers that actually own them (the retake duel/Lanchester model; `plant-gaze.md` §V PREAIM floor;
`maps-own-geometry.md` §6 `saverHunt` and per-map `defenderStarts`). The two-sided form that also weakened
covered retakes is documented above as the measured dead end for `maps-own-geometry.md` §8.5 option (A).

## 3b. The retake-duel / Lanchester side — investigated (the over-defuse is guard GAZE, not duel math)

§3(1) named "the retake duel / Lanchester model" as the owner of Ascent's over-defuse. Investigated
directly; the result sharpens the diagnosis and reassigns the lever.

1. **There is no Lanchester in the retake duel.** `combat-engine/engine.ts resolveDuel` is a first-shot
   shot-clock: whoever's `seesEnemyAtMs + perception + aim + reaction` is earliest shoots first, with a
   per-shot hit chance (no square-law, no N-count term in the 1v1). Lanchester (`D²/(D²+κA²)`) appears
   **only** in the save↔retake *decision* (`policy.ts retakeViable`), which §1.3 already moved — it needs
   κ ≳ 2.5 to give up a 2v3, which is extreme and buries the big maps, so there is no lever there.

2. **The retaker's over-win is the GUARD being off-angle, not the duel over-crediting the retaker.**
   Post-plant duel breakdown (`tools/data-validator/scripts/postplant-duels.mts`, gaze+plantTactics,
   Ascent), attack(=guard) win by lane with the guard's crosshair offset:

   | lane (guard zone ← retaker zone) | n | guard win | guard offset |
   |---|---|---|---|
   | a-site ← a-site (on the spike) | 44 | **0.84** | 11° |
   | b-site ← defender-spawn | 253 | 0.60 | 24° |
   | a-tree ← a-garden | 90 | 0.61 | 42° |
   | **a-site ← a-garden** | **172** | **0.38** | **49°** |
   | **b-site ← b-site** | **140** | **0.25** | **90°** |
   | mid-market lanes | 15 | 0.20 | 75° |

   When the guard's crosshair is on the lane (11–24°) it wins 0.60–0.84; when it is 49–90° off it wins
   0.25–0.38. The defuses come from the **off-angle lanes** — the guard is watching the wrong way in. The
   duel math is fine; its *input* (guard aim) is wrong on specific lanes.

3. **Why the §1.2 floor could not bite.** The floor scales the peeker-advantage penalty by the guard's
   crosshair offset `t = offset/halfFOV`; at 49–90° `t ≈ 1`, so the guard already pays almost the full
   penalty and the floor (which only lowers the *floor* of that penalty) is irrelevant. The floor helps
   only the already-on-angle guards (which already win). That is the mechanical reason the duel-side knob
   moved nothing (§3-1).

4. **So the real owner is the post-plant guard GAZE / crossfire coverage** (`simulator.ts crossfireArcFor`
   / `guardPostFor`, plant-gaze.md §V), not the duel or Lanchester. The headroom is real (the 0.25–0.38
   lanes vs 0.84 on-angle), and it is **geometric**: the guard is off-angle because a site has **more
   retake lanes than the ~2–3 guards alive post-plant can pre-aim** (Ascent a-site: a-garden + a-main +
   a-tree + the spike anchor), so one lane is always uncovered and its retaker catches a guard 49–90° off.
   This is exactly the crossfire-arc lever §V built and reported bottoming out — one guard cannot hold two
   spread lanes, and splitting dilutes (maps-own-geometry §8.1). Lowering Ascent defuse needs the guards
   **on more of the lanes**, which the available guard count structurally cannot do on a multi-entry site.

5. **Map-aware implication (the honest §8.5(A) restatement).** The quantity that predicts the over-defuse
   is **retake-lanes-vs-guards coverage**, a geometric property. The promising (unbuilt) lever is a
   **map-aware post-plant guard assignment** — cover the widest-angle gap first, hold deeper where lanes
   outnumber guards — under V's crossfire-arc scope, distinct from this session's retake-strength flag
   (why it is logged here, not built under `mapAwareRetake`). **Open question before building it:** whether
   it is anti-correlated with the big maps like the strength knobs were. The *a priori* reason to hope it
   is not — big-map detonation is substantially save-rounds and a high plant rate, where the defence does
   not contest — is **only partly true**: Split still defuses 0.395/plant, i.e. it contests and wins a lot,
   so better guards there would also convert some of those retaker wins into eliminations. Whether that
   lowers or raises Split's *detonation* (a killed retaker with teammates saved can still detonate) is not
   settled by this investigation and must be measured, not assumed, before the guard-assignment lever is
   built. That measurement (contested-loss vs save split of each map's detonations) is the next step.

## 4. Files
- `round-simulator/src/simulator.ts`: `retakeOpennessFor` (+ cache), `mapAwareRetakeFloor` (exported),
  `peekPenaltyMs` uses it under `cfg.mapAwareRetake`; `SimConfig.mapAwareRetake`.
- `team-engine/src/policy.ts`: `retakeOpenness` (+ cache), `retakeHolderEdgeScale`, `retakeViable` uses
  it under `options.mapAwareRetake`.
- `match-runner/src/{match.ts,setup.ts}`: `MatchConfig.mapAwareRetake` threaded to the sim config and the
  policies (`makeSimPolicies` / `WrappedTeamPolicy`).
- `tools/data-validator/scripts/sim-batch.mts`: `--map-aware-retake`.
- Tests: `round-simulator/test/map-aware-retake.test.ts` (floor monotonicity/band),
  `match-runner/test/map-aware-retake.test.ts` (default byte-identical, effect under the bundle).
