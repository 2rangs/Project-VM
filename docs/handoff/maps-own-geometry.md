# Handoff — map own-geometry & ult orbs (session D, branch `claude/pv2-maps`)

Written 2026-11-25. Covers HANDOFF P1-6 (map own-geometry) and P1-8 (ult orbs).
Not merged, not a PR. Gate reference and all runs are `sim-batch` with `PYTHON` = a venv with jsonschema.

## 0. Gate reference (Ascent, default geometry, seeds 1–160)

| Condition | core 8 | total | elim / det / defuse / time | attack | opening | pistol | full-v-full | signature |
|---|---|---|---|---|---|---|---|---|
| main HEAD (orbs on) | 8/8 | 13/15 | 0.681 / 0.078 / 0.185 / 0.056 | 0.508 | 0.449 | 0.469 | 0.486 | `38bf4c55…` |
| this branch (orbs off, new default) | 8/8 | 13/15 | 0.681 / 0.078 / 0.185 / 0.056 | 0.508 | 0.449 | 0.469 | 0.486 | `59f054d8…` |

The two total-set fails are the economy cells full/eco (0.905, n=25 small-sample, flagged don't-tune in VALIDATION_BASELINES §1) and eco/full (0.099) — pre-existing on main. The orb-flag change leaves every judged metric identical to three decimals; the signature differs only because orbPickup events are gone and a few buys shuffle (they wash out in aggregate). **Default gate holds.**

## 1. Ult orbs (P1-8) — done

- Orb positions wired for the seven maps that had none (abyss, breeze, fracture, icebox, lotus, pearl, sunset), from `docs/research/ULT_ORBS.md` §1. Each orb: the zone id (VALORANT wiki `Map:` marker + guide callouts) placed at that zone's roadmap anchor, `verified:false`, with a `source` URL and `confidence` (H/M/L). The four already-filled maps (ascent, bind, haven, split) are unchanged.
- Counts: 2 per map except **Fracture = 4** and **Lotus = 2** (the pre-8.0 B Main orb stays removed). Low-confidence rows: **Fracture SW** = B Main (wiki), alt B Tree recorded in the provenance; **Bind B** kept at B Long (main's value; wiki marker suggests B Garden). The wiki grid markers were left unconverted — the 0–1024 grid orientation does not reproduce Ascent's two known orbs through `coordinate-system.json`, so positions stay zone-level (anchor) like the existing four.
- **Engine path behind a flag, default OFF.** `MatchConfig.ultOrbs` (sim-batch `--ult-orbs`) gates orb pickup; default false. Guns are still picked up during the round either way. Rationale: a pickup credits one ultimate point, which feeds the buy evaluation (`ultHold`, `ready * ultValue`) even with abilities off, so it moves outcomes; held behind the flag until positions are confirmed. Ascent default gate unchanged (§0).
- Tests: `economy.test.ts` asserts default-off / opt-in and that guns still drop; `objects.test.ts` checks every orb is inside the roadmap bounds. Full match-runner (136), round-simulator (165), spatial-engine (442) suites pass.

## 2. Haven / Pearl nav-engine fixes (task item 3) — already on main

The "not validated" Haven B reachability and Pearl B Club zoneAnchors fixes (`b0ed5ed`, `11ec870` on `origin/claude/nav-engine`) are **already ancestors of main** — current `haven.authoring.json` / `pearl.authoring.json` carry the `zoneAnchors`, and main added the ult-orb blocks on top. nav-engine is strictly behind main for these files; nothing to port. They are validated here as part of the own-geometry runs (§3). Still outstanding from the nav-engine note: desktop data copies under `apps/desktop/src/data/sim/` were never refreshed for Haven/Pearl (only Ascent is drawn, so this does not affect the sim), and `docs/research/MAPS_DATA.md` was not updated for `zoneAnchors`.

## 3. Map own-geometry (P1-6)

### 3.1 Per-map measurement (sim-batch --geometry own, 60 matches, seeds 1..60)

Ascent is the default-geometry gate row (seeds 1..160); the rest are each map on its own geometry. `retake s` = time for the nearest defender **not** standing on a site to reach that site (worst site), from the derived `defenderStarts` — the clock a surviving off-site defender runs after the site's own defenders die. Targets (HANDOFF/§7.6 convention): attack 0.42–0.58, elimination ~0.60–0.75, detonation ≤ ~0.15.

| Map | attack | elim | **det** | defuse | time | opening | plant | postPlantAtk | retake s | mid/central def |
|---|---|---|---|---|---|---|---|---|---|---|
| **Ascent** (default geom) | 0.508 | 0.681 | **0.078** | 0.185 | 0.056 | 0.449 | 0.636 | 0.708 | 9.6 | mid-courtyard |
| Abyss | 0.653 | 0.575 | 0.253 | 0.137 | 0.034 | 0.508 | 0.691 | 0.801 | 10.3 | mid-top |
| Bind | 0.501 | 0.619 | 0.257 | 0.051 | 0.073 | 0.278 | 0.487 | **0.896** | 15.7 | none (no mid) |
| Breeze | 0.573 | 0.702 | 0.156 | 0.125 | 0.017 | 0.502 | 0.688 | 0.818 | 10.4 | mid-top |
| Fracture | 0.640 | 0.518 | **0.354** | 0.105 | 0.022 | 0.454 | 0.693 | 0.848 | 15.1 | none (no mid) |
| Haven | 0.670 | 0.451 | 0.318 | 0.207 | 0.024 | 0.467 | **0.852** | 0.757 | 10.1 | none (3-site) |
| Icebox | 0.501 | 0.501 | 0.239 | 0.240 | 0.020 | 0.512 | 0.700 | 0.657 | 10.2 | mid-pallet |
| Lotus | 0.671 | 0.463 | 0.309 | 0.198 | 0.030 | 0.419 | **0.853** | 0.768 | 10.6 | none (3-site) |
| Pearl | 0.525 | 0.582 | 0.200 | 0.186 | 0.032 | 0.384 | 0.674 | 0.724 | 18.9 | none (no mid) |
| Split | 0.669 | 0.480 | **0.396** | 0.104 | 0.020 | 0.411 | 0.735 | 0.858 | 15.2 | mid-top (A-biased) |
| Sunset | 0.456 | 0.603 | 0.199 | 0.097 | 0.100 | 0.345 | 0.517 | 0.812 | 12.0 | mid-courtyard |

### 3.2 Diagnosis

The HANDOFF P1-6 clue ("7 maps at 0.78–0.90 post-plant, nearest defender 57–81 m") predates the derived per-map tactics now on main; the current picture is both milder and more heterogeneous:

- **The one universal miss is detonation: 0.16–0.40 on every non-Ascent map vs Ascent's 0.078.** Too many planted rounds end in a detonation — the defense does not win the planted round back. Attack win rate itself is in band on six maps; the round-end *mix* is what is wrong (more detonations, fewer eliminations).
- **Retake distance is a real but partial driver.** The two maps with no mid zone *and* a long rotation — Bind (15.7 s → postPlant 0.896, defuse 0.051) and Fracture (15.1 s → 0.848) — have the highest post-plant attack win: a surviving defender is too far to retake, so it saves and the spike runs down. But it is not the whole story: Pearl has the longest rotation (18.9 s) yet a near-normal postPlant 0.724, and Breeze rotates only 10.4 s yet sits at 0.818. There is a **~0.80 post-plant floor across maps regardless of distance** (vs Ascent 0.708), which is the retake *execution* being tuned to Ascent's geometry and positions (duels resolved one at a time, retake step-out), **not** map data — that belongs to the Ascent-behaviour-logic session (C) and is flagged to the orchestrator.
- **A second, separate miss is plant rate on the three-site maps** — Haven 0.852, Lotus 0.853 (vs Ascent 0.636): the defense loses the pre-plant fight too often because five defenders cover three sites (2-2-1 with no mid rotator), so each site is thin. Their post-plant is only moderate (0.757 / 0.768); the detonations come from the sheer number of plants.
- Attack-sided maps (attack > 0.58): Abyss, Fracture, Haven, Lotus, Split.

### 3.3 Fix — central-rotator defender placement (map data: authored `defenderStarts`)

Within this session's scope (map data / per-map placement, not the Ascent behaviour logic), the tractable lever is the no-mid maps' retake distance. Bind and Fracture derive a 3-2 / 2-3 split across the two sites with **no central defender**, so the nearest off-site defender is 15–16 s away. I authored a `defenderStarts` override that moves one defender to the most central reachable zone (Bind → `b-teleporter`, the fast A↔B teleport link, ≤ 9 s to either site; Fracture → `b-link`, ≤ 9.8 s), i.e. a 2-2-1 with a rotator, mirroring what Ascent/Breeze/etc. get for free from a derived mid anchor. Pearl is left alone (no mid, but its post-plant is already normal). The three-site maps and the mid-but-biased maps (Split, Sunset) are **not** changed here — their miss is pre-plant plant-rate or retake logic, not a missing rotator.

| Map | change | before: postPlant / det / elim / attack | after: postPlant / det / elim / attack | kept? |
|---|---|---|---|---|
| Bind | +rotator `b-teleporter` | 0.896 / 0.257 / 0.619 / 0.501 | 0.845 / **0.174** / 0.711 / 0.419 | **yes** |
| Fracture | +rotator `b-link` | 0.848 / 0.354 / 0.518 / 0.640 | 0.865 / 0.371 / 0.480 / 0.625 | no (reverted) |

**Verdict.** The rotator works on **Bind**: detonation 0.257 → 0.174 (toward the ≤0.15 target), elimination 0.619 → 0.711 (into band), post-plant 0.896 → 0.845, and plant rate 0.487 → 0.389 — the central defender both contests entries and retakes faster. The cost is attack 0.501 → 0.419 (at the band edge; the `b-teleporter` choke makes the defense strong, opening-duel 0.278 → 0.160), so a milder central zone could rebalance if 0.419 is judged too low — but detonation, the headline miss, clearly improves, so the override is **kept**. On **Fracture** the same idea did nothing (detonation 0.354 → 0.371): Fracture's two attacker spawns make it a pincer-defense problem, not a retake-distance one, so the `b-link` rotator was **reverted**. Net: one validated map-data fix (Bind), and confirmation that the rest of the overshoot is not a placement problem.

## 4. `geometry: "own"` as default — recommendation

**Not yet.** Only Breeze was ever in range and even it detonates at 0.156 on this measurement; every other map misses detonation (0.20–0.40) and several miss attack-side balance. Own geometry should stay opt-in until the retake-execution logic is made map-aware (session C) and the three-site pre-plant defense is strengthened. Keeping it opt-in costs nothing — the shipped product draws and plays Ascent only. Decision is the orchestrator's at integration.

## 5. Remaining work

- **Retake execution is Ascent-tuned (LOGIC, session C / orchestrator):** a ~0.80 post-plant floor on every non-Ascent map regardless of retake distance. Needs the retake to be map-aware (simultaneous step-out / duel resolution, post-plant positions chosen by what sees the spike). This is the dominant lever and is out of this session's map-data scope.
- **Three-site pre-plant defense (Haven, Lotus):** plant rate ~0.85. Five defenders over three sites leaves each thin; a derived rotator for 3-site maps (or authored 2-1-1-1 with a rotator) is a placement idea worth testing, but 3-site retake logic is also Ascent-tuned.
- **Per-map robustness:** 60 matches on one roadmap is weak evidence (HANDOFF §7.6 caveat); re-measure at 160 before trusting a third decimal.
- **Haven/Pearl:** desktop data copies (`apps/desktop/src/data/sim/`) not refreshed and `MAPS_DATA.md` not updated for `zoneAnchors` (carried over from the nav-engine note; does not affect the sim).

## 6. Saver hunt — map gate & default (session Q, branch `claude/pv6-saver-hunt`, 2026-12-01)

Follows up §5 P0-4. The post-plant saver hunt (`MatchConfig.saverHunt`, built in the 32nd merge, `policy.ts applySaverHunt`) was flag-only with no per-map numbers. This section measures it, fixes it on principle, and sets the default.

### 6.1 Ascent gate (default geometry, real rosters, 160 matches/seed, saver hunt FORCED ON)

| Seeds | core 8 | total | elim | det | defuse | time | attack | opening | pistol | full/full |
|---|---|---|---|---|---|---|---|---|---|---|
| 1–160 | **8/8** | 14/15 | 0.689 | 0.098 | 0.195 | 0.019 | 0.510 | 0.451 | 0.478 | 0.483 |
| 161–320 | **8/8** | 14/15 | 0.697 | 0.085 | 0.199 | 0.019 | 0.507 | 0.448 | 0.475 | 0.491 |

Both halves hold the **core 8 at 8/8** (= main). The one total-set miss is the known `semi/eco` steal cell (1–160 0.976→0.986, 161–320 0.985 — already failing on main at 161–320); saver hunt converts some eco-defence saves into eliminations and nudges that already-over cell further, which is outside the 8-core gate. On Ascent the hunt is net marginally negative (det +~0.01), so it is not wanted here — see the default (§6.4).

### 6.2 Per-map on/off (own geometry, 100 matches/map ≈ 2.0–2.2k rounds, seeds 1..100)

Saver hunt in its final (calibrated, §6.3) form. "save-elim" = share of attack-won planted rounds ending in elimination rather than detonation (the dig-out rate; Ascent ≈ 0.6–0.9).

| Map | atk off→on | elim off→on | **det off→on** | defuse | timeout | save-elim off→on |
|---|---|---|---|---|---|---|
| Abyss | 0.644→0.659 | 0.590→0.713 | **0.243→0.128** | 0.129→0.128 | 0.037→0.031 | 0.55→0.77 |
| Bind | 0.436→0.431 | 0.698→0.710 | **0.184→0.160** | 0.060→0.061 | 0.059→0.068 | 0.47→0.53 |
| Breeze | 0.578→0.581 | 0.660→0.684 | **0.176→0.152** | 0.141→0.142 | 0.023 | 0.69→0.73 |
| Fracture | 0.596→0.593 | 0.580→0.615 | **0.294→0.260** | 0.103 | 0.023→0.022 | 0.40→0.47 |
| Haven | 0.661→0.649 | 0.479→0.584 | **0.322→0.203** | 0.177→0.187 | 0.022→0.026 | 0.49→0.67 |
| Icebox | 0.513→0.515 | 0.506→0.580 | **0.250→0.190** | 0.230→0.219 | 0.014→0.011 | 0.47→0.61 |
| Lotus | 0.605→0.613 | 0.463→0.503 | **0.271→0.239** | 0.248→0.241 | 0.018 | 0.53→0.59 |
| Pearl | 0.558→0.543 | 0.586→0.590 | **0.205→0.190** | 0.167→0.175 | 0.042→0.045 | 0.60→0.62 |
| Split | 0.674→0.660 | 0.495→0.570 | **0.383→0.301** | 0.097→0.101 | 0.025→0.029 | 0.40→0.52 |
| Sunset | 0.566→0.572 | 0.609→0.599 | **0.254→0.258** | 0.106→0.109 | 0.030→0.035 | 0.51→0.51 |

**Mean detonation 0.258 → 0.208 (−19%).** Detonation falls on 9/10 maps (Sunset flat, within noise); save-elim rises on 9/10; attack win rate moves within noise everywhere (max |Δ| 0.021, Pearl). So the hunt pulls the planted-round *mix* from detonation toward elimination without changing who wins — exactly its intent.

Community attack-side comparison (`datasets/community/vct_community_stats.json`, VCT Champions 2025): Abyss 0.579, Haven 0.577, Lotus 0.510, Bind 0.451 (def 0.549), Sunset 0.396 (def 0.604). The sim's own-geometry attack rate over-performs on most maps (Abyss +0.08, Haven +0.07, Lotus +0.10, Sunset +0.18; Bind matches at 0.431). **Saver hunt does not touch this** — attack over-performance is a pre-plant / map-balance problem (thin three-site defence, Ascent-tuned pre-plant), the same §5 levers, not a post-plant one.

### 6.3 Calibration — hunt where the saver actually hides (no constants)

First-pass `saverZonesFor` (32nd) sent the no-sighting fallback to zones that *overlook* the spike. But `postPlantSave`/`saveZone` (policy.ts) makes a saving defender **break line of sight with the spike** and hide in the nearest zone the plant *cannot* see, toward its own spawn — the opposite set. So on maps where the attack had lost sight of the last defender (long rotations, no mid), the hunters swept empty overlooks and the round detonated anyway (Pearl was flat, Sunset negative in the first pass). Two principled fixes, both O(zones) precompute cached per plant zone, nothing per-tick:

1. **`saverZonesFor` now mirrors `saveZone` exactly** — the reachable blind zones (no LOS to the plant) on the defenders' side, nearest the spike first. The hunt looks where the engine actually puts the saver.
2. **Only a free gun is reserved as a hunter** — a holder mid-ability or defusing keeps its command (the hunt leaves utility and the defuse alone), so a hunter slot is never spent on a player who then will not move (this was a real latent bug: at some seeds the chosen hunter happened to be casting an ability and nobody left the spike).

Effect of the calibration (first pass → final, detonation): Abyss 0.165→0.128, Bind 0.176→0.160, Breeze 0.166→0.152, Haven 0.253→0.203, Pearl 0.202→0.190, Split 0.321→0.301; Fracture 0.262→0.260, Lotus 0.232→0.239, Icebox 0.181→0.190, Sunset 0.259→0.258 (last four within noise). Mean over all ten improved vs the first pass. The trigger itself was already correct — it mirrors the defence give-up line (`lanchesterWinChance(defenders, attackers, holderEdge) < retakeMinWinChance`, the same formula `retakeViable` uses), so a 2v1 (where the lone defender would still retake) is deliberately not hunted.

### 6.4 Default — ON for own geometry, OFF on Ascent

`MatchConfig.saverHunt` unset now defaults **ON when the match runs on a non-Ascent own geometry and OFF on Ascent's default geometry** (`match.ts`: `config.saverHunt ?? (geometryOf(config) !== "ascent")`). Rationale:
- The §6.1 gate criterion is met (Ascent core 8/8 both halves; per-map detonation improves), so the feature is good enough to be on by default **where it helps**.
- A blanket global flip is wrong: on Ascent the hunt is unneeded and marginally negative (det +~0.01, the semi/eco cell pushed over). Coupling to geometry keeps the **Ascent reference byte-identical** (no signature/golden re-baseline on the reference map) while every own-geometry map — which is what the desktop app plays for non-Ascent (32nd) — gets it automatically.
- An explicit `saverHunt: true/false` (sim-batch `--saver-hunt` / `--no-saver-hunt`) still forces either way for measurement.

This leaves 8/10 own-geometry maps still above the ≤0.15 detonation band (Fracture 0.260, Split 0.301, Lotus 0.239, Haven 0.203, Sunset 0.258, …). That residual is the **retake-execution-is-Ascent-tuned** and **three-site pre-plant** levers of §5, which saver hunt is not meant to solve — it addresses only the save-round over-detonation, and it does so on every map.

### 6.5 Performance

`round-simulator/test/perf.test.ts`: **34.9 ms/round** on this container (1,000 rounds; well under the 60 s ceiling). This test drives `ScriptedPolicy`, not `TeamDecisionPolicy`, so saver hunt does not touch its path — the number is unchanged by this work (the small delta vs the 30th's ~32 ms is container variance). Saver hunt's own cost is bounded: per post-plant decision O(alive) plus one O(zones) blind-hide precompute per plant zone, cached for the round — no per-tick O(n²), per the low-spec principle.

### 6.6 Tests / validation

Root vitest 313 pass (4 todo); team-engine 181; round-simulator 166 (+1 skip); match-runner 136 — all green with the own-geometry default on. `saver-hunt.test.ts` updated so its fixture hide is a blind corner (no LOS to the spike), matching the mirrored model. Ascent gate forced-on 8/8 both halves (§6.1).

### 6.7 Remaining / ripple

- **Desktop goldens (session R):** flipping the own-geometry default changes every non-Ascent match's `runMatch` output, so any desktop engine golden that runs a non-Ascent map on own geometry will shift. Not re-baselined here (desktop is session R's scope).
- **Robustness:** 100 matches/map (~2.1k rounds) is firmer than §3's 60, but confirm the headline maps (Split, Fracture, Haven) at 160 before trusting a third decimal.
- **Bigger levers unchanged:** retake-execution map-awareness and three-site pre-plant defence (§5) remain the way to bring the residual 0.20–0.30 detonation and the attack over-performance into the VCT band.

## 7. Icebox — authored defender starts (map session, `claude/pv6-map-icebox`)

Derived start was `[a-site ×2, b-site ×2, mid-pallet]`; `mid-pallet` is 5.1 s from A but 10.2 s from B, so B-side retakes were far. Authored `datasets/spatial/icebox/icebox.tactics.json` `defenderStarts = [a-site, a-site, b-site, b-hall, b-hut]` (`b-hut` is the balanced rotator: 8.4 s to A / 7.3 s to B; `b-hall` is a B back anchor, 3.1 s to the site). Chosen from roadmap travel times, no constants fitted. 100 matches, own geometry, saver hunt on:

| arm | atk | elim | det | defuse | time | plant | postPlant |
|---|---|---|---|---|---|---|---|
| before, seeds 1–100 | 0.515 | 0.580 | 0.190 | 0.219 | 0.011 | 0.700 | 0.687 |
| after, seeds 1–100 | 0.475 | 0.588 | **0.138** | 0.268 | 0.005 | 0.707 | 0.620 |
| before, seeds 101–200 | 0.529 | 0.583 | 0.188 | 0.218 | 0.011 | 0.705 | 0.691 |
| after, seeds 101–200 | 0.481 | 0.587 | **0.138** | 0.267 | 0.008 | 0.710 | 0.624 |
| after, `--no-saver-hunt` | 0.484 | 0.504 | 0.227 | 0.262 | 0.006 | 0.709 | 0.630 |

Tried and rejected: `b-hut` alone (det 0.144, atk 0.453, opening 0.399), mid-boiler+b-hut (det 0.111, atk 0.410), pallet+hut (det 0.190), a-screen+hut (0.182), mid-boiler (0.194), hall+pallet (0.202). Map data only; Ascent unaffected.

## 8. Shared retake / pre-plant defence logic — investigation (session Q, branch `claude/pv6-retake-exec`, 2026-12-01)

Follow-up to §5/§6 and the 34th-merge map sessions (their per-map data sweeps are §7). The orchestrator assigned the shared logic levers — the defence save↔retake decision, map-aware retake execution, and `deriveSiteSpots` entry diversification — to one owner (session Q). All three were tried and measured; the result is **negative / marginal**, confirming §5's "retaker/save logic is not a lever" and the map sessions' convergent diagnosis that the big-map detonation over-shoot is structural, not a retake bug.

### 8.1 Entry diversification / auto-split retake — REJECTED (makes it worse)

Hypothesis: every retaker funnels through the one least-exposed entry (`retakeApproach`), so the holders pre-aim one angle; splitting the retake across the two safest entries would divide their attention. Implemented as a default **auto-split** in `retakeDecisionFor` (the `split` assignment that already existed behind `plantTactics`, made the default for ≥2 defenders & ≥2 entries).

Measured (own geometry, 100 matches/map), detonation **before → after**: Split 0.301 → **0.331**, Sunset 0.258 → **0.291**, Haven 0.203 → **0.229**, Lotus 0.239 → **0.271**. Every map **worse**. Cause: splitting dilutes the retake — by Lanchester's square law two guns together beat one holder far better than 1 + 1 split, so each thinned prong loses its duel and the site is retaken less often. **Concentration beats dilution; the funnel is not the problem.** Reverted. `deriveSiteSpots` entry diversification is rejected for the same reason (more entries ⇒ more dilution, not better retakes).

### 8.2 Pre-plant defence site-contest guard (aggroPush) — marginal, not kept

Hypothesis (from the Split session's diagnosis): the detonations are downstream of **uncontested plants** — on an `aggroPush` round the whole defence pushes to `sites[0]` (`action-generator` AGGRO_PUSH moves the team to one site), leaving the other plantable site able to be planted 5v5 uncontested, which no retake can win back. A parameter-free `commitDefenseGuard` kept one anchor on any plantable site the pushers could not rotate back to before the attack's own arrival (map-aware: rotation vs `attackTravelMs`).

Measured (own, 100 matches): Split detonation 0.301 → **0.280** (−0.021), Sunset attack 0.572 → 0.558 (good direction) but detonation flat 0.258 → 0.263; Abyss 0.128 → 0.126 and Haven 0.203 → 0.208 unchanged. **Ascent gate held core 8/8 both halves** (s1 15/15, s161 14/15 = the known semi/eco cell) — but the Ascent **attack win drifted up 0.510 → 0.521 / 0.530** (still in band): the guard also fires on Ascent and thins the push there for no benefit, eroding the reference margin. A single anchor cannot stop a 5-man execute in the sim (it dies and the plant proceeds), so the gain is small and comes with a reference-side nudge. Making it fire only on the big maps would need an exposure/margin **constant** (forbidden). **Not kept** (reverted) — the gain does not justify perturbing the Ascent reference.

### 8.3 Conclusion — the big-map detonation is structural

Three shared-logic levers (retake split, entry diversification, pre-plant guard) all give marginal-or-negative results. Combined with every map session's finding that `defenderStarts` / `aim` / `forward-holds` map data is exhausted (only **Icebox** moved into band, 0.190 → 0.138, via a roadmap-time `defenderStarts` override — a genuine per-map data win), the big-map detonation over-shoot is **not a single-lever bug**. Its two real drivers are both outside retake execution:

1. **Pre-plant attack over-performance.** These maps have the attack winning the pre-plant fight too much (Sunset 0.57 vs community 0.40, Split 0.66, Haven 0.65), so man-advantage plants are frequent and the few surviving defenders **correctly** save → detonation. Fixing this is pre-plant defence strength (the forward-holds / pre-plant-gaze work), not post-plant retake.
2. **Abilities-off ceiling.** Real big-map retakes rely on utility (smokes/flashes) to erase the holders' pre-aim; with abilities off the naked retake correctly fails on the bigger, more open maps. Ascent is short and covered enough that naked retakes work, which is why it is calibrated. So part of the over-shoot is a fundamental limit of abilities-off play.

**What does help, and is kept:** `saverHunt` (§6, converts some save-round detonations to eliminations on every map) and per-map `defenderStarts` where a map has the geometry for it (Icebox). **What is next:** defence **retake utility coordination** (abilities-on only; see `docs/research/ABILITY_USAGE.md`, `utility.ts` `stallWants`) — the one retake-execution lever that can move the big-map numbers, because it supplies the utility the naked retake lacks. Default (abilities-off) stays byte-identical.

### 8.4 CORRECTION — the dominant lever is a mover bug (Pearl), not structural

§8.3 called the over-shoot "structural". That was measured on a **buggy base**: the Pearl map session found a `round-simulator/mover.ts` `setGoal` bug where a defuser that stopped short of the spike's "at" node (claimed by the planter) stays put once the node frees — `setGoal` returns SUCCESS ("already standing there") and the defender sits outside `DEFUSE_REACH` for the rest of the round, so the spike detonates even with a defender alive and time on the clock. **~40% of detonations were this bug.** The fix (re-pick the freed at-node for that one stopped player, O(zone nodes), no new constant) passes the Ascent gate (Pearl: core 8/8 both halves, detonation 0.085 / 0.080).

Re-measured on the fix (own, 100 matches, detonation and attack — base = saver-hunt on → + mover fix):

| Map | det base → fix | attack base → fix | community attack |
|---|---|---|---|
| Abyss | 0.128 → **0.089** | 0.659 → 0.619 | 0.579 |
| Fracture | 0.260 → **0.173** | 0.593 → **0.497** | — |
| Haven | 0.203 → **0.151** | 0.649 → 0.600 | 0.577 |
| Sunset | 0.258 → **0.162** | 0.572 → **0.464** | 0.396 |
| Lotus | 0.239 → **0.220** | 0.613 → 0.592 | 0.510 |
| Split | 0.301 → **0.250** | 0.660 → 0.602 | — |

Detonation falls on **every** map and the attack over-performance corrects at the same time (defenders that actually defuse win more planted rounds back). So the big-map over-shoot was dominated by **a movement bug**, not retake logic (§8.1–8.2) and not an irreducible structural limit. After the fix most maps sit near or in band (Abyss 0.089, Haven 0.151, Sunset 0.162, Fracture 0.173); only Lotus (0.220) and Split (0.250) stay elevated, and those are the candidates for any further policy lever — to be re-evaluated **on top of** the mover fix, not under it. The mover fix belongs in `round-simulator` as one shared merge; saver-hunt (§6) and per-map `defenderStarts` (Icebox 0.138, Haven attack 0.581) stack on it.

### 8.5 Retake lever on the plantTactics+gaze bundle — confirmed global trade (no fix)

After the mover fix merged, session V re-calibrated the `plantTactics`+`gaze` bundle (round-simulator holder crosshair floor) on top of it and handed the remaining miss to the retake side: on that bundle base the Ascent gate's **defuse(round) is 0.214/0.217 (> 0.200 band)** — `defuse/plant` bottoms at ~0.33 vs VCT 0.266, and V's guard/floor levers can't lower it (the guards already win the winnable duels). V asked for a team-engine retake-execution lever to weaken the retake (lower `defuse/plant` to ~0.30).

Measured the other side of that trade first — the big maps on the **same bundle base** (`--plant-tactics --gaze`, own, 100 matches):

| Map | det (bundle) | defuse/plant |
|---|---|---|
| Split | **0.186** | ~0.40 |
| Lotus | **0.217** | ~0.40 |

Both are **already above the ≤0.15 detonation band** on the bundle base. So the retake does NOT globally over-succeed: it over-succeeds on **Ascent** (short, covered — defuse 0.214) and still under-succeeds on the **big maps** (long, open — det 0.19–0.22). Because the retake execution is a single global path in `policy.ts`:
- weakening it (to pull Ascent `defuse/plant` down) raises the big maps' detonation further out of band — **no headroom**;
- strengthening it (to pull big-map detonation down) raises Ascent defuse further over the band.

**There is no global, principled retake lever that satisfies both** (the save↔retake threshold is a tuning constant — forbidden; the approach already minimises exposure; the exposure→duel resolution is round-simulator, not policy). This is the §5 "retake execution is Ascent-tuned" conclusion, now shown to block the bundle's Ascent gate specifically. The two real options are **(A) map-aware retake execution** (session C's unfinished, hard lever — weaker on Ascent-like geometry, stronger on open maps) or **(B) fix the over-defuse on the bundle (gaze/plantTactics) side** by reducing the Ascent defensive over-strengthening. As-is, `plantTactics+gaze` does not pass the Ascent defuse gate, and the retake side cannot rescue it without regressing the big maps — so it stays flag-OFF unless (A) or (B) is done.
