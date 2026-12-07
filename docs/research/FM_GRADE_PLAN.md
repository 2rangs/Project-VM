# PROJECT V — FM급 계획 (UI/UX · 매치 엔진 · 플레이 시간 루프)

**기준:** main `3981a3c`(37차 머지 + wallSight) · **작성일:** 2026-12-03 · **성격:** 분석·계획 문서(코드 변경 없음)
**방법:** 문서(`HANDOFF.md`, `MATCH_MANAGEMENT.md`, `CAREER_MODE.md`, `CLUB_OPERATIONS.md`, `ENGINE_TRUTH.md`,
`DECISION_MODEL.md`, `STAT_OUTCOME_MATRIX.md`, `VALIDATION_BASELINES.md`, `handoff/*`)를 읽은 뒤 **코드로 하나씩 대조**했다.
sim-batch·e2e·Electron은 돌리지 않았다. 따라서 이 문서의 시간 수치 중 "추정"이라고 쓴 것은 코드 상수에서 계산한 값이고 측정값이 아니다.
경로는 저장소 루트 기준, 렌더러는 `apps/desktop/src/renderer/`를 `R/`로 줄인다.

> 범위 밖: `R/screens/matchday/CamStage3D*`, `models*`, `map-visuals*`(렌더링 세션 소유). 이 문서는 그 파일들에 대한 제안을 하지 않는다.

---

## 0. 한눈에 — 가장 큰 격차 7개

1. **VALORANT인데 기본 경기에 스킬이 없다.** `enableAbilities` 기본 OFF(`packages/match-runner/src/match.ts:239-244`), 커리어·시리즈 경로는 켤 방법조차 없다
   (`apps/desktop/src/engine/career-sim.ts:15-24`, `series-session.ts:72-73`). 모든 팀이 모든 맵에서 **Omen·Sova·KAY/O·Killjoy·Jett 고정 조합**이다
   (`packages/match-runner/src/abilities.ts:20`, `match.ts:86`). 요원 선택은 감독 게임의 핵심 결정인데 결정할 것이 없다.
2. **사용자의 설계 방향(선수별 지식 → 보고 → IGL 판단)이 기본 경로에 없다.** `informationLayer` 기본 OFF, 팀은 모든 선수의 시야를 즉시 합친
   그림으로 판단한다(`packages/perception-engine/src/engine.ts:139-157`, `packages/round-simulator/src/view.ts:392-404`). 레이어를 켜도 결투의
   프리에임 정보는 진영 단위로 공유되고(`round-simulator/src/simulator.ts:84`, `:2209`), 구매 판단은 **상대의 실제 크레딧**을 읽는다(`match.ts:826-838`).
3. **능력치 절반이 비어 있다.** `positioning·utilityUsage·rotations·lurking·anchoring·communication·mapAwareness·teamworkDiscipline·agentMastery·movement·weaponControl`은
   실제·생성 선수 모두 `value: null`(`packages/career/src/model.ts:40-53`, `generate.ts:96`) → 엔진에서 전원 0.6. 남은 것도 `impact` 하나가
   gameSense·decisionMaking·awareness·callQuality 네 역할을 겸한다(`match-runner/src/teams.ts:145-173`). FM식 "능력치 × 상황"의 능력치 축이 좁다.
4. **IGL의 전략 선택은 고정 가중치 추첨이다.** 수비 `defaultHold 2 : aggroPush 1`, 공격 `midControl 0.8`, 페이크 `0.9/0.3`
   (`packages/team-engine/src/igl.ts:189-194`, `:218-224`), 에코·포스는 무조건 `default`(`:198-199`). IGL 능력치도, 감독의 플레이북도 들어가지 않는다.
5. **전술 화면이 전술 화면이 아니다.** `R/screens/TacticsScreen.tsx`는 Ascent 플레이북 JSON을 읽기만 하는 65줄짜리 뷰어("Playbook builder — skeleton",
   `R/i18n/en.ts:174`)이고 엔진은 그 데이터를 읽지 않는다. 요원 화면(`AgentSelectScreen.tsx`)도 읽기 전용. 실제 레버(경기 계획)는 샌드박스 전용
   `PrematchPanel`에만 있고 **시리즈·커리어에서는 숨겨진다**(`R/screens/MatchDayScreen.tsx:313`, 맵은 `'Ascent'` 하드코딩 `PrematchPanel.tsx:38`).
6. **경기 화면에 "가짜 데이터"가 섞여 있다.** 코치 노트는 고정 픽스처 `trace-scenario-01`(`MatchDayScreen.tsx:125`), 리뷰의 "핵심 결정" 카드는
   `test/fixtures/traces` 전체(`R/screens/ReviewPanel.tsx:30-39`)다. 방금 치른 경기와 무관하다 — 신뢰를 가장 빨리 깎는 결함.
7. **시간 루프의 리듬이 FM과 반대다.** 경기 관전은 길고(기본 1× 실시간 + 확장 하이라이트 + 자동 진행 OFF, 맵당 10–15분 추정), 경기 사이는 비어 있다
   (Continue가 경기일·답변 필요 메시지·시즌 종료에서만 멈춤, `packages/career/src/career/career.ts:484-506`; 시즌당 약 32회 정지, `handoff/career-depth.md`).
   이적 시장 개장·마감 알림은 답변 옵션이 없어 멈추지 않으므로(`packages/career/src/club/messages.ts:48-55`) **비시즌(9/16–1월) 재편기 전체가
   Continue 한 번에 지나갈 수 있다**(코드 판독, 실행 확인 안 함).

---

## 1. UI/UX

### 1.1 현재 상태

**구조.** 시작 메뉴(`App.tsx:71`, `screens/career/StartMenu.tsx:39-49`) → 새 커리어 3단계(`NewCareer.tsx`, 난이도 `:154`) → Home 허브.
좌측 내비는 `R/nav.ts:8-53`, 라우팅은 `R/App.tsx:126-145`. 커리어 전용 화면: Home·Inbox·Schedule·Standings·Media·Finance·Transfers·Training·Board·Staff.
커리어 경기는 내비가 아니라 Home의 "경기로" 버튼으로만 들어간다(숨은 라우트 `career-match`, `App.tsx:131`, `HomeScreen.tsx:124-129`).

**경기일 흐름.** 라인업 단계(`screens/career/CareerMatch.tsx:42-83`: CA·폼·맵 수·피로·샤프니스·준비도, "즉시 결과" `:77`)
→ 시리즈 화면(밴픽 `VetoBoard`, `SeriesScreen.tsx:272-275`; 맵별 "결과만" `:291-292`) → Match Day.

**Match Day.**
- 기본은 **원샷**(맵 전체를 먼저 시뮬하고 재생, `MatchDayScreen.tsx:52`), 라운드 단위 상호작용은 토글(`:274-277`).
- 재생 속도 `[0.5,1,2,4,8]`, **기본 1×**(`R/matchday/prefs.ts:13-14`). 하이라이트 `instant/key/extended/full`, **기본 extended**
  (`prefs.ts:13`, 저사양이면 key `:40-42`). key = 첫 교전·마지막 킬·설치·해체 + 승률 스윙 상위 6(`R/matchday/highlights.ts:60-74`), 창 2.2 s + 1.5 s(`:29-30`).
- **자동 진행 기본 OFF**(`MatchDayScreen.tsx:78`) — 라운드마다 클릭. 켜면 라운드 사이 1.8 s(`LiveMatch.tsx:186-190`).
- 터치라인: 전술 타임아웃 → 지시 창(`screens/OrdersPanel.tsx:10-81`: 전략·경제 콜·템포·진입/러커 지정), 감독 서랍(`ManagerPanel.tsx`: 지시 3종 `:84-92`,
  N라운드 전략 `:96-119`, 선수 상태 `:122-135`, 하프타임 토크 `:140-170`), 알림 시 자동 멈춤(`MatchDayScreen.tsx:131-137`).
- 라이브 정보: 점수·시계·라운드 승률 바(`Hud.tsx:536`), 선수 카드(생존·라운드 킬·크레딧·궁, `Hud.tsx:187-232`), 킬피드, 듀얼 카드, 경제 패널.
- 경기 후: 시리즈의 `MapResult` + `BoxScore`(ACS·K/D/A·KAST·ADR·HS%·FK-FD·클러치·트레이드, `BoxScore.tsx:52-62`), 리뷰 탭(`ReviewPanel.tsx`),
  감독 결정 요약(`PostMatchSummary.tsx`, 상호작용 모드만).

**구단·커리어 화면**(대부분 깊이 있음): 이적(검색·숏리스트·제안·수신 제안, `club/TransfersScreen.tsx:64-88`), 계약(이적·임대·자유·재계약·방출, 에이전트 수수료,
`club/ContractPanel.tsx:58-151`), 훈련(주간 팀 포커스·연습 맵·개인 포커스, `club/TrainingScreen.tsx:33-65`), 스태프 시장, 재정, 보드, 미디어(1:1·약속·케미스트리),
스카우팅(지식%·안개 범위·스카우트 배정·커버리지, `SquadScreen.tsx:91-110`, `ScoutingScreen.tsx:93-106`), 일정·순위. 한국어가 기본 언어(`R/i18n/index.tsx:1-5,15,31`).

### 1.2 문제 / 격차 (FM 플레이어 기대 대비)

| # | 문제 | 근거 | FM이라면 |
|---|---|---|---|
| U-a | **커리어 안에서 샌드박스가 보인다.** 내비의 Match Day·전술·요원·상대는 커리어에서도 샌드박스 도구를 연다. Match Day에 시드 입력·팀 선택·최소 쓰로잉률·상대 기억·"감독 실험 기능"·엔진 라벨이 시리즈 경기 중에도 표시된다 | `MatchDayScreen.tsx:261-310`, `nav.ts:20-27` | 커리어에서는 "다음 경기"·"전술"·"상대 분석"이 전부 그 경기 맥락 |
| U-b | **전술 화면 부재.** 읽기 전용 뷰어, 엔진 미소비 | `TacticsScreen.tsx:39-64`, 데이터 `R/data.ts:9,72` | 전술 화면이 게임의 중심(포메이션·역할·지시·세트피스) |
| U-c | **요원 조합을 고를 수 없다** | `AgentSelectScreen.tsx`(상태 없음), 엔진 고정 조합 `abilities.ts:20` | 선발 11명과 포지션 = 여기서는 5명 × 요원 × 역할 |
| U-d | **커리어 경기에 경기 전 리포트·계획이 없다.** 샌드박스에만 있고, 리포트는 Ascent 고정 | `MatchDayScreen.tsx:313`, `PrematchPanel.tsx:38`, `CAREER_MODE.md` §7("Opponent Report and Tactics still read the dataset") | 상대 분석 리포트가 경기 2–3일 전 인박스로 오고 전술에 바로 반영 |
| U-e | **가짜 데이터**: 코치 노트·리뷰 결정 카드가 고정 픽스처 | `MatchDayScreen.tsx:125,368-376`, `ReviewPanel.tsx:30-39`, `apps/desktop/src/main/index.ts:33-37` | 리뷰는 방금 경기의 데이터만 |
| U-f | 지시 창의 진입/러커 지정이 `atk1` 같은 슬롯 id | `OrdersPanel.tsx:30-33,72` | 선수 이름·사진·역할 적합도 |
| U-g | **"내 스쿼드" 화면이 없다.** Squad는 세계의 모든 평점 선수 목록 | `SquadScreen.tsx:207` | 스쿼드 화면: 컨디션·사기·폼·역할 적합도·계약이 한 표에 |
| U-h | 컨디션·사기·폼이 흩어져 있다(피로·준비도는 라인업 단계에만, 사기는 미디어 화면에만) | `CareerMatch.tsx`, `MediaScreen.tsx:80-93` | 한 줄에 아이콘으로 |
| U-i | 역할 적합도 없음(역할은 문자열 하나) | `packages/career/src/model.ts:6` | 포지션/역할 별점 |
| U-j | 경기 중 선수별 누적 스탯(K/D/A·ACS) 표가 없다(경기 후 BoxScore만) | `Hud.tsx` | 경기 중 통계 탭 |
| U-k | 커리어의 하프타임 토크·지시 효과는 **표시만**(시리즈 세션은 `managed: true`지만 `moodEffects` OFF) | `apps/desktop/src/engine/series-session.ts:75`, `match-runner/src/managed-session.ts:168,324` | 토크가 실제로 경기에 영향 |
| U-l | 하드코딩 한국어(영어 전환 안 됨), 낡은 플레이스홀더 문구 | `Hud.tsx:324-331,348`, `R/i18n/en.ts:219` | — |
| U-m | 경기일에 Continue가 비활성이고 "내 경기 자동 진행"(FM의 "결과만 보기"를 Continue에서) 선택이 없다 | `HomeScreen.tsx:21` | Continue에서 바로 "경기 진행/결과만" |

### 1.3 제안

| ID | 제안 | 우선 | 크기 | 의존 |
|---|---|---|---|---|
| **UX-1** | **커리어 컨텍스트 분리**: 커리어가 열려 있으면 내비의 MATCH 묶음을 "다음 경기(허브)·전술·상대 분석"으로 바꾸고 샌드박스 컨트롤(시드·쓰로잉률·실험 토글·엔진 라벨)을 숨긴다. 샌드박스는 "빠른 경기"로만 | P0 | S | — |
| **UX-2** | **가짜 데이터 제거**: 코치 노트·리뷰 결정 카드를 이 경기의 `RoundRecord`(계획 수정·감독 결정·`decisions`)에서 만들고, 없으면 숨긴다 | P0 | S | — |
| **UX-3** | **커리어 경기 준비 화면**: `PrematchPanel`을 시리즈/커리어에 연결(맵은 밴픽 결과, 리포트는 커리어 세계의 기록·스카우팅), 계획을 `SeriesSessionOptions.plans`로 맵마다 전달. 상대 분석 화면을 다음 상대에 고정 | P0 | M | 리포트 필름이 커리어 로스터 사용(이미 `SeriesStartRequest.rosters` 있음) |
| **UX-4** | **전술 화면 2.0(맵별 게임 플랜 편집기)**: 맵마다 ① 요원 조합 ② 역할(진입·러커·앵커·IGL·서포트) ③ 공격/수비 전략 북(전략별 선호 가중치 0–10) ④ 피스톨·에코·포스 정책 ⑤ 템포·리스크·설치/설치 후/리테이크 계획(엔진 지원분부터). 커리어에 저장되고 경기 계획의 기본값이 된다. 각 항목 옆에 "엔진이 이 값을 어디에 쓰는지" 한 줄 표시 | P0 | L | ENG-2(요원), ENG-5(IGL 가중치 입력), `MatchPlan.pending` 해소 |
| **UX-5** | **내 스쿼드 화면 + FM식 선수 프로필**: 내 선수만(+아카데미), 열: 역할·역할 적합도·컨디션(피로)·샤프니스·사기·폼(최근 5맵)·계약 만료·연봉. 프로필: 능력치 1–20 그룹(기계·판단·팀플레이·정신), 스카우트 범위, 요원 풀/숙련, 시즌 박스스코어, 발전 그래프. 세계 선수 목록은 "선수 검색"으로 분리 | P0 | M | ENG-3(능력치 채우기)가 끝나면 그룹이 완성됨 |
| UX-6 | 지시 창·경기 중 패널의 슬롯 id → 선수 이름/요원 아이콘 | P0 | S | — |
| UX-7 | **경기 관전 기본값 재설정 + "주요 라운드만" 모드** (§3 LOOP-1과 같은 항목 — 구현은 여기) | P0 | M | — |
| UX-8 | 경기 중 통계 탭(선수별 K/D/A·ACS·첫킬·클러치, 팀 경제 추이) — 박스스코어를 라운드마다 갱신 | P1 | S | `boxScore` 라운드 누적 함수 |
| UX-9 | 인박스를 FM처럼 "할 일" 중심으로: 경기 2일 전 상대 리포트, 주간 훈련 보고, 스카우트 보고, 계약 만료 임박, 이적 마감 D-3 — 각 항목에서 해당 화면으로 바로 가기 | P1 | M | LOOP-2 |
| UX-10 | 선수 비교(2–3명 나란히), 숏리스트에서 바로 비교 | P1 | S | UX-5 |
| UX-11 | Home 대시보드 정리: 다음 경기 카드에 상대 폼·예상 승률·추천 라인업 경고(피로·5명 미만) | P1 | S | — |
| UX-12 | 하드코딩 한국어·낡은 플레이스홀더 정리, Help(`?`)를 재정·이적·훈련·보드·스태프·스쿼드로 확장 | P2 | S | — |
| UX-13 | 경기 후 "감독 리포트": 무엇이 이겼나(전략별 라운드 승률, 경제 판단의 기대값 vs 결과, 핵심 선수) — 결정 요약을 커리어 경기에도 | P2 | M | UX-2 |

---

## 2. 매치 엔진

### 2.1 현재 상태

**검증.** 기준은 Ascent·실제 로스터·160경기, 기존 8지표 + 경제 셀 = 15판정. 기본 경로 1–160 8/8·15/15, 161–320 8/8·13/15
(`HANDOFF.md` §3, `handoff/mid-info.md` §1). **비 Ascent 맵은 판정 게이트가 없다** — own 지형에서 Lotus·Split 폭발 ≈0.22로 밴드 밖이고
(`WORK_HISTORY.md` 35차 후속) 커리어는 그 지형으로 돈다(`career-sim.ts:21`).

**결투(능력치가 들어가는 곳).** `simulator.ts:1923`(`resolveEngagements`) → `toCombatant`(`:2263`) → `combat-engine/src/engine.ts:69-160`(사격 타임라인).
명중률은 aim·firstBulletAccuracy·tracking·crosshairPlacement·movement로 계산(`combat-engine/src/skills.ts:96-137`), 반응은 reaction.
상황 항: 양각 지연 = `b·log2(n+1)·(1−1.25(gameSense−0.6))`, 정보 반감기 = `2000·(1+1.5(trading−0.6))`, 클러치 반응 보정 `(0.6−clutch)·250ms`
(`round-simulator/src/situational.ts:10-62`), 라운드 폼 σ = `0.08(1−consistency)`(`match-runner/src/teams.ts:195-203`).

**결투(상수가 결과를 정하는 곳).** — 문서는 "모든 결과는 능력치 × 상황 × 판단"이라고 하지만 아래는 상수 또는 보정 대리값이다.

| 상수 | 위치 | 성격 |
|---|---|---|
| 다리 명중 15% (능력치 무관) | `combat-engine/src/engine.ts:59` | 순수 확률 |
| `peekerAdvantageMs 180` ("보정 집계값") | `round-simulator/src/types.ts:728` | 대리값 |
| `damageCarryover 0.4` ("시뮬이 모델링하지 않는 것의 대리값") | `types.ts:727`, `ENGINE_TRUTH.md` §4.2 | 대리값 |
| 레거시 정지 시간 700/350 ms, 프리에임 반응 30 ms 고정 (gaze OFF 경로) | `types.ts:470`, `skills.ts:45-50` | 대리값 — **Fitts 조준·크로스헤어 기하는 기본 경로에서 건너뜀** |
| `SURPRISE_DELAY_MS 300`, `PREAIM_PEEK_FLOOR 0.8/0.55`, `PEEK_CORNER_DISTANCE 300` | `simulator.ts:117,149,155,159` | 설계값 |
| 엄폐 항 `behindCover: 0` 하드코딩 → `skills.ts:131`의 엄폐 항이 죽은 코드 | `simulator.ts:2316` | 미구현 |
| `shieldAbsorb 0.66` 정의만 있고 피해는 1:1 흡수 | `combat-engine/src/params.ts:53,99`, `damage.ts:26-30` | 불일치 |
| 스프레이·반동 감쇠 없음(첫 발 이후 같은 명중률) | `skills.ts` | 미구현 |
| `ASCENT_OPENING_DUEL_CALIBRATION` export만, 미사용 · 주석은 peeker 210 | `round-simulator/src/calibration.ts:19`, `types.ts:663` | 죽은 코드/주석 불일치 |
| `MatchTuning.damageCarryover` 주석 "Default 0" (실제 0.4) | `match-runner/src/match.ts:107` | 주석 오류 |

**팀 판단.**
- 오프닝 전략: 고정 가중치 추첨(`igl.ts:161-225`, §0-4). 라운드 중 재판단은 `ROTATE_EVIDENCE = 2`(`igl.ts:59,238-283`), 수비 로테이션은 베이즈 히트 믿음(`hit-belief.ts`) — 이 부분은 좋다.
- 러커 = 로스터에서 aggression 최저(`igl.ts:288-304`), `lurking` 능력치 미사용. 페이크 노출 시간 `FEINT_SHOW_MS = 18_000` 고정(`team-engine/src/policy.ts:303`).
- 리테이크/세이브: 란체스터 `D²/(D²+κA²)` — **인원수만**(체력·무기·스킬·능력치 없음, `policy.ts:409-413`, `:2695-2711`), 문턱 0.15·0.09·0.08.
- 쓰로잉: `λ₀·exp(β·z)`, z = aggression·discipline·decisionMaking — 능력치 기반의 모범 사례(`policy.ts:420-430`).
- 트레이드: 명시적 리프래그 행동 없음. 서포트가 진입 Zone에 `1200ms × max(0.3, 1.5−teamwork)` 뒤따름(`team-engine/src/teamwork.ts:11-37`), 한 틱에 한 결투(`simulator.ts:1984-1988`).
- 유틸: 목적 기반이지만 타이밍 상수(`FLASH_HOLD_MARGIN_MS 500`, `SMOKE_CAST_LEAD_MS 1500` 등, `team-engine/src/utility.ts:86-108`), 능력치 미사용, 개인 사용 ×0.25(`player-policy.ts:48`). 플래시는 고개 돌리기 없음(`ability-engine/src/engine.ts:86-87`). **기본 OFF라 전부 비활성.**
- 경제: 계획 후보의 기대값 + 2라운드 전망, 상대 예측을 gameSense로 가중(`match-runner/src/economy.ts:767-805`) — 구조는 좋지만 **상대의 실제 크레딧**을 입력으로 받는다(`match.ts:826-838`).
  정책 뷰의 팀원 크레딧은 0(`round-simulator/src/view.ts:134` TODO).

**지식.** 기본: 팀 그림 = 모든 선수 시야의 합집합, 즉시 공유(`perception-engine/src/engine.ts:139-157` → `view.ts:392-404`). 600 ms 콜 지연은
`sharedReports`에만(`perception-engine/src/params.ts:127`). `informationLayer` ON이면 선수별 지식 → 콜(지연·오류·부하) → IGL 융합(신뢰 Beta 사후, `decision-engine/src/information.ts`),
IGL = 생존자 중 callQuality 최고(`information.ts:519`). 그래도 결투의 정보 항(`TeamIntel`)은 진영 공유(`simulator.ts:84,2209`), 총성 큐는 듣는 사람이 아닌 평균 trading(`:1318,:2203`).

**능력치 사용표(엔진 기준).**

| 능력치 | 데이터 | 엔진 |
|---|---|---|
| aim·reaction·tracking·firstBulletAccuracy·crosshairPlacement | 평점 | 결투 명중·반응 |
| impact | 평점 | gameSense·decisionMaking·awareness·callQuality **네 곳의 대리** |
| trading | 평점 | 정보 반감기, teamwork, communication 대리 |
| consistency | 평점 | 폼 σ, discipline 대리 |
| entryAggression | 평점 | aggression(쓰로잉·영웅·러커 선택의 역) |
| clutch | 평점이지만 **분산 없음(전원 0.6)** | 클러치 반응·압박 폼 — 사실상 상수 |
| movement·weaponControl | null → 0.6 | movement는 읽지만 전원 같음, weaponControl 미사용 |
| positioning·utilityUsage·rotations·lurking·anchoring·agentMastery·weaponPreference·teamworkDiscipline | null | **읽는 곳 없음** |
| communication·mapAwareness | null | informationLayer(OFF)에서만, 그나마 대리값 |

**플래그(기본 OFF, 출시 경로에 없음).** `match.ts:96-325`, `types.ts:555-729`.

| 플래그 | 하는 일 | 왜 OFF인가(코드 주석/문서) |
|---|---|---|
| `enableAbilities` | 스킬 | 켜면 4/8·공격 0.474. 원인 = 엄호 스모크 목표(진입로를 덮음), 공중 플래시 시야 API 없음, 수비가 리테이크 대신 세이브(`ENGINE_TRUTH.md` §5, 35차) |
| `informationLayer` | 선수별 지식·보고·IGL 융합 | 12/15(전멸 0.672<0.674) — **28차 새 기본값 위에서 재측정 안 됨**(`handoff/mid-info.md` §3) |
| `midControl` | 미드 주도권 | **두 구간 8/8 통과(30차)**, 비용 확인 대기 — 7번의 머지 동안 그대로 |
| `gaze` (+`plantTactics`, `mapAwareRetake`) | 시선·Fitts 조준·피크 기법 / 설치 지점·포스트플랜트·리테이크 계획 | 묶음 최선 6/6, 해체율 0.214–0.217 > 0.200 — 묶음 마감(35차 후속) |
| `wallSight` | 실좌표 벽 판정(벽 너머 교전 11.8%→0) | 교전 구성이 수비 쪽으로 기울어 Ascent 게이트 이탈, 재보정 대기(`match.ts:188-195`) |
| `soundDetail`, `forwardHolds`, `ecoDefenseStack`, `utilityIntel`, `ultOrbs`, `coverSpots` | — | 게이트 미통과·미측정·위치 미검증 |
| `ManagedSessionOptions.moodEffects / aiManager`, `CLUB_FLAGS.moraleInMatch` | 멘탈·AI 감독·사기의 경기 효과 | 게이트 미실행 / **측정상 효과 없음**(`handoff/club-ops.md` Measured) |

**옵션 노출.** `ipc.ts:98-99`: "physics tunables… deliberately NOT exposed". UI에 나가는 것은 `opponentMemory`·`minThrowRates`·`enableAbilities`(데모 localStorage 토글)와
감독 플래그뿐. 의사결정 문턱(`retakeMinWinChance` 등 `PolicyTuning`, `policy.ts:222-256`)도 노출되지 않는다.
**엔진 프로파일 불일치:** 샌드박스 상호작용 세션만 `utilityIntel: true`(`apps/desktop/src/engine/match-session.ts:61`, 스킬 OFF인데 스킬 소리 가설),
커리어·시리즈는 `ownGeometry: true`, 원샷은 둘 다 아님 — 같은 두 팀이 화면 경로에 따라 다른 엔진으로 경기한다.

### 2.2 문제 / 격차 (실제 프로 경기 대비)

1. **요원·스킬 부재**가 가장 크다. 실제 VALORANT 라운드의 공격 실행은 "스모크로 시야 끊기 → 플래시로 진입 → 몰리로 클리어"이고, 수비는 "유틸로 시간 벌기 → 리테이크 유틸"이다.
   지금 엔진은 이를 `damageCarryover 0.4`, `peekerAdvantageMs 180` 같은 대리 상수로 흡수한다(`ENGINE_TRUTH.md` §4.2: "스킬 OFF 모드에 없는 저지의 대리값"). 즉 **결과 분포는 맞추었지만 원인은 상수다.**
2. **지식 모델이 전지적**: 수비 로테이션은 모든 선수의 소리·시야를 즉시 알고, 구매는 상대 지갑을 안다. 프로 경기의 핵심(정보 싸움, 콜 품질, 러커 정보, 경제 읽기)이 판단 차이를 못 만든다.
3. **IGL 정체성 없음**: 같은 상황의 두 팀이 같은 확률로 같은 전략을 뽑는다(가중치 고정). "공격적인 팀", "기본 운영 중심 팀", "미드 장악 팀" 같은 팀 컬러가 능력치·감독 설정에서 나오지 않는다.
4. **트레이드·리테이크·러크가 인원수·고정 시간 기반**: 트레이드 간격(PK-08), 러크 타이밍(MR-02), 리테이크 성공 확률이 무기·체력·유틸·능력치를 보지 않음(란체스터 머릿수).
5. **선수 개성 축이 좁음**: 같은 impact의 두 선수는 판단·인지·콜이 모두 같다. 생성 선수도 같은 null 구조라(`generate.ts:96`) 커리어 수십 시즌 동안 이 축이 생기지 않는다.
6. **검증이 Ascent 하나**: 커리어는 11개 맵(own 지형)을 쓰는데 판정 게이트는 Ascent. 맵별 폭발률 등 일부 맵이 밴드 밖.
7. **감독 개입의 경기 효과가 대부분 꺼짐**: 토크·사기·멘탈(moodEffects/moraleInMatch OFF). 화면은 반응(고무됨·위축됨)을 보여 주지만 경기에는 전달되지 않는다 → 사용자에게 "하는 척"으로 느껴질 위험.

### 2.3 제안

원칙(사용자 방향 그대로): ① 결과는 능력치 × 상황 × 전술 판단의 **이름 있는 수식**에서만, ② 조정값은 **경기 전 옵션**(팀 지시)으로 노출, ③ 선수는 **자기 지식**, 팀 그림은 **보고의 합**, IGL이 그것으로 판단.
각 항목은 기존 규칙대로 "플래그 → 실제 로스터 2구간 게이트 → 기본 ON"으로 진행하고, `perf.test.ts` ms/round(+10% 규칙)를 같이 보고한다.

| ID | 제안 | 우선 | 크기 | 의존 |
|---|---|---|---|---|
| **ENG-1** | **엔진 프로파일 단일화**: `productEngineConfig(mode)` 하나를 원샷·상호작용·시리즈·커리어 AI가 모두 사용(지금은 `match-session.ts:61`, `series-session.ts:72`, `career-sim.ts:21`이 제각각). 게이트를 통과한 플래그만 들어가고, 화면에 "엔진 프로파일 vN" 표시 | P0 | S | — |
| **ENG-2** | **요원 조합 + 스킬 ON 로드맵**: (a) `ASCENT_COMP` 고정(`match.ts:86`)을 팀·맵별 조합으로 — 입력은 UX-4의 선택, AI는 `mastery.ts`의 조합 적합도(`:299-324`)로 선택. 스킬 OFF에서도 조합은 기록·표시. (b) 스킬 ON의 알려진 막힘 3개를 순서대로: 엄호 스모크 목표를 "들어설 Zone을 보는 수비 위치"로(`team-engine coverWants`), 공중 점 시야 `nav.seesPoint`(spatial API 요청, `ENGINE_TRUTH.md` §6), 수비의 리테이크 vs 세이브. (c) 그 뒤 `damageCarryover`·`peekerAdvantageMs` 대리값을 낮추며 재보정 — **대리 상수를 원인(유틸)으로 대체하는 것이 목표**. (d) 커뮤니티 스킬 사용 데이터(사용자 보류 조건, 31차)로 타이밍 검증 | P0(a) / P1(b–d) | (a) M, (b–d) L | (a) UX-4 / (b) spatial-engine API |
| **ENG-3** | **능력치 모델 완성**: 미평가 키에 값을 준다 — `값 = 리그 평균 + 역할 사전분포 + 관측 대리(가중) + 개인 잡음`, 불확실성은 크게(`uncertainty`), UI는 스카우트 범위로 표시. 생성 선수는 같은 분포에서. 그리고 **엔진 항 1개 = 능력치 1개**로 대리를 푼다: gameSense(양각)·decisionMaking(쓰로잉)·callQuality(콜)·awareness(감지)를 impact에서 분리, `utilityUsage`→유틸 타이밍 오차·효과 반경, `positioning`→엄폐 항(`behindCover`, 지금 0) 및 오프앵글 선택, `lurking`→러커 선택·핀치 타이밍, `anchoring`→홀드 유지(쓰로잉의 사이트 앵커 항), `communication`→콜 지연·정확도, `agentMastery`→스킬 효율, `clutch`에 분산 부여(지금 전원 0.6). **평균을 0.6으로 유지하면 게이트 평균은 거의 그대로**이고 분산만 는다 — 2구간 게이트로 확인 | P0 | L | 데이터 정책 결정(추정 값 표시 방식) |
| **ENG-4** | **선수별 지식을 기본 경로로**: ① `informationLayer`를 28차 이후 기본값 위에서 재측정(아직 안 함) ② 핸드오프의 진단(지연 vs 신뢰 감쇠, `handoff/information-layer.md` "Unfinished") ③ 결투 정보 `TeamIntel`(`simulator.ts:84`)을 선수 지식 + 받은 콜로 ④ 총성 큐에 듣는 사람의 능력치(`:1318`) ⑤ **구매 판단의 상대 경제를 관측 추정으로**: 본 무기·킬피드·패배 보너스 규칙에서 상대 크레딧 분포를 추론(지금 `match.ts:826-838`은 실제값). 게이트 통과 시 기본 ON | P0 | L | ENG-3(communication·awareness 값) |
| **ENG-5** | **IGL 판단을 효용 기반으로**: `selectStrategy`의 고정 가중치(`igl.ts:189-194,218-224`)를 `U(전략) = 팀 플레이북 사전값(감독) + 믿음 기반 기대 승률(사이트 두께·상대 성향) + 맵 숙련 × 전략 숙련 − 위험`으로, 선택은 `softmax(U / T)`, 온도 T = f(IGL의 decisionMaking·callQuality, 감독 tactical). 좋은 IGL은 읽기를 더 쓰고 덜 예측 가능하게(섞기), 약한 IGL은 습관대로. 에코·포스도 "항상 default"(`:198-199`)가 아니라 후보(스택 러시·픽 플레이·세이브) 중 효용 선택. 출력은 이미 있는 `RoundRecord` 계획 수정으로 리뷰에 노출 | P0 | M | UX-4가 사전값 입력, ENG-3 |
| **ENG-6** | `midControl` 기본 ON(30차 2구간 8/8, 비용 확인만 남음) — 측정 1회로 끝나는 가장 싼 "엔진 깊이" 증가 | P0 | S | 무거운 실행 1슬롯 |
| ENG-7 | **상수 장부**: 엔진의 결과 결정 상수를 `물리(유지)·설계값(옵션화)·보정 대리값(원인으로 대체 대상)·죽은 코드(삭제)` 넷으로 분류한 표를 코드 옆에 둔다(위 §2.1 표가 출발점). 즉시 정리: 다리 15%를 사격 각도·crosshairPlacement 함수로, `shieldAbsorb` 또는 삭제, `behindCover` 연결(ENG-3 positioning), 죽은 보정 상수·틀린 주석 | P1 | M | — |
| ENG-8 | **리테이크·세이브 판단에 전투력**: 란체스터 κ를 머릿수가 아니라 `Σ(체력 × 무기 가치 × 결투 능력)`과 유틸 잔량으로(지금 `policy.ts:409-413`). 리테이크 실행의 맵 차이(Lotus·Split 폭발)를 같이 본다 | P1 | M | ENG-2(b) 유틸 잔량 |
| ENG-9 | **트레이드·러크 타이밍**: 트레이드 간격(PK-08)을 `teamwork·trading`과 거리에서, 러크 핀치 타이밍(MR-02)을 본대 진입 콜에 동기화, 페이크 노출 시간(18 s 고정)을 상대 로테이션 관측에서 | P1 | M | ENG-4(콜 타이밍) |
| ENG-10 | `gaze`+`plantTactics`+`wallSight` 묶음 재보정 — 해체율 바닥 = 설치 후 가드 커버리지(36차 결론). 레거시 30 ms 프리에임·700/350 ms 정지 같은 대리값을 Fitts·실물리로 바꾸는 유일한 길 | P1 | L | ENG-7 |
| ENG-11 | **경기 효과 있는 감독 레버만 화면에**: `moodEffects`·`moraleInMatch`를 (a) 효과를 측정 가능한 크기로 설계해 게이트하거나 (b) 그 전까지 UI에 "경기 영향 없음(실험)" 표기. 지금은 토크 반응이 커리어 경기에서 표시만 됨 | P1 | M | ENG-1 |
| ENG-12 | **전 맵 게이트**: Ascent 외 최소 3개 맵(Bind·Haven·Lotus) 판정 셀을 `sim:suite`에 고정. 커리어가 쓰는 지형이 곧 검증 대상 | P1 | M | 무거운 실행 슬롯 |
| ENG-13 | **팀 지시를 경기 전 옵션으로**: `PolicyTuning`의 판단 문턱(리테이크·세이브·영웅·쓰로잉 하한)을 감독 언어("리테이크 고집: 낮음/보통/높음")로 UX-4에 노출. 물리 조정값(`MatchTuning`)은 계속 숨김(`ipc.ts:98-99` 원칙 유지) | P1 | S | UX-4 |
| ENG-14 | 어시스트 기록(KAST가 VCT와 비교 불가한 원인, `handoff/validation-metrics.md`) | P2 | S | — |
| ENG-15 | 에코 공격적 픽(세미 대 에코 0.990 vs VCT 0.928, `HANDOFF.md` §5 P0-2) | P2 | M | ENG-5(에코 후보) |

---

## 3. 플레이 시간 · 세션 루프

### 3.1 현재 상태 (코드 상수와 문서의 측정값)

| 항목 | 값 | 근거 |
|---|---|---|
| 시간 단위 / Continue | 하루씩, 경기일·답변 필요 메시지·시즌 종료에서 정지, 안전 상한 400일 | `career.ts:46,484-506` |
| 시즌 | 1/5 시작 – 9/15 종료(약 254일): Kickoff → Stage 1 → Masters 1 → Stage 2 → Masters 2 → Champions | `schedule.ts:22-50`, `CAREER_MODE.md` §3 |
| 내 경기 수 | 조별 5시리즈 × 3스테이지 = 15 + 플레이오프 최대 9 + 국제 대회 → **약 15–30시리즈/시즌** (조별은 주 1회) | `schedule.ts:117-168`. 문서는 11–14(`CAREER_MODE.md:101`)와 22(`:112`)로 서로 다름 |
| 시리즈 형식 | 조별·QF·SF Bo3, 결승 Bo5 | `schedule.ts:45`, `circuit.ts:52` |
| 라운드 | 바이 30 s + 라운드 최대 100 s(스파이크 45 s), 틱 100 ms | `game-rules/src/rounds.ts:24,29`, `round-simulator/src/types.ts:703-709` |
| 맵 관전(추정) | full 1×: 라운드당 1.5–2분 → **맵 40–55분**. extended(기본): 이벤트 창만 → 맵 10–15분. key: 라운드당 ≤약 25 s → 맵 약 6–10분. 자동 진행 OFF라 라운드마다 클릭 | `prefs.ts:13`, `highlights.ts:29-30,60-74`, `MatchDayScreen.tsx:78` |
| Bo3 경기일(추정) | 라인업·밴픽 2–3분 + 맵 평균 2.4개 × extended 10–15분 ≈ **27–40분**, key면 ≈ 17–27분 | 위 값의 곱 |
| AI 경기 시뮬 | `league`(기본): 시즌 ≈ 8–10.8분 대기, `quick` 0.6–2 s, `full` 36–61분 | `CAREER_MODE.md` §4, `handoff/perf.md` |
| 경기 사이 정지 | 시즌당 약 32회(그중 11회는 기자회견) | `handoff/career-depth.md` 성능 표 |
| 훈련 효과 | 주간 노출·피로·맵 연습 누적, **능력치는 시즌 끝에만 변함** | `club/training.ts:73-97`, `season.ts:105-116` |
| 이적 시장 | 1/1–2/15, 6/1–6/30, 9/16–12/31. 개장·마감 알림은 답변 옵션 없음(정지 안 함), 수신 제안만 정지 | `club/constants.ts:114-120`, `club/messages.ts:48-60` |
| 세이브 | 슬롯 3개 + 자동 저장(정지마다·경기 후·구단 행동 후), 원자적 쓰기, 결정론적 | `career/save.ts`, `main/career-host.ts:32-80`, `renderer/career/session.ts:86-104` |
| 부상 | 없음 | `CAREER_MODE.md` §7 |

**추정 시즌 체감 시간**(현재 기본값, 시즌 20시리즈 가정): 경기 관전 20 × 27–40분 ≈ **9–13시간** + AI 시뮬 대기 ≈ 10분 + 경기 사이 관리 32회 × 1–3분 ≈ 0.5–1.5시간.
즉 **시간의 90% 이상이 경기 관전**이고 관리 게임 부분은 얇다.

### 3.2 FM과의 비교

FM의 루프(공개적으로 알려진 기본값 기준, 측정 아님): 시즌 약 50–60경기, 기본 하이라이트("주요 장면")로 경기당 대략 5–10분, 경기 사이에는
주 1–3회의 터치포인트(훈련 보고·스카우트 보고·상대 리포트·기자회견·이적 협상)가 있고, 비시즌(프리시즌·이적 시장)이 **가장 밀도 높은 관리 구간**이다.
플레이어가 체감하는 비율은 대략 "경기 관전 40–50% : 관리 50–60%"다.

| | FM | PROJECT V 현재 | 격차 |
|---|---|---|---|
| 경기 하나 | 5–10분(주요 장면), 결과만도 한 번에 | Bo3 27–40분(extended 기본, 라운드마다 클릭) | 3–4배 길다. "라운드 선택" 수준의 하이라이트가 없음(모든 라운드를 재생, 라운드 안만 잘라냄) |
| 경기 사이 | 주 1–3 터치포인트, 위임 설정으로 조절 | 경기일까지 한 번에 점프, 주간 보고는 월간 폼 보고 정도 | 관리 리듬이 비어 있음 |
| 비시즌 | 2–4시간의 재편(이적 마감일 드라마, 프리시즌 친선, 계약) | Continue 한 번에 통과 가능, 만료 후 5명 미만 경고 없음(`CAREER_MODE.md` §7) | **가장 큰 구조적 격차** |
| 훈련 피드백 | 주간 평가·능력치 화살표(월간 변화) | 시즌 끝에 한 번 | 투자 → 결과의 피드백 루프가 1년 |
| 결과 대기 | 거의 없음 | 시즌당 약 10분(기본 league 깊이) | 수용 가능, 진행 바 있음 |

### 3.3 목표 시간 (제안)

| 단위 | 목표(기본 설정) | 선택 폭 |
|---|---|---|
| Bo3 경기일 전체(준비 + 관전 + 경기 후) | **15–20분** | "결과만" 1분 – "전체" 2시간 |
| 맵 하나(기본 하이라이트) | **5–7분** | 주요 라운드만 2–3분 |
| 경기 사이 한 주(게임 시간) | **2–5분**, 의사결정 1–3개 | 위임 설정으로 30초까지 |
| 이적 시장 하나 | **30–60분**의 능동 관리(협상·스카우팅·마감일) | 위임 시 5분 |
| 시즌 | **6–10시간** | 빠른 플레이(결과만 + 위임) 1–2시간 |
| 세이브/불러오기 | 계속하기 1클릭 < 3 s | — |

### 3.4 제안

| ID | 제안 | 우선 | 크기 | 의존 |
|---|---|---|---|---|
| **LOOP-1** | **관전 페이싱 재설계**: (a) 새 레벨 **"주요 라운드"** = 맵에서 라운드 단위로 고른다 — 피스톨 2개, 승률 스윙 상위(경제 역전·클러치·4K+), 하프 전·후 마지막 라운드, 매치 포인트·연장; 나머지 라운드는 결과 카드 1.5 s. (b) 커리어 기본값을 `key` + 자동 진행 ON + 2×로, 감독 알림·타임아웃 창에서만 멈춤. (c) "다음 우리 결정 지점까지 건너뛰기" 버튼. (d) 맵 시작 시 예상 소요 시간 표시. 순수 프레젠테이션이라 엔진 불변 | P0 | M | UX-7 |
| **LOOP-2** | **주간 사이클과 정지 조건**: Continue 정지 이벤트에 ① 경기 D-2 상대 리포트(커리어 세계 기반, UX-3) ② 월요일 훈련 보고(누가 오르고 지쳤나) ③ 스카우트 배정 보고 ④ 계약 만료 D-30 ⑤ 이적 마감 D-3·D-day 추가. 각 이벤트는 **설정에서 "멈춤/알림만/위임"** 선택(FM의 스태프 책임 위임). 기본값은 경기 사이 평균 1–3회 정지 | P0 | M | — |
| **LOOP-3** | **비시즌을 하나의 장으로**: 시즌 종료 → 시즌 리뷰 → 재계약 라운드(만료 선수 개별 결정) → 이적 시장 주간 정지 → **로스터 확정일**(VCT 식 로스터 락, 5명 미만이면 Continue 차단 + 해결 경로) → 프리시즌 부트캠프(훈련 집중·스크림 2–3경기, 결과만 가능) → Kickoff. 개장·마감 알림을 정지 이벤트로 | P0 | M | LOOP-2 |
| LOOP-4 | **훈련 피드백 월간화**: 시즌 끝 일괄 발전(`season.ts:105-116`)을 월 1회 부분 적용(같은 연간 총량, 결정론 유지) + 능력치 변화 화살표. 스크림(친선) 경기는 quick-sim으로 샤프니스·케미스트리만 | P1 | M | — |
| LOOP-5 | **Continue에서 내 경기 처리 선택**: 경기일에 "관전 / 주요 라운드 / 결과만"을 Continue 버튼에서 바로(지금 `HomeScreen.tsx:21`에서 비활성) — 빠른 플레이 사용자를 위한 루프 | P1 | S | LOOP-1 |
| LOOP-6 | **AI 시뮬 대기 숨기기**: `league` 깊이의 대기(시즌 ≈10분)를 사용자가 관리 화면을 보는 동안 다음 경기일까지 선행 계산(결정론적이라 순서 무관, `CAREER_MODE.md` §3 "Fixture seeds come from (career seed, fixture id)"). 단 무거운 실행 원칙상 백그라운드 워커 1개 유지 | P1 | M | — |
| LOOP-7 | 시즌 목표 시간 대시보드(개발용): `tools/career/season-timing.mts`에 "관전 추정 시간"과 "정지 횟수·종류"를 추가해 페이싱 회귀를 측정 | P2 | S | LOOP-1·2 |
| LOOP-8 | 부상·컨디션 이벤트(손목·번아웃 등, VALORANT에 맞는 경미한 것)와 대체 출전 — 경기 사이 결정 거리를 만든다. 엔진에는 "결장"만 | P2 | M | — |
| LOOP-9 | 감독 경력: 경질 후 새 직장 제안(`club.board.sacked`가 훅 지점, `handoff/club-ops.md`), 커리어 종료 화면 | P2 | M | — |

---

## 4. 통합 로드맵

의존 관계와 "무거운 실행은 한 번에 하나" 원칙을 고려한 순서. 웨이브 안의 항목은 서로 독립이라 병렬 세션으로 나눌 수 있다(엔진 게이트가 필요한 항목은 줄을 선다).

| 웨이브 | ID | 항목 | 영역 | 우선 | 크기 | 의존 | 게이트 |
|---|---|---|---|---|---|---|---|
| **W1 신뢰·페이싱** (엔진 불변) | UX-1 | 커리어 컨텍스트 분리, 샌드박스 컨트롤 숨김 | UI | P0 | S | — | 데스크톱 unit·e2e:career |
| | UX-2 | 가짜 데이터(코치 노트·리뷰 카드) 제거 | UI | P0 | S | — | unit |
| | UX-6 | 슬롯 id → 선수 이름 | UI | P0 | S | — | unit |
| | LOOP-1 / UX-7 | 주요 라운드 모드, 커리어 기본 key+자동 진행+2× | 루프 | P0 | M | — | matchday 테스트 |
| | ENG-1 | 엔진 프로파일 단일화 | 엔진 | P0 | S | — | engine 결정성(기본 프로파일 = 현 기본, 바이트 동일) |
| | ENG-6 | midControl 기본 ON | 엔진 | P0 | S | — | 비용(ms/round ≤ +10%) 1회 |
| **W2 감독의 일** | UX-3 | 커리어 경기 준비(리포트·계획 연결) | UI | P0 | M | — | e2e:career |
| | LOOP-2 | 주간 사이클·정지 조건·위임 | 루프 | P0 | M | — | career vitest(결정론) |
| | LOOP-3 | 비시즌 장(재계약·시장 주간 정지·로스터 확정·프리시즌) | 루프 | P0 | M | LOOP-2 | career vitest |
| | UX-5 | 내 스쿼드 + FM식 프로필 | UI | P0 | M | (ENG-3이 오면 완성) | unit |
| **W3 선수가 달라지는 엔진** | ENG-3 | 능력치 모델 완성, 대리 해제 | 엔진 | P0 | L | 표시 정책 결정 | 실제 로스터 2구간 8/8 |
| | ENG-5 | IGL 효용 기반 전략 선택 | 엔진 | P0 | M | ENG-3 | 2구간 8/8 |
| | ENG-2a + UX-4 | 맵별 요원 조합 + 전술 화면 2.0 | 엔진+UI | P0 | M + L | ENG-5(사전값 입력) | 스킬 OFF에서 바이트 동일(조합은 기록만) |
| | ENG-13 | 판단 문턱을 팀 지시로 노출 | 엔진+UI | P1 | S | UX-4 | 기본값 바이트 동일 |
| **W4 정보 싸움** | ENG-4 | 선수별 지식 기본 경로, 상대 경제 관측 추정 | 엔진 | P0 | L | ENG-3 | 2구간 8/8 → 기본 ON |
| | ENG-9 | 트레이드·러크 타이밍 | 엔진 | P1 | M | ENG-4 | 2구간 |
| | ENG-11 | 감독 레버의 경기 효과(멘탈·사기) 게이트 또는 표기 | 엔진+UI | P1 | M | ENG-1 | 2구간 + 반사실 테스트 |
| | UX-8 / UX-9 | 경기 중 통계, 할 일 인박스 | UI | P1 | S / M | LOOP-2 | unit |
| **W5 VALORANT다움** | ENG-2b–d | 스킬 ON: 스모크 목표·공중 플래시 API·리테이크, 대리 상수 축소 | 엔진 | P1 | L | spatial API, 커뮤니티 데이터 | 2구간 8/8 + 전 맵 |
| | ENG-8 | 리테이크 판단에 전투력·유틸 | 엔진 | P1 | M | ENG-2b | 전 맵 |
| | ENG-10 | gaze·plantTactics·wallSight 묶음 | 엔진 | P1 | L | ENG-7 | 2구간 |
| | ENG-12 | 전 맵 게이트 | 검증 | P1 | M | — | — |
| | LOOP-4 / LOOP-5 / LOOP-6 | 월간 발전, Continue에서 경기 처리, AI 시뮬 선행 | 루프 | P1 | M / S / M | — | career vitest |
| **W6 다듬기** | ENG-7 | 상수 장부·죽은 코드 정리 | 엔진 | P1 | M | — | 바이트 동일 확인(정리분) |
| | UX-10–13, LOOP-7–9, ENG-14–15 | 비교·대시보드·i18n·감독 리포트·부상·경력·어시스트·에코 픽 | 혼합 | P2 | S–M | — | — |

**권장 첫 2주:** W1 전부(엔진 불변이 대부분, 체감 개선이 가장 큼) + W2의 UX-3·LOOP-2 착수 + ENG-3 설계 문서(값 생성 규칙과 "추정" 표시 정책을 사용자에게 먼저 확인).

---

## 5. 리스크와 결정이 필요한 것

- **ENG-3(능력치 채우기)는 데이터 정직성 정책과 충돌할 수 있다.** 지금 미평가 키는 일부러 null이다("no comms data exists", `model.ts:40-53`). 제안은
  "역할 사전분포 + 대리 + 잡음"이고 UI에 큰 불확실성으로 보여 주는 것 — **사용자 결정 필요**: 실존 선수에게 근거 없는 개성 값을 주는 것을 허용할지, 생성 선수에게만 줄지.
- **기본값 변경은 전부 실제 로스터 2구간 게이트**를 거친다. ENG-3·4·5는 각각 결과 분포를 흔들 수 있고, 무거운 실행 슬롯이 병목이다(`HANDOFF.md` §8: 세션 15개 동시 실행 시 대기 60–90분).
  웨이브 W3·W4는 게이트 순서를 미리 정해 한 줄로 세운다.
- **LOOP-1의 기본값 변경(key + 자동 진행)**은 "경기를 보는 게임"을 원하는 사용자에게 손해일 수 있다 — 첫 실행에 "관전 스타일" 선택(빠름/표준/전체)을 묻는 것으로 완화.
- **스킬 ON은 사용자 보류 사항**(31차, 커뮤니티 스킬 사용 분석 먼저). ENG-2a(조합 선택·기록)는 스킬 OFF에서도 의미가 있으므로 먼저 할 수 있다.
- 성능 원칙(내장 그래픽·4코어·8GB): ENG-4·ENG-2는 틱 비용을 늘린다. `perf.test.ts` ms/round 보고를 각 PR의 조건으로.

## 6. 조사 중 발견한 문서·코드 불일치 (정리 대상)

- `CAREER_MODE.md:101`(내 리그 11–14시리즈) vs `:112`(22시리즈), 시즌 534 vs 519시리즈 — 코드 기준 조별 15 + 플레이오프·국제.
- `CAREER_MODE.md` §7 "every map is simulated on Ascent geometry" — 32차 이후 `ownGeometry: true`(`career-sim.ts:21`)로 틀림.
- `packages/career/src/career/schedule.ts:1-14` 머리 주석 "Kickoff not modelled" — Kickoff 있음.
- `match-runner/src/match.ts:107` damageCarryover "Default 0" — 실제 0.4. `round-simulator/src/types.ts:663`·`calibration.ts` peeker 210 — 실제 180.
- `match-runner/src/match.ts:380` OpponentMemory "not yet used" — `OpponentRead`는 `igl.ts:188,202`에서 사용.
- `R/i18n/en.ts:219` 플레이스홀더 "club management… deferred" — 모두 구현됨.
- `HANDOFF.md` §1 "공식(능력치 × 상황 × 결정)으로 결과를 낸다" — §2.1의 상수·대리값 표만큼 단서가 필요하다.
