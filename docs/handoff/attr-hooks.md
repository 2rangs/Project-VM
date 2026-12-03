# Handoff — 능력치 훅 (ENG-3 part 2 + ENG-7 정리), 브랜치 `claude/pv7-attr-hooks`

작성 2026-12-03. `claude/pv7-attr-fill`(5bf7b1e, 모든 능력치 추정값 채움)에서 시작. push·merge 안 함.

## 0. 한 줄

그동안 **아무 데서도 읽지 않던 능력치마다 이름 있는 엔진 항 1개**를 붙였다. 모든 항은 리그 평균 0.6에서 0이 되도록
중심화해서 평균 선수는 지금과 똑같이 플레이하고, 선수 간 차이만 생긴다. 플래그 `MatchConfig.tuning.attrHooks`
(기본 OFF, **OFF는 바이트 동일** — 3경기 번들을 attr-fill과 `cmp`로 비교, 타임스탬프만 다름).

## 1. 능력치별 수식과 결과 (Δ = 능력치 − 0.6)

| 능력치 | 엔진 항 | 기본 계수 | 높음(0.8) vs 낮음(0.4) |
|---|---|---|---|
| positioning | 엄폐: 멈춰 있는 홀더의 `behindCover = 0.5Δ` → 받는 명중률 ×(1 − 0.5Δ). `skills.ts` 엄폐 항이 처음으로 살아남(전엔 0 하드코딩) | `coverPerPoint 0.5` | 0.8: 맞을 확률 −10% · 0.4: +10%(나쁜 자리) |
| positioning | 오프앵글: 홀더-피커 쌍에서 `d = 250ms·Δ`. d>0이면 피커가 늦게 반응(흔한 자리부터 확인), d<0이면 홀더가 늦게 반응(흔한 각이라 프리에임당함). 한쪽만 지불 | `offAngleMsPerPoint 250` | 0.8: 피커 +50ms · 0.4: 홀더 +50ms |
| lurking | 러커 지정: `aggression − 1.5Δ` 최저(전: aggression 최저) | `lurkSelectWeight 1.5`(PolicyTuning) | 타고난 러커가 그냥 소극적인 선수보다 우선 |
| lurking | 핀치 접근: 러커가 마지막 `1500·(1+2Δ)` uu를 걸어서(조용히) 접근 | `lurkQuietPerPoint 2` | 0.8: 2100uu · 0.4: 900uu |
| anchoring | 홀드 유지: 쓰로잉 해저드 `z −= 1·Δ` | `anchorHoldWeight 1`(PolicyTuning) | 0.8: 쓰로잉률 ×0.55 · 0.4: ×1.82 |
| utilityUsage | 투척/설치 스킬 효과 반경 ×(1+0.5Δ) | `utilityRadiusPerPoint 0.5` | ±10% 반경 |
| agentMastery | 시전 윈드업(총 내린 시간) ×(1 − 0.75Δ) | `masteryWindupPerPoint 0.75` | 0.8: −15% · 0.4: +15% |
| weaponControl | 스프레이 감쇠: 연사(≥6발/s) 3발 이후 명중률 ×`1 + 0.6Δ·min(1,(n−3)/5)`, 재장전 시 n 리셋 | `combat.spray` | 긴 스프레이에서 ±12% |
| crosshairPlacement(+각도) | 다리 비율 `clamp(0.15 + 0.25(0.6−cp) + 0.002·|pitch°|, 0.02, 0.4)` (전: 고정 15%) | `combat.legs` | cp 0.8: 0.10 · 0.4: 0.20 |
| movement | 카운터스트레이프: 정지 = `stopMs·0.92 + brake·1.5·(0.6−m)`, brake = v/34 m/s²(open-aim: 달리기 159ms, 걷기 87ms). 기존 `×lerp(1.4,0.6,m)`를 물리 성분으로 대체 | `combat.counterStrafe` | ±48ms(기존 lerp는 700ms 기준 ±112ms) |

utilityUsage·agentMastery는 `enableAbilities`(게이트에서 OFF)일 때만 작동 → 게이트로는 측정 불가, 단위 테스트만.
origin/main의 `playerHumanity`(요원 풀 기반 숙련 → 시전 실수)와는 별개이고 상보적: 그쪽은 요원 풀 소속을, 이쪽은 agentMastery 능력치를 읽는다.

## 2. 코드

- `packages/round-simulator/src/attr-hooks.ts` — 수식·`DEFAULT_ATTR_HOOKS`·`resolveAttrHooks`.
- `simulator.ts` — `this.attr`/`this.duelCal`, 엄폐(`toCombatant`), 오프앵글(`resolveEngagements`), 결투 pitch, `attrSpec`(반경·윈드업).
- `movement-style.ts` — 러커 조용한 접근 거리.
- `combat-engine` — `CombatCalibration.attr`(`AttrCombatTerms`), `sprayFactor`, `legChance`, `stoppedAtMs` 카운터스트레이프, `Duel.pitchDeg`, 엄폐 범위 [−0.5, 1].
- **범위 밖 최소 배관(명시):** `team-engine/src/igl.ts` `assignRoles`(+`LURK_SELECT_WEIGHT`, 선택 인자), `team-engine/src/policy.ts` `throwChance`·`PolicyTuning`(선택 필드 2개)·`assignRoles` 호출 2곳, `shared-types` `PlayerProfile`(선택 필드 2개), `match-runner/src/teams.ts`(`rosterTraits`/`rosterProfiles`에 플래그 인자), `match-runner/src/match.ts`(`MatchTuning.attrHooks`, simTuning 전달, 주석 수정). IGL 세션(igl.ts)·요원 조합 세션(match.ts)과 머지 충돌 가능 — 각 수정은 몇 줄.
- 테스트: `combat-engine/test/attr-terms.test.ts`, `round-simulator/test/attr-hooks.test.ts`, `team-engine/test/attr-hooks.test.ts`.

## 3. ENG-7 정리

- 다리 15% → `legChance`(플래그 ON), OFF는 정확히 0.15(`LEG_SHARE`).
- `armor.shieldAbsorb 0.66` 삭제(읽는 곳 없음, 실제 피해는 1:1 흡수 = VALORANT 규칙).
- `ASCENT_OPENING_DUEL_CALIBRATION` 삭제(엔진 경로에서 미사용) + 그 테스트.
- 주석: `peekerAdvantageMs` 210 → 180, `damageCarryover` "Default 0" → 0.4.

## 4. 게이트

**OFF(= attr-fill 5bf7b1e, 바이트 동일 확인)** — 메인 세션의 attr-fill 게이트(실제 로스터 160경기, Ascent) 수치를 그대로 쓴다
(같은 코드라 중복 실행하지 않음, 무거운 슬롯 절약):

| 구간 | 판정 | 실패 |
|---|---|---|
| 시드 1–160 | 14/15 | defuse 0.208 (실측 0.160 ±0.04) |
| 시드 161–320 | 13/15 | defuse 0.200, semi vs eco 0.980 (0.928 ±0.05) |
| 참고: 추정값 끔(PV_ATTR_ESTIMATES=0), 1–160 | 14/15 | semi vs eco 0.981 (defuse 0.196 통과, 경계) |

→ **defuse ≈0.20은 attr-hooks 이전부터 있는 문제**(추정값 끔에서도 0.196, 허용 경계). semi-vs-eco 0.98은 알려진 P0-2(ENG-15).

**ON(`--tuning '{"attrHooks":true}'`)** — 작성 시점에 무거운 실행 큐가 부하 평균 ~300으로 배치당 1.5시간 이상 걸려 **아직 대기 중**.
세션 종료 후에도 살아남도록 분리 실행해 두었다(`scratchpad/attrhooks/one.sh`, 큐 라벨 `attr-hooks on1 s1` / `attr-hooks on1 s161`).
결과: `<scratchpad>/attrhooks/runs/on1-s1.md`, `on1-s161.md` (scratchpad = `/private/tmp/claude-501/-Users-yi-rang-WebstormProjects-Project-VM/74bb7b40-7953-4a65-98be-c9994e7fe927/scratchpad`).
스냅샷 코드 = 커밋 1143092. **판정 규칙:** ON이 두 구간에서 OFF 대비 새 실패를 만들지 않으면(defuse는 기존 실패라 악화 여부만 본다) 기본 ON 후보.
그 전까지 플래그 기본 OFF.

3경기 스모크(시드 7–9, ON)는 정상 완주.

## 5. 남은 일

- 진짜 핀치 타이밍(러커 붕괴를 본대 진입 콜에 동기화)은 team-engine `commitPlanMovement` 영역 — ENG-9로. 여기서는 접근 속도(걷는 구간)만.
- utilityUsage·agentMastery는 스킬 ON 게이트에서 따로 측정해야 한다. 타이밍 오차(시전 지연)는 넣지 않음 — 평균 보존이 안 돼서(좋은 선수가 "일찍" 던질 수 없음).
- 다리 비율의 각도 항은 평균을 약간(+0.01 이하) 올린다(중심화 안 됨).
- `perf.test.ts`는 동시 무거운 실행 부하로 시간 초과(1000라운드 102s) — 이 변경과 무관하게 측정 환경 문제, 조용할 때 재측정 필요. ON의 추가 비용은 결투당 상수 몇 개.
