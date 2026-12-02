# Handoff — 선수 인간미 모델 (player humanity)

브랜치 `claude/pv7-player-humanity`. main `9c093f5` 기준. **플래그 뒤, 기본 OFF, 기본 경로 바이트 동일.**

> 목적: 선수가 스킬을 "완벽하게" 쓰는 게 아니라, 요원별 숙련 차이·샷 의존 성향·압박 속 실수 같은
> 인간적 면모를 갖도록. 결과에 맞춘 상수 피팅은 금지 — 능력치·요원 풀·역할 congruence 같은
> **데이터와 명확한 행동 근거**로만 유도한다.

---

## 0. 설계 비중 (사용자 확정 2026-12-02)

발로란트 매니저(FM 장르)의 차별점은 "실수를 꽂는 것"이 아니라 **매니저가 실제로 만지는 레버
(요원 배정·로스터)에 인간미를 묶고, 그 결과를 읽을 수 있게(이벤트 태그) 하는 것**이다.

| 축 | 비중 | 근거 |
|---|---|---|
| **요원 숙련도** | **중심 기둥** | 축구에 없는 메커닉. 매니저의 핵심 결정(조합 배정·영입·육성)과 직결. 데이터(요원 풀) 기반 |
| 샷 의존 | 캐릭터 층 | 선수에게 알아볼 수 있는 정체성(에임 장인/럴커/앵커)을 부여 |
| 압박 실수 | 좁은 드라마 스파이크 | 1vX 순간의 침착함. 강도를 좁게 제한 |
| **이벤트 태그** | **1급 산출물** | 실수가 "읽혀야" 차별점이 됨. UI 렌더링은 선택, 이벤트 데이터 방출은 필수 |

---

## 1. 엔진 구조 (이미 틱 기반 — FM과 동일)

`round-simulator`는 **고정 틱 루프**다 (`tickMs=100`, 10Hz). 매 틱 순서: 결정 → 이동 → 스킬 →
지각 → 교전 (`simulator.ts` §221). **팀 판단은 0.5초마다 재평가**(`decisionIntervalTicks=5`,
`state.tick % 5 === 0` → `policies[side].decide(view)`). 듀얼/피크 미시 판단은 틱 단위.

→ 인간미는 **"라운드당 주사위 한 번"이 아니라, 이미 매 틱 도는 기존 판단 지점이 선수별 성향 상태를
읽게** 해서 창발시킨다. (재결정 주기를 더 촘촘히 당기지 않는다 — ms/round 예산·베이스라인 재튜닝
비용 때문.)

기존 인프라(그대로 활용):
- `applyRoundForm` (`match-runner/teams.ts`) — consistency·clutch 기반 라운드 폼 스윙(압박 베이스)
- `TacticalTraits{gameSense,trading,clutch}` on `SimPlayer` — 듀얼/피크에서 소비
- `PlayerProfile{aggression,discipline,decisionMaking,teamwork}` — 정책 `selectionWeight`/`throws`
- 결정적 선수별 난수: `deriveSeed(cfg.seed, 'label:tick:playerId')`

---

## 2. 데이터 근거 — 숙련도는 무엇으로 정하나 (정직한 한계)

**커밋된 데이터에 요원별 플레이 횟수/맵 수는 없다.** `agent-pools.json` provenance 명시:
"An agent is listed if the player has ever played it ... there are no per-agent or per-map counts."
원천 VCT Reference raw는 gitignore(커밋 금지). 따라서 "플레이 시간 비중"은 데이터에 **없으므로 발명하지
않는다.** 대신 커밋된 데이터로 유도 가능한 신호만 쓴다:

| 신호 | 출처 | 의미 |
|---|---|---|
| in-pool 여부 | `agentPool` (players/ratings) | 배정 요원이 선수 풀에 있나 (binary) |
| 역할 일치 | `player.role` vs `agent.role` (game-data) | 컨트롤러 장인을 듀얼에 꽂으면 off-role |
| 총 경험량 | `maps`, `lowSample`, `hasRatings` | 검증된 선수냐 (per-agent 아님, 일반 경험) |
| 풀 전문성 | 풀 크기 | 좁은 풀=장인 prior, 넓은 풀=flex(요원당 얕음) prior |

→ `agentMastery = f(inPool, roleCongruence, experience, poolSpecialization)`. 모두 prior이며 상수
피팅이 아니다. **커리어 모드 호환**: 명시적 per-agent 숙련도 맵을 받으면 그걸 우선 사용(매니저가
훈련·배정으로 쌓는 실제 숙련도), 없으면 위 prior로 폴백. 이로써 "숙련도를 관리하는 자원으로"라는
장르 방향과 연결된다.

배정 요원은 현재 sim에서 고정 조합(`ASCENT_COMP[slot]` = omen/sova/kayo/killjoy/jett)이므로, 로스터
i번 선수는 slot i 요원을 맡는다. 풀에 없으면 off-agent → 페널티. (실게임에선 매니저가 배정 → 레버가 된다.)

> **정직한 한계:** 고정 조합을 **로스터 순서**로 배정하다 보니, 실측 50명 중 **32명이 off-pool**
> (배정 요원이 자기 풀에 없음)로 나와 숙련도 중앙값이 0.46으로 낮다. 이는 sim이 요원을 풀에 맞춰
> 배정하지 않기 때문이며, **올바른 해법은 매니저/커리어 층에서 선수 풀에 맞게 요원을 배정**하는 것이다
> (이 모델이 바로 그 레버를 받을 준비가 되어 있음 — `agentMasteryOverride`). 숙련도 축의 로직은
> 정확하나, 고정 조합 아래에서는 현실성이 제한된다. 반면 shotReliance·composure는 실측 능력치가
> league 0.6으로 강하게 수축돼 스프레드가 좁다(0.53~0.64 / 0.60~0.69). **→ agent 숙련도가 가장
> 넓은 차별 축**이라는 점이 데이터로 확인되며, 중심-기둥 설계와 일치한다.

샷 의존·침착함:
- `shotReliance = f(aim·firstBulletAccuracy 대비 gameSense, aggression)` — 에임 의존·공격성
- `composure = f(clutch, consistency, experience)` — 압박 저항

---

## 3. 구현 (플래그 뒤)

새 패키지 `@pv/player-humanity` (순수·결정적). 산출: `PlayerHumanity{agentMastery,shotReliance,composure}`,
`deriveHumanity(...)`, 그리고 균등난수 `u∈[0,1)`를 받는 perturbation 순수 함수들.

### 3a. 요원 숙련도 → 스킬 시전 품질 (중심, `simulator.ts` 시전 블록 528–625)
낮은 숙련도일수록:
- **위치 오차**: 착탄점(`landing`/`origin`)을 숙련도 스케일 오프셋만큼 흔든다 (연막/몰리/벽)
- **타이밍**: 늦캐(시전 지연) / 빼먹음(그 틱 시전 스킵)
- **아군 플래시**: `flashTargets`에 숙련도 확률로 아군 포함 → 아군 실명(combat 페널티)
- **라인업**: post-plant onSpike 착탄을 빗나가게
- **시전 fumble**: windup 증가

### 3b. 샷 의존 → dry peek (캐릭터 층) — **team-engine 미수정**
**중요한 설계 결정:** 기본 경로(abilities off, gaze off)에서 duel/peek 판단은 team-engine 정책이
내리고, 그 정책은 이미 **선수별 `PlayerProfile{aggression,discipline,...}`** 을 읽습니다
(`throws()` 마른-피크 해저드, `selectionWeight` peek-vs-hold, `igl` 순서 등 전부). 그래서 샷 의존을
team-engine에 새 훅으로 넣는 대신(병렬 세션 PV7-C와 충돌), **match-runner `profileMap`에서 humanity
가 켜졌을 때 그 선수의 profile을 조정**합니다:
- `shotProfileShift(h)`: `aggression += 0.2·(샷의존−중립)`, `discipline −= 0.15·(…)` (clamp [0,1])
- 이 조정이 기존 aggression/discipline 경로 전체로 전파 → 샷 의존 선수가 홀드를 더 자주 깨고
  (`throws` z = aggression−discipline−decisionMaking 상승), 피크를 더 고르고, 셋업을 덜 따름 =
  **마른 피크가 그 판단 지점들에서 창발**. team-engine·decision-engine **코드 변경 0** → PV7-C 충돌 0.
- 중립 샷의존(0.5)이면 shift=0 → humanity ON이어도 중립 선수는 불변.

### 3c. 압박 실수 (좁게) — **team-engine 미수정**
마찬가지로 기존 **라운드 폼(`applyRoundForm`, consistency·clutch 기반)** 채널을 재사용합니다. humanity가
켜지면 match-runner `formSkills`에서:
- `composureConsistencyMult(h)`: 낮은 composure → 유효 consistency ↓ (×0.6~1.0) → 폼 스윙이 커지고,
  폼 모델이 압박 라운드(매치포인트·OT)에서 낮은 consistency를 증폭하므로 **압박에서 더 흔들림**.
- composure는 clutch·consistency·경험에서 유도되므로, 압박 라운드의 기존 clutch-nerve와 함께 작동.

### 3d. 이벤트 태그 (1급)
`SimEvent` 새 kind `"humanity"`, `detail`로 서브타입: `friendlyFlash` / `castError` / `forgotCast` /
`lateCast` / `lineupMiss` / `dryPeek` / `pressureMistake`. EventLog에 남아 해설·하이라이트·박스스코어가 읽는다.

### 플래그·결정성
- `MatchConfig.playerHumanity?: boolean` (기본 false) → `SimConfig.playerHumanity` + `SimPlayer.humanity`
- 모든 신규 분기는 `cfg.playerHumanity && p.humanity` 가드. OFF면 바이트 동일(스킬 ON/OFF 무관).
- 모든 드로우는 `deriveSeed(cfg.seed, 'hum:<aspect>:tick:playerId')`. 새 전역 RNG 없음. 같은 시드=같은 결과.
- 팀/선수 데이터 없으면 중립값.

---

## 4. 게이트 (통과 기준)

- `sim-batch --humanity` 1–160 & 161–320: **핵심 Ascent 로스터 8/8 두 구간 모두 통과**
  (main: 1–160 14/15·핵심 8/8, 161–320 13/15·핵심 8/8)
- 큰 맵(`--map Split|Lotus|Haven --geometry own --matches 100 --no-validate`) 폭발률·공격 승률 악화 없음
- ms/round main 대비 **+10% 이내**
- 선수 간 차이 실측: 같은 팀 숙련/비숙련 요원 교체 시 지표 변화, 샷 의존 선수 dry peek 비율
- `pnpm typecheck && pnpm test` + 단위 테스트 추가

---

## 5. 결과

### 게이트: 핵심 8/8 (sim-batch, abilities off, 실제 로스터)

| 구간 | 판정(/15) | **핵심(/8)** | 공격 승률 | 비핵심 실패(비판정 economy 엣지) |
|---|---|---|---|---|
| main 1–160 | 15/15 | **8/8** | 0.515 | — |
| main 161–320 | 13/15 | **8/8** | 0.515 | eco/full, semi/eco |
| **humanity 1–160** | **15/15** | **8/8 ✓** | 0.530 | — |
| **humanity 161–320** | **12/15** | **8/8 ✓** | 0.515 | semi/full, full/semi, semi/eco |

→ **핵심 8/8이 두 구간 모두 통과** (게이트 요구 충족). 핵심 지표(round_outcome 4 + side_winrate +
opening_duel + economy pistol/pistol + full/full)는 전부 tol 안. 161–320의 비핵심 economy 엣지
(semi/full 0.266 vs 0.319, full/semi 0.733 vs 0.681)는 샷 의존 공격성 소폭 상승의 부수효과로 main 대비
1개 더 벗어남 — 모두 **판정에 포함되나 핵심 8 밖**, small-sample advisory. 정직하게 기록한다.

바이트 동일성·결정성 (검증):
- humanity OFF rounds 해시 == 변경 전 main rounds 해시 (abilities on/off 모두 동일).
- humanity ON 동일 시드 재실행 == 동일 (결정적). 기본 경로 OFF vs ON은 달라짐(샷의존·압박 작동).

### 선수 간 차이 (파생값)
- 실측 50명: in-pool 18 / off-pool 32. 숙련도 min 0.31 / 중앙 0.46 / max 0.86 → **넓은 스프레드**.
- shotReliance 0.53~0.64, composure 0.60~0.69 → 데이터 수축으로 좁음. (§2 한계 참조)
- _(cast-quality by mastery, dry-peek 비율: 프로브 결과 반영 예정)_

### 큰 맵 폭발률·공격 승률 (off vs on)
_(Split/Lotus/Haven --geometry own 100매치: 측정 결과 반영 예정)_

### ms/round (저사양)
_(main 대비 측정 결과 반영 예정)_
