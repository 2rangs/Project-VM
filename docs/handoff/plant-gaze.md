# Handoff — plant tactics & gaze

> **Latest: session V (2026-12-01) — post-plant guard CROSSFIRE ARC.** Read §V first; the session-C
> write-up (2026-11-25) below is kept as history. Flags still **OFF** (not 8/8), but the post-plant
> blockers (§C-3) are now resolved — the remaining gate failure is the *pre-plant* opening duel.

---

## §V. Post-plant guard crossfire arc (session V, 2026-12-01)

Branch `claude/pv6-guard-crossfire` (from main). Scope: the post-plant guard's **position and gaze**
only (`guardPostFor` + `faceStationary` in `round-simulator/src/simulator.ts`). Q owns the attack's
saver-hunt (`policy.ts postPlantDecision`); U owns pre-plant defensive placement. Engine change is
behind `plantTactics` (+`gaze`) — the default game is byte-identical to main.

### What changed and why
The known "post-plant guard 38° off" problem (§C-3) is **not an angle-size problem — it is that the
guard was modelled as a single idealised POST**. open-aim's retake drills
(`datasets/external/open-aim`, retaker role) show the guards a retaker faces spread **~50–130°
(circular; median ~84°)** across the site's hold zones — a crossfire. The single-post rule put every
guard on the fastest entry, left the way the retaker actually came in (its least-exposed entry)
unwatched, and — crucially — **no guard watched the spike**, so a retaker that reached the site for
the defuse caught the entry-watchers 100°+ off (measured: `retaker on-site` guard offset 111°, attack
win 0.14).

New model (`crossfireArcFor`, precomputed once per round and cached — no per-tick O(n²); the spike is
fixed once down):
- **Lanes = the site's retake ways** (`SitePlantSpots.retakeEntries`), each weighted `reach + threat`
  (reach = t_min/t_via; the retaker funnels through the near/fast ways on Ascent — see below).
- Each lane's hold post **pre-aims the SWING POINT** — the node of the way in nearest the spike it can
  see, where a retaker shows itself clearing the corner onto the site (not a generic fastest-route
  point; "aim deeper" and "far-end" both measured worse).
- Guards **fan out across distinct lanes** (fewest-guards-first, ties to the heavier weight) so a few
  guards hold spread angles a single swing cannot clear.
- **One guard ANCHORS the spike** (watches the defuse point) as the second post — closes the middle so
  the on-site defuser is still in a guard's cone.

### Measured (Ascent, real rosters, 160 matches/range; `--gaze --plant-tactics`)
| metric | main default (both) | gaze+pt baseline s1 / s161 | **crossfire (this) s1 / s161** | band |
|---|---|---|---|---|
| judged 8 | **8/8** | 5/8 / 5/8 | 5/8 / 5/8 | — |
| elimination | 0.704 ✅ | 0.648✗ / 0.648✗ | **0.665✗ / 0.675✅** | ~0.69 |
| detonation | 0.087 | 0.102 / 0.101 | 0.088 / 0.090 | ✅ |
| defuse | 0.192 | 0.240✗ / 0.240✗ | **0.233✗ / 0.225✗** (borderline) | ≤~0.232 |
| attack win | 0.515 | 0.536 / 0.522 | 0.549 / **0.558✗** | ~0.47–0.55 |
| opening | 0.450 | 0.524✗ / 0.515✗ | 0.542✗ / 0.543✗ | ≤~0.49 |
| pistol | 0.488 | 0.500 / 0.466 | 0.538 / 0.494 | ✅ |
| full-full | 0.486 | 0.520 / 0.543 | 0.541 / 0.537 | ✅ |

Report-only, toward the VCT reference (plant 0.601, pp-atk-win **0.738**, deto/plant 0.140):
| | gaze+pt baseline s1 / s161 | **crossfire s1 / s161** |
|---|---|---|
| post_plant_attack_win | 0.643 / 0.635 | **0.658 / 0.666** |
| post_plant_detonation | 0.151 / 0.153 | **0.130 / 0.134** |

### Reading of the result
The crossfire arc **does what it set out to**: it strengthens the post-plant hold *realistically* —
post-plant attack win and detonation/plant both move toward VCT, elimination rises (s161 now passes)
and defuse falls to the edge of its band. The two §C-3 blockers it owned (elimination, defuse) are
essentially closed. But the combo still does **not** pass the full 8-metric gate, for two reasons that
are **outside the post-plant guard's reach**:
1. **opening duel (pre-plant), ~0.54** is the hard, consistent blocker on both ranges. It is the
   *first kill of the round* (`attacker_opening_duel`), a **pre-plant** duel; gaze alone already lifts
   it 0.45→0.52 (before any post-plant change). The post-plant arc cannot move it except by match-flow
   ripple (it nudged it +0.018). The lever is §C-3(c): belief-staleness dispersion on the **pre-plant
   holder** (still gaze = this scope, but a *separate* change; the earlier session deferred it, and its
   direction needs an empirical check — the pre-plant mutual duel already sits at atk-win 0.507 with
   the holder 3° / attacker 15°, so the fix is not a simple "widen the holder").
2. **attack-win / elimination coupling.** A stronger post-plant hold raises overall attack win
   (s161 0.558, just over band). Lowering the pre-plant opening (point 1) would pull attack back down
   — the two are complementary, both gaze, and want recalibrating together (as §C-2 foresaw).

Also capping how close pp-atk-win can get to 0.738: **plant_rate 0.67–0.68 vs VCT 0.601** — the sim
plants too often (marginal plants that get retaken), which is plant-spot logic (Q / plantTactics plant
spot), not the guard.

### Decision & next step
- **`plantTactics` + `gaze` stay OFF** — not 8/8. Default path unchanged (8/8 both ranges, verified).
- The crossfire arc is kept as the `plantTactics` post-plant model (it strictly improves the
  post-plant realism metrics and resolves the §C-3 post-plant blockers). Orchestrator decides merge.
- **One next step:** the pre-plant holder gaze (opening) + the attack/elim rebalance, as a pair. Start
  by measuring the opening-duel direction empirically (a small dispersion toggle) before committing —
  the handoff's stated direction (§C-3c) conflicts with the pre-plant duel-offset diagnostic.

### Perf
`round-simulator/test/perf.test.ts`: **25.4 ms/round** (1,000 synthetic rounds). The perf test runs
the default path (no `plantTactics`), which my change does not touch, so it is unchanged vs main
(main's recorded figure is ~25–28 ms/round, machine-dependent). The arc itself is built once per round
and cached, so its per-tick cost is O(guards), not O(n²).

### Tests
`round-simulator` 166 pass (1 skip); `match-runner` plant-preference 5/5 (incl. "without plantTactics
the default game is unchanged"). Typecheck clean.

---

## §V-b. Opening duel: crosshair placement negates the peeker's advantage (session V, 2026-12-01)

Branch `claude/pv6-preplant-gaze` (from main @0726bae — crossfire arc + U's forwardHolds merged).
Follow-up assigned by the orchestrator: **opening duel (first kill ~0.54 → band) + attack/elim
rebalance**. Flags still **OFF** (not 8/8). The headline is a real finding; the rest is a coupled
recalibration the orchestrator should route.

### What the opening blocker actually is (measured, not assumed)
§C-3(c) guessed "disperse the pre-plant holder (its 2–6° aim is too perfect)". **The data says the
opposite.** Pre-plant duel breakdown (gaze+plantTactics): the attacker SWING already beats a holder
whose crosshair is at **2°** (atkWin 0.561) — the holder is near-perfectly pre-aimed and *still
loses*. Dispersing it would only raise attack opening. The real cause is in the duel model
(`toCombatant`): a stationary holder facing a moving peeker pays the **full `peekerAdvantageMs`
regardless of its crosshair placement**. In real VALORANT, crosshair placement is exactly what
negates the peeker's advantage — a holder already aimed on the angle clicks as the shoulder clears.

### The fix (committed, gaze-gated → default byte-identical)
`toCombatant`: when gaze is on, scale the peeker's-advantage penalty a stationary holder pays by its
**crosshair placement** — `peekerAdvantageMs · (FLOOR + (1−FLOOR)·min(1, offset/halfFOV))`. A holder
dead on the peeker's line pays `PREAIM_PEEK_FLOOR` of it; one looking a field-of-view away pays it in
full. `PREAIM_PEEK_FLOOR = 0.8`. This is a **core combat-duel change** (all gaze holder-vs-peeker
duels, both sides, pre- and post-plant), gaze-gated so the default game is unchanged — **broader than
"pre-plant holder gaze"; needs the orchestrator's scope sign-off.**

### Measured (gaze+plantTactics, Ascent, 160/range)
| FLOOR | opening (band ≤0.477) | attack (0.475–0.555) | elim (≥0.674) | defuse (≤0.200) | plant_rate (VCT 0.60) |
|---|---|---|---|---|---|
| 1.0 (= no change) | 0.542 / 0.515 ✗ | 0.549 / 0.558 | 0.665 / 0.675 | 0.233 / 0.225 | 0.671 |
| 0.8 (committed) | **0.483 / 0.490** (edge) | **0.479 / 0.486** ✅ | 0.677 / 0.673 (edge) | 0.230 / 0.226 ✗ | **0.628** |
| 0.7 | 0.459 / 0.465 ✅ | 0.449 / 0.453 ✗ | 0.676 / 0.677 ✅ | 0.229 / 0.230 ✗ | 0.611 |

The fix **works**: it pulls opening from 0.54 down to the band edge and **lowers plant_rate toward VCT**
(fewer plants because defenders win the pre-plant duel more). Default path: 8/8, unchanged (verified).

### Why it is not 8/8 — the coupling (this is the §C-2 "recalibrate together", now quantified)
1. **opening ↔ attack are the same knob.** Both are driven by pre-plant defender strength, so FLOOR
   moves them together: opening wants FLOOR ≤ ~0.76, attack-win wants FLOOR ≥ ~0.78 — the pass windows
   barely miss. There is no single FLOOR where both sit comfortably inside; 0.8 puts attack in and
   opening on the edge, 0.7 the reverse.
2. **defuse ~0.23 (needs ≤0.20) is the dominant, separate blocker** and does **not** move with FLOOR.
   It is `plant_rate × defuse/plant`: plant_rate 0.63 (VCT 0.60, **Q's plant-spot scope**) × defuse/plant
   ~0.37 (VCT 0.27 — post-plant guard wins too few, `post_plant_attack_win` 0.63 vs VCT 0.738). The
   crossfire arc lifted pp-atk-win to ~0.66 on its own, but the crosshair fix's lower plant_rate changes
   the retake mix and it settles back ~0.63. Closing defuse needs the **post-plant guard** stronger
   *and* the **plant_rate** down — i.e. a joint pass across V (guard) + Q (plant spot).

### Recommendation
- The crosshair-placement fix is correct and valuable (resolves opening, improves plant_rate) but is a
  core combat change and, alone, trades opening for attack and leaves defuse. **Decision: keep gaze +
  plantTactics OFF.** Orchestrator to (a) approve/scope the combat change, (b) run the coupled
  recalibration as one pass: FLOOR (opening/attack) with V's post-plant guard strength (defuse) and
  Q's plant_rate (defuse), since no one of them closes the gate alone.

### Tests / perf
`round-simulator` 166 pass (determinism incl.). Default path 8/8 (gaze-gated). Perf unchanged (default
path untouched; the extra term is one angle compare per duel under gaze).

---

## §V-c. Bundle recalibration on the mover-fix base — defuse is the floor (session V, 2026-12-01)

Branch `claude/pv6-preplant-gaze`, now on **main 0f6177e** (crossfire + Q's defuser-stuck mover fix
60e17b8 + utility-intel, merged). Orchestrator approved the core combat change (gaze-only) and handed V
the bundle recalibration (FLOOR + post-plant guard strength + plant_rate) to hit Ascent 160×2 8/8 with
**defuse ≤ 0.200**. **Result: 8/8 is not reachable with V's levers — defuse floors at ~0.21.** Proof
and best config below; the missing piece is Q's retake strength.

### Two floors now (both principled, both committed as literals)
The crosshair-placement penalty is split by phase: `PREAIM_PEEK_FLOOR = 0.8` pre-plant, and a lower
`PREAIM_PEEK_FLOOR_POST = 0.55` post-plant — a guard holding a known retake angle with the spike down
and full set-up time is on its crosshair more tightly than a pre-plant holder reacting to an unknown
execute, so it negates more of the peeker's advantage. (No per-metric constant fitting: two model
parameters, chosen by the sweep below.) Gaze-gated; default path byte-identical (verified 8/8).

### Sweep (gaze+plantTactics, Ascent, 160/range; s1 / s161). Bands: opening ≤0.477, attack 0.475–0.555, defuse ≤0.200, elim ≥0.674
| PRE / POST | opening | attack | elim | defuse | pistol / full-full | plant_rate | judged8 |
|---|---|---|---|---|---|---|---|
| 1.0 / 1.0 (no crosshair) | 0.552/0.544 ✗ | 0.564/0.557 ✗ | ✗/✗ | 0.224/0.227 ✗ | ✅ / ✗ | 0.64 | 3 / 4 |
| 0.8 / 0.8 | 0.495/0.489 ✗ | 0.496/0.485 ✅ | ✅ | 0.226/0.226 ✗ | ✅ / ✅ | 0.64 | 6 / 6 |
| **0.8 / 0.55 (committed)** | 0.497/0.497 ✗ | 0.506/0.495 ✅ | ✅ | **0.214/0.217** ✗ | ✅ / ✅ | 0.63 | **6 / 6** |
| 0.8 / 0.40 | 0.505/0.496 ✗ | 0.512/0.496 ✅ | ✅ | 0.212/0.215 ✗ | ✅ / ✅ | 0.64 | 6 / 6 |
| 0.72 / 0.50 | 0.475/0.472 ✅ | 0.477/0.470 | ✅ | 0.214/0.219 ✗ | ✅ / ✗ | 0.61 | 6 / 6 |
| 0.68 / 0.50 | 0.470/0.460 ✅ | 0.462/0.451 ✗ | ✅ | 0.218/0.219 ✗ | ✗ / ✗ | 0.60 | 5 / 4 |

### Why defuse can't reach ≤0.200 (the hard finding)
`defuse(round) = plant_rate × defuse/plant`. Both terms were pushed as far as V can:
- **defuse/plant floors at ~0.33** (post-plant guard strength, POST floor). Lowering POST 0.55→0.40
  barely moves it (0.338→0.332, `post_plant_attack_win` 0.66→0.67 vs VCT **0.738**). The guards win the
  duels they can; the rest are legitimate retakes. **The retake is simply too strong** (VCT defuse/plant
  0.266) — this is the retake-execution model, **Q's scope**, not the guard's crosshair.
- **plant_rate ↓ is self-cancelling.** Dropping it toward VCT 0.60 (via a lower PRE floor) makes the
  plants that still happen *forced* ones, harder to hold, so **defuse/plant rises** (0.33 → 0.36) and
  defuse(round) stays pinned ~0.21.
So across the whole sweep defuse never falls below ~0.212. **≤0.200 needs the retake weakened
(defuse/plant 0.33 → ~0.30), which is Q's retake model, not FLOOR / guard / plant_rate.**

### Second, independent conflict: opening ↔ economy
opening needs PRE ≤ ~0.74; the economy cells (pistol, full-vs-full) need PRE ≥ ~0.76 (defenders over-win
economy duels below that). The windows miss by ~0.02, so no PRE passes both on both ranges — 7/8 is out
of reach too, independently of defuse.

### Decision & recommendation
- **gaze + plantTactics stay OFF.** 8/8 unreachable with V's levers; best is a clean **6/6** both ranges
  at PRE 0.8 / POST 0.55 (fails only defuse ~0.215 and opening ~0.497, both within ~0.02). The crosshair
  fix is kept (it resolved opening from 0.54 to the edge and lifts post-plant guard wins); the two-floor
  split is the committed state.
- **Next, routed by the orchestrator:** (a) **Q weakens the retake** so defuse/plant drops 0.33→~0.30
  (the only lever that moves defuse past 0.21); then re-sweep PRE with V's floors. (b) opening↔economy
  needs a decoupling beyond a single PRE floor (e.g. the economy duel's defender edge is separate from
  the opening holder's) — a later pass.

### Tests / perf
`round-simulator` 169 pass (determinism incl.); default path 8/8 (gaze-gated, byte-identical). Perf: the
default path is untouched (my change runs only under gaze); the gaze path adds one angle compare + a
phase check per duel. (`perf.test.ts` default-path figure moved 25→42 ms/round on this tree, but that is
the 35th-merge main baseline, not this change — the default path executes none of this code.)

---

# Handoff — plant tactics & gaze (session C, 2026-11-25)

Branch `claude/pv2-plant-gaze`. Scope: `plantTactics` + `gaze` (round-simulator gaze/post-plant,
team-engine plant-spot-onward/post-plant/retake, related docs). Owns P0-3 (gaze recalibration) and
P1-5 (plantTactics gate). Decision this session: **both flags stay OFF** — neither passes the real-roster
gate on both seed ranges. Causes and the next concrete step are below. Engine source is unchanged
(only the two diagnostic scripts gained a `--plant-tactics` flag, see §4).

## 0. Gate method
Real rosters (46 teams), Ascent, `sim-batch --matches 160`, `PYTHON=` a venv with jsonschema
(system python3 has it here). The 8 judged metrics = round-outcome ×4 (elimination / detonation /
defuse / time-expired), attack win rate, opening duel, pistol-vs-pistol, full-vs-full. Default change
only when the 8 are **no worse than main** on **both** seeds 1–160 and 161–320 (HANDOFF §3).

## 1. Baselines on this tree (HEAD = main at session start)
| config | range | judged8 | attack | pistol | full-full | opening | elim | deto | defuse | timeout |
|---|---|---|---|---|---|---|---|---|---|---|
| **default** | 1–160 | **8/8** | 0.508 | 0.469 | 0.486 | 0.449 | 0.681 | 0.078 | 0.185 | 0.056 |
| **default** | 161–320 | 7/8 | 0.483 | 0.397✗ | 0.454 | 0.432 | 0.682 | 0.078 | 0.182 | 0.058 |

(pistol 0.397 @ 161–320 is a pre-existing main failure, HANDOFF §5 P0-1.)

## 2. P1-5 — plantTactics gate: FAILS, kept OFF
### Measured (unmodified `--plant-tactics`, 160 matches)
| range | judged8 | attack | pistol | full-full | elim | deto | defuse | plant_rate | deto/plant | defuse/plant |
|---|---|---|---|---|---|---|---|---|---|---|
| 1–160 | **7/8** | 0.495 | 0.463 | 0.465 | **0.644✗** | 0.117 | 0.195 | 0.639 | **0.184** | 0.305 |
| 161–320 | **4/8** | **0.463✗** | **0.378✗** | 0.478 | **0.658✗** | 0.100 | **0.205✗** | 0.616 | 0.162 | 0.332 |

vs default (both the same ~0.636 plant_rate): elimination drops below the realistic band and
detonation/defuse rise. VCT reference: plant 0.601, deto/plant 0.155, defuse/plant 0.295.

### Cause (localised with `duel-breakdown`, `postplant-duels`, per-advantage report rows)
Two independent overshoots, pulling the same metrics the wrong way:
1. **Post-plant hold is too strong (raises detonation → lowers elimination).** plant rate is
   unchanged, but **detonation/plant 0.123 → 0.184**. post_plant_by_advantage shows the win rates
   compress toward 0.5: a man-**down** attack holds to detonation far more (−1 adv 0.309 → 0.403),
   while even/up attacks convert less. The driver is the **guard-post positioning** (`guardPostFor`,
   simulator) — it puts the holder on an idealised angle (sees spike + retake lane, min exposure to
   other entries) so it out-holds the realistic band in the *gaze-off* duel model. It is **not** the
   P6 flank watcher (tested `off`/`surplus`: elim 0.640 either way) and **not** plant rate.
2. **pointSight retake is too strong for the defence (lowers attack, raises defuse).** The
   `approachAmong` exposure uses the fractional share of each zone that sees the spike, so retakers
   find lower-exposure entries than the binary rule → safer retakes. Isolation (ENGINE_TRUTH §12.5)
   already flagged this as the −0.03-attack lever; it hits 161–320 hardest (attack 0.463, defuse
   0.205).

### Recalibration attempted (measured, did not pass)
- Softening the pointSight exposure (blend toward a floor; floor ≥0.5 collapses to "fastest entry")
  recovers **defuse 0.195 → 0.181 and attack 0.486 → 0.512** on seeds 1–60 — toward VCT. Good
  direction, confirms the named lever.
- Reverting the post-plant hold to legacy + the softened retake (160 matches, seeds 1–160):
  elim 0.666, deto 0.113, defuse 0.181, attack 0.495, **pistol 0.447**, full-full 0.489 → still
  **6/8** (elimination 0.666 < 0.674 band; pistol regressed 0.463 → 0.447).

The levers trade off: softening the retake fixes 161–320's attack/defuse but **breaks pistol** on
1–160 (0.463 → 0.447); the guard-post hold still holds detonation above default (0.113 vs 0.078) so
elimination stays below the band. No single-knob config passes all 8 on both ranges. All four
experimental toggles were reverted; engine source is unchanged.

### Next step (one)
plantTactics and gaze are **coupled** and must be recalibrated **together**, not independently: the
guard-post advantage over-performs specifically in the legacy gaze-off duel model (which absorbs aim
time into `LEGACY_STOP_MS`). Recalibrate the post-plant guard duel with the **gaze model on** (explicit
aim time) so the holder's positional edge and the retaker's swing balance to the VCT detonation/defuse
bands, then re-gate both flags as a pair. Treat the pointSight-exposure floor and the guard-post
hold strength as the two knobs; the pistol cell @ 1–160 is the tightest constraint.

## 3. P0-3 — gaze recalibration (post-plant guard 38°): measured, still OFF
### Gaze gate (160 matches, this tree)
| config | range | judged8 | attack | elim | defuse | opening | pistol | full-full |
|---|---|---|---|---|---|---|---|---|
| `--gaze` | 1–160 | 3/8 | **0.337✗** | 0.533✗ | 0.373✗ | 0.468 | 0.312✗ | 0.349✗ |
| `--gaze --plant-tactics` | 1–160 | **5/8** | **0.514** ✅ | 0.637✗ | 0.223✗ | 0.521✗ | 0.466 | 0.506 |
| `--gaze --plant-tactics` | 161–320 | **5/8** | **0.514** ✅ | 0.628✗ | 0.229✗ | 0.518✗ | 0.494 | 0.516 |

**New this session:** gaze ON *alone* is catastrophic (attack 0.337 — the post-plant guard has no post
and is lost). But gaze **with plant-tactics** now reaches **attack 0.514 — inside the 0.47–0.55 target
the handoff set** (ENGINE_TRUTH §12.4 had 0.412 @ 60 matches; the plant-spot/retake changes since have
lifted it). So the "gaze attack too low" problem is **resolved on this tree**. The remaining gate
blockers moved to: **elimination 0.63** (the same post-plant-hold overshoot as §2), **defuse 0.22**
(the retaker's pre-aimed swing wins too much — the 38° guard below), and **opening 0.52** (the pre-plant
attack entry now over-wins). Both ranges behave the same, and gaze+plantTactics even repairs the
pre-existing 161–320 pistol cell (0.397 → 0.494). gaze stays OFF, but it is much closer than the docs say.


### Measured (`duel-breakdown --gaze --plant-tactics`, 12 matches)
Post-plant attacker (guard) duel win 0.457 (gaze-off ≈ 0.576). Aim offset: **guard 38°, retaker 26°**.
- `D-swing` (retaker pre-aims the guard): n=186, atkWin 0.403, **guard 42° / retaker 12°**.
- `first=defender` (retaker sees first): n=190, atkWin 0.216, **guard 104°** — the guard is watching
  the wrong lane entirely.
- `first=mutual`: guard 11° — when both see at once the guard is fine. The 38° average is dominated by
  the wrong-lane cases.
Pre-plant is the opposite error: holder (defender) offset 2–6°, attacker 13–19° (ENGINE_TRUTH §11.2).

### Cause
The stationary post-plant guard cannot predict where the retaker emerges: the guard covers the
travel-/threat-weighted entry and aims the first point of the *fastest* anchor→spike route it can see
(`guardPostFor.show`), but the retaker arrives via the *least-exposed* entry (`retakeApproach`,
pointSight) and swings onto it with a fresh read. The two selection rules are structurally opposed, so
the guard is systematically off. The retaker, moving, also gets the peeker's advantage; the guard,
stationary, pays the 180 ms holder delay the gaze model made explicit (§11.2). Two opposing pre/post
errors cannot be closed with one peek constant.

### Attempted & rejected
Aiming the guard at the *deepest* point of the retake lane it can see (nearest the spike) instead of
the lane mouth made it **worse** (post-plant offset 38° → 52°, atkWin 0.457 → 0.380): the retaker
fights from up-lane, not the deep corner. Reverted.

### Next step (one)
gaze+plantTactics already clears the attack-win target (0.514); the three failing metrics are the
tractable work. In priority order: (a) **elimination** — the shared post-plant-hold overshoot (§2),
fix once for both flags; (b) **defuse 0.223** — the retaker's pre-aimed swing beats the 38°-off guard,
so fixing the guard's post-plant aim (put it on the retake's **exposed** points / off-angles, MAP-1
`holdSpots`, not the lane mouth — the naive "aim deeper" tried here backfired) cuts the retaker's edge;
(c) **opening 0.521** — add belief-staleness dispersion to the *pre-plant* holder (its 2–6° offset is
unrealistically perfect, which over-helps the attacker's entry). Do (a)/(b) with gaze on and re-gate
gaze and plantTactics together. gaze stays OFF until the 8 metrics hold on both ranges.

## 4. Changes committed
- `tools/data-validator/scripts/{duel-breakdown,postplant-duels}.mts`: added `--plant-tactics` so the
  gaze diagnostics can run with guard posts active (they previously only took `--gaze`).
- No engine/source change. `plantTactics` and `gaze` remain default OFF.
