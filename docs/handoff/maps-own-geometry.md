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

## 7. Sunset 수비 사전 배치 탐색 (session, branch `claude/pv6-map-sunset`, 2026-12-01)

목표: Sunset 공격 과승(0.572, 커뮤니티 0.396) 완화. 레버: `datasets/spatial/sunset/sunset.tactics.json`의 `defenderStarts`(맵 데이터 전용, 공유 로직 무변경). own 지형·세이버 사냥 기본 ON, 시드 1–100(≈2.1k 라운드, 표준오차 ≈0.011).

파생 기본값은 `[a-site, a-site, b-site, b-site, mid-courtyard]`(authored 없음). 수비 스폰→사이트 A 12.3 s / B 11.8 s, 공격→사이트 A 15.2 / B 13.9 s. 공격 리드 경로는 B 53% / A 37%.

| 배치 | 공격 | 전멸 | 폭발 | 해체 | 설치율 | 설치 후 공격 |
|---|---|---|---|---|---|---|
| **파생 기본**(A2 B2 mid-courtyard) | **0.572** | 0.599 | 0.258 | 0.109 | 0.635 | 0.829 |
| A2 B2 mid-top | 0.604 | 0.578 | 0.267 | 0.134 | — | — |
| A1 B2 mid-courtyard mid-top | 0.619 | 0.601 | 0.282 | 0.093 | — | — |
| A2 B1 b-market mid-courtyard | 0.593 | 0.564 | 0.265 | 0.146 | — | — |
| A2 B3 | 0.628 | 0.604 | 0.237 | 0.143 | 0.721 | 0.802 |
| a-alley a-site b-boba b-site mid-courtyard | 0.698 | 0.539 | 0.295 | 0.142 | 0.788 | 0.820 |
| A2 B2 b-boba | 0.636 | 0.562 | 0.225 | 0.193 | 0.769 | 0.749 |

**결과: 모든 변형이 기본보다 공격 승률이 높다(+0.02~+0.13).** 파생 배치가 존 단위 시작 위치로는 이미 최선이고, 전진 홀드·B 증원·미드 변경은 모두 설치율을 올린다(0.635→0.72~0.79). 즉 Sunset 과승은 시작 존 배치가 아니라 (1) 첫 교전은 수비가 이기는데(공격 첫킬 0.359, 첫킬 측 승 0.637) 설치 후 리테이크 실패(설치 후 공격 승 0.83, 폭발 0.258)로 결과가 뒤집히는 것, (2) 사이트 진입 경로가 `a-elbow`·`b-main` 하나뿐으로 파생돼(`entries` 1개) 홀드 스팟이 한 각도만 본다는 것에 있다. 둘 다 공유 로직(리테이크 실행 `policy.ts`, `tactics.ts deriveSiteSpots`)이라 맵 데이터만으로는 못 건드린다. 따라서 `sunset.tactics.json`은 추가하지 않았다.

### 7.1 결론과 forward-holds 비교 (main 2c234fa 병합 후, 시드 1–100)

**맵 데이터만으로는 불가 — 원인은 공유 리테이크 실행(`policy.ts`)과 `deriveSiteSpots`의 단일 진입각(entries)**. 위 변형 6개 모두 기본보다 공격 승률이 높아 `sunset.tactics.json`은 추가하지 않는다(데이터-only 범위의 완결된 결론). 공유 로직은 단일 조율 작업으로 처리(오케스트레이터).

| 조건 | 공격 | 전멸 | 폭발 | 해체 | 설치율 | 설치 후 공격 | 공격 첫킬 |
|---|---|---|---|---|---|---|---|
| main 병합 후 기본(forward-holds off) | 0.572 | 0.599 | 0.258 | 0.109 | 0.635 | 0.829 | 0.359 |
| `--forward-holds` | 0.550 | 0.594 | 0.261 | 0.109 | 0.617 | 0.824 | 0.350 |

forward-holds는 공격 −0.022(표준오차 ≈0.011, 약 2σ)로 방향은 맞지만 목표 0.396에는 한참 못 미친다. 폭발은 그대로(0.261). 추가 측정은 HOLD.
