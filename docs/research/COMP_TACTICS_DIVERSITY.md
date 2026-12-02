# PROJECT V — 조합·맵별 전술 다양성 (COMP_TACTICS_DIVERSITY.md)

> 분석 우선 문서. 작성: `claude/pv7-comp-tactics` (main 9c093f5 기준). 비상업 데모.
> 측정 도구: `tools/data-validator/scripts/sim-batch.mts` (라운드별 `tactics` 필드는 이 브랜치에서
> **report-only로 추가**했고, 기본 시뮬레이션 결과는 바이트 동일 — §A.2에서 검증).
> 비교 기준은 **저장소 내부 데이터만** 사용한다. vlr.gg 스크래핑/파생 금지. 근거 없는 값은 "근거 없음"으로 명시.

## 0. 요약 (핵심 결론)

사용자 질문: "맵마다, 우리 조합과 상대 조합마다 공격 계획·수비 배치가 실제 프로 분포처럼 달라지는가?"

측정·코드 조사 결과 **세 가지 사실**:

1. **조합(요원 5명)은 전술 결정에 전혀 영향을 주지 않는다.** 전략 선택 함수 `selectStrategy()`
   (`packages/team-engine/src/igl.ts:139`)의 입력은 경제(에코/풀), 적 사이트 편향(belief/관측),
   상대 성향(cross-round), 맵 mid 가치, 시드 RNG뿐이다. **요원·조합은 가중치 어디에도 들어가지 않는다.**
   게다가 배치 하네스는 두 팀 모두 고정 조합 `ASCENT_COMP = [omen, sova, kayo, killjoy, jett]`
   (`match-runner/src/abilities.ts:20`)로 돌리므로, **현재 조합 민감도는 구조적으로 정확히 0**이다.
2. **사이트 선호가 맵별로 달라지지 않는다.** 2-사이트 맵에서 공격 실행 기본 가중치는 `aExecute=1, bExecute=1`로
   맵 무관 고정이다. 유일한 맵 신호는 `midCallWeight`(mid 가치, 기하 파생)뿐. 그 결과 Ascent 실측 160매치 ×2에서
   **공격 사이트 분포 = B 0.515 / A 0.485** (엔트로피 0.999 bits, 거의 균일)인데, 저장소 내부 커뮤니티 데이터의
   Ascent 실제 분포는 **A 0.57**이다 (§2). 즉 다양성이 *잘못된 방향*으로 최대치(균일)다.
3. **수비 배치(2-1-2 등)는 기하 파생이고 조합/상대 조합과 무관**하다. 사이트별 인원은 공격 이동시간으로 정해지며
   (`spatial-engine deriveMapTactics.defenderStarts`), 센티넬 유무·연막 수와 무관하다.

**가장 측정 가능하고 위험이 낮은 격차는 "맵별 사이트 선호"** (격차 #1). 이 브랜치는 이를
`MatchConfig.compTactics` 플래그(기본 OFF) 뒤에 구현했다 (§4, §A). 기본 경로는 바이트 동일(§A.2).

---

## 1. 현재 엔진이 만드는 다양성 (측정)

### 1.1 Ascent 실제 로스터 (46팀, 고정 ASCENT_COMP), 기본 경로

sim-batch `--matches 160` ×2구간 (seeds 1–160, 161–320), 라운드별 `tactics.attack/defense`.

| 축 | 1–160 | 161–320 | 비고 |
|---|---|---|---|
| 공격 사이트 (A/B) | B 0.515 / **A 0.485** | A 0.502 / B 0.498 | H≈1.0 bits, 거의 완전 균일 (실측 A 0.57) |
| 공격 실행유형 (풀버이) | default 0.365, aExecute 0.203, bExecute 0.199, midControl 0.118, fakeAtoB 0.062, fakeBtoA 0.053 | (유사) | H≈2.30 bits. 에코/포스는 전부 `default`(픽 위주)로 고정 |
| 페이크 사용률 | 0.111 | | |
| 수비 오프닝 | defaultHold 0.637, aggroPush 0.279, stackB 0.057, stackA 0.027 | (유사) | H≈1.31 bits. 스택은 적 편향이 뚜렷할 때만 |
| 리테이크 접근 | auto 1.000 | auto 1.000 | `RetakeDecision.approach`가 stack/split로 분화 안 됨 (부수 격차 #4) |

**실행유형 다양성은 존재한다** (6종, H≈2.3 bits). 문제는 (a) 사이트가 맵 무관 균일, (b) 조합에 둔감(=0)이라는 점.

실행유형 분포의 1차 드라이버는 **경제**다: `isEco`/`isPartialBuy`가 에코·포스를 전부 `default`(슬로우, 픽 위주)로
보내고, 풀버이만 execute/mid/fake를 샘플한다(`igl.ts:174–200`). 라운드 시간 분포·첫 교전 위치·설치 사이트는
전부 틱 시뮬레이션에서 **창발**하며 사전 샘플이 아니다(`round-simulator/src/simulator.ts`).

### 1.2 다른 맵 (`--geometry own`, 100매치)

사이트 분포 (기본 경로, 100매치, 라운드별 `tactics.attack.site`) vs 저장소 내부 실측 prior(§2):

| 맵 | 사이트 수 | 엔진 기본 (측정) | 실측 prior (최다 사이트) | 격차 |
|---|---|---|---|---|
| Ascent (own geom) | 2 (A/B) | A 0.519 / B 0.481 | A 0.57 | 작음 |
| Bind | 2 | A 0.507 / B 0.493 | A 0.512 | **없음 (이미 일치)** |
| Breeze | 2 | A 0.503 / B 0.497 | A 0.662 | **큼** (A −0.16) |
| Haven | 3 (A/B/C) | A 0.352 / B 0.348 / C 0.300 | C 0.461 | **큼** (C −0.16, C가 최소인데 실측은 최다) |
| Icebox | 2 | A 0.473 / B 0.527 | B 0.503 | 작음 (방향 일치) |
| Split | 2 | A 0.494 / B 0.506 | A 0.535 | 작음 |
| Abyss | 2 | A 0.565 / B 0.435 | **근거 없음** | 플랫 유지 (기하 때문에 이미 A-leaning) |
| Fracture | 2 | A 0.496 / B 0.504 | **근거 없음** | 플랫 유지 |
| Lotus | 3 | A 0.302 / B 0.415 / C 0.283 | **근거 없음** | 플랫 유지 |
| Pearl | 2 | A 0.500 / B 0.500 | **근거 없음** | 플랫 유지 |
| Sunset | 2 | A 0.492 / B 0.508 | **근거 없음** | 플랫 유지 |

관찰: 엔진 기본은 cited prior가 있든 없든 대체로 ~50/50(또는 3-사이트 ~33/33/33)으로 균일하다. Bind·Icebox는
우연히 실측과 가깝지만, **Breeze(실측 A 0.66)와 Haven(실측 C 0.46)은 크게 어긋난다** — Breeze는 균일(0.50),
Haven은 C가 오히려 최소(0.30). 격차 #1의 핵심 증거.

### 1.3 조합 민감도 (같은 시드, 조합만 변경)

**구조적으로 0이다.** 두 가지 이유:
- `selectStrategy`가 조합/요원을 읽지 않는다 (가중치에 요원 항이 없음).
- 배치 하네스가 두 팀 모두 `ASCENT_COMP` 고정으로 필드한다 (`match-runner/src/match.ts` `COMP_LOADOUTS`).

따라서 "같은 시드, 조합만 바꿔" 돌려도 **계획·배치 출력이 바이트 동일**하다. 조합이 전술에 영향을 주려면
(a) 조합을 주입할 수 있어야 하고 (b) 전략 가중치가 조합을 읽어야 한다. 둘 다 현재 없음.

조합마다 유틸 예산은 **실제로 다르다** (ability-effects.json으로 계산, §3.2). 엔진이 이를 무시할 뿐이다.

---

## 2. 비교 기준 (저장소 내부 데이터만)

| 항목 | 값 | 출처 (저장소 경로) | 신뢰도 |
|---|---|---|---|
| 맵별 공격 사이트 선호 (최다 사이트 share) | Ascent A .570, Bind A .512, Breeze A .662, Haven C .461, Icebox B .503, Split A .535 | `datasets/community/vct_community_stats.json` (`site_plant_timing_detonation`); 원출처 Upcomer/Masters Berlin 2021, data rib.gg | **낮음** (2021 맵 버전, "plant rate" 정의 불명확) |
| 맵별 공격 라운드 승률 | Abyss .534, Ascent .472, Bind .518, Haven .518, Lotus .524, Split .503, Sunset .493 | `packages/game-data/data/map-comps.json` `atkRoundWR` | 높음 (실측, 멀티 패치 블렌드) |
| 맵별 side 승률 | Abyss atk .579, Haven atk .577, Lotus atk .510, Sunset def .604, Bind def .549 | `datasets/community` `side_map_patch` (Champions 2025) | 높음 |
| 설치 시간 | Pacific 52.3s, EU 60.4s | `datasets/community` (Riot 2023) | 높음 |
| 첫킬→라운드승 | 0.714 / 0.703 (두 이벤트 일치) | `datasets/community` `firstkill_trade` | 중 |
| Ascent 상위 조합·요원 | topComps(12), pickRate | `packages/game-data/data/ascent-comps.json` (실측 306 team-maps) | 높음 |
| 요원별 유틸 effectType | smoke/flash/concuss/recon/wall/molly/… | `packages/game-data/data/ability-effects.json` (120 abilities) | 높음 |
| mid/플랜트/리테이크 정성 지식 | §본문 | `docs/research/{MID_CONTROL,PLANT_POSTPLANT,ASCENT_TACTICS,LURKER_ROLE}.md` | 정성(coach consensus) |

**근거 없음(지어내지 않음):** Abyss·Fracture·Lotus·Pearl·Sunset의 사이트 A/B(/C) 선호; mid control 승률;
split-hit 비율; 리테이크 stack/split 빈도; 조합별 실행유형 실측 분포. `datasets/external/open-aim`은 저장소에
존재하지 않음 (에임 외부 데이터 없음).

> 주의: `vct.duckdb`에는 이벤트·좌표·man-advantage가 없어 사이트별 설치/첫킬 zone 승률을 실측할 수 없다
> (COMMUNITY_DATA.md). 그래서 사이트 선호는 위 커뮤니티 prior(낮은 신뢰)만 근거가 된다.

---

## 3. 격차 목록 (순위)

각 항목: 근거 · 제안 레버 · 예상 영향 · 위험.

### 격차 #1 — 사이트 선호가 맵별로 다르지 않다 ★ 최우선 (이 브랜치에서 구현)
- **근거:** §1.1 (Ascent 엔진 A .485 vs 실측 A .57), §1.2. 기본 가중치 `aExecute=bExecute=1` 맵 무관.
- **레버:** 맵별 cited plant-site prior(§2)를 사이트별 곱셈 가중치(`MapTactics.siteBias`, 평균 1로 정규화)로
  `selectStrategy`의 execute/fake 가중치에 반영. prior 없는 맵은 플랫 유지(근거 없음 → 손대지 않음).
- **예상 영향:** 사이트 분포가 실측 prior 방향으로 이동(측정 가능). 승패 대칭성은 유지(어느 사이트를 가든
  공·수 둘 다 반영되지 않음 → 공격 승률 영향 작음).
- **위험:** 낮음. prior 신뢰도 낮음(2021) → 플래그 뒤, 기본 OFF. 사이트 이동이 폭발률/공격승률을 흔들 수 있어
  §A 게이트로 확인.

### 격차 #2 — 조합 유틸 예산이 계획 선택에 반영 안 됨
- **근거:** §1.3, §3.2. 조합마다 smoke 1–2, flash 1–4, info 3–6, wall 0–2로 실제 다름(ability-effects).
  엔진은 midControl 가중치를 상수 0.8로 둠.
- **레버:** 조합의 effectType 합(연막=split 차단, 플래시/recon=execute 가능성)을 `selectStrategy`의
  midControl/execute/fake 가중치에 반영. 요원→effectTypes는 `view.teammates[].agentId` + game-data로
  조합 주입 플러밍 없이 계산 가능. **단, 게이트는 고정 ASCENT_COMP라 조합 변화를 못 보여줌** → 민감도는
  `--comp-a/--comp-b`(기본 ASCENT_COMP, 바이트 동일) 주입으로 오프게이트 측정해야 함.
- **예상 영향:** 유틸 풍부 조합은 mid/split↑, 빈약 조합은 default↑. 조합 민감도 0 → 양(+).
- **위험:** 중. 고정 조합 게이트에선 가중치가 바뀌어 Ascent 분포가 이동 → 코어 8 재확인 필요. 플러밍 증가.

### 격차 #3 — 수비 배치가 맵/상대 조합에 둔감
- **근거:** §1.1(수비 오프닝 H=1.31), §0.3. 2-1-2는 기하 파생 고정.
- **레버:** (a) 맵 사이트 prior로 수비 사전 스택을 치우침(공격이 많이 가는 사이트에 한 명 더), (b) 상대 조합의
  공격 성향으로 `stackA/stackB` 가중. (a)는 격차 #1의 prior 재사용.
- **예상 영향:** 수비 배치가 맵별로 달라짐. 단 승률에 직접 영향 → 신중.
- **위험:** 중–높음. 수비 배치는 결과에 민감.

### 격차 #4 — 리테이크 접근이 분화 안 됨 (부수)
- **근거:** §1.1 (retake auto 1.000).
- **레버:** man-advantage/시간/유틸로 stack vs split 선택.
- **위험:** 낮음(리포트 다양성만). 영향 작음.

**구현 범위 결정:** 격차 #1을 **1차로 구현·게이트**(측정 가능, 저위험). 격차 #2는 설계 완료, #1 통과 시 동일
플래그 아래 2차. #3–#4는 후속.

### 3.2 조합별 유틸 예산 (ability-effects.json 계산, 격차 #2 근거)

| Ascent 조합 (실측 topComps) | smoke | flash+concuss | info(recon) | wall | molly |
|---|---|---|---|---|---|
| jett/kayo/killjoy/omen/sova (85×, = sim 고정조합) | 2 | 1 | 4 | 0 | 2 |
| astra/jett/killjoy/skye/sova (11×) | 2 | 4 | 6 | 1 | 2 |
| astra/chamber/fade/kayo/sova (10×) | 1 | 2 | 6 | 1 | 1 |
| omen/sage/sova/vyse/yoru (10×) | 1 | 4 | 3 | 2 | 1 |
| cypher/jett/omen/phoenix/sova (10×) | 2 | 2 | 5 | 1 | 2 |

유틸 예산은 조합마다 뚜렷이 다르다(flash 1→4, info 3→6, wall 0→2). 전략 가중치가 이를 읽으면 조합 민감도가 생긴다.

---

## 4. 구현 (이 브랜치, 격차 #1)

`MatchConfig.compTactics`(기본 false). ON이면 공격 IGL의 풀버이 사이트 선택을 맵 cited prior로 치우침.

- 데이터: `packages/match-runner/src/comp-tactics.ts` `mapSiteBias(map, sites)` — §2 cited share를 사이트별
  곱셈 가중치(평균=1)로. prior 없는 맵은 `null`(플랫 유지). 상수는 전부 cited 데이터에서 유도(상수 피팅 아님).
- 전달: `match.ts`에서 ON일 때만 `tactics.siteBias` 부착 → `team-engine selectStrategy`가 execute/fake
  가중치에 곱. OFF면 `siteBias` 미부착 → 사이트 가중치 전부 1 → **바이트 동일**.
- 측정: sim-batch `--comp-tactics`, 라운드별 `tactics`(report-only)로 사이트 분포 확인.

게이트 결과·바이트 동일성·성능은 §A.

---

## 부록 A — 게이트

### A.1 Ascent 실제 로스터 코어 지표 (OFF vs ON, 두 구간, 160매치)

`sim-batch --matches 160 --seed-start {1|161}` (+`--comp-tactics` for ON).

| | OFF 1–160 | OFF 161–320 | ON 1–160 | ON 161–320 |
|---|---|---|---|---|
| **코어 8/8** | **8/8 ✅** | **8/8 ✅** | **8/8 ✅** | **8/8 ✅** |
| 전체 judged | 15/15 | 13/15 | 14/15 | 14/15 |
| 비코어 실패 | — | eco/full, semi/eco | semi/eco | semi/eco |
| 공격 WR | 0.515 | 0.515 | 0.506 | 0.519 |
| 폭발률(detonation) | 0.087 | 0.084 | 0.081 | 0.080 |
| 공격 사이트 A share | 0.485 | 0.502 | **0.514** | **0.526** |

- **코어 8 = {elimination, bomb_detonated, defuse, time_expired, side_winrate(atk), opening_duel(atk),
  economy full/full, economy full/eco}** — ON에서 두 구간 모두 8/8 통과 (OFF와 동일).
- 비코어 `semi/eco`(연막 대 에코) 경제 지표는 허용오차 경계값(≈0.98 vs real 0.928)으로, OFF/ON 양쪽에서
  구간에 따라 통과/실패가 갈린다. **내 변경이 만든 회귀가 아님** (사이트 선택이 어느 라운드가 semi/eco로
  분류되는지를 미세하게 흔들 뿐). ON 161–320은 OFF의 13/15보다 오히려 14/15로 한 지표 더 통과.
- **다양성 지표(사이트 A share)가 실측(A 0.57) 방향으로 +2.4~+2.9pp 이동** (0.485→0.514, 0.502→0.526).
  완전히 0.57에 닿지는 않는데, 라운드의 ~37%가 `default`(슬로우 플레이)라 사이트를 나중에 `bindObjective`로
  고르고 bias를 받지 않기 때문 — 추가 레버 여지(§3 격차 #1 꼬리). 공격 WR·폭발률은 사실상 불변.

### A.2 기본 경로 바이트 동일성
클린 main(worktree) vs 이 브랜치(플래그 OFF) 40매치: 833 라운드, **이벤트 diff 0, 엔진 요약 동일**. 확인됨.

### A.3 큰 맵 사이트 분포 OFF→ON + 폭발률/공격승률 (`--geometry own --matches 100`)

cited prior가 있는 맵. 사이트 share가 실측 방향으로 이동, 폭발률·공격 WR은 유지(또는 실측 방향 개선).

| 맵 | 실측 prior | 최다 사이트 share OFF→ON | 공격 WR OFF→ON | 폭발률 OFF→ON | 판정 |
|---|---|---|---|---|---|
| Ascent | A 0.57 | A 0.489 → **0.519** | 52.7% → 52.6% | 0.082 → 0.077 | A share ↑, WR/폭발 유지 |
| Bind | A 0.512 | A 0.507 → 0.510 | 43.6% → 43.4% | 0.184 → 0.183 | 불변 (prior≈플랫) |
| Breeze | A 0.662 | A 0.503 → **0.576** | 57.8% → 57.5% | 0.176 → 0.167 | **A share ↑, WR/폭발 유지** |
| Haven | C 0.461 | C 0.300 → **0.363** (C가 최다로 역전) | 66.1% → 61.7% | 0.322 → 0.300 | **C share ↑**; WR 66.1→61.7은 실측 Haven 공격 WR 0.577 **쪽으로 개선**(과대였음) |
| Icebox | B 0.503 | B 0.527 → 0.528 | 51.3% → 51.1% | 0.250 → 0.250 | 불변 (prior≈플랫, 이미 B-leaning) |
| Split | A 0.535 | A 0.494 → 0.510 | 67.4% → 66.9% | 0.383 → 0.381 | A share ↑(소폭), WR/폭발 유지 |

- 사이트 이동 폭이 prior에 완전히 닿지 않는 이유: §A.1과 동일(슬로우 `default` 라운드는 bias 미적용).
- **폭발률은 어느 맵도 나빠지지 않음**(≤0.02 감소). **공격 WR**: Bind/Breeze 사실상 불변, Haven은 과대평가
  (66.1% vs 실측 57.7%)에서 61.7%로 **실측 쪽 개선** — "나빠짐"이 아니라 교정. prior 없는 맵(Abyss/Fracture/
  Lotus/Pearl/Sunset)은 siteBias 미부착 → 완전 불변.

### A.4 성능 (ms/round, main 대비)

격리 측정(경쟁 프로세스 없음), Ascent 80매치 연속 OFF→ON:

| arm | matches | rounds | elapsed | ms/round |
|---|---|---|---|---|
| OFF (= main 기본 경로) | 80 | 1648 | 228.7s | **138.8** |
| ON (`--comp-tactics`) | 80 | 1633 | 216.6s | **132.6** |

ON은 main 대비 **−4.4%** (느려지지 않음; +10% 한도 내). compTactics는 매치 생성 시 `mapSiteBias`를
한 번 계산하고 매 라운드 사이트 가중치에 상수배만 하므로 라운드 틱 비용이 늘지 않는다.
