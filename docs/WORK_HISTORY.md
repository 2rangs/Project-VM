# PROJECT V — 작업 히스토리 (Orchestration Log)

> 이 문서는 **작업 이력만** 기록한다. 코드·데이터는 아직 main에 머지하지 않았다.
> 각 작업은 세션별 브랜치(`claude/pv-*`)에 커밋·push되어 있으며, **머지는 모든 작업이 끝난 뒤 맨 마지막에** 오케스트레이터가 수행한다.
>
> - 기준 시각: 2026-11-18, 시간은 UTC
> - 기준 문서: 저장소 루트 `README.md`(마스터 프롬프트), `Handoff.md`
> - 테스트 수치는 각 세션의 보고 기준이며, 최종 통합 시 재검증한다.

---

## 1. 운영 방식

- 오케스트레이터 세션 1개가 README/Handoff를 기준으로 작업을 분해하고, 하위 세션 6개(PV-1 ~ PV-6)에 분배.
- 각 세션은 **자기 소유 경로만 수정**, 자기 브랜치에 커밋·push. 다른 브랜치는 fetch해서 읽기만 한다.
- 브랜치 간 의존성은 머지 대신 **인터페이스(의존성 역전)·구조적 미러**로 해결하고, 실제 연결은 최종 통합 때 수행.
- 작업이 끝난 세션에는 다음 작업을 즉시 할당.

| 세션 | 담당 | 브랜치 |
|---|---|---|
| PV-1 Research | 소스 레지스트리·라이선스, 게임 데이터 카탈로그, 전술 KB, 감사 | `claude/pv-research` |
| PV-2 Data | 데이터 스키마·ETL, 실측 통계, 경제 엔진, 검증 도구, 선수/팀 프로필 | `claude/pv-data` |
| PV-3 Core | 모노레포·World State·규칙, Decision/Action/Team 엔진, 통합 준비 | `claude/pv-core` |
| PV-4 Spatial | 공간·지각·교전·스킬 엔진, 라운드 시뮬레이터 | `claude/pv-spatial` |
| PV-5 MapMesh | Ascent Blender 맵 처리, NavMesh, 실측 시야 | `claude/pv-mapmesh` |
| PV-6 Replay | VRF 파서, Replay 포맷·뷰어, Desktop 앱 UI | `claude/pv-replay` |

---

## 2. 타임라인 (브랜치 커밋 기준)

### PV-1 Research — `claude/pv-research`
| 시각 | 커밋 | 내용 |
|---|---|---|
| 08:52 | `f77a3d4` | 데이터 소스 레지스트리(26항목) + 핵심 소스 검증(C9 Gameplan, vrfkit, ValoReview 등) |
| 09:02 | `010368d` | 게임 데이터 카탈로그 빌더(무기 21 / 요원 30 / 스킬 130 / 장비 4, release-13.10) |
| 09:15 | `60a1c3c` | 공식 위키 기반 스킬 비용·충전·궁극기 포인트(30/30), 실드·스파이크 상수 |
| 09:18 | `a31a449` | Riot content API UUID 교차검증(요원 30/30, 무기 21/21), API 접근 매트릭스 |
| 09:28 | `6759b5c` | 스킬 효과 명세(Ascent 메타 10요원) + 키바인드 |
| 09:35 | `18b4275` | 실측 Ascent 요원 픽률·조합 통계(VCT Reference, 153맵) |
| 09:37 | `85bee8d` | GRID(Riot Open Access) 접근 조사 |
| 09:42 | `63b942e` | 스킬 효과 명세 30요원 확장 |
| 09:50 | `96eb348` | Ascent 전술 지식 베이스(공격 8 + 수비 9 요소, PV-4 구역 그래프 기반) |
| 09:57 | `2886c81` | 전술 출처 보강 + Ascent/요원 패치 이력, 데이터 구간 권고(patch ≥ 9.x) |
| 10:04 | `313d849` | 머지 전 라이선스·개인정보·출처 감사(차단 0 / 통합 시 조치 6) |
| 10:05 | `c978c86` | 프로 선수·팀 실명 허용으로 감사 재분류(사용자 결정) |

### PV-2 Data — `claude/pv-data`
| 시각 | 커밋 | 내용 |
|---|---|---|
| 09:00 | `33b5ed7` | 소스 검증(VCT Reference, vctstats), 공통 스키마, ETL, 최소 데이터셋(실경기 2 + 합성 시나리오 10) |
| 09:03 | `fe24694` | vlr.gg ToS 제약 기록, VCT Reference 약관 판단 |
| 09:15 | `5066b33` | 실측 의사결정 prior + 검증 기준선(경제 매치업, 피스톨 전환, 세이브 미래가치 등) |
| 09:27 | `09894ea` | Economy & Ultimate Engine v0 (`packages/economy-engine`) |
| 09:37 | `3ab3b2e` | 오프닝 듀얼 prior + 시뮬레이션 Validation Harness |
| 09:46 | `fe35409` | pre-round 라운드 가치 모델(LightGBM이 베이스라인 미달 → 미채택 권고) |
| 09:56 | `0eb7010` | 선수 능력치 추정(402명, 불확실성·축소, 추정 불가 항목 null) |
| 10:04 | `923f5ce` | 팀 성향 프로필(70팀, as-of 생성) |
| 10:08 | `5b390ac` | 선수·팀 실명 매핑 커밋(사용자 결정) |

### PV-3 Core — `claude/pv-core`
| 시각 | 커밋 | 내용 |
|---|---|---|
| 08:54 | `0d58165` | pnpm/TS 모노레포, shared-types, simulation-core(시드 RNG·EventLog), game-rules, world-state |
| 09:13 | `ab5d88c` | 시나리오 로더 + SpatialQuery/ObservationProvider 인터페이스 (TASK 006) |
| 09:17 | `6ffb35d` | Belief State v0 |
| 09:24 | `21aa4c4` | Action Generator — 상황 기반 후보 생성·제약 검증·평가 (TASK 007) |
| 09:28 | `0dc4512` | Decision Debugger — 구조화 trace + CLI 리포트 (TASK 008) |
| 09:30 | `6a8efa3` | DECISION_MODEL, TEST_PLAN 문서 |
| 09:35 | `c37e11b` | 궁극기 포인트 공식값 정정(30요원) + EconomyEvaluator 인터페이스 |
| 09:39 | `6a22615` | EconomyEvaluator를 PV-2 economy-engine 계약에 정합 |
| 09:45 | `dc349b5` | Team Engine(IGL·Player Policy·팀워크) + DecisionPolicy 계약 |
| 09:49 | `7bd6d87` | Outcome Predictor(예산 제한 lookahead) |
| 09:50 | `9d7ba29` | 통합 계약 문서(DecisionPolicy/경제/교전) |
| 09:59 | `51a9541` | 통합 어댑터 + INTEGRATION_PLAN(브랜치 간 경로 충돌 0건 확인) |
| 10:10 | `fc4c492` | 로컬 통합 리허설 결과 반영(진행 중) |

### PV-4 Spatial — `claude/pv-spatial`
| 시각 | 커밋 | 내용 |
|---|---|---|
| 08:49 | `d07fffb` | Ascent 좌표계(valorant-api) + 콜아웃 구역 그래프 + spatial-engine |
| 08:58 | `4a1cf0d` | 스폰 통과 금지 경로 제약, vlr.gg ToS 발견 |
| 09:10 | `83c0a77` | perception-engine(시야·청각·기억·콜아웃) |
| 09:20 | `ab3a919` | combat-engine(결정론적 교전 해결, OVR 결정론 배제 검증) |
| 09:28 | `e3a66d8` | ability-engine(연막·플래시·정찰·몰리·벽 등) |
| 09:34 | `e3ad1c5` | ability-engine을 PV-1 효과 명세에 정합 |
| 09:55 | `94fa92f` | round-simulator(결정론적 5v5 라운드 루프, 1,000라운드 ≈ 19.5ms/라운드) |
| 10:04 | `f9f274f` | round-simulator를 PV-3 DecisionPolicy 계약에 정합 |

### PV-5 MapMesh — `claude/pv-mapmesh`
| 시각 | 커밋 | 내용 |
|---|---|---|
| 09:07 | `c4fcf1b` | Ascent Blender 맵 다운로드(Playwright) + 출처 기록(원본 미커밋) |
| 09:11 | `1e67f38` | Blender 4.2 헤드리스 장면 분석 |
| 09:19 | `8eb2df8` | 충돌 메시 추출 + Blender↔게임 좌표 변환 적합 |
| 09:38 | `ee5775c` | NavMesh 생성(연결 ~27%) + 경로 보정 |
| 09:39 | `5840e6d` | handoff 문서 |
| 10:04 | `b1f3fdb` | 2.5D 보행 격자로 Ascent 22구역 중 21개 연결 |
| 10:10 | `7215c4a` | 벽 레이캐스트 기반 실측 시야 행렬 + PV-4 비교 |

### PV-6 Replay — `claude/pv-replay`
| 시각 | 커밋 | 내용 |
|---|---|---|
| 09:14 | `e3f4fda` | Linux `.vrf` 추출·정규화 파이프라인(.NET 파서 Linux 빌드, 실제 `.vrf` 해독) |
| 09:14 | `1be1247` | 파서 평가, VRF 캡처 가이드 |
| 09:27 | `205b41e` | 운동학·맵 투영 분석 |
| 09:27 | `ccf8583` | 좌표 변환 실데이터 검증(포함률 1.0), 운동학 통계, 개인정보 정리 |
| 09:46 | `d54c1b7` | replay-engine(통합 Replay 포맷) |
| 09:46 | `06b46d6` | replay-viewer(PixiJS) |
| — | 진행 중 | Electron desktop 앱 + 매니저 게임형 UI |

---

## 3. 주요 결정 사항 (이번 세션)

| 날짜 | 결정 | 근거·비고 |
|---|---|---|
| 2026-11-18 | **vlr.gg 데이터 사용 금지** | ToS가 자동 접근·재배포 금지. 스크레이퍼 미구현, 데이터 미커밋 |
| 2026-11-18 | Riot 개발 키는 콘텐츠·상태 API 용도로만 | `val/match`는 403(production 키 필요). 키는 환경 보안 저장소에 보관, 저장소에 미기록 |
| 2026-11-18 | 실측 위치(Layer B)는 자가 캡처 `.vrf` 우선 | GRID 공개 설명에 per-tick 위치 없음 |
| 2026-11-18 | pre-round ML 모델 미채택 | LightGBM이 priors/로지스틱 베이스라인을 못 이김(DECISION-005 준수) |
| 2026-11-18 | 엔진 간 좌표는 게임 world units로 통일 | 미니맵 좌표는 데이터 로드·UI 경계에서만 변환 |
| 2026-11-18 | 데이터 구간: 현재 메타 비교는 patch ≥ 9.x | Ascent 구조 안정, 메타 변동은 요원 밸런스 |
| 2026-11-18 | UI는 매니저 게임(FM/OOTP) 장르 관례 채택 + PROJECT V 고유화 | 정보전(안개) 중심 Match Day, 경제·궁극기 운영, 코치 노트. 특정 게임 외형 복제 금지 |
| 2026-11-18 | **VCT 프로 선수·팀 실명 사용** | 출시 전 내부 개발 단계. 출시 전 초상권·상표 재검토 필요. 비프로 일반인 식별자는 계속 익명 |
| 2026-11-18 | 머지는 모든 작업 완료 후 맨 마지막 | `pv-replay`는 squash 머지(과거 커밋의 일반인 식별자 제외) |

---

## 4. 사용자 조치가 필요한 항목

- **Ascent 5v5 커스텀 게임 `.vrf` 리플레이**: 완전한 실측 위치 데이터 확보용(파이프라인 준비 완료).
- **Riot 개발 키 갱신**: 24시간마다 만료. 필요 시 재입력.
- **GRID(Riot Open Access) 신청 여부**: 준비물은 `claude/pv-research`의 `docs/research/GRID_ACCESS.md`.
- **출시 전**: 프로 선수 초상권·상표, Riot 자산(맵 이미지 등) 라이선스 검토.

---

## 5. 통합 및 main 머지 (시뮬레이션 초안)

- 10:14–14:22 UTC: 사용량 제한으로 전 세션 중단 → 14:22 재개.
- 14:31 사용자 지시: "엔진 완성 → 시뮬레이션 가능한 초안 → main 머지, 최대한 빨리".
- 14:41 `claude/pv-integration` 생성(PV-3). 6개 브랜치 머지, **충돌 0건**. `pv-replay`는 squash(일반인 식별자 이력 제외).
- 이후 모든 세션이 통합 브랜치 위에서 직접 작업:

| 커밋 | 내용 |
|---|---|
| `c2eb430` | 첫 통합 상태(6개 브랜치 머지, `@pv/*` 리네임, pnpm-lock 재생성) |
| `42d5751` | `@pv/game-data` — 런타임 데이터(67팀 로스터 ≥5, 선수 1,227, 실명) (PV-1) |
| `e0ba8e8`·`d96eb23` | 매니저 게임형 데스크톱 UI + 실제 round-simulator 연결 (PV-6) |
| `d275150` | 통합 E2E 수용 테스트 + 머지 전 감사 처리(THIRD_PARTY_NOTICES) (PV-3) |
| `dea8a4c` | 스킬 커버리지 갭 분석 (PV-1) |
| `bd80480` | `sim:validate` 러너, 경기 단위 경제 API (PV-2) |
| `f9f7a09` | Replay 포맷에 팀별 perception/belief 트랙 (PV-6) |
| `c251b3a` | **`@pv/match-runner`** — 피스톨 → 하프 전환 → 13승 → OT, 경제·궁극기 이월 (PV-3) |

- **15:05 main 머지** (오케스트레이터가 직접 재현 검증 후):
  - `pnpm -r typecheck` 전 패키지 통과
  - core 128 pass / 4 todo, 패키지별 테스트 전부 통과(spatial 21, perception 17, combat 15, ability 18, round-simulator 16, economy 31, replay 14, game-data 7, match-runner 8)
  - 실제 경기 실행: `pnpm --filter @pv/match-runner sim:match --teamA 1001 --teamB 1034 --map ascent --seed 42` → Team Heretics 13–11 NRG, 약 2.4초
  - 비밀정보·자격증명·원본 `.blend`/`.vrf` 0건

### 초안의 알려진 한계 (main 머지 시점)
- **시간 초과 라운드 과다**: 예시 경기 24라운드 중 19라운드가 timeExpired(실측 약 3%). 공격 정책의 진입·실행이 약함. 포스트플랜트·세이브 행동 미구현.
- PV-4의 라운드 엔진 개선(실측 navgraph, 스킬 실사용, 스파이크 줍기, 검증 4/7 통과 — `claude/pv-spatial` `37cfea6`)은 아직 통합 브랜치에 반영 전.
- PV-2 시나리오 v2(게임 좌표 + zoneId, `ea024f6`) 통합 브랜치 반영 전.
- 팀 프로필·전술 KB·선수 능력치를 TeamDecisionPolicy가 아직 소비하지 않음(데이터는 포함됨).
- Desktop 안개 뷰·Belief 히트맵은 포맷만 정의됨(라운드 엔진 출력 대기).

### 2차 main 머지 (19:35 UTC)
- 15:19–19:32 UTC: 사용량 제한으로 PV-2/3/4 중단 → 재개.
- 반영: 실팀 레이팅 연결(`1de265a`), Desktop Match Day ← `@pv/match-runner`(`ac29350`), PV-4 라운드 엔진 개선 통합(`a53dca9`: 실측 간선, 라운드 내 스킬, 스파이크 줍기), `runMatchRound` API(`eec2bf7`), 실제 `buildBelief`(`c6d8c61`), `AbilityInventory` 계약(`11fb43d`), 시나리오 v2 + v1 호환(`431fe87`, `8a0ea8f`).
- 검증: typecheck clean, core 128 pass / 4 todo, round-simulator 25, match-runner 10, 전 패키지 통과, 비밀 0건.
- **품질 측정(Team Heretics vs NRG, seed 42/7/99):** 53라운드 중 timeExpired 46(≈87%) — 개선 없음. PV-4 ScriptedPolicy는 검증 4/7을 통과하므로, **TeamDecisionPolicy의 공격 실행(진입·설치) 부재**가 원인으로 추정. 최우선 과제로 지정.

### 3차 main 머지 (19:45 UTC) — timeExpired 해결
- 원인(PV-3 진단): TeamDecisionPolicy가 500ms마다 명령을 재추첨해 설치(4s)·해체(7s)가 매번 중단됨. 스파이크 캐리어·해체 담당이 행동을 끝까지 유지하도록 수정(`717750f`/`b739123`). 교전 파라미터는 변경 없음.
- 같이 반영: economy-engine 소스 exports(`8aab3e1`), `sim:batch` 20경기 검증 러너 + 기준 스냅샷(`b71cb76`, `docs/research/SIM_BASELINE_2026-11-18.md`).
- 오케스트레이터 재현(20경기·428R, `npx tsx tools/data-validator/scripts/sim-batch.mts --matches 20`):

| 지표 | 수정 전 | 수정 후 | 실측 |
|---|---|---|---|
| time_expired | 61.8% | 0% | 4.3% |
| elimination | — | 61.7% | 71.4% |
| defuse | 0% | 38.3% | 16.0% |
| bomb_detonated | 0.4% | 0% | 8.2% |
| 공격 승률 | 19.7% | 61.7% | 50.9% |
| 공격 오프닝 듀얼 | 68.6% | 75.0% | 43.7% |
| judged 통과 | 0/9 | 2/8 | — |

- 남은 편향: 모든 라운드에서 설치가 일어남(수비의 설치 전 저지 0, 폭발 0), 공격 오프닝 듀얼 과다 → 수비 정책의 홀드·프리에임 부재가 유력. 다음 과제.

### 4차 main 머지 (20:00 UTC) — 수비 보정, 안개 뷰
- 수비 홀드 보정(PV-3, `6be42c6`): 홀드 전략에서 수비수가 앵커를 이탈해 pre-aim 우위를 버리던 문제 수정(교전 파라미터 불변).
- Desktop 안개 뷰 + Belief 히트맵(PV-6, `8e9886d`), `recordPerception`(PV-4 `565b6f6`, match-runner `7a7a847`), `traceCommands` 진단(`177ae9c`), suppress·대시(`9683421`), `sim:batch --compare`(PV-2 `2cfe277`).
- 오케스트레이터 재현(20경기·445R, `--compare` 기준 스냅샷):

| 지표 | 기준(수정 전) | 현재 | 실측 | 판정 |
|---|---|---|---|---|
| elimination | 0.377 | 0.710 | 0.714 | ✅ |
| time_expired | 0.618 | 0.034 | 0.043 | ✅ |
| economy full/full | 0.237 | 0.487 | 0.500 | ✅ |
| 공격 승률 | 0.197 | 0.587 | 0.509 | ❌ |
| 공격 오프닝 듀얼 | 0.686 | 0.575 | 0.437 | ❌ |
| defuse | 0.000 | 0.256 | 0.160 | ❌ |
| bomb_detonated | 0.004 | 0.000 | 0.082 | ❌ |

- judged 통과 0/9 → **3/8**.

### 5차 main 머지 (20:47 UTC) — 엔진 현실화
- `runMatchRound` 이전(선수별 skills·로드아웃·요원/스킬/궁극기, 스킬은 `enableAbilities` 기본 off), 수비 hold-facing + `aimZone`, 피커 이점(210ms) + 교전 재보정(hitChanceScale 0.50, Scripted 오프닝 0.450), 타깃 존 스킬, 몰리 = 통과 가능 + 피해 + 경로 비용(`visibleHazards`), engagement/command trace, 경기 후 리뷰 화면.
- 오케스트레이터 재현(20경기·409R): judged **3/8**(time_expired 0.044, 오프닝 듀얼 0.474, pistol 0.475 통과). 공격 승률 0.619, elimination 0.853, 폭발 0.
- **판명된 사실:** 공격 0.62는 정책이 아니라 **sim 시나리오 구조**(유틸 없는 5v2) 때문 — Scripted vs Scripted도 0.633. 스킬 on에서 "시전하는 쪽이 진다"(시전이 행동 전체를 점유) → 엔진 시전 모델 현실화(windup만 점유) 진행 중.

### 6차 main 머지 (21:05 UTC) — 스킬 on 기반(기본 off)
- 시전 모델 현실화(windupMs만 점유, PV-4 `782030d`), 희소 시전·타깃 연막·포스트플랜트 컨테스트(PV-3 `ae69560`), 수비 셋업 3종(PV-2 `f2b6c21`, 스킬 on 전용 적용 `4b5017a`), `sim-batch --abilities`.
- 기본값(스킬 off): judged 3/8, 공격 0.619 — 5차와 동일.
- 스킬 on(옵트인): 공격 1% → 0.41(셋업 off) / 0.25(셋업 on, 오프닝 0.469 PASS), defuse 0.160 PASS. **공격 0.45–0.56과 judged 3/8 동시 충족은 미달** — 셋업 가중·유틸 위력·공격 실행 유틸의 공동 튜닝 과제로 남김.

- **추가 발견(PV-3, `1867674`):** 스파이크 폭발(bomb_detonated)이 스킬 on/off·모든 정책 변경에서 0(실측 0.082). 정책이 아니라 시뮬레이터 구조(설치 후 스파이크 타이머 vs 리테이크 타이밍) 문제로 추정 → 스킬 on 공격 승률 상한의 핵심 원인. **다음 스프린트 1순위(PV-4).**

### 7차 main 머지 (2026-11-19 02:05 UTC) — 한글화 + 전술 타임아웃
- 사용자 요청: 한글화, 타임아웃(상대 포함 총 4번) 때 지시.
- 데스크톱 한국어 기본(ko/en 전환, `apps/desktop/docs/GLOSSARY_KO.md`) — PV-6 `a506649`, 수정 `a9ad382`(전멸 표기, 한국어 줄바꿈, 내부명 제거).
- 전술 타임아웃: 팀당 2회(합계 4회), 라운드 사이에만. `createMatchSession`(state/callTimeout/setOrders/playNextRound) — PV-3 `23feb83`. 지시(전략·경제 콜·템포·역할)를 IGL이 실제로 따름, AI 상대도 3연패·매치포인트에 타임아웃. 인터랙티브 경기일 UI(지시 패널, 리뷰의 타임아웃 기록) — PV-6 `f5ec700`.
- 검증: typecheck clean, core 130/4 todo, match-runner 19, round-sim 49, desktop 단위 통과, sim-batch 기본값 불변(judged 3/8).

### 8차 main 머지 (2026-11-19) — 스파이크 폭발 0 해결
- 원인: 설치 후 수비가 상황과 무관하게 항상 리테이크(`commitDefuser`) → 설치 라운드는 해체 또는 공격 전멸로만 끝나 폭발이 구조적으로 0.
- 수정(`packages/team-engine/src/policy.ts`): 리테이크 가능성 판단 추가 — (a) 이동+해체 7s가 폭발 타이머보다 길면, (b) 수비 1명 vs 공격 4명 이상이면 해체를 포기하고 수비 스폰으로 세이브. RNG 미사용(결정적), 매 결정마다 재평가.
- 임계값 스윕(20경기): 1v3+ 12.8%, 1v4+ 9.0%, 3명 열세 24% → 실측 8.2%에 가장 가까운 1v4+ 채택.
- 오케스트레이터 재현(20경기·410R): bomb_detonated 0.000 → **0.090 ✅**(실측 0.082), judged **3/8 → 4/8**, 공격 승률 0.617(불변 수준), time_expired·오프닝·피스톨 PASS 유지. 스킬 on: judged 1/8 → 2/9.
- 검증: typecheck clean, 전체 133 통과/4 todo(팀엔진 +3 테스트).
- 남은 편향: elimination 0.761(실측 0.714), defuse 0.102(0.160), 공격 승률 0.617(0.509) — 리테이크 교전에서 공격 우위가 큼(5v3 설치 후 공격 승 ≈98%).

### 9차 main 머지 (2026-11-19) — 리테이크 밸런스, 능력치 기반 상황 수식, 경기 전 옵션
- 사용자 요청: 리테이크 교전 밸런스 / 양각·쓰로잉·정보 없는 영역 먹기 반영 / 인원 많은 쪽이 유리해야 함 / 능력치별 결과 케이스 정의 / 풋볼매니저 엔진식 / 검증된 수식 적용 / 계수는 경기 전 옵션, 팀·선수별 최소 쓰로잉률.
- 원인: 설치 후 수비가 한 명씩 달려 들어가 프리에임 중인 공격에 각개격파(설치 후 결투 공격 83%, 공격 1 vs 수비 3에서도 공격 63%).
- 변경(수식 명세: `docs/STAT_OUTCOME_MATRIX.md`):
  - 협동 리테이크(시야 밖 구역에 집결 후 동시 진입), 세이브 시 은신, 세이브 콜 유지 — `team-engine/policy.ts`.
  - 양각 = 힉-하이먼 법칙, 정보 = 지수 감쇠, 클러치 보정, 결투 피해 누적 옵션 — `round-simulator/situational.ts`, `simulator.ts`.
  - 리테이크/세이브 = 란체스터 제곱 법칙, 쓰로잉 = 비례위험 모델(성향 기반, 최소 쓰로잉률 하한).
  - 실제 선수 평점 → 전술 능력치(gameSense/trading/clutch)·성향 프로필·라운드 폼(정규분포, 압박 라운드 클러치) — `match-runner/teams.ts`, `match.ts`.
  - 공격의 설치 후 홀드를 기본 모드에도 적용(이전엔 스킬 on 전용).
  - 경기 전 옵션 `MatchConfig.tuning`, `MatchConfig.minThrowRates`.
- 검증(기본값, 160경기·3,289R, 시드 1–160): judged **4/8 → 8/8**. 공격 승률 0.617 → 0.543(실측 0.509), 해체 0.102 → 0.182(0.160), 폭발 0.059(0.082), 전멸 0.724(0.714), 오프닝 0.447(0.437), 피스톨 0.463(0.500).
  - 표준 20경기(시드 1–20)는 7/8 — 피스톨 라운드 40개 표본에서 0.425.
  - 설치 시점 인원별 공격 승률: 1v3 0.29 · 2v3 0.47 · 3v3 0.63 · 4v3 0.78 · 5v3 0.92.
  - 스킬 on(60경기): judged 4/10, 공격 22.9% — 여전히 수비 우세.
- 테스트: typecheck clean, core 142/4 todo, round-simulator 56, match-runner 26.
- 남은 과제: 공격 1 vs 수비 2에서 공격 0.61(소모전 미적용 영향), 스킬로 진입 저지, 연막 통과 모델(플래시 없이 뚫으면 도박), 스킬 on 균형.

### 10차 (2026-11-19, 브랜치 `claude/remaining-work-final-push-fa1459`) — Continuous Tactical Intelligence 1차
- 사용자 요청: 상황을 이해·기억·예측·대응하는 연속 판단 구조. 전술 목록 추가가 아니라 범용 연결 구조. 이후 방향: FM급 매치 엔진 완성에 집중.
- 감사에서 찾은 구조적 한계(상세 `docs/CONTINUOUS_TACTICAL_INTELLIGENCE.md` §1): 계획이 0.5초마다 재추첨됨 / 전략이 실행과 무관(40경기 설치 전부 B) / 경제가 0 고정이라 IGL이 항상 에코 판단 / 사건이 관측을 만들지 않음 / 소리가 판단에 안 쓰임 / 라운드 간 기억 미사용.
- 구현: 사격 단서 계층(소리·탄 궤적, 무기 `tracerVisible`), 단서 신뢰도 → 정보 가중치·사이트 판단, 지속 계획 + 사유 있는 수정, 계획의 목표 사이트·페이크·집결·진입 단계, 느린 플레이와 근거 기반 전환, 떨어진 스파이크 회수, 라운드 간 상대 모델(디리클레 + 망각 + 패턴 인식), 실제 경제·라운드 번호 전달, 코너 기하에서 유도한 앵글 어드밴티지, 라운드 기록의 판단 근거(`RoundRecord.decisions`).
- 검증: 반사실 테스트 11종·결정론 통과. 테스트 core 168/4 todo, round-simulator 66, match-runner 32.
- **밸런스 후퇴**: 160경기 judged 8/8 → 5/8. 통과: 공격 승률 0.529, 오프닝, 풀바이, 폭발, 시간 초과. 실패: 전멸 0.829(실측 0.714), 해체 0.108(0.160), 피스톨 0.419(0.500). 이전 8/8은 전략 계층이 죽은 상태에서 맞춘 값이었음.
- 성능: 160경기 62초 → 75초.

### 11차 (2026-11-19, 브랜치 `claude/balance-recovery-031c13`) — 밸런스 복구
- 목표: 전술 계층을 유지한 채 기본 모드를 실측 기준선에 다시 맞춤. 수치 보정이 아니라 빠져 있던 행동을 모델링.
- 측정으로 확인한 원인(상세 `docs/CONTINUOUS_TACTICAL_INTELLIGENCE.md` §5.4): B 리테이크가 공격 시야선(마켓)을 가로질러 들어가 결투 0.91로 짐 / 공격이 치지 않기로 한 사이트를 통과해 로테이션 / 페이크가 사이트 시야선에 서 있음(결투 0.14) / 러커가 차례로 떨어져 나감 / 공격이 진 라운드를 끝까지 던짐(시간 초과 0.008).
  - “수비가 스택하면 공격 0.10–0.20”은 선택 편향이었음(설치 전 수비는 `aggroPush` 외에는 움직이지 않음).
- 구현(`team-engine/policy.ts`, `igl.ts`, `match-runner/setup.ts`; 수식 `docs/STAT_OUTCOME_MATRIX.md` §3.2·3.3·3.5·3.6):
  리테이크 최소 노출 접근, 공격 이동의 최소 노출 경로(직행 vs 자기 스폰 경유)와 계획 사이트에서만 설치, 시야 밖 페이크와 도착 후 조준, 지정 러커, 공격 세이브(란체스터 × 무기 가치, 옵션 `saveMinWeaponValue`), 수비의 출구 킬 추격(쓰로잉 해저드의 세 번째 자세).
- 검증(기본값, 160경기·3,388R): judged **5/8 → 7/8**. 전멸 0.829 → 0.685, 해체 0.108 → 0.173, 폭발 0.055 → 0.097, 시간 초과 0.008 → 0.045, 공격 승률 0.529 → 0.521, 오프닝 0.465 → 0.461, 풀바이 0.537 → 0.518. 설치 시점 인원별 공격 승률은 공격 인원에 대해 단조 증가.
- **미해결: 피스톨 0.419 → 0.397**(기준 0.45–0.55). 결투 해상도 문제(이동 중 클래식 0.315)로 판단 — 시뮬레이터 제안은 §5.4에 기록, 이 브랜치에서는 `round-simulator`를 수정하지 않음.
- 테스트: typecheck clean, core 192/4 todo(반사실 테스트 24종 추가 `team-engine/test/balance-recovery.test.ts`), round-simulator 66, match-runner 32.
- 하지 않은 것: 수비 오프닝 공격성의 성향·정보 기반 선택, 읽은 사이트로의 설치 전 로테이션 집결, 수적 열세 앵커의 후퇴.

### 11차 (2026-11-19, 브랜치 `claude/series-veto-dc09f7`) — 시리즈 · 맵 밴픽 · 맵 숙련도 · 스카우팅
- 사용자 요청: 맵 밴픽과 디사이더 맵 적용, 팀·선수 조합에 따른 맵 숙련도, 상대가 강하면 지더라도 카운터 전략은 구현 가능하게.
- 구현(상세 `docs/SERIES_AND_VETO.md`):
  - 시리즈 Bo1/Bo3/Bo5 `runSeries` + 단계별 `createSeriesSession`(사람/AI 밴픽, 맵 단위·라운드 단위 진행). 밴픽 포맷은 데이터(스텝 배열), VCT 룰북 §4.6.7–4.6.10 프리셋.
  - 맵 숙련도 `M = 0.5·전적 + 0.3·연속성 + 0.2·조합 적합`(수축·불확실성 포함) → 쓰로잉 해저드·폼 σ·trading/gameSense·패턴 인식의 **팀별 값**. 승률 보너스 없음.
  - 스카우팅: 상대의 관측 가능한 경기 기록 → (a) 상대 모델 사전 근거(`OpponentModel.seed`), (b) 상대 맵 숙련도 추정 → AI 밴픽. 분석관 수준·로스터 판단력이 질을 정함.
  - 팀의 게임 플랜(사이트 성향)을 경기 전 옵션으로 추가.
- 제약: **모든 맵은 Ascent 지형에서 시뮬레이션**(그 맵의 숙련도만 적용). 맵별 승패 데이터가 커밋본에 없어 결과 항은 중립. 조합 통계는 Ascent·Lotus만.
- 머지 포인트: `opponent-model.ts`(seed), `match.ts`(`teamInputs`, `series`, formSkills 1줄), 두 `index.ts`, `game-data/src/index.ts`.
- 검증: `runMatch` 변경 전후 해시 동일. 반사실 테스트·결정론 통과. 효과 크기는 문서 §6.1.
- 측정(시드 1–200): 숙련도 차 −0.25/0/+0.25 → 맵 승률 54.0/57.5/61.0%(각 ±7). 스카우팅 on/off → 초반 오프닝 콜은 달라지나 시리즈 승률 28.5% → 29.0%로 **검출 불가**(±6.3), 습관을 깬 상대에겐 13.0% → 12.5%.
- 실데이터 반영(사용자 승인으로 VCT Reference DuckDB 다운로드, 미커밋): `map-history.json`(2025 이후 팀별 맵 경기·승수·선수별 맵 출전, 46팀), 풀 9개 맵의 조합 통계. 실측 "픽한 팀의 픽 맵 승률" 53.6%(2,348맵) vs 시뮬 54.5% ±4.9(400맵). 실전적 적용 후 스카우팅 on/off 재측정: 시리즈 20.0% → 19.0%(여전히 검출 불가).
- 데스크톱: 시리즈 · 밴픽 화면(설정·밴픽 보드·맵별 숙련도/스카우팅/추천·시리즈 스코어보드·요약, ko/en), 맵은 기존 경기일 화면으로 진행. `desktop-decisions` 브랜치를 머지한 위에 구현. 단위 40, 엔진 계약 3, 기존 e2e, 시리즈 e2e(Bo3 한/영) 통과.

### 12차 (2026-11-19, 브랜치 `claude/footstep-noise-belief`, `c05c196` 기준) — 발소리와 소음 읽기
- 사용자 요청: 걷기/달리기, 달리면 소리(범위 = 스파이크 폭발 범위), 상대가 듣고 정보로 판단 — 소리가 많으면 러시(지원 요청), 혹은 페이크.
- 세계 규칙: 달리는 선수의 발소리는 폭발 반경 안의 모든 적에게 들림(3D 거리, 벽 통과), 러너 1명당 구역 수준 단서 1개, 신뢰도 `1 − d/R`. `game-rules`에 `SPIKE_RULES.blastRadiusM` 추가 — **위키는 "폭발 반경 ≈ 오디오 범위"만 적고 수치가 없어 50 m는 manual-approx(`verified: false`)**. 이전의 사운드 그래프 경로는 로비에서 아무 소리도 전달하지 않았고 아군 발소리도 단서로 섞였음.
- 이동 선택: 의도(quiet/fast/loud) × 들리는지 × 시계 여유로 걷기/달리기 결정(`team-engine/movement.ts`). 집결은 조용히, 진입은 달려서, 페이크는 2명이 일부러 달려서 쇼. `player-policy.ts`의 고정 규칙 제거.
- 소음 읽기: hit/show/none 상태에 대한 베이즈 갱신(이항·베르누이 우도, 상대 모델의 사이트 성향·페이크 비율, 시계상 페이크 가능성, decisionMaking에 따른 반영 강도) → 믿음에 비례한 로테이션(`team-engine/hit-belief.ts`). `igl.ts`의 임계값 기반 수비 로테이션 대체. 계획 수정 기록에 사유. 상대 모델에 페이크 비율 추가.
- 같이 고친 것: 느린 플레이의 사이트 결정 시계를 맵에서 유도(고정 40초에서는 러커가 합류하기 전에 4명이 진입) — 시간 초과 감소.
- 검증(기본값, 160경기·3,454R): 기존 8개 지표 **7/8 유지**(리포트는 에코 vs 풀바이가 추가되어 8/9). 공격 승률 0.521 → 0.499, 전멸 0.685 → 0.696, 해체 0.173 → 0.182, 폭발 0.097 → 0.093, 시간 초과 0.045 → 0.029, 오프닝 0.461 → 0.461, 풀바이 0.518 → 0.492, 피스톨 0.397 → 0.388(여전히 실패).
  - 페이크 643라운드: 27.5%에서 로테이터 1명을 끌어냄(2명 이상은 0%), 끌어낸 라운드 공격 승률 0.537 vs 0.444. 정직한 실행 2,088라운드: 스택 콜이 첫 킬 전에 100%(중앙값 6.1초 앞) — 다만 도착은 그보다 늦어 첫 교전 시 사이트 위 수비가 3명 이상인 경우는 0%(30경기 측정).
- 테스트: typecheck clean, core 246/4 todo(`noise-reading.test.ts` 28종), round-simulator 101(`footsteps.test.ts` 6종), match-runner 32, perception-engine 22.
- 범위 밖 수정: `match-runner/src/setup.ts`·`match.ts`(구역 좌표·반경 주입, `shownSite` 전달) 최소 수정. `round-simulator/src/simulator.ts`는 `stepMovement` 밖 2줄(지각 파라미터 주입).
- 남은 것: 공격의 소음 읽기, 반경·우도 수치의 실측 검증, 접촉 전에 도착하는 로테이션.

### 13차 main 머지 (2026-11-20) — 통합: 전술 지능 · 밸런스 · 스킬 · 11개 맵 · 시리즈/밴픽 · 경기 화면 · 발소리 · 보행 경로
- 합친 브랜치: desktop-decisions, balance-recovery, ability-realism, maps-data(맵 데이터 + 보행 경로), series-veto, matchday-uiux, footstep-noise-belief.
- 통합 중 수정: `policy.ts` 세이브 지시와 스킬 계획 연결, 데스크톱 8개 파일 충돌(경기 옵션·밴픽·라이브 화면 공존), 라이브 화면에서 시리즈 복귀 버튼, 시리즈 e2e가 전체 라운드 재생을 따르도록.
- 검증(160경기·3,449R, 시드 1–160): judged **7/9**. 공격 승률 0.507(실측 0.509), 해체 0.189, 폭발 0.108, 시간 초과 0.030. 실패: 전멸 0.674(0.714, 허용 경계), 피스톨 0.438(0.500).
- 테스트: typecheck clean, core 252/4 todo, round-simulator 107, match-runner 62, spatial-engine 213(+11 로컬 격자 필요로 skip), ability-engine 21, 데스크톱 단위 40·엔진 3·e2e·시리즈 e2e(Bo3, ko/en) 통과.
- 알려진 한계: 선수 위치(`p.position`)는 여전히 구역 단위이고 화면 궤적만 보행 경로를 따름(이동 엔진 개편 과제로 이관), 13개 연결은 직선 근사(텔레포터·집라인 등), 스킬 on 모드 공격 과다(0.695), 피스톨 라운드, 계획 변경 사유 영어, Ascent 외 맵은 Ascent 지형으로 플레이.

### 14차 main 머지 (2026-11-23) — 이동 엔진 개편(실제 맵 경로 위의 연속 위치)
- 합친 브랜치: `claude/nav-engine`(`0f2fa75`).
- 내용(상세 `docs/research/NAVIGATION_ENGINE.md`): 맵별 내비게이션 로드맵(`<map>.nav.json`, 점·선분만, 사용자 결정으로 커밋 — 지오메트리·격자·.glb 미커밋), `Navigator.findPath`(SUCCESS/UNREACHABLE/INVALID_*, 직선 대체 없음), 구역 그래프 전략 경로 → 기하 경로 → 이동 실행기(`p.position`의 유일한 작성자), 집결 후 진입·대기열, 정면으로 마주친 두 이동자의 교착 해소, Ascent 위치 기반 시야(`vis.json`), 이동 시간 판단 = 경로 비용, 팀 믿음 기반 의도별 경로 선택, 라이브 화면 내비게이션 디버그 보기, 이동 사격 정지 시간(속도·이동 능력치), 공격 세이브 기준 별도 튜너블.
- 검증(160경기·3,383R, 시드 1–160, 통합 브랜치에서 재측정): judged **8/8**. 공격 승률 0.521, 피스톨 0.528, 전멸 0.704, 해체 0.148, 폭발 0.106, 시간 초과 0.042. 세션 보고: 시드 161–, 321– 구간도 8/8.
- 테스트: core 259/4 todo, round-simulator 121, match-runner 70, spatial-engine 265(+22 skip), ability-engine 21, combat-engine 21, 데스크톱 typecheck·build·단위·엔진·e2e·시리즈 e2e 통과.
- 남은 한계: 위치 기반 시야는 Ascent만(타 맵은 구역 시야), 13개 직선 연결(텔레포터·로프 등), 스킬 on 모드 공격 과다, 계획 변경 사유 현지화, 스카우팅 효과 검출 불가.

### 15차 main 머지 (2026-11-23) — 10개 맵 시야 표 · 생성 선수/스태프
- 합친 브랜치: `claude/nav-engine`(`3aadf2d`), `claude/loving-meninsky-767c08`(`c73e72d`, `75e2764`).
- 시야: Ascent 외 10개 맵의 `<map>.vis.json`(지점 쌍당 1비트, 라이선스 감사 §2.0b에 기록). `MatchConfig.geometry: "own"`(옵트인)으로 맵을 자기 지형·로드맵·시야로 시뮬레이션. 기본값은 여전히 Ascent 지형.
  - 자기 지형 60경기씩: 공격 승률 0.39(Haven)–0.575(Sunset). Haven 수비 0.61, Split·Sunset 전멸 비율 0.36·0.46. 원인은 전술 계층(수비 배치·조준 구역·설치 후 위치)이 Ascent 것이라는 점 — 맵별 전술 데이터, Haven C 사이트, Haven/Pearl 원본 데이터 수정이 필요(`docs/research/NAVIGATION_ENGINE.md` §7.5).
- 생성 선수·스태프(`packages/career`, 상세 `docs/GENERATED_PEOPLE.md`): 역할 평균 프로필 × 잠재력 × 나이 곡선 + 노이즈로 능력치 생성, CA/PA, 지역별 국적 분포, 오리지널 이름·핸들(실존 핸들 1,227개와 충돌 금지), 코치·분석관·스카우트, `advanceSeason`(성장·쇠퇴·은퇴·유입·영입), 저장/불러오기, `MatchConfig.rosters`(미지정 시 기존과 바이트 동일). 데스크톱 스카우팅 화면(신규 유망주·FA·스태프, ko/en).
- 검증(Ascent 160경기·3,383R): judged **8/8**, 공격 0.521, 피스톨 0.528 — 14차와 동일.
- 테스트: core 259/4 todo, career 15, round-simulator 121, match-runner 86, spatial-engine 278(+22 skip), ability-engine 21, combat-engine 21, 데스크톱 typecheck·build·단위·엔진·e2e·시리즈 e2e 통과(e2e는 부하 중 스크린샷 타임아웃이 있어 단독 재실행으로 통과).
- 남은 것: 맵별 전술 데이터, 경기일·시리즈가 커리어 월드 로스터·스태프를 아직 쓰지 않음, 계약·연봉·이적 없음, 성장 상수 미보정.

### 16차 main 머지 (2026-11-23) — 최종 통합과 정리(작업 일시 정지)
- 별도 세션이 `claude/final-merge`로 nav-engine·club-ops·career-shell·sim-batch-real-rosters·matchday-uiux를 합쳐 main `5e35ff8`에 푸시.
- 이 통합 세션이 그 위에 빠진 커밋을 합침: career-shell(테스트·`CAREER_MODE.md`·인계서, e2e 진입점을 시작 메뉴로), club-ops(재정·이적·훈련 화면, 계약 패널, 인계서), nav-engine(`27bac33` 리테이크 위치).
- **정정:** 13–15차의 "8/8"은 `sim-batch` 팀 id 버그로 **평균 선수 미러 경기**였다(`6bfb689`). 실제 로스터: 6/8, 공격 0.460(시드 1–160) / 0.484(161–320). 이 정리 시점 측정(시드 1–160): 6/8, 공격 0.455, 피스톨 0.444. 데스크톱 e2e·시리즈·커리어·구단 운영 e2e 통과.
- 문서: `docs/HANDOFF.md`(현재 상태 정본으로 재작성), `docs/DEVELOPMENT_PROCESS.md`(신규), `docs/research/STATUS_AUDIT_2026-11-23.md`(독립 진단, 신규).
- 미완성 브랜치: `claude/nav-engine` `11ec870`(Haven/Pearl 원본 데이터 수정, 미검증).

### 17차 main 머지 (2026-11-23) — 커리어+구단 운영 통합 · 11개 맵 3D · 오리지널 모델 · 경기 화면
- 합친 브랜치: `claude/festive-brattain-042f51`(`0918e78`), `claude/serene-goldberg-b05635`(`9692d0b`), `claude/matchday-uiux-efc023`(`10028ee`).
- 커리어: 구단 운영이 `registerCareerHook`로 커리어 달력 위에서 동작(받은메일·달력·팀 전력 하나로), 감독 팀 로스터 자동 변경 제거, 경기 전 라인업 선택, 준비도 R = (1 − 0.25·max(0, 피로 − 0.3))·(1 − 0.08·(1 − 샤프니스)), 선수별 K/D·맵 연습이 경기에 반영, AI 시즌은 보정된 빠른 시뮬이 기본.
- 모델링: 11개 맵 웹 GLB(저장소 밖 `~/ProjectV-assets/maps/glb`, 맵 좌표 보정·바닥/시야 일치 확인), 스키닝된 오리지널 선수·무기 모델, 엔진 트랙 기반 애니메이션 상태·시선·옆걸음, 1인칭 리그, 맵별 조명. 메시·GLB·.blend는 미커밋.
- 경기 화면: 엔진이 판정한 시야 표시(없으면 근사로 표시), 킬 배너 소리(선택), 오리지널 아이콘 세트, VCT 로고 로딩 엠블럼(로컬·gitignore, 대체 그림 있음 — 상표, 내부용).
- 검증: 엔진 변경 없음(실제 로스터 6/8, 공격 0.455 유지). 루트 259, career 49, round-simulator 121, match-runner 87(+1 기존 실패: Bind own geometry, 맵 세션 담당), spatial-engine 278, 데스크톱 typecheck·build·unit 61·matchday 49·engine 4, e2e·시리즈·커리어·구단 운영 e2e 통과(커리어 e2e는 영입 → 라인업 → 시즌 종료 → 계약 만료 → 다음 시즌까지).

### 18차 main 머지 (2026-11-23) — 엔진 정합성 1단계: 시야 하나로, 위치 기반 스모크·설치, 실제 로스터 재보정
- 합친 브랜치: `claude/peaceful-agnesi-b01f91` @ `2e2a7bf`(engine-truth 1–6단계, 상세 `docs/ENGINE_TRUTH.md`).
- 내용: 검증 리포트 전용 지표 + sim-batch 실제 로스터 확인 테스트, 플래시·정찰·트레이서·크로스파이어가 `vision.ts`와 같은 위치 LOS 사용 + 틱별 시야 기록, 스모크는 착탄 지점 볼륨으로 차단, 설치는 사이트 다각형·해체는 거리, 사망자 스팟 해제, 설치 후 가드가 리테이크 진입로를 봄, 듀얼 피해 이월 0.4(실제 로스터 시드 1–160 적합).
- 검증(실제 로스터, 이 통합 세션 재측정, 시드 1–160): **8/8**, 공격 0.501, 피스톨 0.463, 전멸 0.686, 해체 0.185, 폭발 0.082, 시간 초과 0.047. 세션 보고: 시드 161–320 7/8(0.485), 321–480 8/8(0.507). 스킬 on: 3/8, 공격 0.281(수비 쏠림, 원인은 ENGINE_TRUTH.md) — 기본 OFF 유지.
- 함께 고친 것: 커리어 저장이 겹칠 때 `.tmp` 이름 충돌(ENOENT) → 슬롯별 순차 쓰기, 커리어 e2e가 자동 저장을 기다림(3/3 연속 통과).
- 테스트: core 259/4 todo, career 49, round-simulator 128, match-runner 87(+1 기존 실패: Bind own geometry), spatial-engine 278, ability-engine 21, combat-engine 21, perception-engine 27, 데스크톱 typecheck·build·unit 61·matchday 49·engine 4, e2e·시리즈·커리어·구단 운영 e2e 통과.

### 19차 main 머지 (2026-11-23) — 11개 맵 데이터·전술 완료, 시선·소리 모델(기본 OFF) · 개인 경제는 보류
- 합친 브랜치: `claude/peaceful-agnesi-b01f91`(`7daae91`, 시선 모델 `--gaze`·소리 디테일 `--sound`, 둘 다 기본 OFF), `claude/nav-engine`(`f8d905b`, 11개 맵 끊긴 구역 0, 시야 표, 전술, `<map>.objects.json`, Bind own geometry 테스트 수정).
- **보류: `claude/epic-mahavira-18c91b`(개인 경제).** 함께 합치면 실제 로스터 기존 8개 지표가 **6/8**(전멸 0.661, 해체 0.204)로 떨어짐. 경제만 뺀 같은 조합은 8/8(공격 0.501)로 main과 동일 → 원인은 경제. 경제는 엔진 재보정 전 기반에서 만들어져 현재 엔진에서 다시 맞춰야 함(경제 세션에 전달). 포스 승률 0.10 → 0.26–0.31 등 개선은 브랜치에 있음.
- 검증(실제 로스터, 시드 1–160, 이 통합 세션 측정): **8/8**, 공격 0.501(경제 제외 조합). 맵별 자기 지형: 공격 승률은 11개 맵 모두 범위, 라운드 종료 비율은 Breeze만 범위 → `geometry: "own"`은 옵트인 유지(`NAVIGATION_ENGINE.md` §7.6).
- 시선 모델을 켜면 공격 0.25–0.36(피커스 어드밴티지 상수와 이중 계산) — 지글·리피크·각쪼개기·정지 시간과 함께 재보정 후 기본 적용 예정(`ENGINE_TRUTH.md` §7–9).
- 테스트: core 263/4 todo, round-simulator 134, match-runner 90(Bind own 통과), spatial-engine 407, combat-engine 27, perception-engine 27→32, 데스크톱 typecheck·build·unit·matchday·engine 통과. e2e 4종은 경제 포함 조합에서 통과(데스크톱 차이는 경제의 3줄뿐).

### 20차 main 머지 (2026-11-23) — 개인 경제 v1.1
- 합친 브랜치: `claude/epic-mahavira-18c91b` @ `1ed75c7`(19차에서 보류된 개인 경제를 현재 엔진 위에서 재보정, 상세 `docs/ECONOMY_MODEL.md`).
- 내용: 선수별 크레딧(승리 보상·연패 사다리·킬 200·설치 300·상한 9000), 생존자 무기·실드 유지, 라운드 뒤 더 좋은 무기 줍기, 드랍(부자 → 가난한 동료, 에이스 우선), 팀 구매 계획 = 이번 라운드 + 2라운드 앞을 본 맵 승리 기대값 최대화(풀/포스·하프·라이트 에코·에코·보너스), 궁극기 포인트 이월과 구매 영향, 라운드 기록에 선수별 구매·드랍·줍기·계획 평가.
- 검증(실제 로스터, 시드 1–160, 이 통합 세션 재측정): 기존 8개 **8/8**, 공격 0.503, 피스톨 0.463, 전멸 0.677, 해체 0.194, 폭발 0.090, 시간 초과 0.039. 경제 셀 포함 13/15(실패: 세미 vs 에코 0.981 > 0.953, 그리고 1개). 세션 보고: 시드 161–320 7/8(피스톨, 경제 이전부터), 공격 0.489.
- 테스트: core 264/4 todo, career 49, round-simulator 134, match-runner 100, spatial-engine 407, combat-engine 27, perception-engine 32, economy-engine 38, 데스크톱 typecheck·build·unit 61·matchday 49·engine 4, e2e·시리즈·커리어·구단 운영 e2e 통과.
- 남은 것: 에코 라운드가 거의 못 이김(에코 플레이 EC-04, 엔진 쪽), 피스톨 승자가 2라운드에 SMG 대신 라이플, 궁극기 오브 위치(맵 데이터) 미연결, 라운드 중 무기 줍기 이벤트 없음.

### 21차 main 머지 (2026-11-24) — 매치데이 UI-1…UI-6, 선수별 경제 표시
- 합친 브랜치: `claude/matchday-uiux-efc023` @ `6d2e31e`(데스크톱만, 엔진 변경 없음 → 160경기 배치 생략).
- 내용: 핸드오프 UI-1…UI-6(통신 제외), 경기 화면에 선수별 크레딧·유지 무기·드랍·궁극기 포인트와 팀 구매 이유, 듀얼 표시, 일시정지 중 계산 생략과 전술 맵에서 3D 캔버스 정리(측정상 다른 병목 없음: 프레임 0.05ms, 타임라인 44ms).
- 테스트: 데스크톱 typecheck·build·unit 61·matchday 54·engine 4, e2e·시리즈·커리어·구단 운영 e2e 통과(이 통합 세션 재실행).

### 22차 main 머지 (2026-11-24) — 개인 경제 v1.2
- 합친 브랜치: `claude/epic-mahavira-18c91b` @ `c4b468e`(상세 `docs/ECONOMY_MODEL.md` "Match economy v1.2").
- 내용: 2라운드 구매에서 총 가치를 상대 예상 실드에 맞춰 평가(에코 상대 스펙터 ≈1,950) → 피스톨 승자 SMG/보너스 바이, 2–0에서 3라운드 승률 0.438(VCT 0.427). 라운드 중 무기 줍기(`round-simulator/src/floor-items.ts`, 2 m 이내·적 시야 없음·설치/해체 중 아님, `MatchConfig.floorItems` 기본 켬, 킬당 ≈0.03). 궁극기 오브 소비자(`<map>.objects.json` `ultOrbs`, 현재 모든 맵 비어 있어 동작 없음).
- 검증(실제 로스터, 시드 1–160, 이 통합 세션 재측정): 기존 8개 **8/8**, 공격 0.512, 피스톨 0.463, 전멸 0.681, 해체 0.191, 폭발 0.090, 시간 초과 0.038. 경제 셀 13/15(실패: 세미 vs 에코 0.995, 에코 vs 세미 0.022 — 에코 플레이 EC-04). 세션 보고: 시드 161–320 7/8(피스톨 0.394, 구매 이전에 결정됨), 13/15, 공격 0.503.
- 테스트: core 264/4 todo, round-simulator 136, match-runner 104, economy-engine 38, spatial-engine 407, combat-engine 27, perception-engine 32, career 49, 데스크톱 typecheck·build·unit·matchday·engine, e2e 4종 통과.
- 참고: `vct.duckdb`에 무기 열이 없어 2라운드 SMG/라이플 비율 자체는 맞추지 못하고 장비 가치·잔고·승률로 맞춤.

### 23차 main 머지 (2026-11-24) — 럴커 리서치, 매치데이 가독성
- 합친 브랜치: `claude/suspicious-jones-8af005` @ `eabf93f`(문서만: `docs/research/LURKER_ROLE.md`, `PRO_TECHNIQUES.md`, `PRO_TECHNIQUES_BACKLOG.md`), `claude/matchday-uiux-efc023` @ `495d97e`(데스크톱만: 생존 인원 대비 띠, 1–5 키·로스터 클릭 선수 강조와 Esc 해제, 사이트 라벨 강조, 경제 숫자 확대, 키 안내).
- 엔진 변경 없음 → 160경기 배치 생략. 데스크톱 typecheck·build·unit·matchday·engine, e2e·시리즈·커리어·구단 운영 e2e 통과(이 통합 세션 재실행, main 기준 별도 워크트리).
- 보류: 엔진 정합성(`aca57b7`)·맵 데이터(`3083406`)·움직임(`b62abf7`) 합본은 실제 로스터 피스톨 공격 0.438(기존 8개 7/8). 라운드 중 움직임 스타일을 꺼도 바이 페이즈 스크립트가 켜져 있으면 0.438, 스타일 객체 자체를 끄면 0.469(8/8). 움직임 세션이 원인 수정 중이라 main에 넣지 않음.

### 24차 main 머지 (2026-11-24) — 설치·설치 후·미드 주도권 리서치
- 합친 브랜치: `claude/suspicious-jones-8af005` @ `056ea8f`(문서만: `docs/research/PLANT_POSTPLANT.md` — 엔진 정합성 설치 위치 작업 대비 20행 갭 맵, `docs/research/MID_CONTROL.md` — main·`claude/nav-engine` 대비 12행 갭 맵).
- 한계: `vct.duckdb`에 이벤트·위치·설치 좌표가 없어 인원 우위·남은 시간·사이트별 설치 후 승률, 첫 킬 위치별 라운드 승률, 스플릿 비율은 계산 못 함(맵별 결과 표로 대체; GRID Open Access나 VOD 코딩이 경로).

### 브랜치 작업 (2026-11-24, `claude/series-veto-dc09f7`) — 경기 중 감독 운영 · 하프타임 · 경기 준비
- 요청: FM식 경기 중 운영(반당 타임아웃, 지시, 전략 변경, 확인이 필요할 때 자동 진행 멈춤, 같은 레버를 쓰는 AI 감독), 하프타임 팀 토크와 경기 후 결정 요약, 상대 분석 리포트 → 경기 계획.
- 엔진(`docs/MATCH_MANAGEMENT.md`): 선수 상태(누설 적분기, 침착함 = clutch·consistency) → 기존 수식의 라운드별 값(`MatchEngine.setRoundInputs`). 지시는 코치 지시·라운드 값으로만. `createManagedSession`(createMatchSession 상위 호환), `buildOpponentReport`·`MatchPlan`.
- 고친 결함: 코치의 공격 전략 지시가 목표 사이트를 바꾸지 못하던 문제(`policy.ts` currentPlan) — 지시가 오프닝 콜이 됨. A 7/0 ↔ B 0/10 설치.
- 데스크톱: 감독 패널(알림·타임아웃·지시·전략·선수 상태), 하프타임 토크 창, 리뷰의 결정 요약, 경기일 설정의 리포트·계획 패널(엔진 대기 옵션은 비활성). 시리즈 맵도 감독 계층.
- 검증: `runMatch` 해시 불변. match-runner 118, 루트 264/4 todo, 데스크톱 단위 69·매치데이 54·엔진 계약 4. 승률 효과는 측정하지 않음.
- 마무리(통합자 요청): 실제 로스터 게이트를 거치지 않은 시뮬 변경은 플래그로 기본 꺼짐 — `moodEffects`, `aiManager`, `timeoutsPerHalf`, `TeamOrder.asOpening`. 기본 옵션의 감독 세션은 `createMatchSession`과 라운드 단위로 동일(테스트). 인수인계: `docs/handoff/match-management.md`.


### 25차 main 머지 (2026-11-24) — 이번 작업 묶음 마감(14개 세션 통합)
- 방식: 사용자 요청으로 마감. 모든 세션에 "새 실험 중단, 게이트 미통과 시뮬 변경은 기본 OFF 플래그 뒤로, 영역 handoff 작성, 커밋" 지시 → 통합 브랜치에서 한 번에 합치고 **통합 게이트 한 번**(세션별 게이트 대기열이 60–90분까지 늘어서).
- 합친 브랜치(순서): `claude/festive-brattain-042f51` @ `5d7e267`(4개 지역 리그·국제 대회·챔피언스 포인트·빠른 시뮬·시뮬 깊이), `claude/happy-newton-649a94` @ `d2e656c`(에이전트·보너스·조항·보드·스태프 시장, `moraleInMatch` OFF), `claude/peaceful-agnesi-b01f91` @ `24b7b25`(설치 지점·설치 후·리테이크 계획, `plantTactics` OFF), `claude/infallible-wing-679e6e` @ `0dffaa8`(바이 페이즈가 라운드를 바꾸지 않게 수정, 라운드 중 스타일 OFF), `claude/nav-engine` @ `0af2233`(미드 주도권 `midControl` OFF, 자기 지형 수정 3건, 4개 맵 궁극기 오브), `claude/epic-mahavira-18c91b` @ `e1ef793`(무기 목록 확장, `ecoSidearms`·`weaponModes` OFF), `claude/amazing-mayer-2f95d0` @ `d273af5`(정보 계층 `informationLayer` OFF), `claude/ability-realism-6cc513` @ `d6fa030`(스킬 OFF 유지, 켜면 4/8·0.474), `claude/series-veto-dc09f7` @ `1d47acd`(경기 중 관리·팀 토크·경기 전 보고서, 효과 플래그 OFF), `claude/matchday-uiux-efc023` @ `776e46d`(선수 카드 로딩 화면, 음성 폐기), `claude/loving-meninsky-767c08` @ `c7d444c`(스카우팅 안개·성장·아카데미), `claude/wider-validation-metrics` @ `704c01d`(지표 확장·`pnpm sim:suite`), `claude/serene-goldberg-b05635` @ `0664142`(오퍼레이터 애니메이션·무기 종류), `claude/desktop-decisions-3de329` @ `194fe8a`(엔진 번들 워커·macOS 패키징·감독 계층 포팅).
- 직접 푼 충돌: 리테이크 경로(`retakeApproach`)를 옵션 객체 하나로(맵의 "공격 점유 지역 회피" + 엔진 정합성의 "스파이크 위치·계획 입구"), 정책·`makeSimPolicies`가 `plantTactics`·`midControl`·`information` 셋 다 받음, `moraleOf` 이름 충돌 → 성장 쪽 `developmentMorale`, `playerUtility` 바이아웃이 `estimateForTeam` 사용, 스카우팅 테스트 2개는 국제 대회 달력(첫 경기일이 첫 월요일 보고보다 빠름)에 맞춤, 런앤건 테스트는 양방향 추적과 겹쳐 방향만 확인. 데스크톱 엔진 호스트로의 감독 계층 이식은 데스크톱 세션이 직접 포팅(`194fe8a`).
- 검증(실제 로스터, 이 통합 세션): 시드 1–160 기존 8개 **8/8**, 공격 0.499, 피스톨 0.469, 전멸 0.688, 해체 0.179, 폭발 0.082, 시간 초과 0.051, 전체 13/15(에코 대 세미 0.021, 세미 대 세미 0.550). 시드 161–320 7/8(피스톨 0.397 — 직전 main 0.394와 같은 기존 문제), 공격 0.483, 14/15. 번들 엔진 데이터 캐시 전후 6경기 결과 동일.
- 테스트: 루트 307/4 todo, round-simulator 165, match-runner 135, spatial 442, combat 36, perception 32, economy 38, career 99, data-validator pytest 65, 데스크톱 typecheck·build·unit 78·matchday 58·engine 10. e2e·시리즈·커리어·구단 운영 e2e 모두 통과(최종 트리, 이 통합 세션 재실행).
- 커리어 e2e: 국제 대회 달력(첫 경기일 1/9, 월요일 스카우트 보고)에 맞춰 고침. 엔진으로 돌리는 AI 경기가 60초 넘게 멈추면 그날은 빠른 추정으로 대신하고 홈에 알림(커리어 세션 `8287c42`, 연속 2회 통과, 43·45초). 밴픽 중 앱 종료 1회는 재현 안 됨 — 메인 프로세스 진단 로그 추가(`PV_E2E_VERBOSE=1`).
- 정리: 끝난 일회성 문서 6개와 통합 리허설 하네스를 `docs/archive/`로, `docs/README.md`(문서 지도) 추가, main에 합쳐진 로컬 브랜치 5개·작업 폴더 1개 삭제, 무거운 실행 잠금을 선착순으로(`heavy-run.sh --status`), `sim-batch --plant-tactics` 추가. `docs/HANDOFF.md` 전면 갱신.

### 26차 main 머지 (2026-11-25) — 에코 라운드 구매 기본 ON
- 합친 브랜치: `claude/epic-mahavira-18c91b` @ `b39ec6b`(`ecoSidearms` 기본 ON, 이동 사격 재보정은 `weaponModes` 뒤에 그대로 OFF).
- 판단(통합자): 기존 8개 통과·판정 수 유지·목표 셀 VCT 수준. 새로 실패한 에코 대 풀(0.099)은 사전값 0.040의 95% 구간(0.007–0.195) 안이고 VCT 국제 0.115, 원인은 구매가 아니라 공격 마무리(4 대 1–2에서 시간 초과 5.7%) → 엔진 정합성 목록으로.
- 검증(실제 로스터, 시드 1–160, 이 통합 세션): 기존 8개 **8/8**, 공격 0.508, 피스톨 0.469, 전멸 0.681, 해체 0.185, 폭발 0.078, 시간 초과 0.056, 13/15(에코 대 풀 0.099·풀 대 에코 0.905). 에코 대 세미 0.060(VCT 0.072), 세미 대 세미 0.503. 세션 보고: 시드 161–320 7/8(피스톨 0.397, 기존), 14/15.
- 테스트: 루트 307, round-simulator 165, match-runner 135, economy 38, combat 36, e2e·시리즈 e2e 통과(데스크톱 변경 없음).

### 27차 main 머지 (2026-11-25) — 궁극기 오브 리서치, 빠른 시뮬 최대우도 적합
- 합친 브랜치: `claude/suspicious-jones-8af005` @ `4543dc7`(`docs/research/ULT_ORBS.md`: 11개 맵 + Corrode, 오브 23개를 구역 id에 대응, 모두 미검증), `quicksim-fit` @ `128e697`(커리어 빠른 시뮬을 커밋된 엔진 시리즈 120개·맵 286개로 최대우도 적합 — 라운드 기울기 8.2, 맵 노이즈 0.39, 시리즈 노이즈 0.32; 5겹 교차검증 Brier 0.201, ECE 0.078).
- 남은 것: 90–100% 구간 과신(예측 0.94, 실측 0.80, n=20). 최신 엔진으로 약 1,100시리즈 재적합 필요(엔진 약 70분). 감독 리그는 `league`(엔진) 기본 유지.
- 검증: 엔진 변경 없음. career 106/1 skip, 데스크톱 typecheck·unit 78, 세션 측 커리어 e2e 통과.

### 28차 main 머지 (2026-11-25) — 2차 작업 묶음: 피스톨 해결, 이동 스타일·무기 운용 기본 ON
- 방식: HANDOFF §5의 남은 일을 세션 5개(A 피스톨·이동, B 공격 마무리·에코, C 설치 전술·시선, D 맵 자기 지형·오브, E 커리어 빠른 시뮬·사기)에 나눠 맡기고, 오케스트레이터가 통합 게이트 한 번으로 합침.
- 합친 브랜치: `claude/pv2-closing` @ `dc9ac0e`, `claude/pv2-plant-gaze` @ `b37a9ed`, `claude/pv2-maps` @ `ab61c9b`, `claude/pv2-career` @ `c2b0c05`, `claude/pv2-pistol` @ `1f33dbb`.
- 기본값 변경: `movementStyle`·`weaponModes` 기본 ON(A). 단독으로는 각각 실패(무기 운용: 1–160 전멸 0.670, 이동 스타일: 1–160 피스톨 0.438), 함께 켜면 두 구간 8/8. 피스톨 원인은 버그가 아니라 "움직이는 공격수 vs 멈춘 수비수"(교전 61%) — 클래식 이동 사격이 회복. 공격 마무리(B): 설치 중 사망 시 스파이크 드랍, 인원 우위 시간 초과 정체 78/82→0. 사기 통합(E): `developmentMorale`이 추적 사기 우선. Bind 중앙 로테이터 수비 배치(D, Bind 자기 지형 폭발 0.257→0.174).
- 플래그 뒤(측정 후 OFF): `ecoDefenseStack`(음성), `ultOrbs`(11개 맵 위치 완비, 미검증 — 바이 결정을 바꿈), `plantTactics`(1–160 7/8, 161–320 4/8), `gaze`(단독 공격 0.337, 설치 전술과 함께 0.514·5/8), `geometry: "own"`(폭발 0.16–0.40).
- 직접 푼 충돌: `sim-batch.mts` 설정 줄 2회(`--eco-stack`·`--ult-orbs`·`--no-weapon-modes` 합침), `match.ts` 라운드 설정(오브는 `ultOrbs`일 때만 + `movementStyle ?? true`).
- 검증(실제 로스터, Ascent, 이 통합 세션): 시드 1–160 기존 8개 **8/8**, **15/15**, 공격 0.515, 피스톨 0.487, 전멸 0.704, 해체 0.192, 폭발 0.087, 시간 초과 0.017. 시드 161–320 **8/8**(main 7/8), 13/15, 피스톨 **0.484**(main 0.397), 실패 셀 세미 대 에코 0.990·에코 대 풀 0.091.
- 테스트: 루트 307/4 todo, round-simulator 166, match-runner 136, spatial 442, combat 36, perception 32, economy 38, ability 21, replay 15, game-data 7, career 107, pytest 65, 데스크톱 typecheck·build·unit 78·matchday 58·engine 10. 성능 테스트는 부하에 따라 49–69초로 흔들림(단독 재실행 통과). e2e는 이번 통합에서 미실행.
- 후속(HANDOFF §5 P0): 에코 수비 서브존 배치, `plantTactics`+`gaze` 묶음 재보정, 맵 인식 리테이크. 빠른 시뮬 재적합은 이 엔진으로 커리어 세션이 진행.

### 29차 main 머지 (2026-11-25) — 빠른 시뮬을 최종 엔진으로 재적합
- 합친 브랜치: `claude/pv2-career` @ `2a04112`(28차 엔진에서 Bo3 1,100개·맵 2,580개 최대우도 재적합).
- `QUICK_SIM`: 라운드 기울기 8.2→10.57, 맵 노이즈 0.39→0.47, 시리즈 노이즈 0.32→0.24. 맵 기울기 0.28 유지(적합값 −0.135±0.122로 0과 구분 불가, 음수면 밴픽이 약한 맵을 고름), 능력 상한 없음 유지. 커밋된 소형 캐시(120시리즈)도 최종 엔진으로 갱신.
- 보정(1,100시리즈): Brier 0.166→0.163, ECE 0.055→0.011, 90–100% 구간 예측 0.951 vs 실측 0.957. 이전 상수는 새 엔진에서 오히려 과소신(강팀이 더 강해짐). 27차의 "과신"은 120시리즈 소표본 착시.
- 검증: 엔진 파일 변경 없음(커리어 상수만). career 107/1 skip, typecheck 통과(이 통합 세션). 세션 측 데스크톱 build·커리어 e2e 통과.

### 30차 main 머지 (2026-11-26) — 3차 작업 묶음: 저사양·관전·커리어 깊이·성능, 엔진 진단
- 사용자 원칙 추가: **FM·OOTP처럼 사양을 타면 안 됨**(HANDOFF 머리말). 세션 10개(A–J)에 분배, KST 18:00 마감 지시로 통합 게이트 한 번.
- 합친 브랜치: `claude/pv3-perf` @ `7944cff`(지각 패스 위치 캐시 48.84→32.40 ms/round, 커리어 엔진 시리즈 −21%, 바이트 동일), `claude/pv3-lowspec` @ `2ff773f`(그래픽 품질 저/중/고·자동 감지, 3D 지연 로딩, 백그라운드 렌더 정지, 가상 스크롤, 2D 정적 레이어 캐시; 저사양 근사에서 2D 9.2→12.3fps, 초기 JS 6.05→4.98MB), `claude/pv3-spectate` @ `1e0ce8c`(하이라이트 재생 결과/핵심/확장/전체 — 프레임 ~1/6, 라이브 라운드 승률·스윙 모먼트, 밴픽 연출), `claude/pv3-career-depth` @ `aba29df`(기자회견·선수 1:1 대화→사기, 스카우트 지식 감쇠·신뢰도, 튜토리얼·난이도; 경기 효과는 `moraleInMatch` OFF 그대로), `claude/pv3-research` @ `789d50f`(COMPARABLES·UPGRADE_BACKLOG), `claude/pv3-community-data` @ `b735d2b`(커뮤니티 VCT 값 40개, vlr 파생 제외), `claude/pv3-mid-info` @ `0e0da27`·`claude/pv3-eco-defense` @ `ab114ac`(문서만), `claude/pv3-retake` @ `740e09c`(.gitignore만).
- 직접 푼 충돌: `usePlayback.ts`(F의 fpsCap·백그라운드 정지 + G의 하이라이트 plan → 인자 `fpsCap, onRoundEnd, plan`), `LiveMatch.tsx`(`usePlayback(tl, tempo, gfx.fpsCap, undefined, plan)`).
- 엔진 진단(기본값 변경 없음): `midControl` 두 구간 8/8 통과(비용 확인 후 ON 후보). 에코 스틸 원인 = 접촉 시점 수적 열세(서브존·스택·홀드 무효, `weaponModes`는 에코 셀을 도움 — 28차 기록 정정). 큰 맵 폭발 과다 = 공격이 세이버를 사냥하지 않음(세이브→전멸 Ascent 61% vs Split 11%·Fracture 5%), 리테이크 강제는 Ascent 게이트를 깸.
- 미완: 세션 C(`plantTactics`+`gaze`), D 측정 문서, H(박스스코어·검증 지표)는 마감 전 세션 실패로 push 없음 → 4차 재착수.
- 검증(실제 로스터, 이 통합 세션): 시드 1–160 **8/8·15/15**(공격 0.515, 피스톨 0.487, 전멸 0.704, 해체 0.192, 폭발 0.087, 시간 초과 0.017), 161–320 **8/8·13/15**(피스톨 0.484; 실패 셀 세미 대 에코 0.990, 에코 대 풀 0.091) — 28차와 동일.
- 테스트: 루트 307/4 todo, round-simulator 166(perf 28.3 ms/round), match-runner 136, spatial 442, combat 36, perception 32, economy 38, ability 21, career 128, 데스크톱 typecheck·build·unit 80·matchday 76·engine 10. 시크릿·자산 검사 깨끗.

### 31차 main 머지 (2026-11-30) — 4차: 3D 모델 파이프라인·사용자 모델 팩·맵 비주얼·실제 아이콘
- 사용자 결정: VALORANT IP 그대로 비수익 데모, 스킬 ON 보류(커뮤니티 분석 후), IEEE 무시. 자산 기준 — 2D 아이콘·이미지 사용, 3D 원본 모델은 저장소에 넣지 않고 FM 페이스팩식 사용자 로컬 모델 팩으로.
- 합친 브랜치: `claude/pv4-models` @ `6aaed36`(모델 레지스트리·glTF 최적화 파이프라인·오퍼레이터 "고" 디테일, 요원 id 배관, 팀색 링·글리프 오버레이(아틀라스 1장)·IconProvider, 사용자 모델 팩 스키마·검증기(한국어 오류)·로더·IPC·검사 화면, **경기 중 3인칭 팩 캐릭터·무기 스왑**, 합성 glTF 픽스처, `docs/MODEL_PACKS.md`), `claude/pv4-map-visuals` @ `3ddd06c`(11개 맵 팔레트·조명 재튜닝·실내/실외 bake·그림자 해상도 티어(중 1024/고 4096)·2D 톤, `tools/map-mesh/web-glb/`).
- 오케스트레이터: valorant-api IconProvider(`icons-valorant-api.ts` — 요원 아이콘·무기 킬피드 실루엣, 전부 로드 후 교체, 실패 시 글리프), 충돌 해결(K 브랜치가 29차 기반 — `CamStage3D` 생성자 `cfg`+`opts`, `createCamStage3D(…, cfg, opts)`, LiveMatch 지연 생성 경로에 `setSlotAgents`·`loadUserModelPack`·`useValorantApiIcons`, `.gitignore`).
- 후속 머지 `claude/pv4-fp-pack`: 1인칭 팩 팔·무기를 FP 캠에 배선(사격·재장전 클립, 무기 fpMount), 팩 캐릭터 1회 파싱 + SkeletonUtils.clone 공유. desktop typecheck·build·unit 80·matchday 111·engine 10 통과.
- 후속: 2D 시야 콘을 벽까지(`sightline.ts` — 미니맵 벽 마스크, 로드맵 폴백) `6e07ad6`. 모델 가져오기 마법사 `claude/pv4-pack-import`(개발 도구: GLB 드롭 → 종류 자동판별·본/클립 자동 매핑(Mixamo·UE·Rigify)·축/스케일/총구 추정 → 미리보기·수정 → pack.json 저장·즉시 적용, 요원별 전신·1인칭·스킬 프롭, e2e:pack). desktop unit 80·matchday 126·engine 10·e2e 통과.
- 남은 것: 추적 선수 요원별 FP 팔 전환, inspect·스킬 FP 클립과 무기 교체 equip 트리거, 실제 맵 메시 경로의 중·고 FPS(사용자 Mac).
- 검증: 시뮬 패키지 변경 없음(결과 불변). 데스크톱 typecheck·build·unit 80·matchday 109·engine 10·e2e 통과. 시크릿·자산 바이너리 검사 깨끗(픽스처는 합성 박스 glTF).

### 32차 main 머지 (2026-11-30) — 5차: 전 맵 플레이 연결, 세이버 사냥(플래그)
- 사용자 지시 "모든 맵 작업" → 세션 O(데스크톱 연결)·P(엔진)·N(자동 모션). 사용량 한도로 05:00 UTC까지 정지 후 재개, "작업 마무리" 지시로 05:50 마감.
- 합친 브랜치: `claude/pv5-all-maps` @ `b9eb76c`(엔진 호출부 전체에서 매치 맵 id 사용, 비 Ascent 맵은 `geometry: "own"` — `shared/maps.ts geometryForMap`; 맵별 자산·지오메트리 로딩, 빠른 경기 맵 선택기; `SeriesConfig.ownGeometry` opt-in(기본 false, 바이트 동일, 데이터 없는 Summit·Corrode는 Ascent 폴백)), `claude/pv5-map-engine` @ `b551e99`(공격 설치 후 세이버 사냥 `MatchConfig.saverHunt`, **기본 OFF**, sim-batch `--saver-hunt`, 단위 테스트).
- 후속 머지 `claude/pv4-auto-motion`: 클립 없는 휴머노이드 팩 모델에 절차적 모션 리타깃(`pack-retarget.ts` — pack.json `humanoid` 본 맵, Mixamo·UE·Rigify·축 무관, 상·하체 분리, 무기·반동·사망), 마법사 전신 본 자동 매핑·상태 미리보기·`<이름>.auto.glb` 클립 굽기. desktop unit 80·matchday 146·engine 10·e2e·e2e:pack 통과(렌더러만). 세이버 사냥 맵별 게이트 표·전 맵 e2e 스모크·맵별 스크린샷은 마감으로 미완.
- 검증(이 통합 세션): 시드 1–160 15/15·161–320 13/15, 기존 8개 둘 다 8/8 — main과 동일(Ascent 바이트 동일). 데스크톱 엔진 경로로 11개 맵 각 1경기 정상 완주(Ascent 13-8 … Abyss 14-12). 루트 313/4 todo, match-runner 136, round-simulator 166, career 128, 데스크톱 typecheck·build·unit 80·matchday 126·engine 10·e2e·series e2e 통과.

### 33차 main 머지 (2026-12-01) — 6차 1부: open-aim 데이터, 박스스코어, 감독 버튼 가림 수정
- `claude/pv6-open-aim-analysis` @ `82999a2`: open-aim(MIT, unkwsr) 프리에임·홀드·리테이크 드릴을 우리 uu·zone으로 변환(9개 맵, 90드릴·~1,345지점, 8개 맵 오차 1cm 미만), `docs/research/OPEN_AIM_ANALYSIS.md`, `tools/open-aim-import/`. 오케스트레이터가 상류 MIT LICENSE 본문을 `datasets/external/open-aim/LICENSE`로 동봉.
- `claude/pv6-stats` @ `2624083`: 경기 후 박스스코어(`MatchConfig.boxScore`, 경기 후 집계·틱 비용 0 — K/D/A·KAST·ADR·HS%·첫킬/첫데스·멀티킬·클러치·트레이드·이코노미), 결과·시리즈·선수 화면 표, 커리어 시즌 누적, sim-batch reported-only 분포. runMatch 해시 동일, sim-batch 1–160 15/15(이 통합 세션).
- 수정(오케스트레이터): 3D 팀 캠 모드에서 감독 지시 버튼·서랍이 경기 화면 오버레이(z-index 40) 아래에 깔려 클릭 불가 → `manager.css` z-index 45. 시리즈 e2e가 그래픽 품질 자동 감지에 따라 간헐 실패하던 원인. 수정 후 시리즈 e2e 3회 중 3회 통과(첫 1회는 수정 전 빌드 캐시).
- 후속 머지 `claude/pv6-desktop-finish`: `test:e2e:maps`(11개 맵 빠른 경기·사이트 라벨(Haven/Lotus C)·링크 수 대조·연속 3맵 힙 −2MB), `test:e2e:fp`, 맵별 2D 스크린샷 11장(`docs/screenshots/pv5-all-maps/`), 2D 전술맵 traversal 표시(텔레포터·짚라인·로프·점프), 요원별 1인칭 팔·FP 이벤트(fire/reload/ability/equip/inspect), 스파이크 모델 슬롯. 합성 GLB 픽스처 3개(각 ~2KB). 엔진 무변경. 시리즈 e2e는 무거운 e2e 직후 가끔 실패(5회 중 1회) — 원인 로그 미확보, 관찰 중.
- 진행 중: Q(세이버 사냥 맵별 게이트 — Ascent 두 구간 8/8 통과, Abyss 폭발 0.243→0.165), R(데스크톱 마무리), U(전진 수비 홀드), V(설치 후 가드 크로스파이어).

### 34차 main 머지 (2026-12-01) — 세이버 사냥(own 지형 기본 ON), 전진 수비 홀드(플래그), 발소리 표시 수정
- `claude/pv6-saver-hunt` @ `905379c`: 세이버 사냥 기본값을 지오메트리에 결합 — 비 Ascent own 지형 자동 ON, Ascent OFF(바이트 동일). 수색 구역을 수비 save()의 비가시 사각과 정확히 미러, 사냥꾼은 총 든 홀더만. 10개 맵 폭발 평균 0.258→0.208(Abyss 0.243→0.128, Haven 0.322→0.203, Split 0.383→0.301; Sunset 보합), 공격 승률 노이즈 범위. Ascent 강제 ON에서도 핵심 8/8. sim-batch `--no-saver-hunt`.
- `claude/pv6-forward-holds` @ (U): open-aim 실측 전진 홀드를 맵별 `forwardHolds`로(Ascent+8맵), 에코·피스톨 라운드 전진 픽만(`MatchConfig.forwardHolds`, **기본 OFF**). ON 시 핵심 8/8 두 구간, 161–320 15/15(에코 셀 밴드 진입), 1–160 14/15(semi/eco 0.985, 소표본 경계). 기본 ON은 보류.
- 오케스트레이터: 발소리 표시가 엔진 거리 규칙(5000uu)과 다르게 구역 그래프로 판정되던 버그와 발소리 링이 사라지지 않던 버그 수정(`31df14d`).
- 검증: 시드 1–160 15/15·161–320 13/15, 핵심 8/8 둘 다 — main과 동일. 루트 313, match-runner 140, round-sim 166, 데스크톱 unit 80·matchday 150·engine 10.
- 진행 중: 맵 전담 세션 10개(Q 산하, 사용자 확인), V(설치 후 가드 아크), W(요원별 연막), X(스킬), Y(스킬 소리 정보전·IGL 가설), Z(중계식 HUD·맵 결과 화면).

### 35차 main 머지 (2026-12-01) — 요원별 유틸 표시, 가드 크로스파이어·스킬(플래그), 중계식 UI, Icebox, mover 수정, 유틸 정보전(플래그)
- `claude/pv6-agent-utility-visuals`: 요원별 연막·벽·몰리 표시와 스킬 id 해석. 2D·3D 오버레이에 valorant-api 스킬 아이콘(런타임 로드, git 미포함).
- `claude/pv6-guard-crossfire`: 설치 후 가드 크로스파이어 아크. `plantTactics` 뒤에 있어 기본 OFF.
- `claude/pv6-abilities`: 커뮤니티 스킬 사용 조사와 설치 후 정체 수정. `enableAbilities` ON에서만 적용되며 ON은 아직 제안하지 않음(수비가 리테이크 대신 세이브하는 문제로 막힘).
- `claude/pv6-broadcast-ui`: VCT 중계식 공·수 선수 카드 HUD와 세트(맵) 결과 화면.
- `claude/pv6-map-icebox`: Icebox 수비 시작 위치(맵 데이터만). own 지형 폭발 0.190→0.138.
- `claude/pv6-mover-fix` @ `5e47ba3`: 멈춘 해체자가 노드가 비면 스파이크 지점을 다시 고르도록 수정. 공격 전멸 후에는 세이브를 기록하지 않음(Q 정책 수정).
  - 큰 맵 폭발 과다의 주원인이었다. 수정 후 Abyss 0.089, Fracture 0.173, Haven 0.151, Sunset 0.162, Split 0.250, Lotus 0.220.
  - 게이트: 1–160 14/15(semi/eco 0.981, 비핵심), 161–320 13/15, 핵심 8/8 둘 다, 해체율 0.196/0.199(밴드 상한 0.200 바로 아래).
- `claude/pv6-utility-intel` → `0258519`: 스킬 소리로 상대 위치를 파악하고 IGL이 "이 스킬 쓰는 걸 보니~" 가설로 공격 플랜을 짜는 기능. `MatchConfig.utilityIntel`, **기본 OFF**, sim-batch `--utility-intel`. 직렬화된 가설은 ASCII 전용(번들·tsx 결과 일치).
- 오케스트레이터: `engine-bundle.test.ts`가 자식 stdout을 청크별 `String(d)`로 읽어 청크 경계에서 멀티바이트 문자가 깨질 수 있었다 → `setEncoding('utf8')`로 수정(`68bb33f`).
- 검증(`68bb33f`): 루트 typecheck, 테스트 324(4 todo), match-runner 140. 데스크톱 typecheck·build·unit 80·matchday 163·engine 10/10(2회)·e2e 통과.
- 다음: V 번들 재보정(gaze+plantTactics, FLOOR, 가드 강도, 해체율 ≤ 0.200), Lotus·Split 맵 세션 재측정, midControl·forwardHolds 기본 ON 후보 검토.

### 35차 후속 (2026-12-01) — 맵 재검증 결론, 설치 전/후 크로스헤어(gaze 전용)
- Q 맵 재검증(새 main): Haven은 데이터 없이 균형(공격 0.598·폭발 0.151) → defenderStarts·sharedDefuse(mover 픽스와 중복) 머지 안 함. Icebox defenderStarts 유지(없음 0.160 → 있음 0.125). Lotus 0.220·Split 0.219만 밴드 밖, 맵 데이터 레버 소진. 맵 세션 10개 종료.
- `claude/pv6-preplant-gaze` @ `58f9f8a`: gaze 경로에서 홀더 크로스헤어 배치가 피커 이점을 줄임(설치 전 FLOOR 0.8, 설치 후 0.55). gaze 기본 OFF라 기본 경로 무변경. gaze+plantTactics 최선 6/6 두 구간, 해체율 0.214/0.217·오프닝 ~0.02 초과로 8/8 불가 → 묶음 OFF 유지. 해체율 바닥은 리테이크 강도(defuse/plant 0.33 vs VCT 0.266) — 다음 레버.
- 리테이크 조사(Q, `claude/pv6-retake-exec` 문서만 머지): 리테이크 실행은 전 맵 공통이라 약화하면 Ascent 해체율은 내려가도 Split·Lotus 폭발이 올라감(트레이드). 상수 없이 손댈 레버 없음. **결정: 이번 묶음 마감 — gaze·plantTactics 기본 OFF 유지, Lotus·Split ~0.22는 현 최선.** 남은 선택지(맵 인식 리테이크, gaze 쪽 Ascent 수비 완화, opening↔economy 분리)는 백로그.

### 36차 main 머지 (2026-12-02) — 맵 인식 리테이크(플래그), 모델 가져오기 확장, Mac 팀캠 복구
- 오케스트레이터: Apple 실리콘 Mac이 그래픽 자동 감지에서 저사양으로 잡혀 3D 팀캠이 사라지던 문제 수정. 모델 가져오기 마법사에 파일명·폴더 기반 슬롯 매칭, sidecar 텍스처(`<이름>.materials.json` + textures/), 무기 스킨 인식, 폴더 선택 추가.
- `claude/pv7-map-aware-retake`: 열린 사이트만 리테이크 강화(플래그, 기본 OFF, Ascent 바이트 동일). Split 폭발 0.186→0.174. Ascent 8/8은 리테이크 레버로 불가 — 과다 해체 원인은 레인 수 > 가드 수인 설치 후 가드 커버리지.
- `claude/pv7-model-import-anim`: FP_/GN_ 애니메이션 라이브러리(팀캠 팔·총에 총별 동작 바인딩), 스킬 폴더 분류, 미지정 항목 저장 제외, 요원별 cs/fp 배정 표, 실측 리그 본 매핑(Shoulder=상완, Elbow=전완, Hip=대퇴, Knee=종아리, 가슴=쇄골 부착 분절). 데스크톱 unit 80·matchday 194·engine 10·e2e·e2e:pack·e2e:fp 통과.
- 진행 중: PV7-C(조합 인식 전술), PV7-D(선수 인간적 면모), PV7-E(벽 너머 사격 — 교전 11.8%가 벽 너머 시야로 판정), PV7-F(open-aim 심층 분석).

### 37차 main 머지 (2026-12-02) — 실제 모델 팩이 팀캠에서 제대로 보이도록
- `claude/pv7-model-import-anim` @ `7e72656`: 사용자 제공 덤프 전체를 마법사로 임포트해 경기까지 돌려 확인. 진단 훅은 통과하는데 화면이 틀리던 원인들을 수정.
  - 1인칭: 리그의 `Camera` 본 시점 + 무기 마스터 본, 스켈레톤 복제(총이 손에 안 보이던 문제), 모션 교체 시 남은 클립 정지(총이 엉뚱하게 들리던 문제), 구매한 총 id로 모델·모션 선택, 사이드카의 장착·재장전 시간에 맞춘 재생, 달릴 때 칼(표시만 — 엔진 속도는 미반영).
  - 임포트: 폴더 밖 공유 텍스처 복사, 부품 부착(탄창·조준기)과 숨김 재질, 무기별 잡는 각도, 클립 매핑 수정(다수 총에 사격 모션이 없던 문제), 미리보기 지연 생성(WebGL 컨텍스트 초과 에러).
  - 3인칭 자동 모션: 캐릭터 좌표계와 바인드 자세 정렬, 걷기 사이클, 총은 손 위치·몸 방향.
  - 로딩/비용: 경기 로딩 중 팩 사전 파싱(공유 캐시), 품질별 텍스처 축소 디코드, 경기 요원의 스킬 모델만 로드.
- 검증: 데스크톱 unit 80 · matchday 200 · engine 10 · e2e · e2e:pack · e2e:fp · e2e:real(덤프 없으면 SKIP) 통과.
- 남은 것: 칼 이동 속도(시뮬레이터 변경 + 160경기 검증 필요), 스킬 모델 자체 애니메이션, 3인칭 총 근접 확인.

### 38차 main 머지 (2026-12-02) — 7차 마감: 벽 시야·공격 보완·조합 전술·선수 인간미(모두 플래그, 기본 OFF)
- `claude/pv7-open-aim-deep`: open-aim 심층 분석 문서 + 오프라인 충돌 오라클(데이터 미포함). 우리 vis 자체 오판 haven 2.6%~lotus 51.2%(메시 불완전: icebox·lotus 층 슬래브, bind·split 동일층 벽), 랭크별 반응·조준 지연, 트레이드 0.3–1.0s, 카운터스트레이프 수치.
- `claude/pv7-wall-sight`: 실좌표 선분 시야(`wallSight`) — 교전 벽관통 11.81%→0%. ON이면 공격 0.33(5/15)로 붕괴 → 원인 분해: 수비 선발견 29→55%, 홀더 프리에임 0.6→28%. 보완 `attackPreaim`·`entryTrade`로 공격 갭 26% 회복(37.5%). 나머지는 홀더 자세 이점 + 유틸 부재(스킬 OFF) — 기본화는 자세 수준 프리에임·스킬 ON·재보정 동반 필요. vis 재생성은 메시 보강이 선행(메시는 사용자 로컬).
- `claude/pv7-comp-tactics`: 조합 유틸 예산이 IGL 미드·스플릿·페이크 가중치에 반영, 맵별 사이트 선호(`compTactics`). 조합만 바꾼 민감도 0.273 vs 0.215. 주의: 최신 main과 결합 시 ON 1–160 해체 0.202(경계 초과) — 기본화 전 재측정 필요.
- `claude/pv7-player-humanity`: 요원 숙련도(시전 실수·늦은/잊은 시전·아군 섬광·라인업 실패), 샷 의존(스킬 ON 한정), 압박 실수(`playerHumanity`). ON 핵심 8/8 두 구간, 큰 맵 변화 ±0.2pp, ms/round 무증가. 저숙련 시전 실수 16.9% vs 중간 0.8%.
- 오케스트레이터: comp-tactics·humanity 충돌 해결(MatchConfig 양쪽 필드, makeRoster 인자 둘 다, sim-batch 플래그 둘 다). 기본 경로 main과 8경기 결과 동일 확인. 루트 324, match-runner 158, 데스크톱 엔진 10 통과.
- 남은 결정(사용자): 스킬 ON 재추진(벽 시야 기본화의 전제), 맵 메시 보강 후 vis 재생성.

### 39차 main 머지 (2026-12-03) — 인게임 맵 팀캠, 손에 든 무기(플래그)
- `claude/pv7-ingame-maps` @ `d3459d3`: 팀캠이 open-aim 레이아웃의 텍스처 GLB + 베이크 라이트맵 + 충돌 보행 메시로 맵을 그림(맵 파일은 게임 파생이라 커밋 안 함 — `~/ProjectV-assets/open-aim/`에서 읽고 없으면 정점색 GLB → 블록아웃). 캠 월 프레임당 CPU 16.8 → 7.3 ms(60 fps), 하늘에 뜬 콜아웃·큰 이름표 정리(`handoff/ingame-maps.md`).
- `claude/pv7-drawn-weapon` @ `df34395`: 칼/총 든 것이 달리기 속도를 정하고 총을 꺼내는 시간을 접촉 전에 냄(`drawnWeapon`, 기본 OFF, OFF 바이트 동일). 게이트 1–160 15/15(off 14/15), 161–320 12/15(off 13/15) — 공격 승 0.507 / 0.503은 유지, 설치율 0.638 → 0.558(`ENGINE_TRUTH.md` §13).

### 40차 main 머지 (2026-12-07) — 8차 묶음: 추정 능력치·능력치 훅·IGL 효용·스킬 메커닉/비주얼·조합 선택·성능·FM급 UI·커리어 (엔진 기능은 모두 플래그, 기본 OFF)
- `claude/pv7-attr-fill` @ `70290b9`: 모든 선수에 FM식 추정 능력치(`game-data/src/estimates.ts`). UI·커리어는 항상 표시, 엔진은 `PV_ENGINE_ESTIMATES=1`일 때만 읽음. 게이트 OFF 14/15 · 13/15, ON 14/15 · 13/15(semi/eco·eco/full 실패를 해체 0.208 / 0.200 실패와 맞바꿈) → OFF(`STAT_OUTCOME_MATRIX.md` "Estimated attributes").
- `claude/pv7-attr-hooks` @ `6b2051a`: 읽지 않던 능력치마다 엔진 항 1개(포지셔닝 엄폐·오프앵글, 러킹, 앵커링, 유틸 반경, 숙련 윈드업, 스프레이, 다리 비율, 카운터스트레이프), 리그 평균 0.6에서 0으로 중심화. `tuning.attrHooks`, OFF 바이트 동일(`handoff/attr-hooks.md`).
- `claude/pv7-igl-utility` @ `e70ca94`: IGL 오프닝 콜을 효용 softmax로(플레이북 사전값 + 란체스터 기대 승리 − 섞기 − 위험 + 숙련), 포그 준수 안티 전략. 추정 능력치 트리에서 ON 15/15 · 14/15(OFF 14/15 · 13/15; 161–320 semi/eco 0.990) → OFF(`handoff/igl-utility.md`).
- `claude/pv7-ability-visuals` @ `f13ca41`: 팀캠·2D 스킬 비주얼(연막 셰이더·벽 선분·장판·리콘), 선수 자신의 모니터만 섬광 화이트아웃, 리콘 공개 실루엣. 엔진 출력 플래그 `abilityLanding`(결정 안 읽음, 기본 OFF)(`handoff/ability-visuals.md`).
- `claude/pv7-ability-mechanics` @ `4c8959b`: 정보 스킬 공개 → 선수·팀 지식, 라인업 라이브러리 109개, 커뮤니티 스킬 상수(`abilityMechanics`, 스킬 ON 필요). 스킬 ON 기준 11/15 · 7/15 → +메커닉 14/15 · 14/15, 남은 실패 eco/full → 스킬 자체가 OFF라 기본 OFF(`handoff/ability-mechanics.md` §6).
- `claude/pv7-fm-ui` @ `61d03fe`: 엔진이 읽는 커리어 전술 화면(맵별 전략 북·역할·풀바이 불가 정책), 내 스쿼드·FM식 프로필·비교, 홈 대시보드·할 일, 가짜 픽스처 제거, VALORANT 시각 언어(`handoff/fm-ui.md`).
- `claude/pv7-career-loop` @ `db3766c`: 주요 라운드 관전 + 자동 진행 기본, 주간 정지·위임, 비시즌 장. 엔진 불변(`handoff/career-loop.md`). 후속 `256b340`: 단계별 e2e가 자동 진행을 끔.
- `claude/pv7-sim-perf` @ `a955af1`: 결과 바이트 동일 최적화(엔진 단일 스레드 −23 %, perf 39.2 → 31.3 ms/round), sim-batch 워커 풀(160경기 ~296 s → 118 s), 커리어 백그라운드 워커(최대 2), `sightTable:"pawn"` 플래그(Ascent 15/15 · 14/15지만 own 지형 Icebox·Bind 공격 악화 → OFF; vis-pawn 표는 커밋 안 함). 동일성: 두 구간 번들 해시 일치(`bundle-hash.mjs`)(`handoff/sim-perf.md`).
- `claude/pv7-agent-comps` @ `cc94227`: 맵별 요원 조합 선택 CC(`compSelection`, 기본 OFF) — 검증된 조합 + 선수 풀 조합, 숙련 × 메타 × IGL softmax. 감독 지정 조합은 항상 사용. 스킬 카탈로그·휴머니티·박스스코어·스파이크 운반자가 실제 요원을 따름, 시리즈·커리어에 스킬/조합 배관. 게이트 OFF 14/15 · 13/15 → ON 13/15 · 13/15 → OFF(`handoff/agent-comps.md`).
- `claude/pv7-match-insight` @ `465e751`: 경기 중 통계 시트, 포그 준수 어시스턴트(9개 규칙 → 감독 레버), 라운드 "왜"(IGL 대안·결정 듀얼 항), 경기 후 1–10 리포트. 엔진은 기록 배관만, 결과 바이트 동일(`handoff/match-insight.md`).
- `claude/pv7-career-depth` @ `21d0b25`: 다회차 이적·계약 협상(성격·인내심·마감일), 선수단 위계·약속, 유스 인테이크·트라이아웃, AI 구단 의도. 매치 엔진 불변, career 148 통과(`handoff/career-depth.md`).

### 41차 main 머지 (2026-12-07) — 엔진 재보정: drawnWeapon·iglUtility·playerHumanity 기본 ON
- `claude/pv7-recalibrate` @ `f98185b`: 기준선이 걸리던 세 지표를 원인부터.
  - semi/eco·eco/full: 하네스가 VCT 기준값(팀 관점)과 다른 공격 관점으로 재고 있었음 → `economy_matchup` 팀 관점(공격 관점은 `economy_matchup_attacker`, 보고 전용).
  - 2라운드 에코 장비: 남길 돈 4,000 → **3,900 규칙**(라이플 + 중방패 − 다음 패배 보너스).
  - 해체 과다: 설치 후 정지 가드가 피커스 어드밴티지 180 ms를 전부 냄 → `tuning.guardCrosshairPost` **0.55**.
  - 새 기본값(+ drawnWeapon·iglUtility·playerHumanity ON) **15/15 · 15/15**: elim 0.747 / 0.752, 해체 0.162 / 0.150, 공격 0.509 / 0.533, 설치율 0.529 / 0.546. 이 위에서 compTactics 14/15(elim 0.755), attrHooks 14/15 · 13/15(elim 0.755 / 0.758), attrHooks + ESTIMATES 14/15(elim 0.764), compSelection 14/15 · 14/15(elim 0.758 / 0.757) → 옵트인 유지.
  - origin/main 병합 후 같은 기본값이 두 구간 바이트 동일(`handoff/recalibrate.md`, `STAT_OUTCOME_MATRIX.md` §9).
- `claude/pv7-fm-grade-plan` @ `c3dfc8d`: UI/UX·매치 엔진·플레이 시간 루프 FM급 분석과 로드맵(문서만, `research/FM_GRADE_PLAN.md`).

### 42차 main 머지 (2026-12-07) — 팀별 실제 조합 UI, 스킬 v2(플래그)
- `claude/pv7-comps-ui` @ `c480c11`: 모든 경기 화면(캠·2D·카드·HUD·로딩·리포트)이 팀별 실제 조합, 전술 화면·시리즈 경기 전 맵별 조합 피커(엔진 `teamCompOptions`·`validateComp`), 커리어 호스트가 엔진 플래그를 보냄(`engine-flags.ts`), 리뷰 열 잘림·내비 아이콘·Barlow Condensed(OFL) 번들. 데스크톱 unit 89 · matchday 229 · engine 11 · e2e/series/career 통과(`handoff/comps-ui.md`).
- 후속 `a2ca34d`: 데스크톱의 맵별 조합 선택이 엔진 기본값(OFF)을 따름(`pv-comp-select='1'`로 켬, 게이트를 두 구간 통과할 때까지 옵트인). 감독 지정 조합은 항상 사용.
- `claude/pv7-abilities2` @ `f55f6f3`: 섬광 = 확정 패배(401/401)를 고개 돌리기 경쟁(FT) → 체감 실명(FB) → 재조준(FR)으로, 기절(CZ), 충전·라운드별 유틸 구매(CB), 스모크 가장자리 감시 원뿔(SW), comp-select NaN 수정, 스킬 상수 29개 추가. 스킬 ON + 메커닉 **13/15 · 13/15**(full vs eco 0.898 / 0.888 한 칸), + compSelection 11/15 · 10/15 → 기본 OFF, OFF 경로 바이트 동일(`handoff/abilities2.md`, `STAT_OUTCOME_MATRIX.md` §8.2).

### 43차 main 머지 (2026-12-08) — 재보정 2: 팀별 조합 취향
- `claude/pv7-recal2` @ `c05d6ec`: 남은 불일치 셋의 원인 진단.
  - 설치율: 칼 든 달리기 비율 실측 0.29(가정 0.5). 더 깊은 원인은 설치 전 사이트 전멸 — 설치 없는 공격 전멸승 13–15 % vs VCT 6.5 %.
  - 3라운드 semi 0.49: 피스톨 은행 0 + 남길 돈 3,900.
  - 에코 수비: `holdClose`가 셋업 자리에서 발동하지 않음.
  - 수정(k = 1.165, 피스톨 200 + 4,000)은 지표를 맞추지만 게이트 실패(14/15 · 12/15, 13/15 · 12/15) → **커밋 안 함**.
- 커밋한 것: compSelection 팀 고유 취향 항(`compTasteSpread` 0.12, Gumbel 랜덤 효용) — Ascent 최다 조합 점유 1.00 → 0.24(VCT 0.28). `undefined` 튜닝 키 덮기 수정. compSelection 게이트 14/15 · 14/15(elim 0.758 / 0.756) → 옵트인. 기본값 불변(15/15 · 15/15). 진단 스크립트 `recal2-probe/trace/econ.mts`, `comp-diversity.mts`(`handoff/recal2.md`).

### 44차 main 머지 (2026-12-08) — VCT 흐름 지표 + 문서 정리
- `claude/pv7-vct-flow` @ `4c251f7`: 국제 경기 1,208맵(474경기)에서 맵 흐름 기준 35개(`datasets/derived/priors/map_flow.json`, 95 % 구간) — 모멘텀 0.613, 2R 전환 0.879, 0-2 뒤 3R 풀바이 0.744, 5연승+ 0.108, 13-4 이하 0.168, 연장 0.123, 3점 역전 0.228 등. 하네스(`flow.py`·`flow_table.py`)에 보고 전용 행으로. 가장 큰 차이: 0-2 뒤 3R 풀바이 0.40–0.44, 2-0 뒤 0.38–0.40, 일방적 맵 0.30, 연장 0.06–0.09.
  - 옵트인 메커니즘(team-engine `policy.ts`): 실행 대기 `hitHoldMeanMs`, 기본 결정 해저드 `slowCommitHazardPerSec`, 사이트 포기 `siteGiveMinWinChance`. 대기+해저드 40경기 15/15(설치율 0.585) — 160경기 게이트 전이라 기본 OFF.
  - 기본 경로 동일성: 40경기 라운드 해시가 새 `teams` 필드를 빼면 동일(`efdcfe97…`). pytest 70, team-engine 204, match-runner 183, desktop engine 11.
- `claude/pv7-docs`: HANDOFF 12-08 기준 재작성, 39–43차 기록, 세션 규칙(§8), 문서 지도.

### 45차 main 머지 (2026-12-08) — 실제 인게임 에셋
- `claude/pv7-game-assets`: 사용자 지시 "요원 초상화 써. 전신사진 말고 … 실제 역할군 이미지 … 임의로 만든거 쓰지마". 모든 요원 이미지를 머리 초상(valorant-api `displayIcon`)으로, 역할 아이콘을 실제 타격대·척후대·전략가·감시자 이미지로, 궁극기·방어구·무기 킬피드 실루엣·맵 이미지도 실제 에셋으로. 메인 프로세스 `pvart://` 리졸버가 런타임에 받아 `userData/game-assets`에 캐시(주 1회 갱신) — 게임 이미지는 커밋하지 않는다. 오프라인·캐시 없음은 글자·역할색 대체. e2e는 `PV_GAME_ASSETS=off`. 상세 `handoff/game-assets.md`.

### 46차 main 머지 (2026-12-22) — 8차: 설치 전 사이트 전멸 해소(흐름 재보정·attrHooks 기본 ON), 스킬 막힘·에코 수비·조합 UI
- `claude/pv8-flow-gate`: **흐름 재보정 기본 ON** — `hitHoldMeanMs` 15000, `slowCommitHazardPerSec` 0.03, `attackSaveMinWinChance` 0.15. 전멸 0.747/0.752 → 0.716/0.712(VCT 0.714), 설치율 0.576/0.599(VCT 0.601), 두 구간 15/15, 481–640 OFF 이상. 이어서 **attrHooks 기본 ON**(새 기본 위 두 구간 15/15). `postKillReacquire`(킬 후 Fitts 재조준, 옵트인). 반증 기록: 공격 디스인게이지, 수비 동시 노출(레버 B), 포스트플랜트 가설.
- `claude/pv8-eco-defense`: `ecoCloseHold`(옵트인) — 에코 수비가 무기 전손 사거리 안 엄폐 자리. 교전 거리는 줄었으나 게이트 실패(12/15·14/15). 다음 레버는 홀더 선제조준·근접 크로스파이어. 3R 구매 과다는 공격 쪽.
- `claude/pv8-abilities-unblock`: 설치 후 리테이크 유틸(`retake-utility.ts`, 0.03→0.53/라운드), 적 연막 출구 섬광 통과. 스킬 ON 1–160 15/15, 161–320 13/15(eco/full 0.102) — 기본 OFF 유지.
- `claude/pv8-comps-ui2`: 로딩 화면 조합, 샌드박스 조합 피커, 상대 감독 AI 조합, 실제 충전 수, 가져오기 ★ 타깃.
- 검증(오케스트레이터): 루트 typecheck·353, match-runner 183, 데스크톱 build·unit 89·matchday 237·engine 11.
- 다음: 새 기본(attrHooks ON) 위에서 compSelection·compTactics·ESTIMATES와 스킬 ON(+ecoCloseHold) 재게이트.

### 47차 main 머지 (2026-12-22) — 9차: compSelection·ESTIMATES 기본 ON, 스킬 ON 막힘 축소
- `claude/pv9-regate`: 새 기본 위 재게이트. **compSelection 기본 ON**(1–160·161–320·481–640 모두 15/15). compTactics는 compSelection과 같은 레버라 안 쌓임(옵트인 유지).
- `claude/pv9-estimates`: **ESTIMATES 기본 ON**(세 구간 15/15, 공격 0.507/0.527/0.502 = VCT 0.509 쪽). 잠복 버그 수정: `team-inputs.ts applyTraitDelta`가 attrHook 필드를 드롭.
- `claude/pv9-eco-utility`: `ecoUtility`(스킬 전용) — 가격 0 능력은 에코에서 freeCharges만(Astra 과다 제공 수정). 스킬 게이트 기준은 compSelection 경로임을 확인.
- `claude/pv9-flash-combat`: `flashCombat`(스킬 전용) — 실명을 시선 각·거리·페이드로 연속화, 연막 출구 섬광 언게이트. 체감 실명 1.325→0.831 s, 긴 실명 155→7.
- `claude/pv9-flash-thrower`: 연막 출구 섬광은 섬광 지속이 레인 횡단보다 길 때만(무퓨즈 ≤2.25 s vs 횡단 3.7–5.7 s 근본 원인).
- 스킬 ON 현황(compSelection+스킬+ecoUtility+flashCombat): 1–160 15/15, 161–320 12/15 — 에코 두 칸 근접(0.896/0.104), 피스톨 0.594(ESTIMATES×스킬 초가산, 161–320 특이). 스킬 기본 OFF 유지.
- 검증(오케스트레이터): 매 머지 루트 typecheck·353, 데스크톱 build·engine 11·matchday 237.

## 6. 다음 단계

> 2026-11-18 당시의 목록이다(기록으로 남김). 현재 남은 일은 `docs/HANDOFF.md` §5.

1. PV-4 라운드 엔진 개선분과 PV-2 시나리오 v2를 통합 브랜치에 반영.
2. 공격 실행·포스트플랜트·세이브 정책 보강 → `sim:validate`로 실측 기준선 대비 개선 확인.
3. IGL에 팀 프로필·전술 KB·선수 능력치 연결, Desktop 안개 뷰·히트맵 연결.
4. 개선분이 검증되면 main에 다시 머지하고 이 문서를 갱신.
