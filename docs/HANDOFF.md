# PROJECT V — HANDOFF (2026-12-22, 흐름 재보정 + attrHooks + compSelection + ESTIMATES 기본 ON 기준 — §1.1·§4·§5 P1-6)

> 이 문서가 **현재 상태의 정본**이다. 문서 지도는 `docs/README.md`.
> 일하는 방식·게이트·세션 규칙은 `docs/DEVELOPMENT_PROCESS.md`, 머지별 수치는 `docs/WORK_HISTORY.md`,
> 영역별 상세(무엇이 켜져 있고 무엇이 플래그 뒤에 있는지, 다음 한 걸음)는 `docs/handoff/<영역>.md`.
> 여기 숫자는 모두 해당 핸드오프의 게이트 표에서 옮겼다. 출처를 괄호로 단다.

> **제품 원칙(사용자, 2026-11-26): FM·OOTP처럼 사양을 타면 안 된다.** 기준 PC: 내장 그래픽·4코어·8GB·1366×768.
> **목표(사용자, 2026-11-30): 비수익 데모를 "기깔나게".** IP는 VALORANT 그대로(실명 선수·팀·요원·맵), 상업 출시·스팀 판매 없음.
> **UI(사용자): 모든 화면을 VALORANT 시각 언어로**(공용 토큰 `theme/valorant.css`, `ui/vl.tsx`).
> 엔진 행동 변경은 `round-simulator/test/perf.test.ts` ms/round를 main 대비로 보고(+10% 넘으면 원인 필수).

---

## 1. 한눈에

### 1.1 기본으로 켜져 있는 것 (게이트 통과)

**기본 경로 게이트: 시드 1–160 15/15, 161–320 15/15, 미지 481–640 15/15** (Ascent, 실제 로스터 46팀, 160경기, 팀 관점 `economy_matchup` 판정). **2026-12-22 흐름 재보정으로 elim이 천장(0.747–0.768)에서 VCT 수준(0.71)으로 내려왔다** — 미지 구간 321–640에서 OFF가 elim으로 깨지던 것도 해소(`vct-flow.md` §4.5).

| 구간 | elim | 해체 | 공격 승 | 오프닝 | 피스톨 | semi/eco | eco/full | full/semi | 설치율(보고) | 설치 후 공격 승(보고) |
|---|---|---|---|---|---|---|---|---|---|---|
| 1–160 | 0.702 | 0.161 | 0.507 | 0.429 | 0.497 | 0.932 | 0.071 | 0.681 | 0.589 | 0.726 |
| 161–320 | 0.713 | 0.164 | 0.527 | 0.439 | 0.497 | 0.917 | 0.061 | 0.708 | 0.600 | 0.726 |
| 481–640 | 0.711 | 0.153 | 0.502 | 0.431 | 0.494 | 0.911 | 0.078 | 0.680 | 0.573 | 0.733 |
| VCT | 0.714 ±0.04 (상한 0.754) | 0.160 | 0.509 | 0.437 | 0.500 | 0.928 | 0.040 | 0.681 | 0.601 | 0.738 |

> 위 표는 **흐름 재보정 + attrHooks + compSelection + ESTIMATES 기본 ON**(현재 기본). 흐름 재보정 전(2026-12-08): 1–160 elim 0.747·공격 0.509·설치율 0.529. 재보정이 설치율·폭발·시간 초과를 VCT로 올리고 elim을 0.75 천장에서 내렸으며, attrHooks(2026-12-22)·compSelection(2026-12-22 PV9 승격)·ESTIMATES(2026-12-22 PV9, `vct-flow.md` §4.8)는 그 위에서 세 구간 15/15 유지. ESTIMATES가 공격 승을 세 구간 모두 VCT(0.509)로 당겼다(compSelection 기본 0.519/0.527/0.531 → 0.507/0.527/0.502). **바이트 동일 체인**(끄면 각 직전 기본과 동일): ESTIMATES OFF(`PV_ENGINE_ESTIMATES=0`) = compSelection-ON 기본(1–160 elim 0.723·공격 0.519 / 161–320 0.707·0.527 / 481–640 0.715·0.531), compSelection OFF(`compSelection:false`) = attrHooks-ON 기본(elim 0.721/0.707·공격 0.514/0.542)(`vct-flow.md` §4.7–4.8).

기본 ON인 엔진 기능:
- **2026-12-22 흐름 재보정으로 켠 것(`vct-flow.md` §4): `tuning.hitHoldMeanMs` 15000**(실행 콜이 스테이징에서 hold = H·Exp(1), H=15 s·e^(−2(Ā−0.5))), **`slowCommitHazardPerSec` 0.03**(디폴트/미드가 25 s 이후 결정 해저드로 사이트 커밋 — 라운드가 한 번의 20 s 실행으로 안 끝남), **`attackSaveMinWinChance` 0.09→0.15**(수비 리테이크와 대칭 — 명백히 지는 수적 열세는 스폰 세이브로 클럭을 흘려 시간 초과(수비 승)로, 전멸 대신). 셋이 함께 elim을 VCT로 내리고 설치율·폭발·시간 초과를 VCT 쪽으로 올린다. 끄려면 각 0·0·0.09(OFF 경로 바이트 동일).
- **2026-12-22 attrHooks 기본 ON 승격(`vct-flow.md` §4.6): `tuning.attrHooks`**(능력치마다 엔진 항 1개 — 포지셔닝→커버·오프앵글, 러킹→조용한 접근, 유틸→효과 반경, 숙련→캐스트 윈드업, 크로스헤어+각→다리 비중, 이동→카운터스트레이프). 흐름 재보정으로 열린 elim 여유 위에서 두 구간 15/15(elim 0.721/0.707, 공격 0.514/0.542). 0.6 선수는 모든 항이 0(스프레드만 움직임). 끄려면 `tuning.attrHooks: false`(재보정 전 평탄 0.6 경로, 바이트 동일).
- **2026-12-22 compSelection 기본 ON 승격(PV9 재게이트, `vct-flow.md` §4.7): `compSelection`**(각 팀이 감독 지정 조합이 없으면 맵의 검증된 조합 + 선수 풀에서 다섯 요원을 고름 — 숙련 × 메타, IGL softmax, 취향 `compTasteSpread` 0.12, 시드 결정적). attrHooks-ON 기본 위에서 **1–160·161–320·481–640 모두 15/15**(elim 0.723/0.707/0.715, 공격 0.519/0.527/0.531), 옛 기본에서 걸리던 161–320 semi/semi(0.555)·481–640 semi/semi(0.570)가 풀렸다. 공격·elim은 세 구간 평균 OFF와 사실상 동치(공격 Δ +0.005/−0.015/+0.004, 노이즈). 끄려면 `compSelection: false`(고정 ASCENT_COMP, OFF 경로 = attrHooks-ON 기본과 바이트 동일). 감독 지정 조합(`comps[slot]`)은 플래그와 무관하게 항상 사용.
- **2026-12-22 ESTIMATES 기본 ON 승격(PV9, `vct-flow.md` §4.8): 엔진 추정 능력치**(엔진이 선수의 추정 능력치를 읽음 — FM식으로 미측정 12속성은 추정, 능력치마다 결정적 스프레드. 전엔 엔진이 `raw`(null→0.6 폴백)를 읽어 UI만 스프레드를 봤다). compSelection-ON 기본 위에서 **1–160·161–320·481–640 모두 15/15**(elim 0.702/0.713/0.711, 공격 0.507/0.527/0.502), 판정 수 = compSelection 기본(세 구간 15/15), 공격 승을 세 구간 모두 VCT(0.509)로 당기고 elim은 VCT 밴드 내. 옛 블로커(평탄 기본 위 해체 0.208)는 흐름 재보정이 연 elim 여유로 사라졌다. 끄려면 `PV_ENGINE_ESTIMATES=0`(또는 `setEngineEstimates(false)`; OFF 경로 = compSelection-ON 기본과 바이트 동일). 부수로 `team-inputs.ts applyTraitDelta`의 잠복 버그 수정(attrHook 필드 보존 — estimates ON에서 중립 teamInputs ≡ 무입력 불변식).
- 2026-12-07 재보정으로 켠 것: `drawnWeapon`(칼/총 든 것이 달리기 속도를 정함), `iglUtility`(IGL 효용 기반 오프닝 콜, 포그 준수 안티 전략),
  `playerHumanity`(요원 숙련·샷 의존·압박 실수), `tuning.guardCrosshairPost` **0.55**(설치 후 정지 가드가 피커스 어드밴티지를 일부만 냄),
  에코 남길 돈 **3,900 규칙**(`economy.ts nextBuyReserve`), 하네스 `economy_matchup` 팀 관점 판정(`recalibrate.md` §2).
- 그 전부터: `movementStyle`·`weaponModes`(28차), `saverHunt`(own 지형에서만 자동 ON, Ascent OFF — 34차), 박스스코어 집계(경기 후, 틱 비용 0).
- 성능: 엔진 단일 스레드 −23 %, perf 픽스처 39.2 → 31.3 ms/round, sim-batch 워커 풀(`--workers`, 기본 `min(2, 코어/2)`) — 결과 바이트 동일(`sim-perf.md`).
- 앱은 비 Ascent 맵을 own 지형으로 플레이(엔진 기본값은 Ascent 지형, 호출부가 지정 — 32차).

### 1.2 플래그 뒤에 있는 것 (기본 OFF — 이유와 최신 수치)

| 무엇 | 최신 게이트 | 왜 꺼져 있나 | 출처 |
|---|---|---|---|
| `compTactics` (조합 유틸 예산 → IGL 가중, 맵 사이트 선호) | attrHooks-ON 단독 15/15·15/15이나 **compSelection-ON 위 seg1 14/15** (semi/semi 0.450 하한 미달) | 새 기본(compSelection)과 **안 쌓인다** — 둘 다 공격 사이트/플랜 가중을 틀어 겹치면 semi-vs-semi 공격 붕괴. 단독으로도 161–320 eco 칸이 정확히 경계 | `vct-flow.md` §4.7 |
| `enableAbilities` + `abilityMechanics` (v2: 섬광 고개 돌리기·체감 실명·기절·충전 구매·스모크 가장자리) + 리테이크 유틸·연막 통과 섬광(PV8) | 고정 조합 **15/15 · 13/15** (1–160 통과, 161–320 full vs eco 0.898 한 칸) · +compSelection **11/15 · 10/15** (공격 0.558 / 0.569, elim 초과) | 두 구간 통과가 아님(161–320 에코 수비 연막). 설치 후 수비 유틸·연막 통과는 PV8에서 고침 | `abilities2.md` §5·§7 |
| `flashCombat` (섬광 실명 각·거리·페이드 연속화 + 연막 출구 섬광 언게이트, 스킬 ON 전용) | 현재 main(ESTIMATES ON)+compSelection+스킬+eco-utility 위 **seg1 15/15**(full/eco 0.931·eco/full 0.069) **· seg2 12/15**(full/eco 0.877·pistol 0.588) | 스킬 기본 ON 묶음의 디커플링 레버 — **§8.4 세 칸 결합을 분리**(두 구간 full/full↓, seg1 통과)하나 seg2 full/eco는 투척자 배정/타이밍(§9.5-1)으로 미달, pistol은 ESTIMATES발 레버 무관 | `abilities2.md` §9 |
| `wallSight` (실좌표 선분 시야, 벽관통 11.8 % → 0 %) | **5/15** (공격 0.329 / 0.325) | 엔진 상수가 버그 있는 시야로 보정됨. 홀더 자세 이점 + 유틸 부재 | `pv7-wall-sight.md` §3·§9 |
| `attackPreaim`·`entryTrade` (wallSight 보완) | wallSight ON 공격 갭의 26 %만 회복 | wallSight 전용 | `pv7-wall-sight.md` §9 |
| `sightTable: "pawn"` (인게임 충돌 메시 시야표) | Ascent 15/15 · 14/15(재보정 전 기준), own 지형 Icebox·Bind 공격 −3.9 / −1.9 pp | 지형별 재보정 필요. 표 자체는 커밋 금지(로컬 `~/ProjectV-assets/vis-pawn/`) | `sim-perf.md` §4.2 |
| `midControl` | 30차: 두 구간 8/8(14/15 · 13/15) | 재보정 이후 기본값 위 재측정 안 함 | `mid-info.md` |
| `informationLayer` | 12/15 (재보정 전) | 새 기본값 위 재측정 필요 | `information-layer.md` |
| `plantTactics` + `gaze` (+`mapAwareRetake`) | 최선 6/6 핵심, 해체 0.214 / 0.217 | 둘은 결합돼 따로 게이트 불가 | `plant-gaze.md`, `map-aware-retake.md` |
| `forwardHolds` | 14/15 · 15/15 (재보정 전) | 기본 ON 보류 | `forward-holds.md` |
| `utilityIntel` | 스킬 OFF에서 바이트 동일, steer는 스킬 ON에서만 의미 | 스킬 결정과 묶음 | `utility-intel.md` |
| `abilityLanding` | 출력 전용(결정 안 읽음) | 데스크톱이 스킬 데모 토글과 함께 켬 | `ability-visuals.md` §2 |
| `ecoCloseHold` (근거리 계열 에코 수비가 전손 사거리 안 엄폐 자리) | seg1 **12/15** (elim 0.757 / 공격 0.549 / semi/semi 0.563) · seg2 **14/15** (semi/semi 0.578) | 교전은 가까워지나 공격 강화(크로스파이어 상실) | `recal2.md` §1.3 PV8 |
| `postKillReacquire` (킬 직후 살해자가 새 표적으로 스윙하는 Fitts 시간만큼 늦게 반응 → 연속 킬 차단) | 조합(+hold15×h0.03) **14/15 × 3구간**(elim 0.756/0.759/0.767) | 공격 승·무설치 전멸승은 고치나 elim 상한 초과(공격이 못 이기면 수비 전멸승으로 전환) | `vct-flow.md` §4.3 |
| `ecoDefenseStack` · `ultOrbs` · `soundDetail` | 음성 / 위치 미검증 / 보정 안 됨 | — | `attack-closing.md` §5, `maps-own-geometry.md`, `engine-truth.md` |
| `CLUB_FLAGS.moraleInMatch` · `moodEffects/aiManager/timeoutsPerHalf` | 측정상 효과 없음 / 게이트 미실행 | — | `club-ops.md`, `match-management.md` |

옵트인 플래그 넷(compSelection·compTactics·attrHooks·ESTIMATES)은 모두 **같은 이유(elim 상한)**로 걸려 있었다. **2026-12-22 흐름 재보정(§1.1)으로 elim이 VCT 수준(0.71)으로 내려와 그 벽이 열렸고**, 넷을 새 기본 위에서 재게이트한 결과 **`attrHooks`가 두 구간 15/15로 통과해 기본 ON으로 승격**됐다. **이어 PV9 재게이트(2026-12-22, `vct-flow.md` §4.7)에서 넷이 모두 attrHooks-ON 기본 위에서 두 구간 15/15로 풀렸고, `compSelection`이 1–160·161–320·481–640 세 구간 모두 15/15 + 공격·elim이 OFF와 동치임을 확인해 기본 ON으로 승격**됐다(§1.1). **이어 `ESTIMATES`도 compSelection-ON 기본 위에서 미지 481–640까지 세 구간 15/15(판정 수 = 새 기본) + 공격 승을 세 구간 모두 VCT로 당기고 elim은 VCT 밴드 내임을 확인해 기본 ON으로 승격**(2026-12-22 PV9, `vct-flow.md` §4.8). **남은 하나(compTactics)**만 옵트인 — compSelection-ON 위 seg1 14/15(semi/semi 0.450)로 둘이 안 쌓인다(§5 P1-6). `postKillReacquire`는 공격 승을 완벽히 잡지만 elim을 올려(새 기본에선 불필요) 옵트인으로 남는다.

### 1.3 플래그 켜고 끄기

엔진 = `MatchConfig` 필드(match-runner), sim-batch = `tools/data-validator/scripts/sim-batch.mts` 인자(옵션 목록은 파일 머리 주석 — `--help` 금지),
데스크톱 = 이 PC의 개발자 토글 localStorage(`apps/desktop/src/renderer/engine-flags.ts`; Match Day·시리즈·커리어 시리즈·커리어 백그라운드 경기가 모두 같은 값을 보냄).
`—`는 그 경로에 스위치가 없다는 뜻(엔진 기본값을 따름).

| 플래그 | 기본 | 엔진 | sim-batch | 데스크톱 localStorage |
|---|---|---|---|---|
| drawnWeapon | **ON** | `drawnWeapon: false`로 끔(파라미터 객체도 받음) | `--no-drawn-weapon` (`--drawn-weapon '<JSON>'`로 파라미터) | `pv-drawn-weapon` = `'0'`이면 끔 |
| iglUtility | **ON** | `iglUtility: false` | `--no-igl-utility` | `pv-igl-utility` = `'0'`이면 끔 |
| playerHumanity | **ON** | `playerHumanity: false` | `--no-humanity` | — |
| 설치 후 가드 크로스헤어 | **0.55** | `tuning.guardCrosshairPost: 1` = 끔 | `--tuning '{"guardCrosshairPost":1}'` | — |
| 흐름 재보정 (실행 hold · 느린플레이 해저드 · 공격 세이브) | **15000 · 0.03 · 0.15** | `tuning` `hitHoldMeanMs:0` · `slowCommitHazardPerSec:0` · `attackSaveMinWinChance:0.09` = 재보정 전 경로 | `--tuning '{"hitHoldMeanMs":0,"slowCommitHazardPerSec":0,"attackSaveMinWinChance":0.09}'` | — |
| movementStyle · weaponModes | **ON** | `movementStyle: false` · `weaponModes: false` | `--no-style`(`--style-off <부분>`) · `--no-weapon-modes` | — |
| saverHunt | own 지형 ON, Ascent OFF | `saverHunt: true/false`로 강제 | `--saver-hunt` / `--no-saver-hunt` | — |
| compSelection | **ON** | `compSelection: false`로 끔(고정 ASCENT_COMP), 취향 `tuning.compTasteSpread`(0.12, 0 = 끔), 감독 지정 `comps[slot]`은 항상 | `--no-comp-select`(`--comp-select`는 이제 no-op; `--comp-a/--comp-b <요원,…>`로 조합 고정) | `pv-comp-select` = `'0'`이면 끔 |
| compTactics | OFF | `compTactics: true` | `--comp-tactics` | — |
| attrHooks | OFF | `tuning.attrHooks: true`(또는 계수 객체) | `--tuning '{"attrHooks":true}'` | — |
| 엔진 추정 능력치 (ESTIMATES) | **ON** | 환경 변수 `PV_ENGINE_ESTIMATES=0`으로 끔(또는 `setEngineEstimates(false)`, OFF 경로 = compSelection-ON 기본 바이트 동일); `PV_ATTR_ESTIMATES=0`은 표시까지 원본 데이터로 | 같은 환경 변수(`PV_ENGINE_ESTIMATES=0`으로 끔) | — |
| enableAbilities | OFF | `enableAbilities: true` | `--abilities` | `pv-demo-abilities` = `'1'`(데스크톱은 `abilityLanding`도 같이 켬) |
| abilityMechanics | OFF | `abilityMechanics: true` + `tuning.abilityMechanics`(부품별 `disabled`) — 스킬 ON 필요 | `--ability-mechanics` | `pv-ability-mechanics` = `'1'`(스킬 ON일 때만) |
| abilityLanding | OFF | `abilityLanding: true`(출력 전용) | — | 스킬 데모 토글과 함께 |
| wallSight · attackPreaim · entryTrade | OFF | `wallSight` · `attackPreaim` · `entryTrade: true` | `--wall-sight` · `--attack-preaim` · `--entry-trade` | — |
| 시야표 pawn | `"art"` | `sightTable: "pawn"`(로컬 vis-pawn 없으면 art로 폴백) | `--sight-table pawn` | — |
| midControl · informationLayer | OFF | `midControl` · `informationLayer: true` | `--mid-control` · `--information` | — |
| plantTactics · gaze · mapAwareRetake | OFF | 각 `true` | `--plant-tactics` · `--gaze` · `--map-aware-retake` | — |
| forwardHolds · ecoDefenseStack · ultOrbs · soundDetail | OFF | 각 `true` | `--forward-holds` · `--eco-stack` · `--ult-orbs` · `--sound` | — |
| ecoCloseHold | OFF | `ecoCloseHold: true` | `--eco-close-hold` | — |
| ecoUtility (에코/세이브 무료 충전 = freeCharges, 스킬 ON 전용) | OFF | `ecoUtility: true` | `--eco-utility` | — |
| flashCombat (섬광 실명 각·거리·페이드 연속화 + 연막 출구 섬광 언게이트, 스킬 ON 전용) | OFF | `flashCombat: true` | `--flash-combat` | — |
| postKillReacquire | OFF | `postKillReacquire: true` | `--post-kill-reacquire` | — |
| utilityIntel | OFF | `utilityIntel: true` | `--utility-intel` | 라이브 경기 세션(`engine/match-session.ts`)은 항상 ON(가설 패널용 쇼케이스) |
| 맵 자기 지형 | Ascent 지형 | `geometry: "own"` | `--geometry own --map <맵>` | 앱은 비 Ascent 맵을 항상 own |

### 1.4 영역별 상태

| 영역 | 상태 | 한 줄 |
|---|---|---|
| 라운드·경기·시리즈 엔진 | 작동, 15/15 · 15/15 | 공식(능력치 × 상황 × 결정). 공식 정본 `STAT_OUTCOME_MATRIX.md`(§8 스킬 메커닉, §9 재보정) |
| 능력치 | 작동 | 모든 선수에 FM식 추정 능력치(UI·커리어 항상 표시, 엔진도 기본 ON으로 읽음 — PV9, `PV_ENGINE_ESTIMATES=0`으로 끔). 능력치 훅(attrHooks)도 기본 ON |
| 요원 조합 | 엔진 기본 ON(PV9), UI 작동 | compSelection 기본 ON — 감독 지정 조합은 항상 사용, 없으면 맵별 선택. 경기 화면·캠·카드·HUD가 팀별 실제 조합(`comps-ui.md`). 전술 화면·시리즈 경기 전·**Match Day 샌드박스** 조합 피커, **상대 감독 AI 조합 레이어**, 원샷 로딩 화면이 조합 미리 표시(§7) |
| 스킬 | 기본 OFF | v2 메커닉(`abilities2.md`), 라인업 109개·정보 스킬 공개(`ability-mechanics.md`), 팀캠·2D 스킬 비주얼과 모니터별 섬광 화이트아웃(`ability-visuals.md`) |
| 경기 인사이트 | 작동(엔진 결과 불변) | 경기 중 통계 시트, 포그 준수 어시스턴트, 라운드 "왜"(IGL 대안·결정 듀얼 항), 경기 후 1–10 리포트(`match-insight.md`) |
| FM급 관리 화면 | 작동 | 엔진이 읽는 전술 화면(전략 북·역할·풀바이 불가 정책), 내 스쿼드·프로필·비교, 홈 대시보드, 가짜 픽스처 제거(`fm-ui.md`) |
| 커리어 루프 | 작동 | 주요 라운드 관전 + 자동 진행(기본), 주간 정지·위임, 비시즌 장(`career-loop.md`) |
| 구단 운영 깊이 | 작동 | 다회차 이적·계약 협상(성격), 선수단 역학·약속, 유스 인테이크·트라이아웃, AI 구단 의도(`career-depth.md`) |
| 이전부터 | 작동 | 4개 지역 리그·국제 대회, 보드·스태프, 생성 선수·스카우팅 안개, 경기 중 관리, 하이라이트·승률, 저사양 모드, 3D 모델 팩·가져오기 마법사, 인게임 맵(로컬 자산, `ingame-maps.md`) |
| 데스크톱 패키징 | 내부용 | 엔진을 앱 안 워커로 번들, macOS 앱 빌드(서명·공증 없음) |

## 2. 진행 중 (main 미머지)

- `claude/pv9-pistol-abilities` (2026-12-23): **피스톨 ESTIMATES×스킬 채널 분해 — 이중 반영 버그 아님, 정직 보고**(`abilities2.md` §11). §10.4·§10.5가 남긴 "어느 능력치가 스킬과 곱해지나(이중 반영?)"를 정적 추적 + 채널별 제로화로 분해. **정적**: attrHooks 불변식(능력치 1개→항 1개)으로 `utilityUsage→반경`·`agentMastery→윈드업`은 결투 명중을 **안 읽는다** → "효과 크기×명중 이중 반영" 경로 코드에 없음. **측정**(report-only 도구 `pistol-attr-diag`·`pistol-paired-diag`): 능력 효과 크기 채널 제로화 순플립 **±1(≈0)**, attrHooks 전체는 작고 구간별 부호 반대 → base-ESTIMATES(결투 추정 movement·gameSense·결정 프로파일)가 일관된 리프트. **161–320 민감도의 정체**: seg1·seg2는 **대진 완전 동일**(pairFor(i), i는 시드 무관), 조합만 시드 의존 — **ESTIMATES를 꺼도 seg2 피스톨이 더 뜨겁다**(ref 0.563 vs seg1 0.519) → 시드 뽑기(조합+RNG)의 샘플링 취약성, ESTIMATES는 양 구간 거의 같은 +0.03만 얹음. **게이트(현재 main 34b771b, 풀 스킬 묶음 재현)**: seg1 **15/15**·seg2 **12/15**(pistol 0.594·full/eco 0.896·eco/full 0.104). 피스톨 레버는 전역 blast radius(기본경로 피스톨 통과 중) + seg2 상수 피팅이라 **미구현**; 에코 두 칸은 flash-thrower 잔여(§10.3 기하 불가능성). **두 구간 15/15 아님 → 스킬 기본 ON 제안 보류, 481–640 미실시.** 엔진 소스 무수정(추가분 report-only 도구뿐, 바이트 동일 자명), 루트 typecheck exit 0·vitest 353.
- `claude/pv9-flash-thrower` (2026-12-22, **main 머지됨 4533af8**): **연막-출구 투척자 분해 + 피스톨 분해**(`abilities2.md` §10). §9.5-1("투척자 배정/타이밍이 잠금")을 측정으로 분해 — `planUtility` 진단 싱크(`setBlindWantDiag`, sim 중 null→출력 바이트 동일)로 smoke-exit blind-want 159건을 분류: cast 18 %·사거리밖 30 %·충전없음 28 %·타이밍게이트 24 %·전원교전 0 %. 명령 덮어쓰기 가설 **기각**(useAbility는 commit에 보존). 끝까지 추적: watched smoke-exit engagement **74건, 수비 실명 커버 0 %, 공격 승 0.284**. **진짜 원인**: 엔진이 섬광 실명을 던진 즉시(무퓨즈) `blindMs`(≤2.25 s) 적용하는데 **연막-출구 레인 횡단시간이 3.68–5.73 s**라 어떤 섬광도 못 덮음 — 배정/충전이 아니라 **레인 길이 > 실명 지속**이라는 기하·엔진 불가능성. 레버: smoke-exit (B) want를 **진입 직전 + 섬광이 횡단보다 길 때만** 발화(스킬 전용, OFF 바이트 동일 — §9.4 해시 `817a0019…` 일치)해 §9.3이 지적한 "2 s 섬광을 3.7 s 레인에 낭비해 seg2 역행"을 제거. **게이트**: seg1 15/15 유지, seg2 eco 두 칸 통과 쪽 이동(full/eco 0.877→0.896·eco/full 0.123→0.104, 각 상한 ~0.014 미달)이나 여전히 12/15, pistol 레버 무관. **피스톨(seg2) 분해**: ESTIMATES가 스킬-ON 피스톨 공격 승 **+0.085**(estOFF 0.525→estON 0.610, 유틸 수 불변→구매 아닌 능력치 증폭), 스킬 OFF(0.497)·ESTIMATES OFF(0.525) 각각은 통과하나 둘이 겹칠 때만 초가산적 실패(seg2 특이). 피스톨 레버는 전역 attrHooks/ESTIMATES 블라스트 레이디어스 때문에 **미구현(근거만)**. **두 구간 15/15 아니라 스킬 기본 ON 승격 보류** — 오케스트레이터 판단. 검증: 루트 353·round-sim 210·ability-engine 34 vitest, 루트 typecheck, OFF 바이트 동일.
- `claude/pv9-flash-combat` (2026-12-22, **main 머지됨 450befb**): **섬광 전투 비결정화**(`abilities2.md` §9). §8.4의 "섬광당한 결투 ≈ 확정승"을 측정으로 분해(잔여 실명 ≥1500 ms 155결투 = 섬광 쪽 100 % 승 = 결정성의 소재; 체감 실명 mean 1.325 s, VCT 0.56–0.72보다 높음; 맞은 쪽 이탈 0 %). 레버 **`MatchConfig.flashCombat`**(스킬 전용, 기본 OFF): (A) 실명을 팝의 **시선 각·거리·페이드로 연속화**(`experiencedBlindGeo`, 근거 game-data `general:Flash` facingAway/distanceFalloff, Phoenix 35°/Skye 52°·반경), (B) **연막 출구 섬광 언게이트**(`exposures`, 적 연막 장님 진입을 저정보 라운드에서도 노출로 — §8.1-3 인지 게이트 해소). 효과: 체감 실명 mean 1.325→0.831 s(VCT 쪽, 밴드에 맞춘 게 아님), 긴 실명 155→7결투, 오프앵글 홀더가 섬광 결투에서 빠짐. **게이트는 병렬 세션의 ESTIMATES 기본 ON 승격(e668d3f)을 머지한 현재 main 위에서 재측정**(compSelection+스킬+eco-utility+`--flash-combat`): **seg1 13/15→15/15**(full/eco 0.900→0.931·eco/full 0.100→0.069·full/full 0.543→0.525 — **두 구간 full/full↓ = §8.4 결합 분리 확인**), **seg2 11/15→12/15**(full/full 풀림 0.516→0.505이나 full/eco 0.888→0.877·eco/full 0.112→0.123로 **에코 칸 안 풀림** + ESTIMATES발 pistol 0.588). 검증: OFF 바이트 동일(63fcf95 `1b7e768…`·현재 main `817a0019…` 둘 다 pre/post 일치), 타입체크 전 패키지, vitest match-runner 184·루트 353·round-sim 210·ability-engine 34. 분해(§9.5): **full/eco의 진짜 잠금은 투척자 배정/타이밍** — 노출 want는 발화(20경기 68회)하나 감시 연막 출구 섬광 커버 여전히 0 %(§8.4-②); ESTIMATES 기반에선 (A) 미작동으로 (B)의 공격 완화만 남아 seg2 full/eco가 소폭 역행. pistol은 베이스라인도 실패(ESTIMATES×스킬, 레버 무관). **두 구간 15/15 아니라 스킬 기본 ON 승격 보류** — 레버 자체(full/full 디커플링·seg1 통과·OFF 바이트 동일)는 스킬 묶음에 기본 OFF 플래그로 포함 권장. 오케스트레이터 판단 대기.
- `claude/pv9-estimates` (2026-12-22, **main 머지됨 e668d3f**): **ESTIMATES(엔진 추정 능력치) 기본 ON 승격**(`vct-flow.md` §4.8). compSelection-ON 기본 위 미지 481–640 측정 → 새 기본·ESTIMATES 둘 다 15/15(판정 수 동일), ESTIMATES가 공격 승을 세 구간 모두 VCT로 당기고(0.519/0.527/0.531 → 0.507/0.527/0.502, VCT 0.509) elim은 VCT 밴드 내(0.702/0.713/0.711) → 승격. `engineEstimatesEnabled()` 기본값 플립(`!== "0"`). 바이트 동일: OFF(`=0`) = compSelection-ON 기본(`eef47bac…`), 새 기본(무env) = 옛 `=1`(`72d12149…`). 부수 수정: `team-inputs.ts applyTraitDelta`가 attrHook 필드를 드롭하던 잠복 버그 → `...t` 보존. 검증: root 353·round-sim 210·match-runner 184·career 158 vitest, 루트 typecheck, 데스크톱 빌드·test:engine 11·test:unit 89·test:matchday 237, perf 31.58 ms/round.
- `claude/pv9-eco-utility` (2026-12-22, PV9-A, **main 머지됨 63fcf95**): **스킬 ON 에코 유틸 재측정 + 무료 충전 규칙**(`abilities2.md` §8). 발견 ① **스킬 게이트 베이스라인은 "고정 조합"**(과제의 15/15·13/15·full/eco 0.904는 `--no-comp-select` 측정, 재현됨). **compSelection(기본 ON)+스킬**은 seg1 11/15·seg2 12/15, 공격 0.560. ② 에코 수비 유틸 **예산은 이미 정확**(유료 0, 무료 충전 100%); 과다 제공은 **Astra**. ③ 감시 연막 출구 섬광 커버 **0%**(`exposures`의 contested 게이트). ④ VCT 에코 유틸 근거 없음. **레버 (a)** `MatchConfig.ecoUtility`: compSelection+스킬 seg1 11/15→13/15, seg2 12/15; **고정 조합엔 바이트 동일**. 레버 (b)(섬광 통과)는 미구현 — 다음은 섬광 전투 비결정화(→ pv9-flash-combat에서 구현).
- `claude/pv9-regate` (2026-12-22): **P1-6 옵트인 셋 재게이트 + compSelection 기본 ON 승격**(`vct-flow.md` §4.7). attrHooks-ON 기본 위에서 compSelection·compTactics·ESTIMATES가 모두 두 구간 15/15로 풀렸고(옛 기본의 semi/semi·eco 칸·공격 승 경계 해소), **compSelection은 1–160·161–320·481–640 세 구간 모두 15/15 + 공격·elim OFF 동치 → 기본 ON 승격**. compTactics·ESTIMATES는 attrHooks-ON 단독으론 두 구간 통과하나 compSelection-ON 위 상호작용 재게이트 결과 — **compTactics는 seg1 14/15(semi/semi 0.450, 안 쌓임) → 옵트인 유지**, **ESTIMATES는 15/15·15/15 깨끗(공격 VCT로 당김) → 다음 승격 1순위**(481–640 + 플립 남음, 전역 능력치 변경이라 테스트 blast radius 커서 이 세션 보류). 스킬 ON은 161–320 eco/full 0.096(에코 수비 무료 연막)으로 여전히 13/15, `--eco-close-hold` 조합은 공격 강화로 11/15(둘 다 OFF 유지, §5 P1-5). 검증: 바이트 동일(끈 경우 = attrHooks-ON 기본 / 켠 기본 = 옛 `--comp-select` 번들, 둘 다 해시 일치), match-runner 184·career 158 vitest, 루트 typecheck, 데스크톱 npm ci·build·test:engine 11 통과. 오케스트레이터 머지 대기.

## 3. 실행 방법

```bash
nvm use 22.13.1
npx -y pnpm@10.28.0 install --frozen-lockfile     # corepack pnpm은 서명 오류
# 데스크톱(Electron): pnpm 워크스페이스 밖, Node 24 + npm
export PATH=$HOME/.nvm/versions/node/v24.13.1/bin:$PATH
cd apps/desktop && npm ci && npm run dev
```

- 시작 메뉴: 새 커리어 / 계속 / 불러오기 / 설정 / 빠른 경기(엔진·시리즈·개발 도구) / 종료.
- 엔진 테스트: 루트 `npx vitest run`은 코어 패키지만. round-simulator·match-runner·spatial-engine 등은 패키지 안에서 `npx vitest run --maxWorkers=1 --minWorkers=1`.
- 데스크톱 테스트는 vitest가 아니라 node 테스트 스크립트: `npm run test:unit` / `test:matchday` / `test:engine`(**번들 빌드가 먼저** — `npm run build`), e2e `test:e2e`·`test:e2e:series`·`test:e2e:career`·`test:e2e:club` 등.
  e2e는 `PLAYWRIGHT_REQUIRE_BASE=<playwright가 있는 node_modules의 상위>`, 끝나면 `git checkout -- apps/desktop/docs; git clean -fq apps/desktop/docs`.
- 검증 배치: `PYTHON=<jsonschema venv>/bin/python npx tsx tools/data-validator/scripts/sim-batch.mts --matches 160 --seed-start {1,161} --workers 2 --out <a>.json --report <b>`
  (`--out`과 `--report`는 다른 이름). 정기 측정 묶음 `pnpm sim:suite`.
- **모든 테스트·시뮬·e2e는 무거운 실행 잠금 아래서, 하나씩**: `/Users/yi-rang/ProjectV-assets/tools/heavy-run.sh "<label>" -- nice -n 15 <cmd>` — 세부 규칙은 `DEVELOPMENT_PROCESS.md` §8.
- 맵 원본·인게임 맵·모델 덤프·vis-pawn은 저장소 밖 `/Users/yi-rang/ProjectV-assets/`(또는 gitignore된 로컬 폴더). **절대 커밋하지 않는다**(§6).

## 4. 검증 게이트

- 기준: Ascent, 실제 로스터 46팀, 시드당 160경기, **두 구간(1–160, 161–320)**. 판정 15개 = 라운드 종료 4(전멸·폭발·해체·시간 초과) + 공격 승률 + 오프닝 듀얼 + 경제 대결 칸(피스톨·full/full·semi/eco·eco/full·full/semi 등).
- `economy_matchup`은 2026-12-07부터 VCT 기준값과 같은 **팀 관점**(대각선만 공격 관점). 공격 관점 값은 `economy_matchup_attacker`(보고 전용). 이전 수치(13/15 등)와 직접 비교하지 말 것(`recalibrate.md` §1.1).
- **플래그 기본값을 ON으로 바꾸는 조건: 두 구간 모두 통과**(그리고 다른 지표가 OFF보다 나빠지지 않음). 한 구간이라도 실패면 플래그 뒤, 기본 OFF로 머지.
- 기본 OFF로 들어가는 변경은 **OFF 경로 바이트 동일**을 증명: 같은 시드 번들을 `node tools/data-validator/scripts/bundle-hash.mjs A.json B.json`으로 비교.
- 상수를 지표에 맞춰 조정했다면 보지 않은 구간(321–)에서도 확인. 보고 전용 지표(설치율, 설치 후 공격 승 등)는 판정에 안 들어가지만 원인 진단의 1차 자료.

## 5. 부족한 점 (우선순위 순)

### P0 — 엔진 정합성
1. **[완료 2026-12-22] 설치 전 사이트 전멸 / elim 천장.** 증상: elim 0.747/0.752(미지 321–640에선 0.768로 상한 초과), 설치율 0.529/0.546(VCT 0.601), 설치 없는 공격 전멸승 13–15 %(VCT 6.5 %) — 모든 옵트인 플래그가 같은 elim 상한에 걸려 있었다.
   **분해로 원인 특정(`vct-flow.md` §4.4): elim 초과(+0.033)는 전적으로 "설치 전 공격 전멸"(+0.07) 한 곳**이고, 그 나머지 = 폭발 부족(설치율 부족) + 시간 초과 부족(무설치 라운드가 p50 19 s에 결판, 클럭 미사용). 포스트플랜트·리테이크·해체 분포는 이미 VCT 일치.
   **해결(§4.5, 기본 ON으로 승격): 흐름 재보정 셋**(§1.1) — `hitHoldMeanMs` 15000 + `slowCommitHazardPerSec` 0.03(라운드가 한 번의 20 s 실행으로 안 끝나게) + `attackSaveMinWinChance` 0.09→0.15(명백히 지는 수적 열세는 스폰 세이브로 시간 초과(수비 승)로, 전멸 대신). **게이트: 1–160·161–320 15/15, elim 세 구간 모두 VCT 수준(0.712–0.716), 공격 승 ±0.01 내(0.513/0.543). 미지 481–640에서 새 기본 판정 수 ≥ OFF 확인.** 설치율 0.576/0.599·폭발·시간 초과 전부 VCT 쪽. 321–480·481–640은 eco/semi-semi 경계 칸(VCT CI가 매우 넓은 최저 n, 모든 config 공통)으로 13–14/15.
   **반증 기록(커밋 안 함, `vct-flow.md`)**: `postKillReacquire`(킬 직후 Fitts 스윙 지연 — 공격 승은 완벽히 잡으나 elim↑, 옵트인으로 머지 §4.3); `attackGiveMinWinChance`(공격 디스인게이지 — 후퇴가 사냥당해 elim↑ §5-1C); 레버 B(수비 동시 노출 — 설치 전 전멸을 설치 후 전멸로 옮길 뿐 elim 중립). **핵심 레버는 "시간 초과(수비 승)"로 질 라운드를 전멸 대신 끝내는 것**.
2. **에코 수비 스틸**: 2라운드 에코 수비 승 0.008 vs VCT 0.069. 에코 수비 교전은 17–19 m, 샷건 0/66 — 사이트 먼 끝에서 라이플과 원거리 교전.
   **PV8(2026-12-22)**: 구매 단계 셋업 자리가 든 총을 알게 하는 `ecoCloseHold` 플래그(기본 OFF)를 넣었다 — 근거리 계열(샷건·SMG·권총)
   에코 수비가 전손 사거리 안 엄폐 자리를 잡는다(거리는 무기 데미지 감쇠에서 유도). 교전은 실제로 가까워졌으나(샷건 Bucky 19.7→9.1 m,
   수비 승 0/11→0.286) **160경기 두 구간 게이트 실패**(seg1 12/15 elim 0.757·공격 0.549·semi/semi 0.563, seg2 14/15 semi/semi 0.578):
   근접 홀드가 권총·SMG 수비를 크로스파이어 각에서 고립된 코너로 끌어내 공격을 강화했고, 근접에서도 `first=mutual`이라 정지 수비가
   선제조준을 못 받는다. 기본 OFF로 머지(OFF 바이트 동일). **다음 레버는 셋업이 아니라** 교전 모델(홀더 선제조준 — peeker's advantage가
   수비 홀더를 불리하게) + 근접 크로스파이어 유지(`ecoDefenseStack` 계열)다(`recal2.md` §1.3 PV8 후속).
3. **3라운드 구매**: 두 판 진 팀 3라운드 semi 0.49 / full 0.45 (VCT 0.28 / 0.70). 피스톨 은행 200 + 남길 돈 4,000이면 VCT와 같아지지만 공격 승 0.538 / 0.555, elim 0.762 / 0.768로 게이트 실패 — P0-1 뒤 재시도, 진영별 3R 티어·승률을 나눠 볼 것(`recal2.md` §1.2).
4. time_expired 0.024 vs VCT 0.043 — elim 초과의 일부(`recal2.md` §4).

### P1 — 켜야 할 시스템
5. **스킬 기본 ON의 막힘**(`abilities2.md` §6·§7, `agent-comps.md` §5):
   - **설치 후 수비 유틸 ≈ 0 → PV8에서 고침**: `commitDefuser`가 덮어쓰던 것을 리테이크 전용 유틸 모듈(`retake-utility.ts`, 스파이크 섬광·정찰·오프앵글 연막, 해체 담당 제외)로 분리 → 0.03 → 0.53/라운드, 해체 0.13→0.135(`abilities2.md` §7.1).
   - **스모크 밀고 나오기 → PV8에서 섬광 통과로**: 우회만으로는 감시 연막 출구 사망이 안 줄고 템포만 깎였다(설치율 0.51→0.43). `utility.ts`가 적 연막 가로지른 레인을 노출로 세어 출구에 섬광을 던지고 통과; route-intent 비용은 1로 완화(값싼 대체 레인만 우회). 감시 연막 출구 결투 150→132(`abilities2.md` §7.2).
   - **남은 full vs eco 한 칸(161–320만)**: 1–160은 15/15로 통과(full/eco 0.922)하나 161–320은 에코 수비 무료 연막이 아직 풀바이를 잡아 eco/full 0.102(실제 0.040), 13/15. 에코 수비 셋업(PV8-B `claude/pv8-eco-defense`)과 함께 재게이트 필요(`abilities2.md` §7.4).
   - **PV9-A(2026-12-22, `abilities2.md` §8)**: 스킬 게이트 **15/15·13/15의 정본 베이스라인은 "고정 조합"**(`--no-comp-select`)이고 재현됨(full/eco 0.904·eco/full 0.096). **compSelection(기본 ON)+스킬**은 더 나쁘다 — seg1 11/15·seg2 12/15, 공격 0.560·full/full 0.558(= 이 bullet 아래 "조합 선택+스킬 0.56–0.57"이 바로 그 게이트 상태). 에코 수비 유틸 **예산은 이미 규칙대로**(유료 0, 무료 충전 100%); 과다 제공은 **Astra 하나**(`boughtCharges`가 가격 0 능력에 maxCharges). **레버 (a) `ecoUtility`**(에코/세이브 가격 0 능력 = freeCharges)가 compSelection+스킬을 seg1 11/15→13/15로 당기나(공격·full/full 통과) 에코 2칸 남음, 고정 조합엔 바이트 동일. 섬광 통과(레버 b)는 full/full과 결합이라 미구현 — 다음은 섬광 전투 비결정화. 승격 보류.
   - **PV9 재게이트(2026-12-22, `vct-flow.md` §4.7)**: attrHooks+compSelection 기본 위에서도 `--abilities --ability-mechanics`는 **15/15 · 13/15**(161–320 full/eco 0.904·eco/full 0.096로 그대로). `--eco-close-hold`를 함께 켠 조합은 **11/15 · 11/15로 악화** — eco 칸은 안 움직이고(eco/full 0.105/0.096) full/full·semi/semi가 상한 초과. **분해**: 실패 칸은 "에코 수비가 풀바이 공격을 이김"인데, 원인은 에코/세이브 라운드 수비의 **무료 연막**(컨트롤러/인티가 초크를 막고, 공격 섬광 통과가 투척자 충전·가용성에 막혀 전 라운드를 못 덮음 — §7.4). ecoCloseHold는 근접 사거리 **재배치**라 이 원인과 직교: 오히려 고립된 근접 수비를 공격이 굴려 full/full 0.552–0.556·semi/semi 0.561–0.569로 깨진다. **다음 레버(구현 안 함, 근거만)**: ① 에코/세이브 라운드 수비 유틸 예산을 라운드 자금에 비례(진짜 세이브는 연막을 덜/약하게), 또는 ② 막힌 초크에서 공격 섬광 통과 커버리지를 충전 한계가 아닌 투척자 배정으로 높임. ecoCloseHold도, 교전 거리도 아니다.
   - **PV9 pistol-abilities(2026-12-23, `abilities2.md` §11)**: 현재 main(flash-combat·flash-thrower·eco-utility 머지됨)에서 풀 스킬 묶음 재게이트 → **seg1 15/15·seg2 12/15**(pistol 0.594·full/eco 0.896·eco/full 0.104). §10.4가 남긴 "ESTIMATES가 스킬-ON 피스톨을 올리는 이중 반영 버그인가"를 분해: **아니다.** 정적으로 `utilityUsage→반경`·`agentMastery→윈드업`은 결투 명중을 안 읽어 "효과 크기×명중" 이중 반영 경로가 없고, 측정으로도 그 채널 제로화 순플립 ≈0·attrHooks 전체는 작고 부호 구간반대. 리프트는 base-ESTIMATES(추정 movement·gameSense). **seg1·seg2 대진 동일, ESTIMATES OFF에서도 seg2 피스톨이 더 뜨겁다 → 시드 뽑기 샘플링 취약성**이라 피스톨 전용 레버는 전역 blast radius + 상수 피팅 → 미구현(정직 보고). 에코 두 칸은 flash-thrower 잔여(§10.3 기하 불가능성). **스킬 기본 ON 제안 보류 유지.**
   - **엔진이 안 읽는 스킬 유형**: movement(대시는 여전히 순간이동), trap, heal, barrier(벽은 시야만 차단), 몰리 변위·디코이·궁극기 대부분. 데이터는 `ability-mechanics.json`에 있음.
   - 조합 선택 + 스킬이면 공격 0.56–0.57로 기움(섬광 수 증가 + 수비 유틸 부재).
6. **옵트인 셋 재게이트 + compSelection·ESTIMATES 승격(2026-12-22 PV9, `vct-flow.md` §4.7–4.8)**: attrHooks-ON 기본 위에서 셋(compSelection·compTactics·ESTIMATES) 모두 두 구간 15/15로 풀림. **`compSelection`은 481–640까지 세 구간 15/15 + 공격·elim OFF 동치 → 기본 ON 승격**(§4.7). **이어 `ESTIMATES`도 compSelection-ON 기본 위에서 481–640까지 세 구간 15/15 + 공격 승을 VCT로 당김 → 기본 ON 승격**(§4.8). **남은 하나(compTactics)**만 옵트인:
   - **compTactics**: compSelection-ON 위 **seg1 14/15(semi/semi 0.450 하한 미달)** → 승격 불가, 옵트인 유지. compSelection·compTactics 둘 다 공격 사이트/플랜 가중을 틀어 **겹치면** semi-vs-semi 공격이 무너진다(각각 단독 15/15와 달리 안 쌓임). 단독으로도 161–320 eco 칸이 정확히 경계(full/eco 0.911 / eco/full 0.089)라 fragile. 승격하려면 두 레버가 사이트 편향을 이중으로 걸지 않도록 분리하거나 compTactics 가중을 compSelection 다양성에 맞춰 완화해야 한다. (ESTIMATES-ON 새 기본 위 재게이트는 미측정 — compTactics 조사 시 ESTIMATES 켜진 기본 위에서 쟀으면 됨.)
   - **ESTIMATES**: compSelection-ON 기본 위 **세 구간 15/15**(1–160·161–320·481–640 elim 0.702/0.713/0.711, 공격 0.507/0.527/0.502), 판정 수 = compSelection 기본(세 구간 15/15), 공격 승을 세 구간 모두 VCT(0.509)로 당기고 elim VCT 밴드 내 → **기본 ON 승격 완료(§4.8)**. 우려했던 전역 blast radius는 실제로 **골든/스코어 테스트 갱신 0건**이었고, 영향은 불변식 테스트 하나(`series.test.ts` 중립 teamInputs ≡ 무입력)뿐 — 원인은 `applyTraitDelta`가 attrHook 필드를 드롭하던 **잠복 버그**(estimates OFF에선 attrHook 값 0.6=항 0이라 무해)라 엔진 수정으로 해소. `iglUtility` 게이트는 추정 능력치 트리에서 쟀던 것 — 기본 ON 이후로는 재보정 게이트 값이 기준.
7. `midControl`·`informationLayer`·`forwardHolds`: 재보정 이후 기본값 위에서 재측정. `plantTactics`+`gaze` 묶음 재보정(해체 바닥 = 리테이크 강도).
8. `wallSight` 기본화: 홀더 자세 수준 프리에임 + 스킬 ON + 재적합이 함께 가야 함. vis 재생성은 메시 보강이 전제(Icebox·Lotus 층 슬래브, Bind·Split 동일층 벽 — 메시는 사용자 로컬).

### P2 — UI·제품 후속
9. **조합 UI** — ✅ **P2-9 완료**(`claude/pv8-comps-ui2`, `comps-ui.md` §7): 원샷/인터랙티브 로딩 화면이 경기 전 `comp.options`로 양 팀 조합을 미리 계산해 표시, Match Day 샌드박스 조합 피커 추가, 상대 감독 AI 조합 선택 레이어(데스크톱에서 팀 성향으로 고르고 엔진엔 `comps.B`로 전달 — 엔진 픽과 바이트 동일), `agent-kits.ts` 충전 수 → game-data `buy.maxCharges`(생성 스크립트 `gen-agent-kits.mjs`), 가져오기 마법사 ★ 타깃 → 현재/선택 조합 요원(`recent-comps.ts`). 데스크톱 전용(`packages/*` 불변), 기본값 변경 없음. 남은 것: 샌드박스 피커는 compact(커스텀 빌더는 커리어 전술 화면만).
10. 경기 인사이트(`match-insight.md` §8): 피해 어시스트 미모델(A·KAST 낮음), 시리즈·커리어 경기에 IGL 대안·스킬 이벤트가 안 나옴, 평점 가중치·어시스턴트 문턱 미보정.
11. 커리어(`career-depth.md` §9, `career-loop.md` §4): AI 대 AI 이적은 단발 응답, 사기의 경기 반영 OFF, 월간 부분 성장(LOOP-4) 없음, 시즌마다 주전 CA 평균 약 −2.5 하락, AI 구단 임금 예산 초과, 로스터 락 없음.
12. FM_GRADE_PLAN 남은 항목: ENG-4(선수별 지식 기본 경로·상대 경제 관측 추정), ENG-9(트레이드·러크 타이밍), ENG-13, LOOP-4/5/6, UX-10–13(`research/FM_GRADE_PLAN.md` §4).

### P3 — 제품화
13. 데모 배포용 Windows/macOS 빌드(서명·공증 선택). 데이터 에디터·모드는 우선순위 낮음. Steam·상업 라이선스는 범위 밖.

## 6. 라이선스·자산 (비수익 데모 기준)

**절대 커밋하지 않는 것:** 맵 지오메트리(메시·.blend·.glb·보행 격자), 인게임 맵 파일(open-aim 레이아웃의 게임 파생 GLB·라이트맵), 게임 모델(사용자 모델 팩·덤프 `valorant_models/`), **vis-pawn 시야표**(`*.vis-pawn.json`, 게임 충돌 메시 파생 — 로컬 `~/ProjectV-assets/vis-pawn/`), 게임 이미지, Riot 글꼴·로고.

- **게임 이미지는 런타임에 valorant-api.com에서 받아 캐시**한다(요원 머리 초상, 실제 역할 아이콘, 스킬·궁극기·방어구·무기·맵 이미지) — 메인 프로세스 `pvart://` 리졸버가 `userData/game-assets`에 캐시하고(`handoff/game-assets.md`), git에 넣지 않는다. 임의로 그린 대체 아이콘은 쓰지 않는다(사용자 지시 2026-12-08). valorant-api 라이선스 미확인.
- **예외: Kingdom Archives 플레이어 카드** — 사용자 결정(2026-11-24)으로 `apps/desktop/assets/playercards/`에 커밋(공개 배포본, 원본 게임 파일 아님). 음성 라인은 폐기. 다른 자산으로 확장하지 않는다.
- 커밋된 맵 파생물(허용): `<map>.nav.json`(점·선분), `<map>.vis.json`(쌍당 1비트), `<map>.objects.json`, 구역 JSON — 출시 전 재검토(`LICENSE_AUDIT.md` §2.0b).
- 글꼴: 번들한 것은 **Barlow Condensed(SIL OFL 1.1)**뿐, 전문은 `THIRD_PARTY_NOTICES.md`. macOS는 시스템 DIN.
- open-aim: 코드 MIT(`datasets/external/open-aim/LICENSE` 동봉). 맵 파일은 게임 파생이라 로컬 클론(`~/ProjectV-assets/open-aim/`)에서만 읽는다.
- 커뮤니티 수치: VALORANT Wiki(CC BY-SA 3.0) 등 값마다 출처(`datasets/community/`). vlr.gg 스크래핑·vlr 파생 데이터셋 금지, IEEE DataPort 미사용.
- 요원·무기 3D 모델과 애니메이션은 사용자 로컬 모델 팩(FM 페이스팩 방식, `MODEL_PACKS.md`) — 앱은 받거나 배포하지 않는다. 생성 선수 이름은 오리지널, 실존 핸들과 충돌 검사.
- 판매·스팀 출시 시 이 절 전체 재검토(Riot 팬 콘텐츠 정책: 비상업 조건).

## 7. 테스트 상태 (가장 최근 세션 보고)

| 묶음 | 결과 | 출처 |
|---|---|---|
| 루트 vitest (코어 패키지) | 353 통과(4 todo) | `abilities2.md` §10 (pv9-flash-thrower 재검증) |
| match-runner vitest | 184 통과(1 skip) | `abilities2.md` §10 (pv9-flash-thrower 재검증) |
| ability-engine vitest | 34 통과 | `abilities2.md` §10 (pv9-flash-thrower) |
| career vitest | 158 통과(1 skip, quick-calibration 포함) | `vct-flow.md` §4.8 (pv9-estimates) |
| round-simulator vitest | 210 통과(1 skip, 소스 불변) | `abilities2.md` §10 (pv9-flash-thrower 재검증) |
| spatial-engine | 457 통과 | `pv7-wall-sight.md` §8 |
| 데스크톱 npm ci·build | 통과(node24) | `vct-flow.md` §4.8 (pv9-estimates) |
| 데스크톱 test:engine | 11 통과(번들=소스 바이트 동일, ESTIMATES ON) | `vct-flow.md` §4.8 (pv9-estimates) |
| 데스크톱 test:unit / test:matchday | 89 / 237 통과(fail 0) | `vct-flow.md` §4.8 (pv9-estimates) |
| 루트 pnpm -r typecheck | 통과 | `vct-flow.md` §4.8 (pv9-estimates) |
| perf 픽스처 (round-simulator) | 31.58 ms/round(31.3 대비 +0.9%, 노이즈) | `vct-flow.md` §4.8 (pv9-estimates) |
| 데스크톱 e2e / series / pack | 통과 | `comps-ui.md` §7 |

## 8. 운영 메모
- 세션 규칙(무거운 실행 잠금, `/tmp` 금지, 머지 워크트리 `~/ProjectV-assets/main-wt`, 기본 OFF 원칙, 바이트 동일 검사)은 `DEVELOPMENT_PROCESS.md` §8.
- 같은 버그를 두 세션이 따로 고치는 일이 있었다(comp-select `undefined` 튜닝 키 → NaN: abilities2·recal2 둘 다). 브리핑에 서로의 영역(policy/economy vs ability-mechanics)을 적어 둘 것.
- 새 기본값이 바뀌면 `bash tools/career/refit-quick-sim.sh`로 빠른 시뮬 재적합.
