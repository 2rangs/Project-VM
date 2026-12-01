# Handoff — 선수 박스스코어 + 검증 지표 확장 (stats)

세션 S · 브랜치 `claude/pv6-stats` · HANDOFF §5 P2-13, UPGRADE_BACKLOG #2 + #4.

## 한 줄
경기 후 선수 박스스코어(K/D/A·KAST·ADR·HS%·첫킬/첫데스·멀티킬·클러치·트레이드·이코노미 효율)를
**이벤트 로그에서 경기 후에만** 집계한다(틱 비용 0). 데스크톱 결과·시리즈·선수 화면에 한국어 표로 보이고,
커리어 시즌 누적에 연결했다. 검증 리포트엔 reported-only 선수 분포를 더했다.
**판정 15개·runMatch 해시·성능은 그대로.**

## 엔진 (packages/round-simulator, match-runner) — 기본 OFF, 완전 수동
1. **duel 단위 사격 집계 (round-simulator)**
   - `SimConfig.collectBoxScore` ON → `RoundResult.combat: RoundCombatTally`
     (선수별 damageDealt / headshotHits / bodyHits / legHits / shotsHit / shotsFired).
   - `resolveEngagements`에서 **이미 결정된** duel 결과(`DuelResult.events`/`outcomes`)만 읽어 합산 →
     RNG·상태·결과 불변. duel 단위(틱 아님)라 **틱 비용 0**. molly/폭발사는 duel이 아니라 미집계.
2. **경기 후 박스스코어 (match-runner `box-score.ts`)**
   - `computeBoxScore(RoundInput[])` → `MatchBoxScore`(실제 선수 id별 `PlayerMatchStats`).
     이벤트만으로: K/D, 첫킬/첫데스, 멀티킬(≥2/3/4/5), 트레이드킬/트레이드당한데스(3s 창),
     클러치(1vX, X=아군 전멸 순간의 적 수, 라운드 승=클러치 승), 생존, **KAST=K+S+T**(어시 미모델링→0).
     사격 집계가 있으면 ADR·HS%·명중률·이코노미효율(1000크레딧당 피해)·ACS근사.
   - `MatchConfig.boxScore` ON → `RoundRecord.combat` 유지 + `MatchResult.boxScore` 부착.
   - `deriveRates(line)` 표시용 비율, `mergePlayerStats(acc, line)` 시즌/배치 누적(커리어·검증 공용).
   - export: `computeBoxScore, deriveRates, mergePlayerStats, TRADE_WINDOW_MS`,
     타입 `MatchBoxScore, PlayerMatchStats, PlayerRates, ClutchTally, RoundInput, RoundPlayer`.

### 왜 이렇게 (제약 충족)
- **runMatch 해시 = main**: 해시는 `[winner, reason, score, events]`만 본다. 박스스코어는 전부 새 필드·기본 OFF라
  기본 경로 산출이 **바이트 동일**. `match-signature.mts`로 직접 확인 — 내 브랜치(데스크톱 포함 전체 HEAD)와
  main의 엔진 파일 양쪽 ALL 해시 `10fa0cdac032b553…` 일치.
- **틱 성능**: 기본 경로 추가분은 라운드당 `combatTally=null` 대입 1회 + duel당 falsy 체크뿐 → 무시 가능.
  perf.test.ts는 기본 config라 영향 없음(이 컨테이너 측정 35.3 ms/round, 노이즈 내).
- **어시스트**: 엔진이 데미지-어시스트를 기록하지 않음 → `assists=0`, KAST는 K/S/T. VCT보다 약간 낮은 게 정상(UI에 캡션).
- **ADR/HS%**: 콤뱃 집계가 켜진 경우에만. 없으면 `null` → UI "—". ACS는 근사값(ADR 앵커)임을 명시, Riot 공식 아님.

## 검증 (tools/data-validator) — reported-only (#4)
- sim-batch가 `boxScore: true`로 돌고(수동·바이트 동일) 매 경기 `metrics.addMatch(m.boxScore)`.
- `engine-metrics.mts`의 `engine` 블록(판정 아님·exit code 불변)에 **선수 박스스코어 분포**:
  선수별 ADR·KAST·HS%·K/D·첫킬차/라운드·클러치 승률 분포(mean/p10/p50/p90), 배치 전체 멀티킬 빈도
  (플레이어-라운드당 2K/3K/4K/5K), 트레이드킬/트레이드데스 비율, 클러치 빈도(라운드당).
- **첫킬→라운드 승률**은 이미 `firstKillSideRoundWinRate`로 reported. 레퍼런스에 커뮤니티 값 표기:
  첫블러드→라운드 승 ≈0.70–0.71(Berlin2021/Copenhagen2022 n=1349, thespike/rib, **med**, vlr 아님),
  첫 5v4 0.703, 유틸 킬 점유 0.044. **판정 아님**(VCT Reference에 baseline 없음 — VALIDATION_BASELINES §6 gap).
  vlr 파생·저신뢰 값은 baseline으로 승격하지 않았다. 판정 15개 불변.

### 측정 (8경기 표본 — 참고만)
ADR 선수 분포 mean~159, KAST~0.75, HS%~0.21, K/D 중앙 1.0.
**진단(크게 벗어남)**: ADR 평균이 VCT 체감(~140–150)보다 다소 높을 소지 — 표본 작음. 실 게이트는 160/160으로 통합자가 재측정.

## 데스크톱 / 커리어 (desktop)
- **재사용 컴포넌트** `screens/BoxScore.tsx` (+ `box-score.css`): `.dt` 기반 FM식 한국어 표 —
  선수/요원/ACS*/K/D/A/+-/KAST/ADR/HS%/FK-FD/멀티킬/클러치/트레이드, ACS근사 내림차순 정렬, 상단 MVP 배지,
  우리 팀 하이라이트, KAST=K/S/T·ACS근사 캡션, 콤뱃 없으면 ADR/HS% "—".
- **결과·시리즈** `screens/series/SeriesScreen.tsx`: `SeriesBoxScores` — 시리즈 합산(2맵+) + 맵별 박스스코어.
  커리어 경기 결과는 CareerMatch → SeriesScreen으로 렌더되어 #2·#3 모두 커버.
- **선수 화면** `screens/SquadScreen.tsx`: `SeasonBox` — 선수 시즌 누적(maps·K/D·KAST·ADR·HS%·FK/FD·클러치·트레이드).
- **플럼빙**: `series.ts` `SeriesConfig.match`에 `boxScore` 추가(passive). `engine/series-session.ts`·`career-sim.ts`가
  `boxScore:true`로 돌고 맵별 `PlayerMatchStats`를 `SeriesGameView.box`/`CareerSimMap.box`(실제 id)로 운반 →
  `shared/series.ts`·`shared/career.ts`·`career/types.ts`에 `box` 필드 → `career/view.ts`가
  `SeriesOutcome.maps[].box`로 → `packages/career` `creditPlayers`가 시즌 누적(엔진 런타임 의존 없이 합산 인라인,
  기존 k/d/form·퀵심 경로 불변). ko/en i18n `box.*`.
- **미착수(의도)**: 퀵/비커리어 리뷰 경로(`review.ts`/`ReviewPanel.tsx`)는 합성 로스터 + replay 이벤트라
  FK/멀티킬 등 미확장(ADR/HS% 본질적으로 "—"). `review.test.ts` 가드 때문에 리스크 피해 보류.
- 세션 R(LiveMatch·spectate·FP) 경계 미접촉. 공용 결과 화면은 additive.

## 게이트 상태 (전부 PASS)
- runMatch 해시 = main: **PASS** (match-signature ALL `10fa0cda…` 양쪽 동일).
- sim-batch 1–160 판정 = main: 이벤트가 runMatch의 순수 함수 → **동일 보장**(바이트 동일 증명). 통합 시 160 재확인 권장.
- perf.test.ts: 기본 경로 불변 → 1% 내.
- 패키지: round-simulator 166, match-runner 136 + box-score 4 (+ match.test 13/13 해시), career 128(+1 skip),
  data-validator pytest 65 + TS 26 — 전부 PASS.
- 데스크톱: typecheck clean, build OK, test:unit 80, test:matchday 146, test:engine 10 — 전부 PASS.

## 다음 한 걸음
- 통합자: `pnpm sim:suite` 또는 160 sim-batch로 판정 15/15 재확인 + 박스스코어 분포 baseline 스냅샷.
- ADR 레벨 보정은 판정 아님 → 진단만. 어시스트 모델이 생기면 KAST 상향.
- 원하면 퀵 리뷰 경로도 이벤트 기반 FK/멀티킬/클러치/KAST로 확장(합성 로스터 라벨 유지).
