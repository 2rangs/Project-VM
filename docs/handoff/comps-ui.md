# 핸드오프 — 팀별 실제 요원 조합 UI + 폴리시 (브랜치 `claude/pv7-comps-ui`)

작성 2026-12-07, `origin/main` `c3dfc8d`에서 시작. **푸시·머지 안 함.** 선행: `agent-comps.md`(엔진이 `MatchResult.comps`·세션 상태 `comps`를 보고).

## 1. 경기 화면 — 두 팀의 실제 조합

이전에는 UI가 고정 조합 `COMP_SLUGS`(오멘/소바/케이오/킬조이/제트) 하나를 **두 팀 모두**에 썼다. 이제 팀마다 자기 조합을 쓴다.

| 어디서 | 무엇 |
|---|---|
| `renderer/matchday/comps.ts` (신규, 순수) | `MatchComps {A,B}`, `compOf(comps, team)` — 없거나 깨진 조합 → 고정 조합(`FIXED_COMP`, 옛 리플레이용), `compAgents`(두 팀 합집합) |
| `shared/ipc.ts` | `SessionState.comps`, `MatchSummary.comps` (선택 필드 — 옛 엔진/리플레이는 없음) |
| `shared/match-merge.ts` | `RawMatch.comps` → `summary.comps` |
| `useMatchSession.ts` | 세션 시작 상태(1라운드 전)의 `comps`를 요약에 실음. `start()`가 첫 상태를 반환 |
| `engine/series-session.ts` | 원샷 맵 `RawMatch`·게임 뷰(`games[].comps`)에 우리팀=A 기준 조합 |
| `screens/matchday/comps-context.tsx` | `CompsContext` / `useTeamComp(team)` — LiveMatch가 제공 |
| `LiveMatch.tsx` | `session.state.comps ?? match.comps` → 컨텍스트, 2D 스테이지, 3D 캠. DOM에 `data-comp-a/b`(e2e·캡처 확인용) |
| `CamStage3D.ts` | `slotAgents`(팀 구분 없는 5칸) → `comps {A,B}` + `allyTeam`. 아군/적 피규어가 **각자 팀의 요원**으로 팩 바디·1인칭 팔·스킬 프롭·오버레이 아이콘을 받음. POV 전환·조합 변경 시 `redress()`로 다시 입힘. 역할 글리프 = 요원의 실제 역할 |
| `MatchStage.ts` | 2D 토큰 역할 글리프 = 요원 실제 역할 (`setTeamComps`) |
| `matchday/agent-kits.ts` (생성) | 30요원 전부의 킷(이름/역할/궁 포인트/3스킬). 궁 포인트는 game-rules `ULTIMATE_COSTS`, 충전 수는 표시용 기본값(엔진은 1) |
| `cards.ts` | `playerCard(..., comp)` / `agentSlugOfSlot(slot, comp)` — 팀 조합으로 카드 |
| `Hud.tsx` | 아군/적 카드 패널이 각 팀 조합, `AgentTag`에 `team` |
| `OrdersPanel`, `MatchLoadScreen`, `InsightPanel`(박스스코어), `MatchReport` | 해당 팀 조합의 요원 이름. 로딩 화면은 조합을 아직 모르면(원샷, 엔진이 맵 시작 때 고름) 요원 칸을 비움 |
| `ability-icons-2d.ts` | 모든 요원의 스킬 아이콘 URL을 보관(텍스처는 지연 로드) → 상대 요원 스킬도 아이콘 |
| `ability-data.ts` `AGENT_THEME` | 나머지 17요원 테마 색 추가(어떤 조합이든 FX가 그 요원 색) |
| `pack-preload.ts` / `MatchDayScreen` | 원샷 결과·세션 시작 직후 **실제 두 조합의 요원**으로 모델 팩 프리로드(최대 15 s 대기, 나머지는 지연 로드) |
| `pack-targets.ts` | ★ = 고정 조합(대체 조합)이라는 의미로만 남김 |

옛 리플레이(조합 없음)는 그대로 고정 조합으로 보인다.

## 2. 전술 화면 — 맵별 조합 선택 (+ 시리즈 경기 전)

- `ui/CompPicker.tsx` + `comp-picker.css`: 요원 선택 화면 느낌의 타일(valorant-api 초상화, 없으면 역할 글리프), 역할 색 하단선.
  - 엔진에 묻는다: IPC `compOptions` → 엔진 호스트 op `comp.options`(`engine/comp-options.ts`) = match-runner `teamCompOptions`(후보·확률·AI가 실제로 뽑을 조합) + `fieldableAgent` 목록 + `validateComp`.
  - 후보 행: 다섯 요원(좌석=라인업 선수), 확률 막대, 검증된 조합/선수 풀 조합, **AI 선택** 표시, 숙련·메타·맵 승률. "이 조합 사용".
  - "직접 구성": 좌석별 요원 선택(역할별 optgroup) → **엔진의 validateComp 통과 후에만 저장**(중복·불가 요원은 오류 문구).
  - "엔진에 맡기기"로 해제.
- 커리어 전술(`CareerTacticsScreen`): 맵 탭마다 "요원 조합" 패널(`tx-panel-comp`). `*` 탭은 안내만(조합은 맵별). 탭 점 표시에 조합 포함, 헤더에 "조합 지정 N개 맵".
  - 저장: `career.ext.fmTactics.comps`(맵 → 5요원). `setMapPlanMut`가 이제 comps를 보존한다(예전엔 `{plans}`로 덮어씀).
- 시리즈 경기 전(`SeriesScreen` 다음 맵 줄): "이번 맵 요원 조합" — 감독 지정/엔진 선택 표시, "조합 정하기"로 컴팩트 피커.
  - 시리즈 호스트 새 명령 `setComp {map, agents|null}` — 아직 안 치른 맵만, `validateComp` 후 반영(시리즈가 맵 시작 때 `teamA.comps`를 읽으므로 엔진 수정 없음).
  - 피커의 AI 선택은 그 맵의 **엔진 시드**(`deriveSeed(seed, "game:<n>:<map>")`, 요청 필드 `seedKey`)와 우리 슬롯(공격 시작=A)으로 계산 → 감독이 안 고르면 실제로 나올 조합과 같다.

## 3. 엔진 옵션 — 모든 경기 경로가 같은 플래그

`renderer/engine-flags.ts` 하나에서 읽는다(이 PC의 개발자 토글, localStorage):

| 키 | 플래그 | 기본 |
|---|---|---|
| `pv-comp-select` | `compSelection` | **ON** (`'0'`이면 끔) |
| `pv-demo-abilities` | `enableAbilities` (+ `abilityLanding`) | off |
| `pv-ability-mechanics` | `abilityMechanics` (스킬 ON일 때만) | off |
| `pv-igl-utility` | `iglUtility` | ON (엔진 기본) |
| `pv-drawn-weapon` | `drawnWeapon` | ON (엔진 기본) |

보내는 곳: Match Day(원샷·라운드별), 샌드박스 시리즈, **커리어 시리즈**(`seriesSetup().options` → `SeriesStartRequest.options`), **커리어 백그라운드 경기**(`toSimRequest` → `CareerSimRequest.options`). 우리 팀 조합은 `SeriesStartRequest.comps.A` / `CareerSimSide.comps`(엔진 호스트에서 validateComp, 불가 조합은 버리고 엔진이 고름).

**compSelection을 UI 쪽에서 기본 ON으로 둔 이유와 위험**: 엔진 기본은 off(게이트 14/15, `agent-comps.md`·`recalibrate.md`). off면 모든 팀이 같은 5요원이라 조합 화면·캠·카드가 의미가 없다. 감독 지정 `comps`만으로는 상대가 고정 조합이다. 되돌리려면 `pv-comp-select=0`(또는 `engine-flags.ts` 한 줄).

엔진 쪽 변경은 데스크톱 호스트 배관뿐(`engine/series-session.ts` 옵션 확장·`setComp`·검증, `engine/career-sim.ts` 플래그·검증, `engine/comp-options.ts` 신규 op). `packages/*`는 건드리지 않았다.

## 4. 폴리시

- 라운드 리뷰 열 왼쪽 잘림: 리뷰가 420–600px `.maincontent`에 들어가는데 고정 최소 폭 그리드(`.rep-grid` 420px 등)와 감싸지 않은 IGL 표가 열보다 넓어져 가로 스크롤 → 왼쪽이 잘려 보였다. `minmax(min(Npx,100%),1fr)`, 열 전체 `min-width:0`, IGL 표는 자체 스크롤(`.why-tablewrap`), 듀얼/유틸은 넓으면 나란히(`.why-split`) 좁으면 위아래. (`insight.css`, `styles.css`, `RoundWhy.tsx`)
- 내비 아이콘: Dynamics(조직도), Youth(성장 막대+화살표), Board, Media, Staff — `Icons.tsx` `NAV_ICONS`(전에 텍스트 글리프).
- 글꼴: **Barlow Condensed 500/600/700 (SIL OFL 1.1)** 를 `renderer/theme/fonts/`에 번들, 전용 패밀리명 `"PV Barlow Condensed"`로 `--vl-display`에서 DIN Condensed 바로 다음. macOS는 DIN 그대로, Windows/Linux는 Barlow. 라이선스 전문 `docs/THIRD_PARTY_NOTICES.md`. TTF(woff2 변환 도구 없음).

## 5. 테스트

모두 Node 24, `heavy-run.sh` 경유(한 번에 하나).

| 명령 | 결과 |
|---|---|
| `npx tsc --noEmit` | 통과 |
| `npm run test:unit` | 89/89 |
| `npm run test:matchday` | 229/229 (두 조합 카드 테스트·30요원 킷 테스트 추가) |
| `npm run build` | 통과 |
| `npm run test:engine` | 11/11 (`[comps]` — `comp.options`, 검증(중복 거부), `match.run`/`session.start`의 comps) |
| `npm run test:e2e` / `test:e2e:series` / `test:e2e:career` | 모두 exit 0, 페이지 에러 없음 ("CAREER E2E OK") |

`apps/desktop/docs`는 e2e 후 복원했다.

스크린샷: `PV_CAPTURE_MAP=split node test/capture-comps-ui.mjs <outDir>` (빌드 후). 확인한 것:
- 팀 캠(Lotus·Split): 아군 캠 라벨·모델·스킬 아이콘이 우리 조합(Lotus: Fade/Deadlock/Sage/Cypher/Omen, Split: Skye/Raze/Waylay/Omen/Viper), 적 카드는 적 조합의 좌석 순서. 고정 조합(Omen/Sova/KAY/O/Killjoy/Jett)이 아님.
- 전술 화면 피커: 후보 8개(확률·숙련·메타·맵 승률), "이 조합 사용" → 저장됨(`career.ext.fmTactics.comps = {"Lotus":["vyse","viper","omen","raze","fade"]}`), 직접 편집 드롭다운.
- 리뷰 칼럼: 왼쪽 잘림 없음(round-why left 256 ≥ 컨테이너 216, scrollLeft 0).
- 왼쪽 내비: 선수단 분위기·유스 아이콘.

## 6. 열린 문제

- compSelection ON은 엔진 게이트상 14/15 — 경제 셀(full vs semi / eco vs full)이 밴드 경계. 엔진 기본값 결정은 recal 세션 몫. **데스크톱 토글 `pv-comp-select` 기본은 OFF**(엔진 기본과 같음, `engine-flags.ts`); 조합 UI(피커·상대 레이어)는 이 토글이 켜져 있을 때만 보인다(OFF면 두 팀 고정 조합).
- 스킬 ON에서 많은 요원의 이동/벽/트랩 스킬은 엔진이 효과를 모른다(`agent-comps.md` §5) — 카드·FX는 나오지만 효과는 없음.
- 빠른 경기 NRG vs Team Heretics에서 Lotus·Split 모두 두 팀이 **같은 다섯 요원**(좌석만 다름)을 골랐다. 엔진 comp-select의 메타 가중·낮은 온도(T≈0.037) 탓으로 보이며 UI 배관 문제는 아님(팀별 `compChoiceFor`는 따로 돈다). 조합 다양성은 엔진 튜닝 몫.
- (해결: 원샷 로딩 화면 조합·샌드박스 피커·상대 감독 AI 레이어·충전 수·가져오기 마법사 ★ → §7.)

## 7. P2-9 조합 UI 후속 (`claude/pv8-comps-ui2`, 2026-12-22)

HANDOFF §5 P2-9의 다섯 항목. 데스크톱 전용(`packages/*` 불변), 플래그 기본값 변경 없음.

1. **원샷/인터랙티브 로딩 화면이 조합을 보여준다.** 경기 전 `comp.options`(= match-runner `teamCompOptions`)로 양 팀 픽을 미리 계산해 로딩 화면에 넘긴다. 원샷/인터랙티브 엔진 경로가 쓰는 것과 **같은 원시 시드 + 슬롯**(seedKey 없음, salt A/B, 로스터 없음)이라 로딩 화면의 다섯 = 실제 경기의 다섯. (`MatchDayScreen` `predictComp`/`loadComps`, `loadComp`.) 전엔 요원 칸이 비었다.
   - 시리즈 맵(`series` prop)은 시리즈 호스트가 조합을 쥐므로 이 예측/레이어를 **끈다**(샌드박스 전용).
2. **Match Day 샌드박스 조합 피커.** 기존 `CompPicker`(compact) 재사용. "요원 조합" 토글(`pv-comp-select` ON일 때만). 우리 조합은 직접 고르거나 엔진에 맡김(`myComp`), 좌석=라인업. 좁은 셋업 칼럼(셸이 nav+상세 칼럼을 뗌)용으로 후보를 세로로 쌓는 CSS(`.md-comp`).
3. **상대 감독 AI 조합 선택 레이어.** 상대 팀 조합을 데스크톱에서 팀 성향(엔진의 taste 스코어, compTasteSpread 등 기존 데이터)으로 고르고(`opponentComp` ← `comp.options` salt B), **엔진에는 기존 `comps.B` 인자로 전달**. 엔진 코드·기본 경로 불변. 엔진이 스스로 고르는 픽과 **라운드 바이트 동일**(검증: compSelection ON vs comps.B=예측픽 → comps·winner·라운드 결과 동일, `scripts/verify`류로 확인). 피커 패널에 "AI 감독 선택"으로 표시.
4. **`agent-kits.ts` 충전 수 → game-data `buy.maxCharges`.** `scripts/gen-agent-kits.mjs`(신규)가 agents.json(이름·역할·슬롯) + game-rules ULTIMATE_COSTS(궁 포인트) + ability-mechanics.json `buy.maxCharges`(충전 수, VALORANT Wiki CC BY-SA 3.0)로 파일을 **인라인 생성**(JSON import 없음 → `node --test` 호환). `--check`로 CI 검증. 바뀐 값 예: astra Nebula 4→2, jett Updraft 2→1, chamber Headhunter 1→**8**(구매 가능 최대), deadlock/miks/veto 등.
5. **가져오기 마법사 ★ = 현재/선택 조합.** `matchday/recent-comps.ts`(신규)가 경기 시작 시 양 팀 실제 조합을 localStorage에 저장(`pv-recent-comp-agents`), 마법사가 읽어 ★ 표시·요원별 스킬 프롭 타깃을 그 요원들로. 저장 전/없으면 고정 조합으로 폴백. `pack-targets.ts` `agentTargets(live)`/`propTargets(live)`에 live 인자 추가.

**스크린샷**(세션 스크래치, 비커밋): 조합 피커 패널, 양 팀 조합이 찬 원샷 로딩 화면.

**남은 것**: 샌드박스 피커는 compact이라 "직접 구성"(커스텀 5요원) 빌더는 없다 — 그건 커리어 전술 화면(풀 피커)에만. 시리즈/커리어 경기 로딩 화면은 여전히 엔진이 맵 시작 때 고르므로 예측 미적용(시리즈 경기 전 피커가 이미 조합을 보여줌).
