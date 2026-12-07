# 핸드오프 — match-insight (FM급 경기 인사이트: 왜 이런 일이 일어났나)

- 브랜치: `claude/pv7-match-insight` (출발: `origin/main` 61d03fe). push·merge 하지 않았습니다.
- 목표: 감독이 경기 중과 경기 후에 **왜** 이겼고 졌는지 이해하게 만들기. 모든 화면은 공용 VALORANT 토큰(`theme/valorant.css`, `ui/vl.tsx`)을 씁니다.
- 엔진 동작은 바꾸지 않았습니다. 엔진 쪽은 **기록 배관만** 켰고, 켜도 경기 결과가 바이트 단위로 같습니다(아래 §5).

## 1. 경기 중 통계 탭 (UX-8)

라이브 화면 오른쪽 위 `경기 분석` 버튼(`ins-toggle`) → 시트(`ins-sheet`). 탭은 `VlTabs`입니다.

| 탭 | 내용 | 데이터 |
|---|---|---|
| 박스스코어 | 팀별 ACS, K/D/A, ADR, KAST, FB/FD, 경제 등급, 유틸(사용/섬광 적중/정찰 공개) | 킬피드(replay `kill`), `RoundRecord.combat`(사격 집계), `buys.players[].spent`, `abilitySpawn` |
| 경제 | 라운드별 양 팀 장비 가치 막대 + 우리 승 띠 + 매수 등급 줄 | `buys[팀].loadoutValue`(없으면 `economy.credits`), `tier` |
| 사이드 · 사이트 | 팀별 공격/수비/피스톨 승률, 사이트별 우리 설치 후·상대 설치 후 승률, 미설치 라운드 | 라운드 결과, `plant.site` |
| 오프닝 듀얼 | 미니맵 위 첫 킬 위치(이김 틸 / 짐 레드, 라운드 번호), 구역별 승패표, 최근 오프닝 | 타임라인 첫 킬(`pos`, `zone`) |
| 클러치 | 1vX 기록(선수, X, 클러치 중 킬, 성공/실패) | 킬 순서 |
| 어시스턴트 | §2 | |

- **스포일러 없음**: 라이브에서는 지금 화면에 나온 라운드까지만 셉니다(`upTo` = 끝난 라운드면 그 라운드, 진행 중이면 직전 라운드).
- **ACS**는 VALORANT 규칙 근사입니다: 피해 + 킬 점수(남은 적 5→150 … 1→70) + 멀티킬(추가 킬당 50) + 어시스트 25, 라운드당.
- **A(어시스트)**는 유틸 어시스트만 셉니다(우리 섬광·정찰이 걸린 적을 팀원이 처치). 엔진이 피해 어시스트를 기록하지 않기 때문입니다. KAST는 이 A를 포함합니다. 스킬 시뮬레이션이 꺼져 있으면 A와 유틸 열은 `—`입니다.
- **경제 등급** = 쓴 크레딧 1000당 피해(VLR 방식).
- 상대 장비는 **끝난 라운드만** 보여 줍니다(킬피드로 드러난 정보라는 가정). 어시스턴트는 상대 매수를 아예 읽지 않습니다.

## 2. 어시스턴트 분석 (FM의 수석코치)

`matchday/insight.ts assistantInsights` — 규칙 기반, **우리 팀이 알 수 있는 것만** 씁니다(`docs/INFORMATION_LAYER.md`):
킬피드, 스파이크 설치 위치, 라운드 결과, 우리 경제, 우리 선수가 본 적(우리 팀 perception 트랙 `observedEnemies.currentlyVisible`).
상대 매수·콜·실제 위치는 읽지 않습니다(테스트 `assistant never reads the opponent buy`).

| 규칙 | 조건 | 제안(기존 레버) |
|---|---|---|
| `defStack` | 우리 공격 라운드 3+에서 초반 35초 동안 본 적(+우리가 죽인 적) 중 한 사이트 비율 ≥ 62 %, 5명 이상. 라운드를 진 직후 조건에서 더 뚜렷하면 그 조건을 문장에 붙임("라운드를 진 직후") | 전략 지시: 반대 사이트 실행 2라운드 |
| `atkSite` | 상대 공격 최근 4라운드 중 3번 이상 같은 사이트(설치, 없으면 첫 킬 구역) | 전략 지시: 그 사이트 스택 2라운드 |
| `entryDies` | 같은 우리 선수가 3라운드 연속 첫 데스 | 타임아웃: 템포 슬로우 + (다음 라운드 공격이면) 엔트리를 FB−FD가 가장 좋은 선수로, 죽던 선수는 러커로 |
| `openingLoss` | 최근 5라운드 중 4번 이상 첫 교전 패 | 지시 변경: 리스크 안전하게 · 템포 느리게 |
| `rushed` | 상대 공격 최근 4라운드 중 3번 이상 20초 안에 첫 킬, 그중 2번 이상 패 | 지시 변경: 리스크 안전하게 · 수비 배치 스택 |
| `forceLost` | 우리 포스/하프 바이가 2라운드 연속 패 | 타임아웃: 경제 세이브 |
| `lossRun` | 3연패(위 두 규칙이 없을 때) | 타임아웃: 마지막 콜과 다른 실행 / 수비 기본 |
| `slump` | 우리 선수 최근 5라운드 1킬 이하·4데스 이상 | 타임아웃: 러커 지정(공격) / 리스크 안전하게(수비) |
| `theirEco` | 상대가 설치 없이 2연패 → 다음 라운드 상대 경제 약함 추정 | 지시 변경: 리스크 안전하게 |

- 카드마다 심각도(중요/주의/참고), 근거 출처, 근거 라운드, 제안 레버가 붙습니다.
- `적용` 버튼:
  - 관리 레이어가 있으면 지시 변경(`setShouts`)과 전략 지시(`setStrategy`)를 바로 보냅니다.
  - 나머지는 타임아웃을 부르고, 오더 패널을 제안값으로 미리 채워 엽니다(`OrdersPanel initial`, 배지 `ord-from-assistant`). 감독이 고쳐서 확정합니다.
  - 타임아웃이 남지 않았거나 경기가 끝났으면 비활성입니다. 한 번에 진행(원샷)에서는 읽기 전용입니다.
- 새 분석이 생기면 토글 버튼에 개수 배지와 빨간 밑줄이 뜹니다.

## 3. 라운드 리뷰 — 왜 (`screens/matchday/RoundWhy.tsx`)

리뷰 탭의 `라운드별 판단`(DecisionsPanel)에서 고른 라운드 아래에 붙습니다(`DecisionsPanel extra`).

- **IGL 콜과 대안**: `RoundRecord.decisions.plans[슬롯].choice`(igl-utility). 후보별 확률, 예상 승률, 효용 항(플레이북, 리딩상 승산, 반복 회피, 위험, 숙련, 스킬 소리 단서) 상위 3개, 근거 반영도 ρ.
  - 플래그가 꺼져 있으면(기본) "오프닝 → 최종 콜(수정 n회)" 한 줄과 "대안 기록 없음" 안내만 나옵니다(`why-igl-none`).
- **라운드를 가른 교전**: 엔진 교전 기록(`EngagementRecord`)에서 우리 쪽 시점으로 항을 뽑습니다.
  - 각 항이 누구에게 유리했는지와, 그 항을 움직이는 능력치를 괄호로 붙입니다.
  - 순위는 ms 환산 크기입니다. 조준 오차 1° ≈ 8 ms는 모델 가정입니다.

  | 항 | 능력치 |
  |---|---|
  | 먼저 발견 | 상황 인지 |
  | 각 잡고 대기 / 각도 우위 / 연막 출구 | 포지셔닝 |
  | 사격 준비 시간 | 반응·멈춤 |
  | 조준 오차 | 크로스헤어 배치 |
  | 교차 사격 | 팀 간격 |
  | 사전 정보 | 커뮤니케이션 |
  | 섬광 | 유틸 |
  | 정지 사격 | 움직임 |

- **스킬 사용**: `abilitySpawn`의 시전자, 스킬 이름(카드 키트 표), 섬광/아군 피해/정찰 대상, 라인업(`lineup.known`, 오차 m).
  - 스킬 시뮬레이션이 꺼져 있으면 없다고 표시합니다.
  - 라인업은 `abilityMechanics` 플래그가 켜졌을 때만 나옵니다.
- **경제 결정**: 양 팀 매수 등급, 무기, 장비 가치, 시작 크레딧, 매수 평가에서 검토한 안(`evaluation`: 안별 승률).

## 4. 경기 후 리포트 (`screens/matchday/MatchReport.tsx`)

리뷰 탭 맨 위에 `경기 리포트`, 그 아래에 경기 분석 패널(통계 탭과 같은 컴포넌트, 액션 없음)이 붙습니다.

- **평점 1–10**: 6.0 = 평균. 평점을 움직인 항(KAST, ADR 또는 K/D, 첫킬−첫데스, 클러치, 멀티킬, 트레이드/혼자 죽음, 유틸) 중 영향이 큰 3개를 이유로 보여 줍니다.
- **결정적 순간**: 라운드마다 하나씩 고르고, 그중 큰 것 8개를 경기 순서로 보여 줍니다.
  - 후보는 승률 스윙(`winprob.swingMoments`), 1vX 클러치, 4킬/에이스입니다.
  - `리플레이` 버튼을 누르면 라이브 화면이 그 순간 3초 전에서 멈춘 채 열립니다(`LiveMatch seekTo`, 한 번만 적용).
- **훈련 제안**: 커리어 훈련 집중(`packages/career` FocusGroup)으로 매핑합니다.

  | 조건 | 제안 |
  |---|---|
  | 진 교전에서 조준·반응 열세 | 메카닉 |
  | 스킬을 썼는데 맞힌 적 없음 | 유틸 |
  | 트레이드 없는 죽음 80 % 이상 또는 KAST < 60 % | 팀플레이 |
  | 팀: 오프닝 60 % 이상 패, 상대 설치 후 승률 30 % 미만 | 전술(맵 연습) |

## 5. 배관 (엔진 결과 불변)

| 파일 | 변경 |
|---|---|
| `engine/match-session.ts`, `engine/run-match.ts` | `traceEngagements: true`, `boxScore: true`(둘 다 수동 기록). 개발용 플래그 패스스루: `enableAbilities`(세션에도), `abilityMechanics`, `iglUtility` — 기본 꺼짐 |
| `engine/series-session.ts` | `match.traceEngagements: true` 추가(boxScore는 이미 켜져 있었음) |
| `packages/match-runner/src/series.ts` | `SeriesConfig.match` Pick에 `traceEngagements` 추가(한 단어) |
| `engine/compact-round.ts` | `engagementOf`가 실제 필드 `RoundRecord.engagements`를 읽도록 수정(전엔 `engagementTrace`만 읽어서 데스크톱에 교전 기록이 안 왔음 → Hud 듀얼 카드도 이제 살아남), `combatOf` 추가 |
| `shared/ipc.ts`, `shared/match-merge.ts` | `MatchRoundSummary.combat`, `EngagementInfo`에 `aimOffsetDeg/readyMs/gaze/peek/smokeExit/...`, `PlanSummary.choice`(IglChoice), `MatchOptions.abilityMechanics/iglUtility` |

- **바이트 동일 확인**: `runMatch` 시드 3과 8에서 `traceEngagements + boxScore`를 켜고 끈 두 결과를 비교했습니다. 대상은 `[winner, reason, score, events, replay.events]`의 sha1이고, 두 시드 모두 같았습니다(31814b29…, c660cbf1…).
- **개발 토글**(localStorage, Match Day가 읽음): `pv-igl-utility=1`, `pv-demo-abilities=1`, `pv-ability-mechanics=1`(abilities와 함께). e2e 마지막 구간이 이 셋을 켜고 IGL 대안과 스킬 이벤트를 확인합니다.
- 시리즈 맵에는 옵션이 전달되지 않습니다. 그래서 시리즈·커리어 경기에서 IGL 대안과 스킬 이벤트는 엔진 기본값(꺼짐)을 따르고, 화면은 부재 상태로 나옵니다.

## 6. 코드

- 순수 로직: `apps/desktop/src/renderer/matchday/insight.ts` (React 없음, `node --test`)
- 화면: `screens/matchday/InsightPanel.tsx`, `RoundWhy.tsx`, `MatchReport.tsx`, `insight.css`
- 연결: `LiveMatch.tsx`(토글·시트·seekTo·오더 프리셋 — 3D/2D 스테이지 파일은 건드리지 않음), `MatchDayScreen.tsx`(액션 → 레버, 리뷰 탭), `ReviewPanel.tsx`(`top`, `roundExtra`), `DecisionsPanel.tsx`(`extra`), `OrdersPanel.tsx`(`initial`)
- 문자열: `i18n/insight-ko.ts`, `insight-en.ts`

## 7. 테스트

- `test/matchday/insight.test.ts`(test:matchday)
  - 실제 match-runner 픽스처로 박스스코어 합계와 라이브 범위를 확인합니다.
  - 손으로 만든 라운드로 규칙별 발동을 확인합니다(엔트리 연속 첫 데스, 상대 공격 사이트, 수비 스택(35초 창), 포스 패 → 세이브, 고른 경기에서는 침묵, 상대 매수를 바꿔도 결과 불변).
  - 그 밖에 클러치, 교전 항의 방향·능력치·순서, 라운드 why(IGL 부재), 훈련 매핑을 확인합니다.
- e2e(`test:e2e`) 추가 구간:
  - 라이브 통계 시트: 본 라운드만, 10명, ACS 숫자. 탭별 스크린샷을 찍습니다.
  - 경기 리포트: 10명 평점.
  - 라운드 why: 교전과 양 팀 경제.
  - 결정적 순간 → 라이브 화면 열기.
  - 세션 중 어시스턴트.
  - 플래그를 켠 경기에서 IGL 대안과 스킬 이벤트.

결과 수치는 §9에 적습니다.

## 8. 열린 문제

- **어시스트**: 엔진이 피해 어시스트를 모델링하지 않습니다. 그래서 A와 KAST는 VCT보다 낮게 나옵니다(유틸 어시스트만 셈).
- **상대 장비 표시**: 경제 탭은 끝난 라운드의 상대 장비 가치를 그대로 보여 줍니다. VALORANT에서 실제로 볼 수 있는 정보보다 조금 많을 수 있습니다. 엄격하게 하려면 상대 쪽은 등급만 보여 주면 됩니다.
- **`defStack`의 목격 데이터**: perception 트랙(`recordPerception`)이 있을 때 가장 정확합니다. 트랙이 없으면 우리가 죽인 적 위치만 씁니다.
- **조준 오차 환산**: 1° ≈ 8 ms는 표시 순위용 가정이고 측정값이 아닙니다.
- **평점 공식**: 가중치는 손으로 정했고 VCT 분포에 맞추지 않았습니다(6.0 = 평균 의도).
- **시리즈·커리어 경기**: IGL 대안과 스킬 이벤트가 나오지 않습니다(플래그가 시리즈로 전달되지 않음). 커리어에서 이 플래그를 켜려면 `SeriesConfig.match`에 패스스루를 추가해야 합니다.
- **어시스턴트 규칙의 문턱값**(62 %, 35 s, 20 s 등): 설계값이고 실제 데이터로 보정하지 않았습니다.

## 9. 검증 결과 (Node 24, heavy-run 경유)

| 명령 | 결과 |
|---|---|
| `npx tsc --noEmit` (apps/desktop) | exit 0 |
| `npm run test:unit` | 84/84 통과 (insight.test.ts 14개 포함) |
| `npm run test:matchday` | 222/222 통과 |
| `npm run build` | exit 0 |
| `npm run test:e2e` | `E2E OK` |
| `npm run test:e2e:series` | `SERIES E2E OK` (ko·en Bo3) |

- 스크린샷(앱 `docs/`에 생성 후 복원): `desktop-insight-box/econ/sides/openings/assistant.png`, `desktop-match-report.png`, `desktop-round-why.png`, `desktop-round-why-igl.png`, `desktop-insight-review-utility.png`.
- 스크린샷 확인 후 고친 점: 리뷰 열이 좁을 때(≈590px) 리포트 사유 칩이 한 글자 폭으로 접히던 문제. 뷰포트 미디어쿼리 대신 `auto-fit` 그리드로 바꾸고 칩은 줄바꿈하지 않게 했습니다.
