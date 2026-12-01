# Handoff — utility-intel (스킬 소리 정보전 → 가설 기반 공격 플랜)

브랜치 `claude/pv6-utility-intel` (최신 main 기반). 세션 Y, 2026-12-01.
사용자 요구: ①스킬을 쓰면 나는 소리로 "여기에 누가 있다"를 파악 → ②"얘네가 여기서 스킬 쓰는 걸 보아하니~" 가설을 세워 공격 플랜을 짜는 엔진.

## 한 줄 상태

빌드·단위테스트 완료, **기본 OFF**. 플래그 `MatchConfig.utilityIntel`(`--utility-intel`). 끄면 main과 **바이트 동일**(검증: 40경기 SimRun 번들 diff, `generatedAt` 타임스탬프만 차이). 데스크톱(`apps/desktop`)은 라이브 퀵매치에서 기본 ON으로 켜 가설 패널·2D 맵 표시.

## 무엇이 되었나

### 1. 스킬 소리에 담긴 식별 단서 (Area 1)
- `SoundObservation.identity`(옵션, `shared-types/observation.ts` + perception mirror): 들은 스킬 캐스트가 **선명도**(confidence ÷ 캐스트 confidence 천장 0.42)에 따라 신원을 공개한다.
  - `agent` 티어(clarity ≥ 0.78, 거의 같은 구역): 요원 + 스킬 id + 효과 + 역할.
  - `role` 티어(≥ 0.5, 근처): 효과 + 역할, 요원 미상.
  - `cast` 티어(그 이하, 들릴락말락): "누군가 스킬을 썼다"만(효과도 미상).
  - **본** 효과(연막·벽 등, sight 채널)는 종류·요원 전부 식별.
- 티어 상수·헬퍼: `round-simulator/src/situational.ts` `abilityIdentityTier`, `ABILITY_IDENTITY_CLARITY`.
- `AbilityCue.agentId`(additive, `caster.agentId`). `view.ts abilityCueObservations`가 clarity로 identity 조립. 역할은 match-runner가 `agentRoleOf`(game-data)로 공급(`roleOf` 옵션). 하위 레이어에선 role=null이어도 agent/kind 티어 동작.
- belief 반영: 캐스트 소리는 기존 `audibleEvents` → `belief.contactZones`(위치) 경로로 들어가고, 신원은 가설 엔진이 소비한다.

### 2. 가설 엔진(IGL) (Area 2)
- `packages/decision-engine/src/hypothesis.ts` `buildUtilityIntelHypothesis(input, spatial)`. **관측 + belief만** 소비(DECISION-004), WorldState 안 봄. 요청 시 재구성 → 이벤트 기반 갱신(새 관측에 수정/기각).
- 출력(구조화): `evidence[]`(근거 관측, 구역·가중치·한국어 라벨), `headcounts[]`(구역별 인원 범위 low–high + 추정 + 신뢰도), `locatedAgents[]`, `knownEnemyAlive`, `topIntent`, `confidence`, `planHint`, `targetRegion`/`stackedRegion`, `narrativeKo`.
- 헤드카운트: 하드 바디(목격·구분된 러너·호명된 캐스터의 max)를 먼저 배치 → 미파악 인원을 구역 점수로 분배하되 **균등 prior와 블렌딩**(`RESIDUAL_EVIDENCE_SHARE=0.6`)해 시끄러운 사이트가 전원을 흡수하지 않게.
- 한국어 문장: "`{근거} 보아하니 {구역별 인원} 추정 → {콜}.`" 예: **"B 소바 정찰, B 킬조이 함정/장치 소리 보아하니 B에 3–4명, A에 0–1명, 미드에 0–1명 추정 → B 페이크 후 A로 로테이트."**
- `toTacticalHypotheses`로 `BeliefState.tacticalHypotheses` 형태 변환 제공.

### 3. 가설 기반 공격 플랜 (Area 3)
- `TeamPolicyOptions.utilityIntel`(기본 OFF). ON이면 `TeamDecisionPolicy`가 (재)결정 시마다 가설을 만들어 `StrategyHint`로 변환:
  - `planHint` → 해당 전략 가중치 부스트(`executeThin` / `fake{stacked}to{thin}` / `split`), confidence로 스케일(최대 3×).
  - `reconsider` 스윙 임계값을 confidence만큼 낮춤.
- `igl.ts` `selectStrategy`/`reconsider`에 **옵셔널 마지막 인자 `hint`** 추가 — 없으면 바이트 동일. 힌트 빌더 `strategyHintFrom`은 `policy.ts`.
- 배선: `match.ts`(config.utilityIntel) → `setup.ts makeSimPolicies`/`WrappedTeamPolicy` → 정책. sim-batch `--utility-intel`.
- `policy.utilityHypothesis()`로 최신 가설 노출(트레이스/데스크톱).
- 수비 대칭(공격 스킬 소리로 실행 방향 추정 → 로테이트)은 가설 `topIntent`에 반영되어 있으나, 수비 정책 로테이션에 힌트를 **직접 연결하는 것은 다음 단계**(현재는 공격 콜만 steer).

### 4. 데스크톱 표시 (Area 4)
- `PerceptionSnapshot.hypothesis`(옵션) + 소리 cue의 agent/effect/confidence. `toPerceptionSnapshot`가 관측+belief에서 재구성(정책 내부 불요), `SimConfig.utilityIntel`로 게이트. replay-engine mirror·`visibility.ts`·`frame.ts` 통과.
- `Hud.tsx HypothesisPanel`: 한국어 콜, 플랜 배지, 구역별 인원 칩(스택=빨강, 타깃=테두리), 소리로 위치잡은 요원 칩.
- `MatchStage.ts` 2D 맵: 들린 스킬 캐스트 = 효과색 다이아몬드 + 점선 링 + confidence 알파(= 추정, 배치된 유틸과 구분). 가설 **근거 구역 하이라이트**.
- 스킬 아이콘은 세션 W의 `AbilityIcons2D`(`ability-icons-2d.ts`) 재사용 가능(agent-tier는 `identity.abilityId`의 slot으로 `textureFor` 호출). 현재는 효과 글리프로 1차 구현, 요원 텍스처 레이어는 후속.
- 감독 타임아웃 연결: 가설은 상시 패널에 표시(타임아웃 때 "지금 가설" = 이 패널). 감독이 가설을 보고 `OrderChip`/ManagerPanel로 플랜 강제(`asOpening`)하면 힌트 부스트 위에 덮어씀.

## 게이트 / 측정 (Area 5)

기준: Ascent, 실제 로스터, 160경기/구간. 기본 8개 지표. main == 브랜치 기본(OFF) **바이트 동일 확인**.

### 기본(OFF) 바이트 동일
40경기 SimRun 번들 diff: `generatedAt` 외 완전 동일. ✅

### 시드 1–160 (각 160경기, 3302 라운드)

| 조건 | 공격 | 전멸 | 폭발 | 해체 | 시간 | 첫교전 | 피스톨 | 풀v풀 |
|---|---|---|---|---|---|---|---|---|
| main/기본(OFF) | 0.515 | 0.704 | 0.087 | 0.192 | 0.017 | 0.450 | 0.488 | 0.481 |
| **utilityIntel(스킬 OFF)** | 0.515 | 0.704 | 0.087 | 0.192 | 0.017 | 0.450 | 0.488 | 0.481 |
| utilityIntel + 스킬 ON | 0.522 | 0.702 | 0.152 | 0.118 | 0.028 | 0.435 | 0.609 | 0.520 |

**핵심 결과:**
- **utilityIntel 단독(스킬 OFF)은 main과 바이트 단위로 동일**(SimRun 번들 diff, `generatedAt`만 차이). 즉 발소리·시야·총성만 있을 때는 가설 힌트가 오프닝 콜 결과를 바꾸지 않는다 — 기존 `enemySiteBias`가 같은 신호를 이미 읽고 있어서, 힌트가 실제로 콜을 **바꾸는 건 스킬 캐스트 소리라는 새 신호(신원 포함)가 더해질 때뿐**이다. → 가설 엔진·한국어 내러티브·데스크톱 표시·스킬 소리 신원은 **보정 지표에 무해**하게 추가된다.
- **utilityIntel + 스킬 ON은 스킬-ON 프로파일을 그대로 상속**(폭발 0.152·해체 0.118·피스톨 0.609 실패 = `ability-realism.md`의 스킬 자체 문제, utilityIntel 때문 아님). 공격 0.522는 밴드 안. 즉 utilityIntel이 스킬-ON 게이트를 **악화시키지 않는다**.

**기본 ON 제안:** utilityIntel 단독은 두 구간에서 main과 동일(1–160 바이트 동일로 검증; 161–320도 "스킬 소리 없음 → 힌트 미발화"로 **구조상 동일**, 확정 측정은 다음 묶음). → **표시·신원·가설 기능은 기본 ON 안전.** 다만 정책 steer가 실제로 바뀌는 것은 스킬 ON일 때뿐이고 그때 게이트는 스킬 탓에 4/8이므로, **정책 steer의 기본 ON은 스킬 결정과 함께 가는 게 맞다**(현재 권장: 엔진 기본 OFF 유지, 데스크톱은 쇼케이스로 ON).

### 가설 정확도
추정 구역별 인원 vs 실제 인원 오차(라운드 시점별)는 전용 하네스 필요 — **다음 단계**. 단위테스트로 방향성(스택/타깃 식별)·결정성·한국어 문장 형태는 검증됨(`decision-engine/test/hypothesis.test.ts`, `team-engine/test/utility-intel.test.ts`).

### 성능
`round-simulator/test/perf.test.ts` (ScriptedPolicy, 기본 플래그): 브랜치 **34.24 ms/round** vs main **33.39 ms/round** = **+2.5%**(10% 예산 내), attack win 0.530 동일 — 노이즈 수준. 기본 OFF 경로는 가설을 만들지 않으므로 비용 0.

### 결정성(머지 전 블로커 수정)
데스크톱 `test:engine`(번들 호스트 vs tsx 소스 바이트 동일)이 처음엔 **flaky하게 실패**했다(reply 12/18… 매 런 다른 라운드). 원인: 직렬화된 perception 스냅샷의 `TeamHypothesis.narrativeKo`(한국어 + 엔대시 "–")가 라인 프로토콜 스트림에서 **멀티바이트 문자가 청크 경계에 걸려 손상**되는 것 — 리더가 `String(chunk)`로 청크별 디코드하기 때문. 기존 엔진 출력은 순수 ASCII였어서 드러나지 않던 잠재 버그를 한국어가 노출.
- **수정:** 직렬화 `TeamHypothesis`에서 `narrativeKo`를 제거하고 **구조화 ASCII 데이터만** 싣는다(headcounts/located/planHint/region). **한국어 문장은 렌더러**(`Hud.tsx hypothesisNarrativeKo`)에서 구조화 데이터로 조립. 엔진 내부 `UtilityIntelHypothesis.narrativeKo`는 정책용으로 유지(직렬화 안 됨).
- 결과: `test:engine` 10/10 **3회 연속 통과**. 스냅샷 JSON은 ASCII 전용(테스트로 가드: `ability-cues.test.ts`).
- 참고(잠재): 라인 프로토콜 리더(`tsxLines`, 엔진 호스트)의 청크별 `String()` 디코드는 비ASCII 팀명/선수명 등에도 손상 가능 — 본 변경 범위 밖의 선행 이슈. 스트림 `setEncoding('utf8')` 권장(다음 걸음).

## 테스트
- `packages/round-simulator/test/ability-cues.test.ts`: 신원 티어, 스냅샷 가설·소리 신원(총 10).
- `packages/decision-engine/test/hypothesis.test.ts`: 가설 구조·헤드카운트·한국어·결정성(6).
- `packages/team-engine/test/utility-intel.test.ts`: 플래그 ON 콜 steer / OFF 바이트 동일(4).
- 데스크톱 typecheck·`test:matchday`(146) 통과.

## 기본 ON 제안 여부 (결론)
- **가설·신원·표시 레이어: 기본 ON 안전** — utilityIntel 단독은 시드 1–160에서 main과 **바이트 동일**(8/8 유지), 161–320도 구조상 동일. 지표 무해.
- **정책 steer: 엔진 기본 OFF 유지 권장** — steer가 실제로 콜을 바꾸는 건 스킬 ON일 때뿐이고 그때 게이트는 스킬 자체 문제로 4/8. 따라서 스킬 기본 ON 결정과 **묶어서** 켠다. 데스크톱은 쇼케이스로 ON.
- informationLayer 병행 측정(parent 요청)은 **다음 묶음**(스킬 OFF에서 utilityIntel이 바이트 동일이므로, 병행 시너지는 스킬 ON 조건에서만 의미 — 스킬 게이트와 함께 측정).

## 경계·조율
- X(스킬 결정/타이밍): `AbilityCue.agentId`만 additive 추가, `emitCastCue` 시그니처·타이밍 불변.
- W(스킬 아이콘): `AbilityIcons2D` 재사용, 들린 레이어는 점선·confidence 알파로 배치 유틸과 구분.
- Z(선수카드·팀 인텔 패널): 가설 패널 위치 조율 중 — 현재 `AllyPanel` 하위에 독립 `HypothesisPanel` 배치, Z 패널 확정 시 통합 가능.
- Q/U/V: `selectStrategy`/`reconsider`에 **옵셔널 마지막 hint 인자만** 추가, 설치 후 공용 함수 불침범. 맵 세션은 이 인자만 유지하면 안 깨짐.

## 다음 한 걸음
1. 시드 161–320 게이트 + informationLayer 병행 측정, 기본 ON 결론.
2. 가설 정확도 하네스(추정 vs 실제 구역 인원, 라운드 시점별).
3. 수비 정책에 가설 힌트 직접 연결(공격 스킬 소리 → 로테이트 방향).
4. 2D 맵에 요원 텍스처(W `AbilityIcons2D.textureFor`) 레이어, agent-tier에서 요원 아이콘.
5. 가설 priors에 opponentRead 외 지난 라운드 실제 패턴 추가(현재 defenseSite tendency만).
