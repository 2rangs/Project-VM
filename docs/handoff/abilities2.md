# 인수인계 — 스킬 사실성 2단계 (브랜치 `claude/pv7-abilities2`)

작성 2026-12-07. 출발 origin/main c3dfc8d. push·merge 안 함.

목표: `--abilities --ability-mechanics` 경기를 스킬 OFF 기본값만큼 사실적으로 만들어 스킬을 기본 ON으로
내보낼 수 있는지 판정한다. 결과·판정은 §5, 남은 문제는 §6.

## 0. 한 줄

스킬 ON 경기의 왜곡은 거의 전부 **"섬광 = 확정 패배"**(섬광 맞은 결투 401/401 공격 승)에서 나왔다. 섬광을
"고개 돌리기 경쟁(FT) → 체감 실명(FB) → 일반 반응"으로 바꾸자 공격 우위가 사라지고 반대로 수비가 이겼는데,
원인은 **스모크 밖으로 나오는 공격수를 시야 전체(±51°)로 지켜보는 수비**(첫 결투의 41 %가 이것, 공격 승 0.17)였다.
조준선 원뿔(SW)로 좁히고, 고개 돌린 수비의 재조준 시간(FR)을 넣고, 충전 수·라운드별 구매(CB)를 실제 값으로
바꾸니 40경기에서 14/15(고정 조합)·12/15(조합 선택)까지 왔다. 160경기 판정은 §5.

## 1. 진단 (40경기, 시드 1–40, `abilities-diag.mts`)

| 증상 | 측정 | 원인 |
|---|---|---|
| 공격 승 0.701, 오프닝 0.586 (기존 v1) | 섬광 맞은 수비가 낀 결투 401/401 공격 승 | `flashBlindMs > 0` 이면 전투 모델이 반응 +700 ms, 결투 내내 명중률 ×0.15 |
| comp-select 경기가 전부 chamber/neon/omen/sage/sova | `chooseComp` 효용이 NaN | `match.ts`가 넘긴 `MatchConfig.tuning`의 `undefined` 키가 `COMP_CHOICE_DEFAULTS`를 덮어씀 → 모든 후보 NaN → 마지막 후보 (수정: `comp-select.ts scoreComps`) |
| v2 섬광 후 공격이 반대로 약함 (오프닝 0.32) | 첫 결투의 41 %가 "스모크에서 나오다 지켜보던 수비에게" (공격 승 0.17) | 스모크 가장자리 감시 판정이 수비의 시야각 전체(±51.5°) — v1에선 확정 섬광이 감시자를 지워서 가려져 있었음 |
| 충전 1개 | 모든 스킬 1회 | `defaultCharges` 1, `paidAbilities`가 유틸 지출 > 0이면 키트 전체 |
| 설치 후 수비 유틸 ≈ 0 | 설치 후 시전 0.03/라운드 | 리테이크 명령(`commitDefuser`)이 수비 5명의 명령을 전부 덮어씀 (§6 — 시도했다가 되돌림) |

## 2. 추가한 공식 (모두 `packages/ability-engine/src/mechanics.ts`, 런타임 `round-simulator/src/ability-mechanics.ts`)

튜너블: `MatchConfig.tuning.abilityMechanics` (`AbilityMechanicsTuning`). 부품별 끄기: `disabled: ["flash" | "concuss" | "charges" | "smokeEdge"]`.

| 이름 | 공식 | 속성 → 결과 | 튜너블(기본) | 출처 |
|---|---|---|---|---|
| **FT** 섬광 고개 돌리기 | P(turn) = 1 − exp(−W / (RT·(1.6 − gameSense))), W = 그 섬광의 예고 시간, RT = lerp(260, 140, reaction) ms | 반응·게임 센스 좋을수록 돌림. 예고 긴 섬광(Paranoia 625 ms)은 잘 피함 | `flashTelegraphMs` (400, 표에 없을 때) | W: KAY/O 0.3 s · Breach 0.5 s · Skye 0.3 s · Gekko 0.35 s · Curveball 0.6 s · Blindside 0.6 s · Fakeout 0.6 s · Arc Rose 0.5 s · Leer 0.4 s · Paranoia 12.5 m / 20 m/s (VALORANT Wiki 각 스킬 표, `ability-constants.json`) |
| **FB** 체감 실명 | 돌림: min(명목, 250 ms); 못 돌림: 명목 + 페이드 × 0.5 | 실명이 끝나면 "먼저 못 본 사람"처럼 놀람 지연(SURPRISE_DELAY_MS·(1 − 정보))으로 재발견 — 명중률 ×0.15 없음 | `flashTurnedBlindMs` (250), `flashFadeMs` (1000), `flashFadeBlindShare` (0.5) | 페이드 1 s: VALORANT Wiki "Flash" 상태 효과 |
| **FR** 돌린 뒤 재조준 | 고개 돌린 수비는 팝부터 DS = `displaceResetMs`·(1.4 − 0.8·positioning) 동안 남은 시간만큼 반응 지연 | 포지셔닝 좋을수록 빨리 각을 되찾음 | `displaceResetMs` (600) | manual-approx (180° 회전 + 크로스헤어 재배치) |
| **CZ** 기절(concuss) | 시야 유지; 반응 +`concussReactionMs`·min(1, 남은/1000)·(1.3 − 0.5·clutch); 이동 × 0.5 | 침착(clutch)할수록 덜 손해 | `concussReactionMs` (400), `concussSpeedScale` (0.5) | Fault Line 2.5 s, Relay Bolt 2.5 s, Sonic Sensor 2.5 s (Wiki) |
| **CB** 충전·라운드 구매 | 무료 충전(시그니처 1, 가격 0 스킬 전부) + `PlayerBuy.utility` 크레딧으로 한 개씩: 모든 스킬 1개(섬광 → 연막/벽 → 화염/감속 → 정찰 → 기타, 같은 순위는 싼 것) → 두 번째 충전 | 피스톨 400으로 섬광 1개만, 풀바이는 전 충전 | `disabled: ["charges"]` | 충전 수·가격: 공식 위키 Abilities 표 (`tools/catalog-builder/data/ability_facts.json`) |
| **SW** 스모크 가장자리 감시 | 감시 = 정지·비실명 + 나오는 사람이 조준 원뿔 안: 반각 = `smokeWatchConeDeg`·(0.5 + crosshairPlacement) | 크로스헤어 좋을수록 더 넓은 가장자리를 지킴 | `smokeWatchConeDeg` (12) | 4.5 m 스모크를 10 m에서 보면 ±24° — 조준선은 그 일부만 덮음 (manual-approx) |

이미 있던 v1 공식(라인업·투척 오차·장치 파괴·정보 전달)은 그대로.

### 2.1 데이터
- `datasets/community/ability-constants.json`: 29개 스킬 추가(총 66), VALORANT Wiki(fandom, CC BY-SA 3.0) 스탯 표에서 2026-12-07 수집, 값마다 출처·패치·신뢰도.
- `packages/game-data/data/ability-mechanics.json` (`tools/ability-mechanics/build_mechanics.py`): 레코드 90개. 새 필드 — `flash.telegraphMs`, `buy {maxCharges, costPerCharge, freeCharges}`(전 스킬), `movement`(Tailwind·Updraft·Blast Pack·High Gear·Shrouded Step·Gatecrash·Rendezvous), `trap`(Alarmbot·Turret·Trapwire·Spycam·Sonic Sensor·Trademark), `heal`(Healing Orb·Regrowth·Devour), `barrier`(Barrier Orb·Barrier Mesh·Fast Lane·Blaze). **movement/trap/heal/barrier 레코드는 데이터만 있고 엔진은 아직 안 읽는다** (§6).

### 2.2 시각 계약 (docs/handoff/ability-visuals.md 보강)
- `abilityCast.targets[]`의 `durationMs`는 이제 **대상별 체감 실명**(FB). 새 선택 필드 `turnedAway: boolean` — 섬광을 피한(고개 돌린) 대상. 표시 제안: 짧은 흰 테두리만.
- `abilityUsed.blindMs` = 대상 중 최대 체감 실명.
- 기절 전용 스킬(Fault Line 등)의 대상은 `effect: "concussed"`, `durationMs` = 기절 시간 (기존과 같음, 이제 실명 아님).
- 엔진 이벤트 `flashApplied`에 `effectType: "concuss"` 가 생김 (기절 시작).

## 3. 고친 버그
- **comp-select**: `scoreComps`가 `undefined` 튜닝 키를 기본값 위에 펼쳐 NaN → 모든 팀이 같은 대체 조합. (`packages/match-runner/src/comp-select.ts`)

## 4. 진단 도구
`tools/data-validator/scripts/abilities-diag.mts --matches N [--seed-start S] [--comp-select] [--off] [--no-mechanics] [--tuning JSON]` —
첫 결투 태그(first-sight · preAim · smokeExit watched/open · 거리 · 시간 · crossfire), 실명 버킷별 결투, 설치 전/후 결투, 스킬별 라운드당 시전.

## 5. 게이트

명령: `sim-batch.mts --matches 160 --seed-start {1,161} --workers 2 --abilities --ability-mechanics [--comp-select]` (이 브랜치, origin/main a2ca34d 병합 후).
스킬 OFF 기본값은 `docs/handoff/recalibrate.md` §3의 160경기 값(두 구간 15/15; 이 브랜치는 OFF 경로를 바꾸지 않음 — 모든 변경이 `abilityMechanics` 또는 `compSelection` 뒤).

| 지표 | 실제 | OFF 1–160 | **ON 1–160** | **ON 161–320** | ON+CS 1–160 | ON+CS 161–320 |
|---|---|---|---|---|---|---|
| elimination | 0.714 | 0.747 | 0.748 | 0.745 | 0.762 ✗ | 0.756 ✗ |
| detonated | 0.082 | — | 0.072 | 0.073 | 0.071 | 0.081 |
| defuse | 0.160 | 0.162 | 0.144 | 0.144 | 0.141 | 0.133 |
| time expired | 0.043 | — | 0.036 | 0.037 | 0.026 | 0.030 |
| 공격 승률 | 0.509 | 0.509 | 0.498 | 0.515 | 0.558 ✗ | 0.569 ✗ |
| 오프닝(공격) | 0.437 | 0.431 | 0.419 | 0.408 | 0.480 ✗ | 0.471 |
| 피스톨 | 0.500 | 0.497 | 0.491 | 0.528 | 0.544 | 0.553 ✗ |
| semi vs eco | 0.928 | 0.932 | 0.913 | 0.902 | 0.935 | 0.899 |
| full vs semi | 0.681 | 0.682 | 0.659 | 0.674 | 0.682 | 0.697 |
| full vs full | 0.500 | — | 0.503 | 0.518 | 0.550 ✗ | 0.537 |
| semi vs semi | 0.500 | — | 0.524 | 0.514 | 0.546 | 0.535 |
| **full vs eco** | 0.960 | 0.945 (eco/full 0.055) | **0.898 ✗** | **0.888 ✗** | 0.943 | 0.889 ✗ |
| 통과 | | 15/15 · 15/15 | **13/15** | **13/15** | 11/15 | 10/15 |

(✗ = 하네스 판정 실패. full vs eco / eco vs full은 같은 칸의 양면이라 실패 2개 = 문제 1개.)

40경기 반복 기록(시드 1–40, 고정 조합 / 조합 선택): v1 6/15·7/15 → FT·FB·CB·CZ 12/15·12/15 → +SW 14/15·12/15 →
+FR(600) 12/15·10/15 → +FR(300) 10/15·10/15(작은 칸 잡음) → 160경기 위 표.

### 5.1 판정 — **기본 OFF 유지**

고정 조합 ON은 두 구간 모두 **full vs eco 한 칸**(eco가 풀바이를 0.10–0.11 이김, 실제 0.04, OFF 0.055)만 걸린다.
조합 선택(`--comp-select`)까지 켜면 공격이 0.56–0.57로 세고 elimination이 상한을 넘는다(OFF+CS도 elimination은
0.757–0.758로 걸렸었음, recalibrate §3). "모든 지표에서 OFF 기본값보다 나쁘지 않다"가 아니므로
`enableAbilities` · `abilityMechanics`는 **기본 OFF 그대로** 둔다 (career/series/one-shot 경로 변경 없음).

## 6. 남은 문제

1. **full vs eco (기본 ON을 막는 유일한 칸, 고정 조합).** `abilities-diag.mts` 60경기(시드 1–60, 라운드 tier 기준, 피스톨 제외): **수비 eco가 풀바이 공격을 7/61 (11 %)** 이김 — OFF는 1/49 (2 %).
   공격 eco는 3/55 대 OFF 3/57로 그대로. 수비 eco가 쓰는 건 무료 충전뿐(Omen Dark Cover 60회 = 거의 매 라운드, KAY/O ZERO/point 11,
   Sova Recon 6, KJ Turret 4) — 추정(eco 라운드별 결투 태그는 아직 안 나눔): 무료 연막으로 공격 진입로를 막고, 공격이 그 연막을 그냥
   통과해 나오다 근거리에서 권총에 잡힌다 (4번과 같은 뿌리). 무료 시그니처 자체는 실제 규칙(라운드마다 1개)이므로 빼는 건 답이 아니고, 공격이 적 연막을 통과 대신
   우회·대기·섬광으로 다루게 하는 것이 다음 작업이다.
2. **조합 선택 + 스킬**: 실제 맵 조합(듀얼리스트·섬광 2–3개)이면 공격 0.56–0.57, full vs full 0.55. FT/FB가 섬광을
   사실적으로 만들었지만 섬광 수가 늘면 공격 쪽으로 기운다. 수비 유틸(설치 후·리테이크)이 없는 것과 같은 뿌리로 본다(3).
3. **수비 설치 후 / 리테이크 유틸 ≈ 0.** `team-engine policy.ts commitDefuser`가 설치 후 수비 5명의 명령을 전부 덮어써
   `planUtility`의 시전이 사라진다. `useAbility`를 남기도록 고쳐 봤더니(40경기) 해체 0.144 → 0.104, eco 칸이 나빠져
   되돌렸다 — 리테이크 이동 순서(시전 한 틱 동안 멈춤)·리테이크 전용 유틸 판단(스파이크 주변 섬광/연막)이 같이 필요하다.
   team-engine 리테이크는 recal2 세션 영역과 겹쳐 손대지 않았다.
4. **스모크 밖으로 밀고 나오는 공격.** SW로 감시 판정은 좁혔지만, 공격이 수비의 지연 연막(Omen 등)을 그냥 통과해
   나오는 일 자체가 여전히 많다(10경기에서 첫 결투 89/225). 연막 앞에서 기다리기(SP: 인내 = 6 s·(0.5 + gameSense),
   시계 허용 시)를 넣어 봤더니 설치율 0.43 → 0.25로 무너져 되돌렸다. 경로 계획에서 적 연막을 "통과 비용"으로 다루고
   다른 길을 고르는 쪽(이동 계획 = team-engine/route-intent)이 맞다.
5. **데이터만 있고 엔진이 안 읽는 것**: `movement`(대시는 여전히 `placeInZone` 순간이동 — `MovementSpec`의 거리·시간·
   `speedScale`로 바꿀 자리는 `simulator.ts` movement 분기와 런타임 `boosts`/`speedScale`), `trap`(Alarmbot·Turret·
   Trapwire·Spycam·Sonic Sensor·Trademark — 지금은 v1 장치/영역 경로), `heal`, `barrier`(Sage 벽 등은 v1 `wallLine`
   시야 차단뿐, 이동 차단 없음). 몰리 변위(DS 공식은 FR에만 쓰임)·디코이·궁극기(Lockdown·Resurrection·From the Shadows
   상수는 수집함)도 미구현.
6. 충전(CB)이 들어가 피스톨 라운드 유틸이 줄었다(400 크레딧 = 섬광 1개 등). 경제 모델(`economy.ts`)이 유틸에 쓰는
   크레딧 배분은 그대로 — 유틸 구매 우선순위를 선수 역할별로 두는 것은 경제 세션과 맞춰야 한다.
