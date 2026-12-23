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

## 7. PV8 — 리테이크 유틸 + 적 연막 통과 (브랜치 `claude/pv8-abilities-unblock`, 2026-12-22)

§6의 막힘 중 두 가지를 원리 기반으로 고쳤다(둘 다 스킬 ON 전용, OFF 바이트 동일 — 160경기 번들 SHA-256 동일 확인).

### 7.1 설치 후 수비 유틸 ≈ 0 → 고침 (§6-3)
원인은 §1 진단대로 `policy.ts commitDefuser`가 리테이크 때 수비 5명 명령을 전부 덮어써 계획 시전이 사라진 것.
단순히 `useAbility`를 남기면 리테이크 인원이 스택을 못 채워 해체가 떨어졌던(0.144→0.104) 전례가 있어, **리테이크
전용 유틸 판단**을 새 모듈 `team-engine/src/retake-utility.ts`로 분리했다. 리테이크 명령이 정해진 뒤
(`commitDefuser` 끝에서) 겹쳐 쓴다:
- **blind** 그룹이 들어갈 때 스파이크에 섬광 — 아직 접근 중인(스파이크 존에 없는) 투척자가 던져 시전 한 틱 멈춤이
  진입을 선도하고, 도착 시 실명이 유지되는 투척자(travel ≤ blind − margin)만.
- **scout** 스파이크에 정찰(홀더 위치), 접촉 때 신선하게.
- **screen** 리테이크가 노출되는 오프앵글(스파이크 옆 적 증거 존)에 연막 — 스파이크 존 자체엔 절대 안 침.
해체 담당(best)은 절대 시전 안 함, 최소 1명은 계속 스윙, 라운드당 상한 4·틱당 2. 스킬 OFF면 ability facts가 없어
`carriedOf`가 빈 배열 → no-op.
측정(40경기, 고정 조합, 스킬 ON): 설치 후 시전 **0.03 → 0.53/라운드**, 해체 0.13 → 0.135(VCT 0.16 쪽), 폭발
0.079 → 0.069, elim 0.759 → 0.747.

### 7.2 적 연막 밀고 나오기 → 섬광 통과 (§6-1·§6-4)
먼저 "적 연막 = 통과 비용"만으로 우회시켜 봤더니(route-intent, 비용 3, TACTICAL) **설치율 0.51→0.43·공격 승
0.50→0.44**로 무너지고 **감시받는 연막 출구 사망은 전혀 안 줄었다**(150→160) — Ascent에선 대체 레인도 감시받고 더
길어 우회가 템포만 깎는다. 데이터로 재설계:
- **진짜 레버는 통과하며 던지는 섬광**. `utility.ts exposures()`가 이제 **적 연막이 가로지른 레인을 노출로** 센다
  (무버가 장님으로 나옴; 전엔 연막이 노출을 숨겨 무버가 무방비로 나왔다). 팀 자기 연막은 여전히 엄폐(ownSmokedPairs).
  → 출구에 blind/scout want → `planUtility`가 섬광을 던지고 **장님이 아니라 섬광 뒤로** 통과.
- route-intent 비용은 **3 → 1(완화)**: TACTICAL 푸시가 값싼 대체 레인이 있을 때만 우회, 아니면 통과. 자기 섬광이
  덮은 연막은 비용 0.
측정(40경기 스킬 ON): 공격 승 0.53→0.50(≈OFF 0.51), 설치율 0.51→0.49, 감시 연막 출구 결투 150→132.

### 7.3 게이트 (실제 로스터, Ascent, 160경기 두 구간, `--abilities --ability-mechanics`, 고정 조합)
| 지표 | 실제 | OFF | **ON 1–160** | **ON 161–320** |
|---|---|---|---|---|
| elimination | 0.714 | 0.747/0.752 | 0.747 | 0.742 |
| bomb_detonated | 0.082 | — | 0.068 | 0.073 |
| defuse | 0.160 | 0.162/0.150 | 0.140 | 0.151 |
| time_expired | 0.043 | — | 0.045 | 0.035 |
| 공격 승 | 0.509 | 0.509/0.533 | 0.489 | 0.481 |
| 오프닝(공격) | 0.437 | 0.431/0.438 | 0.430 | 0.405 |
| pistol | 0.500 | — | 0.456 | 0.503 |
| semi/eco | 0.928 | 0.932/0.917 | 0.899 | 0.904 |
| full/semi | 0.681 | 0.682/0.688 | 0.643 | 0.660 |
| full/full | 0.500 | — | 0.497 | 0.492 |
| semi/semi | 0.500 | — | 0.526 | 0.491 |
| **full/eco** | 0.960 | 0.945 | **0.922 ✓** | **0.898 ✗** |
| **eco/full** | 0.040 | 0.055 | **0.078 ✓** | **0.102 ✗** |
| **판정** | | 15/15 | **15/15** | **13/15** |

abilities2(§5)는 두 구간 다 **13/15**(full/eco 0.898/0.888)였다. 이번에 **1–160은 15/15로 통과**(full/eco
0.922), **161–320은 13/15**로 같은 full/eco 한 칸만 걸린다(0.898, 밴드 하한 0.91에서 0.012 모자람). **두 구간
통과가 아니므로 스킬 기본 OFF 유지, 플래그 뒤 머지**(결정은 오케스트레이터).

### 7.4 남은 막힘
161–320의 **에코 수비 → 풀바이 공격**(eco/full 0.102 vs 실제 0.040): 에코 수비의 무료 연막이 아직 풀바이 공격을
잡는 비율이 높다. 1–160은 교정됐으나 161–320의 로스터 분포에서 near-miss. 섬광 통과는 섬광 충전·투척자 가용성에
달려 있어 모든 라운드를 덮지 못한다. **에코 수비 셋업은 병렬 세션 PV8-B(`claude/pv8-eco-defense`) 영역과 겹친다** —
에코 수비 쪽 교정(원거리 셋업·샷건 자리)과 함께 재게이트 권장. 상수 피팅(연막 비용·섬광 상한을 이 칸에 맞춤)은 하지 않았다.

### 7.5 성능
ms/round(team-engine 정책 경로, OFF 40경기 바이트 동일 번들, workers 1): base 4719 → branch 4789 ms/match
(**+1.5%**, 10% 이내). 추가 작업은 순수 함수·상한 루프라 라운드당 비용이 작고, OFF는 조기 반환으로 바이트 동일.

## 8. PV9-A — 에코 유틸 재측정 + 무료 충전 규칙(`claude/pv9-eco-utility`, 2026-12-22)

§7.4의 "에코 수비 → 풀바이 공격"을 원인부터 재측정하고, 발견한 과다 제공 버그를 플래그 뒤에서 고쳤다.

### 8.1 측정으로 밝힌 것 (`tools/data-validator/scripts/eco-utility-diag.mts`)
1. **스킬 게이트 베이스라인은 "고정 조합"이다.** §7.3의 수치(full/eco 0.904·eco/full 0.096, 15/15·13/15)는 `--no-comp-select --abilities --ability-mechanics` 측정값이고, 재현된다(고정 seg2 13/15). **compSelection(기본 ON) + 스킬**은 더 나쁘다: **seg1 11/15·seg2 12/15, 공격 0.560·full/full 0.558**(HANDOFF §1.1의 "조합 선택+스킬이면 공격 0.56–0.57"). 즉 스킬 기본 ON의 실제 막힘은 에코 한 칸이 아니라 compSelection에서의 공격 과다다.
2. **에코 수비 유틸 예산은 이미 규칙대로다.** 에코 수비 라운드 `defUtilCredits = 0`(유료 유틸 0), 캐스트 100%가 무료 충전(omen Dark Cover 0.92/라운드 등). "무료 시그니처만 쓰고 유료는 돈 없으면 못 삼"은 경제(`allocateSidearms`가 utility 0)·`chargedLoadout`가 이미 보장. **유일한 과다 제공은 Astra**: `boughtCharges`가 가격 0 능력에 `freeCharges`가 아니라 `maxCharges`를 공짜로 줬다(90개 중 Astra 3개만 price 0 & free<max). 그래서 compSelection에서 뽑힌 Astra가 에코에서 무료 19개(Grenade 9·Ability2 8·Ability1 2 / 60라운드)를 던졌다. 고정 조합(Omen)엔 Astra가 없어 이 버그가 안 보였다.
3. **감시받는 연막 출구 섬광 커버 = 0%** (n=17, 공격 승 0.59). `utility.ts exposures()`의 연막-출구 노출이 `contested`(적 증거로 감시를 믿는 존)일 때만 blind-want를 내서, 정보 적은 에코 수비에선 공격이 감시를 못 믿어 섬광 없이 장님으로 나온다. 1차 원인은 섬광 충전·투척자가 아니라 **감시 인지 게이트**.
4. **VCT 에코 유틸 근거: 없음.** `ability-usage-rates.json`이 명시 — 라운드당 캐스트·실행별 연막 등 프로 수치를 주는 공개 소스 없음. 레버 근거는 `ability-mechanics.json`의 `buy.freeCharges/costPerCharge/maxCharges`(구조 규칙), 상수 피팅 아님.

### 8.2 레버 (a) — 에코/세이브 무료 충전 = freeCharges (플래그 `MatchConfig.ecoUtility`, 기본 OFF)
`chargedLoadout`에 `ecoStrictFreeCharges`를 더해, 유틸 예산이 0인 라운드(에코/세이브)에서 가격 0 능력을 `buy.freeCharges`로 제한(가격>0·유틸 산 라운드·풀바이 불변). `boughtCharges`는 공유·테스트돼 안 건드림. 실제로 Astra만 움직임(에코: Ability1×1,Ability2×2,Grenade×1 → Ability2×1). `sim-batch --eco-utility`. abilityMechanics 없으면 no-op.

### 8.3 게이트 (160경기 두 구간) — 레버 (a)
- **compSelection + 스킬**: seg1 **11/15 → 13/15**(공격 0.560→0.548·full/full 0.558→0.544 통과로), seg2 12/15→12/15(semi/semi 0.559→0.528 통과, full/eco 0.864→0.884·eco/full 0.136→0.116 개선하나 미달; pistol 0.544→0.562는 레버 무관 노이즈). 남은 건 저-n 에코 2칸(full/eco·eco/full).
- **고정 조합 + 스킬**: 레버와 **바이트 동일**(Astra 없음, SHA 동일) — seg1 15/15·seg2 13/15 그대로.
- **바이트 동일**: 스킬 OFF 기본 경로(`1b4d46a7…`), 고정 조합 스킬(`723b1bdd…`) 모두 `--eco-utility` on/off 해시 동일.

### 8.4 남은 막힘 — 레버 (b)는 구현 안 함(근거만)
에코 2칸(각 밴드에서 ~0.01–0.03, VCT CI [0.007,0.195]로 최저-n)을 열려면 §8.1-3의 섬광 통과(공격이 적 연막 레인에 섬광)가 필요하나, 같은 수정이 **full/full 공격 승도 올린다**(레버 (a) 뒤 full/full 0.539–0.544, 상한 0.55에 ~0.01뿐). full/eco↑와 full/full≤0.55가 "섬광당한 결투 ≈ 확정승" 때문에 결합돼, 상수 피팅 없이 이 칸만 여는 저위험 유틸 레버는 없다. **다음 레버는 섬광 전투 비결정화**(페이드·고개 돌리기)이며 세 칸(full/eco·eco/full·full/full)을 함께 정합시키는 경로다. **스킬 기본 ON 승격은 보류 권고**(레버 (a)는 올바른 버그 수정이라 스킬 묶음 포함은 권장).

## 9. PV9 flash-combat — 섬광 전투 비결정화(`claude/pv9-flash-combat`, 2026-12-22)

§8.4가 지목한 "섬광당한 결투 ≈ 확정승"을 측정으로 분해하고, 세 칸(full/eco·eco/full·full/full)을 함께 움직이는 원리 기반 레버 `MatchConfig.flashCombat`(스킬 전용, 기본 OFF)을 넣었다. 게이트 베이스라인은 과제 경로 **compSelection(기본 ON)+`--abilities --ability-mechanics`+`--eco-utility`**이고 재현된다: **seg1 13/15**(full/eco 0.900 / eco/full 0.100, full/full 0.544), **seg2 12/15**(pistol 0.562, full/eco 0.884 / eco/full 0.116, full/full 0.539).

### 9.1 측정 — 섬광 결투 분포(`tools/data-validator/scripts/flash-duel-diag.mts`, 60경기 seed 1)
한쪽만 실명된 결투에서 **실명 안 된 쪽(섬광 쪽) 승률**을, 접촉 순간의 **잔여 실명(ms) 버킷**과 경제 칸으로 나눴다.

| 잔여 실명(ms) | n(OFF) | 섬광 승(OFF) | n(ON=flashCombat) | 섬광 승(ON) |
|---|---|---|---|---|
| 0–150 | 84 | 0.571 | 75 | 0.547 |
| 150–300 | 147 | 0.803 | 146 | 0.815 |
| 300–600 | 11 | 0.909 | 20 | 0.900 |
| 600–1000 | 18 | 0.889 | 66 | 0.985 |
| 1000–1500 | 9 | 0.889 | 29 | 1.000 |
| **1500–2500** | **78** | **1.000** | **6** | 1.000 |
| **2500+** | **77** | **1.000** | **1** | 1.000 |

- **결정성의 소재**: 잔여 실명 ≥1500 ms인 결투(OFF 155건)는 섬광 쪽 **100 % 승** — "확정승"의 정체. 150 ms 미만(84건)만 0.571로 공정하다. **버킷별 승률은 비선형이 아니라 하드블록 때문**이다: v2는 `seesEnemyAtMs = blindMs + 놀람지연`이라 실명이 **300 ms만 넘어도** 상대가 그 시간만큼 먼저 쏴 거의 진다(300–600에서 이미 0.9). 즉 비결정화는 "주어진 실명을 덜 치명적으로"가 아니라 **"긴 실명을 애초에 안 만들기"**로만 가능하다.
- **맞은 쪽은 절대 이탈 안 함**(`blindedDisengageShare` 0): 실명된 홀더가 물러나지 않고 서서 죽는다.
- **체감 실명 집계**(abilityUsed.blindMs, 대상 중 최대라 상향 편향): OFF mean **1.325 s**·p50 0.25·p90 2.75 — VCT `flash_blind_experienced` 0.56–0.72 s보다 높다(양봉: 고개 돌림 0.25 / 못 돌림 ~2.75). 과대결정의 1차 근거.

### 9.2 레버 `flashCombat`(스킬 전용, OFF 바이트 동일)
두 부분, 모두 game-data 근거(상수 피팅 아님):

**(A) 실명 기하 연속화**(`ability-engine/mechanics.ts experiencedBlindGeo`, 런타임 `round-simulator` flashOutcome에 pop 기하 전달). 이진 돌림/못돌림을 **팝의 시선 각·거리 함수**로 바꾼다. 근거 `datasets/community/ability-constants.json general:Flash`:
- `facingAwayEffect`("facing away → only a brief slight blind"): 시선 각 ≤ `flashFullConeDeg`(40°, Phoenix maxAim 35° / Skye maxYaw 52°의 중간)이면 전부, FOV 가장자리(55°)에서 `flashFacingAwayFloor`(0.12 ≈ 돌림 실명)로 선형 감소.
- `distanceFalloff`("long distance reduces duration, can reach zero"): 팝에서 1, 섬광 반경에서 `flashDistFloor`(0.1)로 선형 감소.
- 페이드 꼬리(`flashFadeMs·flashFadeBlindShare`)도 같은 계수로 축소, FT 돌림 레이스가 상한을 유지.

**(B) 연막 출구 섬광 언게이트**(`team-engine/src/utility.ts exposures`, §8.1-3 인지 게이트 해소). 적 연막을 가로지르는 레인으로 나오는 무버는 `after` 존에 적 증거가 없어도(저정보 에코) **노출로 센다**(자기 연막은 엄폐, 적 연막은 장님 진입) → 출구에 blind-want → 통과 섬광. `MatchConfig.flashCombat`이 `TeamPolicyOptions.flashCombat`→`planUtility`→`buildCtx`로 전달.

**효과(flash-duel-diag ON)**: 잔여 실명 ≥1500 ms 155→7건(기하가 긴 실명을 없앰). 체감 실명 mean **1.325→0.831 s**·p90 2.75→1.58(VCT 밴드 쪽으로 — **밴드에 맞춘 게 아니라** 기하 분포의 결과). full/full 섬광 결투 수 133→106(오프앵글 홀더가 "섬광 결투"에서 빠져 일반 결투가 됨) → full/full 공격 우위 하락, 반면 연막 출구 감시자는 근거리·정면이라 전부 실명 유지 → full/eco 보존·상승. **이것이 세 칸을 푸는 디커플링 기전.**

### 9.3 게이트 — **현재 main(ESTIMATES 기본 ON, e668d3f) 위 재게이트**
측정 중 병렬 세션이 **ESTIMATES를 기본 ON으로 승격**(e668d3f)해 스킬-ON baseline이 바뀌었다. 최신 main 머지 후 새 기반에서 다시 쟀다(160경기 두 구간, compSelection+스킬+eco-utility, `--flash-combat`):

| 칸 | 실제 | seg1 base | **seg1 fc** | seg2 base | **seg2 fc** |
|---|---|---|---|---|---|
| elimination | 0.714 | 0.731 | 0.722 | 0.730 | 0.731 |
| pistol | 0.500 | 0.544 | 0.531 | **0.597 ✗** | **0.588 ✗** |
| full/full | 0.500 | 0.543 | **0.525** | 0.516 | **0.505** |
| **full/eco** | 0.960 | **0.900 ✗** | **0.931 ✓** | **0.888 ✗** | **0.877 ✗** |
| **eco/full** | 0.040 | **0.100 ✗** | **0.069 ✓** | **0.112 ✗** | **0.123 ✗** |
| 판정 | | 13/15 | **15/15** | 11/15 | **12/15** |

- **seg1 15/15**로 통과 — full/eco 0.900→**0.931**, eco/full 0.100→**0.069**, full/full 0.543→0.525. **디커플링 확인**: full/full이 **두 구간 모두 내려가면서**(0.543→0.525, 0.516→0.505) seg1 full/eco가 크게 올랐다 — §8.4가 결합이라던 세 칸이 분리됐다.
- **seg2 11/15→12/15**: full/full은 풀렸으나(0.516→0.505) **full/eco 칸은 안 풀리고 오히려 소폭 악화**(full/eco 0.888→0.877, eco/full 0.112→0.123). ESTIMATES 기반에서는 §9.5-1의 연막 출구 섬광 커버가 0이라 (A)가 공격을 못 돕고, (B)의 full/full 완화 효과만 작동해 공격-대-에코가 전반적으로 약해졌다. seg2 pistol(0.588)은 ESTIMATES가 올린 것(base 0.597)으로 레버 무관.
- 다른 지표 악화 없음(elim seg1 0.731→0.722·seg2 0.730→0.731, 둘 다 밴드 내; defuse·opening 통과).
- (참고: ESTIMATES 승격 전 63fcf95 기반에선 seg2 fc가 full/eco 0.884→0.895로 **개선**됐었다 — ESTIMATES가 에코 수비를 상대적으로 강화해 seg2에서 (A) 미작동의 영향이 커졌다.)

### 9.4 검증
- **OFF 바이트 동일**: 스킬 ON·`--flash-combat` 없는 30경기 번들이 변경 전과 SHA 동일 — 63fcf95 기반 `1b7e768f…`, 현재 main(ESTIMATES ON) 기반 `817a0019…`, 둘 다 pre/post 일치(bundle-hash). 스킬 OFF 경로는 코드가 아예 안 돌아 자명.
- 타입체크 전 패키지 통과. vitest: ability-engine 34, round-simulator 210(+1 skip), 루트 353(team-engine 포함), match-runner 184(+1 skip).

### 9.5 남은 막힘 — 한 단계 분해
1. **seg2 full/eco 칸(핵심 블로커).** (B) 언게이트의 노출 분기는 **발화한다**(seed 161 20경기에서 68회) — 즉 §8.1-3 인지 게이트는 열렸다. 그러나 eco-utility-diag의 **감시받는 연막 출구 섬광 커버 = 여전히 0 %**(n=18, 공격 승 0.444). 분해 결론: 막힘이 **인지 게이트에서 투척자 배정·타이밍으로 이동**했다 — 노출/want는 생기나 (가용 투척자·사거리·도착 타이밍) 그 출구를 덮는 섬광이 실제로 던져지지 않는다. §8.4-②("충전 한계가 아닌 투척자 배정")의 미해결 지점. 이 때문에 seg2에서 full/eco가 안 오르고, ESTIMATES 기반에선 (B)의 공격 완화만 남아 소폭 역행한다. **다음 레버는 planUtility의 연막-출구 blind-want 서브(투척자 가용성·도착 타이밍을 무버 노출에 맞춰 보장)**다.
2. **pistol(seg2 0.588, 상한 0.55).** 베이스라인(레버 없음)도 0.597로 **이미 실패** — ESTIMATES 기본 ON이 스킬 ON 피스톨을 올렸고(스킬 OFF seg2 pistol은 통과), flashCombat이 만든 회귀가 아니다(레버 후 0.597→0.588로 미세 개선). 섬광 디커플링 영역 밖 — ESTIMATES×스킬 피스톨 상호작용 보정이 별도로 필요.

### 9.6 승격 권고 — 보류(오케스트레이터 판단)
flashCombat은 §8.4가 지목한 결합을 실제로 **분리**하고(두 구간 full/full↓), **seg1을 15/15로 통과**시킨다(ESTIMATES 기반 full/eco 0.931·eco/full 0.069). 그러나 **두 구간 15/15가 아니다** — seg2는 §9.5-1(연막 출구 섬광이 실제로 안 던져짐) 때문에 full/eco 칸이 안 풀리고, pistol은 ESTIMATES발 레버 무관 실패다. **flashCombat 레버 자체**는 원리 기반·OFF 바이트 동일·무회귀이므로 **스킬 묶음에 기본 OFF 플래그로 포함을 권장**(full/full 디커플링과 seg1 통과는 실제 이득). seg2를 넘기려면 다음 세션에서 **(a) 연막 출구 섬광 투척자 배정/타이밍**(§9.5-1, 이게 full/eco의 진짜 잠금)과 **(b) 스킬 ON×ESTIMATES pistol 보정**(§9.5-2)이 필요하다. 481–640 확인은 두 구간 통과 전이라 미실시.

## 10. PV9 flash-thrower — 연막-출구 투척자 분해 + 피스톨 분해(`claude/pv9-flash-thrower`, 2026-12-22)

§9.5-1("투척자 배정/타이밍이 잠금")과 §9.5-2(pistol)을 측정으로 분해했다. 베이스라인은 §9.3과 동일(현재 main=450befb, ESTIMATES 기본 ON, compSelection+`--abilities --ability-mechanics`+`--eco-utility`+`--flash-combat`).

### 10.1 측정 — 연막-출구 blind-want는 왜 섬광이 안 던져지나 (`tools/data-validator/scripts/flash-thrower-diag.mts`, seg2 seed 161 20경기)
`planUtility`에 **진단 싱크**(`setBlindWantDiag`, sim 중 null → 출력 바이트 동일)를 달아 모든 blind-want를 결과로 분류했다(cast / 충전없음 / 타이밍게이트 / 사거리밖 / 전원교전중). smoke-exit want 159건:

| 결과 | 비율 | 뜻 |
|---|---|---|
| cast (던짐) | 18.2 % | 섬광 명령이 나감 |
| 사거리밖(out_of_range) | 30.2 % | 자유 투척자 중 **그 레인에 닿는 사람이 없음** |
| 충전없음(no_flash_carried) | 27.7 % | 자유(비교전·비busy) 선수 중 섬광 가진 사람 없음 |
| 타이밍게이트(timing_gate) | 23.9 % | 섬광 가졌으나 abilityFor가 거름(실명이 노출보다 짧음) |
| 전원 busy/교전 | 0 % | — |

**명령 덮어쓰기 가설은 기각**: `commitPlanMovement`·committed 경로 모두 `c.kind === "useAbility"`를 보존(policy.ts:1883·1934) — 투척 명령은 하위 commit에 안 지워진다.

**끝까지 추적(cast → 실제 실명)**: `traceEngagements`로 watched smoke-exit engagement을 세니(모든 라운드) **74건, 수비(감시자) 실명 커버 0 %, 공격 승 0.284**. open(비감시) exit는 n=125, 실명 7.1 %, 공격 승 0.421. **즉 cast가 18 % 나와도 감시자에겐 0 %가 전환된다.**

### 10.2 진짜 원인 — 레인이 섬광 실명보다 길다 (타이밍/기하 불가능)
엔진은 섬광 실명을 **던진 순간**(퓨즈 없이) `origin` LOS 내 대상에 적용하고 `blindMs`(≤2.25 s) 지속한다(engine.ts:95, simulator.ts:812·823). 그런데 `exposures`의 smoke-exit 노출 `etaMs`는 **`next` 도착 시각**(연막 통과 전)이라, 게이트가 mover가 `next`에서 (blind−margin)≈1.5 s 떨어졌을 때 섬광을 던지게 한다 — mover는 거기서 `next→after` 레인을 더 건너야 감시자에게 노출되는데, **그 레인 횡단시간(`shortestTravelTimeMs(next, after, "run")`)이 측정상 3,678–5,731 ms**(min 3.68 s·median 3.68 s·max 5.73 s, n=38)다. **어떤 섬광(최대 2.25 s)도 3.7 s+ 레인을 못 덮어** 공격이 실제로 나올 땐 이미 꺼져 있다 → watched 커버 0 %. open exit가 7 %로 조금 높은 건 mover가 이미 출구에 가까운 경우뿐이다.

결론: §9.5-1이 "투척자 배정/타이밍"이라 한 잠금의 **1차 원인은 배정/충전/사거리/덮어쓰기가 아니라, 연막-출구 레인이 섬광 실명보다 길다는 기하·엔진(즉시실명·무퓨즈) 불가능성**이다. Ascent의 "zone one-hop"은 종종 긴 레인(3.7 s+)이라, (B) 언게이트가 세는 "적 연막이 next↔after 시야를 막음"은 "짧은 연막 출구 스텝"이 아니라 **먼 시야선 위의 연막**을 자주 가리킨다.

### 10.3 레버 — 커버 불가능한 긴 레인엔 (B)를 발화시키지 않음 (스킬 전용, OFF 바이트 동일)
`exposures`의 flashCombat smoke-exit 분기를 **mover가 `next`에 진입하기 직전(`nextArrivalMs ≤ DECISION_STEP_MS`=500)일 때만** 발화시키고, 노출 `etaMs`를 **레인 횡단시간**으로 둔다. 그러면 `abilityFor`가 **횡단보다 긴 실명을 가진 섬광만** 던지게 되어(즉시 실명이 횡단 내내 감시자에 유지), 커버 불가능한 긴 레인에선 (B)가 **아예 안 던진다**(Ascent에선 모든 레인이 그러함 → §9.3이 지적한 "(B)가 2 s 섬광을 3.7 s 레인에 낭비해 seg2를 0.888→0.877로 역행"시킨 낭비가 사라진다). 짧은 레인이 있는 맵에선 진입 직전에 제대로 던진다 — 상수 피팅 아님(레인 길이 vs 실명 지속이라는 물리).

**게이트(160경기 두 구간, 현재 main 위, `--flash-combat`)**:

| 칸 | 실제 | §9.3 seg1 | **10.3 seg1** | §9.3 seg2 | **10.3 seg2** |
|---|---|---|---|---|---|
| full/eco | 0.960 | 0.931 ✓ | **0.911 ✓** | 0.877 ✗ | **0.896 ✗** |
| eco/full | 0.040 | 0.069 ✓ | **0.089 ✓** | 0.123 ✗ | **0.104 ✗** |
| pistol | 0.500 | 0.528 ✓ | **0.528 ✓** | 0.588 ✗ | **0.594 ✗** |
| 판정 | | 15/15 | **15/15** | 12/15 | **12/15** |

seg1 15/15 유지, **seg2 eco 두 칸이 통과 쪽으로 이동**(full/eco 0.877→0.896·eco/full 0.123→0.104, 각 상한에서 ~0.014까지)하나 여전히 미달, pistol은 레버 무관. 저-n 에코 칸이라 §9.3 대비 차이는 대부분 재샘플 노이즈 범위지만(코드 변경이 RNG 소비를 바꿔 시드-결과 매핑이 다름), **(B)의 섬광 낭비 제거는 원리상 옳다**(못 덮을 섬광을 안 던짐). seg1 에코 칸은 밴드 경계(0.911/0.089, §9.3의 저-n 칸과 동일하게 fragile).

### 10.4 측정 — 피스톨(seg2) 분해 (`tools/data-validator/scripts/pistol-diag.mts`, seed 161 100경기=200피스톨)
| 변형 | pistol 공격 승 | 공격 유틸/R | 수비 유틸/R | elim 비율 |
|---|---|---|---|---|
| 스킬 ON · **ESTIMATES OFF** | **0.525 ✓** | 4.29 | 3.34 | 0.705 |
| 스킬 ON · **ESTIMATES ON** | **0.610 ✗** | 4.26 | 3.30 | 0.720 |

(참고: 스킬 OFF·ESTIMATES ON pistol은 HANDOFF 기본경로 0.497로 통과.) **ESTIMATES가 스킬-ON 피스톨 공격 승을 +0.085 올린다.** 유틸 캐스트 수는 거의 불변(공격 4.29→4.26)이라 **구매·크레딧 차이가 아니라**, ESTIMATES가 같은 유틸·듀얼을 **능력치로 증폭**(attrHooks: agentMastery→캐스트 윈드업, 유틸 attr→효과 반경 등)한 결과다. 공격 유틸량(4.3)이 수비(3.3)보다 많아 증폭 이득이 공격에 더 실린다. **스킬 OFF(0.497)·ESTIMATES OFF(0.525) 각각은 통과, 둘이 겹칠 때만 초가산적으로 0.61로 실패** — seg2 로스터 특이(seg1 pistol은 0.528로 통과).

### 10.5 피스톨 레버 — 미구현(근거만, 블라스트 레이디어스)
근거 있는 후보는 **스킬-ON 피스톨에서 능력-능력치 증폭(attrHooks)을 완화**(피스톨 라운드는 권총 고살상·고분산이라 능력치 차가 실제로 덜 결정적)이나, ① attrHooks·ESTIMATES는 **스킬과 무관한 전역 기본 ON**이라 피스톨 조정이 통과 중인 기본경로(피스톨 0.497)·다른 라운드에 번지고, ② 상수 피팅 위험이 크다. 따라서 **레버는 구현하지 않고 분해만 기록**(task "근거 있는 레버 1개까지만" — 깨끗한 저위험 레버 없음). seg2는 pistol + 에코 2칸으로 15/15 불가이므로 **스킬 기본 ON 승격은 보류**(오케스트레이터 판단). 481–640 확인은 두 구간 통과 전이라 미실시.

### 10.6 검증
- **OFF 바이트 동일**: 스킬-ON·`--flash-combat` 없는 30경기 번들이 변경 전/후 SHA 동일, 그리고 §9.4의 현재-main 해시(`817a0019…`)와 **완전 일치**(bundle-hash). flashCombat 분기·null 기본 진단 싱크 밖은 안 건드림.
- 타입체크 전 패키지 통과. vitest: 루트 353(+4 todo, team-engine 포함), round-simulator 210(+1 skip), ability-engine 34, match-runner (아래 §7 테스트 상태).
- 신규 도구: `flash-thrower-diag.mts`(blind-want 결과 분류 + watched/open smoke-exit 커버), `pistol-diag.mts`(변형별 피스톨 분해). 둘 다 report-only, 게이트 미판정.

## 11. PV9 pistol-abilities — 피스톨 ESTIMATES×스킬 채널 분해(`claude/pv9-pistol-abilities`, 2026-12-23)

§10.4·§10.5가 남긴 질문("ESTIMATES가 스킬-ON 피스톨 공격 승을 올리는데, 바꾸는 능력치 중 **무엇**이 스킬과 곱해지는가 — 유틸 사용/숙련이 스킬 효과 크기·명중에 **이중 반영**되는 버그인가, 원리상 정당한 효과인가")을 **코드 정적 추적 + 채널별 제로화 측정**으로 분해했다. 베이스라인은 현재 main(34b771b, flash-combat·flash-thrower·eco-utility 모두 머지됨 — HANDOFF §2는 이 점에서 stale). **결론: 이중 반영 버그가 아니다. 깨끗한 저위험 레버 없음 → 정직 보고, 기본값 변경 없음.**

### 11.1 정적 추적 — 각 추정 능력치는 엔진 항 1개만 읽는다 (이중 반영 없음)
- **attrHooks 불변식**(`attr-hooks.ts`): 능력치 1개 → 항 1개. `utilityUsage → attrSpec 반경`(`simulator.ts:1453` attrSpec), `agentMastery → attrSpec 윈드업`뿐. **둘 다 결투 명중(hitChance/headshot)을 안 읽는다.** 결투(`combat-engine/skills.ts`)가 읽는 능력치는 `weaponControl`(spray, attrHook 항), `crosshairPlacement`(leg·조준, crosshairPlacement는 추정 대상 아님), `movement`(스톱타임·이동명중, base), 그리고 측정 능력치 `aim`/`tracking`/`reaction`/`firstBulletAccuracy`. **즉 `utilityUsage`·`agentMastery`가 "스킬 효과 크기"와 "명중"에 동시 반영되는 경로는 코드에 없다** — 과제가 지목한 이중 반영 가설은 정적으로 **기각**.
- ESTIMATES가 바꾸는 능력치 중 **결투에 들어가는 것은 `movement`·`weaponControl`과 `gameSense`(=mean(impact, 추정 mapAwareness))뿐**. `movement`은 base 경로(attrHooks 무관)로 스톱타임·이동명중 둘에 들어가나, 이는 ESTIMATES 이전부터 있던 **서로 다른 두 물리 효과**(언제 멈추나 vs 움직이며 맞히나)라 이중 반영이 아니다.

### 11.2 측정 — 채널별 제로화(`pistol-attr-diag.mts`·`pistol-paired-diag.mts`, report-only)
`tuning.attrHooks`에 `Partial<AttrHookParams>`를 넘겨 ESTIMATES는 켠 채 **개별 채널 계수만 0**으로 만들어(추정 스프레드는 있으나 그 채널이 작동 못 함) 기여를 귀속. 피스톨은 라운드 1(+13), `--max-rounds 1`은 라운드1 피스톨만(RNG 동일 → 바이트 동일, ~12× 빠름). paired는 같은 시드에서 변형을 돌려 라운드별 승패 플립만 세어 분산을 줄인다.

**양쪽 피스톨(라운드1+13, n=320):**

| 변형(스킬 ON·ESTIMATES ON, attrHook 채널만 변경) | seg2 피스톨 공격 승 | seg1 |
|---|---|---|
| `estOff(ref)` (ESTIMATES OFF → attrHooks 무력) | 0.563 | 0.519 |
| `full` (기본 attrHooks) | **0.597** | **0.544** |
| `noAttrHooks` (attrHooks 전부 OFF, base-ESTIMATES만) | 0.578 | 0.563 |
| `noAbilityTerms` (utilityUsage 반경 + agentMastery 윈드업 = 0) | 0.575 | 0.506 |

**paired(라운드1, n=160, full 대비 순플립):**
- `noAbilityTerms`: seg2 **net −1**, seg1 **net −1** — **능력 효과 크기 채널(유틸 반경·숙련 윈드업)은 피스톨 공격 승에 순 기여 ≈ 0.** (과제 이중 반영 가설 측정으로도 **기각**.)
- `noAttrHooks`: seg2 net +2(attrHooks가 공격 −2만큼 기여), seg1 net **−6**(attrHooks가 공격 +6 깎음) — **attrHooks 전체 효과는 작고 구간별 부호가 반대** → 계통적 공격 증폭기가 아니다.
- 일관된 리프트는 **base-ESTIMATES 채널**(결투의 추정 `movement`, `gameSense`의 추정 mapAwareness, 결정 프로파일)에서 온다: seg2 ref 0.563 → noAttrHooks 0.578(+0.015), seg1 ref 0.519 → noAttrHooks 0.563(+0.044).

### 11.3 161–320 "로스터 민감도"의 정체 — 같은 대진, 시드가 다를 뿐
- **seg1·seg2는 팀 대진이 완전히 동일하다**: `sim-batch pairFor(i) = [teams[(2i)%L], teams[(2i+1)%L]]`로 대진은 **매치 인덱스 i(0–159)만의 함수**, 시드는 RNG만 준다. 조합(comp)은 `chooseComp`가 `deriveSeed(seed, "comp-A/B")`로 뽑아 **시드 의존** — 같은 팀이 seg1·seg2에서 다른 조합을 낼 수 있으나, 같은 풀·같은 softmax의 **다른 실현값**일 뿐 구조적으로 다른 상대가 아니다.
- 결정적 증거: **ESTIMATES를 꺼도 seg2 피스톨이 seg1보다 뜨겁다**(ref 0.563 vs 0.519, 동일 대진). 즉 seg2의 피스톨 과열은 ESTIMATES/스킬이 만든 게 아니라 **161–320 시드 뽑기(조합 실현 + 결투 RNG)의 성질**이고, ESTIMATES는 그 위에 **양 구간 거의 같은 +0.03**(seg1 +0.025·seg2 +0.034)을 얹을 뿐이다. 저-n 셀(피스톨 판정 ±0.05 밴드)에서 seg1이 0.528로 들어오고 seg2가 0.594로 넘는 것은 **샘플링 취약성**이지 특정 팀·요원 구조가 아니다.

### 11.4 게이트 — 현재 main(34b771b), 풀 스킬 묶음
`--abilities --ability-mechanics --eco-utility --flash-combat`(compSelection·attrHooks·ESTIMATES 기본 ON), sim-batch 160경기 두 구간, `economy_matchup` 팀 관점, 판정 tol ±0.05(실제값 기준).

| 셀 | 실제 | tol 밴드 | seg1 | seg2 |
|---|---|---|---|---|
| pistol | 0.500 | [0.45, 0.55] | 0.528 ✓ | **0.594 ✗** (+0.044) |
| full/full | 0.500 | [0.45, 0.55] | 0.526 ✓ | 0.494 ✓ |
| full/eco | 0.960 | [0.91, 1.0] | 0.911 ✓ | **0.896 ✗** (−0.014) |
| eco/full | 0.040 | [0, 0.09] | 0.089 ✓ | **0.104 ✗** (+0.014) |
| elimination | 0.714 | ±0.04 | 0.722 ✓ | 0.730 ✓ |
| side_winrate(공격) | 0.509 | ±0.04 | 0.510 ✓ | 0.540 ✓ |
| **판정** | | | **15/15 ✅** | **12/15 ❌** |

§10.3의 "10.3 seg2"(pistol 0.594·full/eco 0.896·eco/full 0.104)를 현재 main에서 **그대로 재현**. **두 구간 15/15가 아니므로 스킬 기본 ON 제안은 보류(HOLD), 481–640 확인은 게이트 전제 미충족으로 미실시.**

### 11.5 두 블로커의 성격 — 레버 안 만든 이유
1. **피스톨(seg2 0.594).** base-ESTIMATES가 주는 선수 스프레드를 스킬(섬광)이 공격 쪽에 실어(공격 유틸/R 4.3 > 수비 3.3, §9.1 섬광 과대결정이 유틸 우위를 결투 승으로 전환) 피스톨에서 공격을 올린다 — **원리상 정당**이고 **이중 반영 버그 아님**(§11.1–11.2). 피스톨만 겨냥해 ESTIMATES/attrHooks를 깎으면 ① **전역 blast radius**(둘은 스킬과 무관한 엔진 기본값, 기본경로 피스톨 0.497·0.528은 **통과 중**이라 깎으면 깨짐)이고 ② **seg2 시드 뽑기에 상수 피팅**이다(§11.3). → **레버 미구현, 분해만 기록.**
2. **에코 두 칸(full/eco 0.896·eco/full 0.104, 각 ~0.014 미달).** 피스톨과 무관한 **flash-thrower 잔여**(§10.3·§9.5-1): 연막-출구 레인 횡단시간(3.68–5.73 s)이 섬광 실명(≤2.25 s)보다 길어 감시 출구를 못 덮는 기하·엔진 불가능성. 저-n 셀이라 §10.3 대비 차이는 대부분 재샘플 노이즈. 별도 경로(짧은 레인 맵/퓨즈 모델)가 필요하고 상수 피팅 없이 이 칸만 여는 저위험 레버는 없다.

### 11.6 검증
- **바이트 동일(자명)**: 엔진 패키지 소스 **무수정** — 추가분은 report-only 도구 2개(`pistol-attr-diag.mts`·`pistol-paired-diag.mts`)뿐. 스킬 OFF·ON 모두 현재 main과 동일 코드 경로.
- 루트 `pnpm -r typecheck` exit 0, 루트 vitest **353 통과(+4 todo)**. 패키지 소스 미변경이라 바뀐 패키지 없음(데스크톱 빌드·재게이트 불필요 — 기본 경로 불변).
- 신규 도구: `pistol-attr-diag.mts`(채널별 제로화 변형), `pistol-paired-diag.mts`(동일 시드 paired 플립). 둘 다 report-only, 게이트 미판정.
