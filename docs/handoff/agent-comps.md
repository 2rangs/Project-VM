# 핸드오프 — 맵별 요원 조합 (브랜치 `claude/pv7-agent-comps`)

작성 2026-12-03, origin/main `70290b9` 병합(2026-12-07). **푸시·머지 안 함.** 계획 항목: `FM_GRADE_PLAN.md` ENG-2(a) + ENG-1의 스킬/조합 경로.

## 1. 문제

- 모든 팀이 모든 맵에서 고정 조합 Omen/Sova/KAY/O/Killjoy/Jett(`abilities.ts` `ASCENT_COMP`)를 썼다.
- `comps`(comp-tactics 세션이 추가한 슬롯별 조합)는 있었지만 **누가 무엇을 고를지**가 없었고, 조합이 바뀌어도
  스킬 카탈로그는 ASCENT_COMP만 담았다(다른 요원 스킬은 카탈로그에 없음), 휴머니티는 ASCENT_COMP 요원으로
  숙련을 계산했고, 박스스코어 `agentId`도 ASCENT_COMP였다.
- 커리어·시리즈·세션 경기에는 스킬/조합을 켤 방법이 없었다.

## 2. 한 것

### 2.1 조합 선택 공식 "CC" (`packages/match-runner/src/comp-select.ts`)

수식·옵션 표: `docs/STAT_OUTCOME_MATRIX.md` §5.3. 요약:

- 후보 = 맵의 **검증된 조합**(`map-comps.json` `topComps`, 12개) + 맵 상위 역할 템플릿 2개로 **선수 풀에서 만든 조합**.
  맵 데이터가 없는 맵(Icebox·Breeze·Fracture·Pearl)은 리그 평균 픽률 + 표준 1/1/2/1 템플릿.
- `U = 1·fit + 0.3·meta + 0.15·proven + 0.5·(wr̃ − 0.5)`, `P = softmax(U/T)`, `T = 0.05·(1.4 − 평균 decisionMaking)`.
- fit = 다섯 좌석 ↔ 다섯 요원 최적 배정의 평균 숙련. 숙련은 player-humanity `deriveAgentMastery`(풀·역할·경험)를
  그대로 쓴다(`teams.ts` `rosterAgentMastery` — 휴머니티와 같은 입력 빌더로 리팩터).
- 추첨은 `deriveSeed(seed, "comp-A"|"comp-B")` 한 번 → 시드마다 결정적. 두 팀은 독립(블라인드 픽).
- `fieldableAgent`: game-data 요원 + 킷 가격 + 궁 비용이 있어야 후보. 
- 분포 확인(40팀 × 3시드): Ascent는 표준 조합 75%, Bind 브림/바이퍼/레이즈/스카이/체임버 68%, Lotus 페이드/킬조이/오멘/레이즈/바이퍼 63% 등 — 메타가 지배하고 선수 풀이 다르면 다른 조합.

### 2.2 MatchConfig / 결과

| 항목 | 기본 | 설명 |
|---|---|---|
| `compSelection` | **false** | 켜면 `comps`가 없는 팀이 CC로 고른다. 끄면 ASCENT_COMP(바이트 동일) |
| `comps[slot]` | — | 감독 지정. 항상 우선 (`source: "manager"`) |
| `tuning.compFitWeight / compMetaWeight / compProvenWeight / compWinRateWeight / compTemperature` | 1 / 0.3 / 0.15 / 0.5 / 0.05 | 경기 전 옵션 |
| `MatchResult.comps` | — | 팀별 `{ agents, source, candidates?, temperature? }` |
| 세션 상태 `comps` | — | `createMatchSession` / `createManagedSession` `state().comps` — 1라운드 전에 UI가 읽을 수 있다 |

- 시리즈: `SeriesTeamConfig.comps`(맵 → 5요원), `SeriesConfig.match.compSelection` 통과.
- `teamCompOptions({ teamId, map, roster?, seed, salt })` — 경기 전 화면용(엔진과 같은 점수·추첨). `validateComp`.
- 고친 배관: 스킬 카탈로그 = 두 팀 요원 합집합, 휴머니티 = 실제 배정 요원, 박스스코어 `agentId` = 실제 요원,
  **스킬 ON 스파이크 운반자** = 조합의 감시자 좌석(`spikeCarrierSeat`; 없으면 중복 역할의 마지막 좌석). 고정 조합에서는 예전처럼 atk4.
- `sim-batch --comp-select`.

### 2.3 데스크톱 엔진 경로 (UI는 최소)

- `apps/desktop/src/engine/run-match.ts`, `match-session.ts`: 옵션 `enableAbilities`·`compSelection`·`comps` 통과, 결과/상태에 `comps`.
- `series-session.ts`: `SeriesCfg.options { enableAbilities, compSelection }`, `SeriesCfg.comps { A, B: 맵→요원 }`, `uiState.comps`(UI 팀 기준).
- `career-sim.ts` + `shared/career.ts`: `CareerSimRequest.options`(`EngineMatchFlags`), `CareerSimSide.comps`, 결과 맵마다 `comps { home, away }`.
- `shared/ipc.ts` `MatchOptions.compSelection / comps`.
- `renderer/matchday/roster.ts` `agentOfSlot(slot, comp?)` — 팀의 실제 조합을 받을 수 있게만 함.

## 3. 게이트 (실제 로스터, Ascent, 160경기, 검증기)

스냅샷 = 커밋 `267acc0`(origin/main 병합 전; 병합분 attr-fill·drawnWeapon은 기본 off라 off/on 비교에 영향 없음). `X` = 불통과.

| 지표 | 실측 | off 1–160 | **cs 1–160** | off 161–320 | **cs 161–320** |
|---|---|---|---|---|---|
| elimination | 0.714 | 0.703 | 0.702 | 0.704 | 0.708 |
| bomb_detonated | 0.082 | 0.084 | 0.084 | 0.080 | 0.072 |
| defuse | 0.160 | 0.196 | 0.194 | 0.199 | 0.204 X |
| time_expired | 0.043 | 0.016 | 0.019 | 0.018 | 0.016 |
| 공격 승률 | 0.509 | 0.511 | 0.519 | 0.513 | 0.503 |
| 오프닝 듀얼(공격) | 0.437 | 0.450 | 0.439 | 0.449 | 0.445 |
| pistol/pistol | 0.500 | 0.487 | 0.487 | 0.481 | 0.481 |
| semi vs eco | 0.928 | 0.981 X | 0.982 X | 0.990 X | 0.991 X |
| full vs full | 0.500 | 0.485 | 0.467 | 0.491 | 0.483 |
| full vs eco | 0.960 | 0.972 | 0.966 | 0.931 | 0.948 |
| full vs semi | 0.681 | 0.694 | 0.744 X | 0.710 | 0.684 |
| semi vs semi | 0.500 | 0.481 | 0.506 | 0.494 | 0.467 |
| semi vs full | 0.319 | 0.311 | 0.306 | 0.274 | 0.300 |
| eco vs semi | 0.072 | 0.057 | 0.102 | 0.079 | 0.082 |
| eco vs full | 0.040 | 0.062 | 0.054 | 0.098 X | 0.089 |
| **판정** | | **14/15** | **13/15** | **13/15** | **13/15** |

판정: 1–160에서 14→13(full vs semi 0.744), 161–320은 13→13(eco vs full 통과·defuse 0.204가 밴드 끝 0.200 바로 밖).
핵심 지표(전멸·폭발·공격·오프닝·피스톨·full/full)는 양 구간 모두 유지. **두 구간 통과가 아니므로 기본 off.**
조합이 바꾸는 건 주로 경제 셀이다(킷 가격·궁 비용) — 경제 모델(ECONOMY_MODEL) 쪽 재보정 없이 켜면 1–160에서 한 셀이 밴드를 벗어난다.

### 스킬 ON (정보용, 시드 1–160만 — 공용 대기열 부담 때문에 161–320은 생략)

| 지표 | 실측 | 스킬 ON, 고정 조합 | 스킬 ON + compSelection |
|---|---|---|---|
| elimination | 0.714 | 0.715 | 0.715 |
| bomb_detonated | 0.082 | 0.133 X | **0.076** |
| defuse | 0.160 | 0.125 | 0.185 |
| 공격 승률 | 0.509 | 0.527 | **0.461 X** |
| 오프닝 듀얼(공격) | 0.437 | 0.456 | **0.355 X** |
| pistol/pistol | 0.500 | 0.606 X | 0.478 |
| semi vs semi | 0.500 | 0.447 X | 0.457 |
| full vs full | 0.500 | 0.537 | 0.448 X |
| eco vs full | 0.040 | 0.096 X | 0.119 X |
| eco vs semi | 0.072 | 0.078 | 0.108 |
| **판정** | | **11/15** | **11/15** |

읽기: 실제 조합으로 바꾸면 스킬 ON의 오랜 문제였던 **설치 후 쌍(폭발·해체)과 피스톨은 밴드 안으로 들어오지만**, 공격이
오프닝 듀얼(0.355)과 승률(0.461)을 잃는다. 가설(측정 안 함): 맵 메타 조합은 Ascent 고정 조합보다 **수비 쪽에 강한 유틸**
(감시자·컨트롤러 2명 조합)을 주고, 공격 쪽 다수 요원의 스킬은 엔진이 효과를 모르는 유형(이동·대시·벽·트랩)이라
공격 집행에 쓰이지 않는다(§5 #4·#6). 이것은 메커닉 영역이다 — 스킬 ON 기본화 전에 메커닉 세션이 조합 다양화
상태(`--abilities --comp-select`)에서 공격 유틸 커버리지를 재는 것을 권장.

## 4. 플래그와 기본값

- `compSelection` 기본 **false** (게이트 1–160 14→13, 161–320 13→13). 감독 지정 `comps`는 플래그와 무관하게 항상 적용.
- `enableAbilities` 기본 false 유지(아래 §5).

## 5. 스킬 기본 ON의 막힘 — 배관(내 영역) vs 메커닉(ability-mechanics 세션)

배관(이 브랜치에서 고침): 카탈로그가 다른 요원을 몰랐던 것, 휴머니티/박스스코어 요원, 스파이크 운반자 좌석 고정, 커리어·시리즈·세션에서 켤 방법 없음.

메커닉(고치지 않음 — `claude/pv7-ability-mechanics`에 넘김):
1. **플래시 전투 과결정** — 섬광 맞은 듀얼 188/188 패(`combat-engine` 남은 실명 + 700 ms). Riot VCT 2023 체감 실명 0.56–0.72 s vs 명목 1.0–3.1 s
   (`datasets/community/abilities.json` `flash_blind_experienced`). 제안 수식(시험했다가 범위 변경으로 되돌림, 측정 안 함):
   `체감 = 남은 실명 × 0.32 × (1 + (0.6 − gameSense))`를 `seesEnemyAtMs`에 넣고 `flashBlindMs`는 0 — combat-engine 수정 없이 round-simulator `makeCombatant`에서 가능.
2. **충전 수** flat 1(`abilities.ts` `defaultCharges`; 실제 연막·몰리·플래시 2) — game-data에 `charges` 필드가 필요. 1 선행 필요(ABILITY_USAGE §7).
3. **수비 설치 후 유틸 0** / 리테이크 대신 세이브 → 폭발 과다·해체 과소(ABILITY_USAGE §3–5).
4. **궁 효과 미지원** — 이동·suppress·detain·빔·무기 궁(ABILITY_COVERAGE §2). 조합이 다양해지면 Omen/Jett 외에도 지원 안 되는 스킬(이동형 Ability 다수)이 늘어난다 — 캐스트는 되나 효과 없음.
5. **공중 플래시 시야** 근사(3 m), 시그니처 재충전 없음.
6. 조합별 스킬 사용: team-engine `utility.ts`는 효과 유형(smoke/flash/molly/recon)으로만 계획하므로 새 요원도 같은 규칙으로 쓰인다. 벽·트랩·힐·이동 유형은 계획되지 않는다.

## 6. 후속 (UI 세션)

- `LiveMatch.tsx`가 `stage.setSlotAgents(COMP_SLUGS)` / `abilityIcons.prime(COMP_SLUGS)` 고정 — 상태 `comps`를 넘겨야 한다.
  `CamStage3D.slotAgents`는 **팀 구분 없는 5칸 하나**라 팀별 조합을 담을 수 없다 → `(team, slot) → agent`로 바꿔야 함.
- `matchday/cards.ts` `COMP_SLUGS` 복사본, `pack-preload.ts` / `pack-targets.ts`(LIVE_COMP_SLUGS) 고정 조합 — 실제 두 팀 요원 합집합으로.
- 전술 화면 2.0(UX-4): `teamCompOptions`의 후보·확률을 보여 주고 고른 조합을 `MatchOptions.comps` / `SeriesCfg.comps` / `CareerSimSide.comps`로.
- 커리어 루프(`career-host`)가 `CareerSimRequest.options`를 아직 안 넘긴다(기본 off 유지) — 게이트 결정 뒤 켤 것.

## 7. 알려진 위험

- 조합은 스킬 OFF에서도 결과를 움직인다: 요원별 **킷 가격**(Reyna 1300, Astra 0 …)과 **궁 비용**이 경제에 들어간다. Astra 킷 가격 0은 game-rules 데이터 그대로.
- 좌석 배정이 바뀌므로 고정 조합과 같은 다섯 요원이라도 선수별 요원이 바뀐다(정상).
- `comps`(감독 지정)는 검증하지 않고 그대로 쓴다(기존 동작 유지). UI는 `validateComp`를 쓸 것.
- 작업 중 공용 스크래치패드(같은 세션 id를 쓰는 다른 에이전트와 공유)에서 `gate.sh`와 `gate/off1.log`를 덮어썼다 — attr-gate 세션의 off1 요약 로그가 사라졌다(보고서 `rep-off1.*`는 남음).
