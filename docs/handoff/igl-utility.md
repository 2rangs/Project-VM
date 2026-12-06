# 인수인계 — IGL 전략 선택을 효용 기반으로 (ENG-5)

브랜치 `claude/pv7-igl-utility` (출발: `claude/pv7-attr-fill` 5bf7b1e). 플래그 `MatchConfig.iglUtility`, **기본 꺼짐**.
꺼져 있으면 바이트 동일(같은 경기 JSON의 sha1이 기준 브랜치와 같음, 시드 3·8 확인).

## 1. 무엇이 바뀌나

전에는 IGL이 고정 가중 추첨으로 오프닝 콜을 골랐고(`igl.ts selectStrategy`), 에코·포스 공격은 항상 `default`, 에코 수비는 항상 `defaultHold`였다.
켜면 후보마다 효용을 계산해 `softmax(U/T)`로 뽑는다 — `packages/team-engine/src/igl-utility.ts`.

```
U(s) = ln π(s) + ρ·[W·(P(s) − P̄) − A·lean_own(s) − R·risk(s)] + K_m·d·(f(s) − f̄) + ln boost(s)
ρ = clamp(0.40·dm + 0.30·cq + 0.15·aw + 0.15·tac, 0, 1)     T = T₀·(1.5 − ρ)
```

- **π** 감독 플레이북 사전값: 엔진 기본 습관(기존 추첨의 무증거 가중치) × `playbook[s]/5` (0–10, 0 = 금지).
- **P(s)** 믿음 기반 기대 승리: 접촉 지점 란체스터 제곱 법칙. 사이트 두께 믿음(경기 간 상대 리딩 + 이번 라운드 증거), 로테이션, 픽, 페이크 끌어당김, 장비 비(근접전은 싼 총을 평준화).
- **lean_own** 우리가 최근 부른 콜(같은 상황) — 날카로운 IGL은 반복을 피한다(섞기).
- **risk** 믿음 아래 결과의 퍼짐 + 포스 라운드의 장비 손실.
- **d·f** 맵 숙련(리그 중앙값 0.612 대비) × 전략 숙련(습관 정도).
- **ρ, T** IGL = 살아 있는 팀원 중 callQuality 최고. 약한 IGL(ρ→0)은 습관대로(U ≈ ln π), 강한 IGL은 근거로 움직이고 덜 예측 가능.

수식 전부: `docs/STAT_OUTCOME_MATRIX.md` §3.9, 요약 `docs/DECISION_MODEL.md` §8.

**에코·포스:** 공격은 픽 플레이(`default`) vs 스택 러시(사이트 실행), 수비 에코는 홀드 / 스택 / 전진 픽. "세이브" 오프닝은 후보에서 뺐다(에코가 이미 크레딧 세이브, 총 세이브는 라운드 중 §3.6).

**안티 전략(포그 준수):** 상대 스타일(공격 러시/느림, 수비 스택/분산, 수비 전진/수동)은 우리 팀 관측 `visibleEnemies` 중
**지금 보이는 적만**으로 기록한다(믿음 가설은 관측 아님). 라운드가 끝나고 그 팀이 같은 진영을 다시 할 때 접는다(디리클레, 감쇠 0.85).
진영 정책 객체가 팀 id별로 기억을 들고 있어 match-runner에 상태를 추가하지 않았다.

**리뷰 UI 노출:** `PlanSummary.choice` → `RoundRecord.decisions.plans[슬롯].choice`:
`{ chosen, situation, igl, read(ρ), temperature, candidates[{strategy, probability, utility, expectedWin, terms{prior,win,predictability,risk,mastery,hint}}], reason, belief{sites, style} }`.
후보는 확률 순. `reason` 예: `bExecute (38%, P(win) 0.71): the read says it wins more — alternatives midControl 28%, aExecute 18%`.

## 2. 배관 (team-engine 밖, 최소)

| 파일 | 변경 |
|---|---|
| `match-runner/src/match.ts` | `MatchConfig.iglUtility`; 라운드마다 켜져 있으면 `setStrategyInputs(teamInputs[슬롯])` 두 줄; `strategyInputsOf` |
| `match-runner/src/team-inputs.ts` | `TeamMatchInputs.managerTactical / playbook / mapMastery` |
| `match-runner/src/setup.ts` | `WrappedTeamPolicy.setStrategyInputs` 전달 |
| `match-runner/src/managed-session.ts` | 플래그가 켜져 있으면 `managers[슬롯].tactical` → `teamInputs.managerTactical` |
| `tools/data-validator/scripts/sim-batch.mts` | `--igl-utility` |

튜닝(`MatchConfig.tuning` → `PolicyTuning`): `iglWinWeight` 6, `iglTemperature` 1, `iglRiskWeight` 1, `iglPredictWeight` 1, `iglMasteryWeight` 2.

## 3. 게이트 (160경기 × 2구간, 실제 로스터, Ascent)

측정 트리: 1b70165(attr-fill 위, 엔진이 추정 능력치를 읽던 시점). OFF = 기준 5bf7b1e(바이트 동일 확인), ON = `--igl-utility`.
명령: `sim-batch.mts --matches 160 --seed-start {1,161}`, 모두 `heavy-run.sh` 아래.

| 판정 지표 (실제 VCT) | 1–160 OFF | 1–160 ON | 161–320 OFF | 161–320 ON |
|---|---|---|---|---|
| **통과** | **14/15** | **15/15** | **13/15** | **14/15** |
| 엘리미네이션 (0.714) | 0.688 | 0.707 | 0.708 | 0.713 |
| 디퓨즈 (0.160) | 0.208 ✗ | 0.186 | 0.200 ✗ | 0.195 |
| 폭파 (0.082) | 0.086 | 0.088 | 0.071 | 0.075 |
| 시간 만료 (0.043) | 0.019 | 0.020 | 0.020 | 0.017 |
| 공격 승률 (0.509) | 0.512 | 0.516 | 0.512 | 0.516 |
| 오프닝 듀얼 공격 (0.437) | 0.450 | 0.448 | 0.441 | 0.448 |
| 피스톨 (0.500) | 0.500 | 0.522 | 0.487 | 0.469 |
| 세미 vs 에코 (0.928) | 0.968 | 0.975 | 0.980 ✗ | 0.990 ✗ |
| 풀 vs 풀 (0.500) | 0.509 | 0.464 | 0.477 | 0.479 |
| 풀 vs 에코 (0.960) | 0.945 | 0.961 | 0.951 | 0.957 |
| 풀 vs 세미 (0.681) | 0.677 | 0.712 | 0.716 | 0.722 |
| 세미 vs 세미 (0.500) | 0.485 | 0.519 | 0.504 | 0.493 |
| 세미 vs 풀 (0.319) | 0.298 | 0.332 | 0.270 | 0.331 |
| 에코 vs 세미 (0.072) | 0.045 | 0.059 | 0.096 | 0.090 |
| 에코 vs 풀 (0.040) | 0.048 | 0.085 | 0.056 | 0.081 |

판정: ON은 두 구간 모두 OFF보다 통과 수가 하나씩 많지만(디퓨즈가 기준 안으로), **161–320에서 세미 vs 에코가 여전히 실패**(0.980 → 0.990, 오히려 조금 나빠짐) → 두 구간 전부 통과가 아니므로 **기본값은 꺼짐 유지**.
읽을 거리: 에코의 스택 러시가 풀바이를 상대로 더 이긴다(0.048 → 0.085, 0.056 → 0.081, 허용 범위 안이지만 실제 0.040의 두 배). 세미(포스) 상대로는 효과가 거의 없다 — ENG-15(세미 대 에코)는 오프닝 콜이 아니라 라운드 중 교전 쪽 문제로 보인다.

**주의:** 이 게이트는 머지 전 attr-fill 트리(엔진이 추정 능력치를 기본으로 읽음)에서 쟀다. main(70290b9)은 이제 `PV_ENGINE_ESTIMATES=1`일 때만 추정치를 읽으므로, 기본값을 켜기 전에 main 위에서 다시 재야 한다.

## 4. 테스트

- `packages/team-engine/test/igl-utility.test.ts` (13): ρ 단조성, 약한 IGL = 습관, 강한 IGL = 리딩, 에코 후보·러시 가치, 플레이북 금지/선호, 숙련 중앙값 = 0, 러시 상대에 전진 수비 감소, 섞기, 포그(보이지 않는 적은 기록 안 됨), 정책 on/off, 결정성.
- `packages/match-runner/test/igl-utility.test.ts` (3): off는 choice 없음·명시적 off와 동일, on은 라운드마다 choice 기록·결정성, 플레이북으로 공격 콜 고정.

## 5. 남은 것

- UX-4: `prep.ts planTeamInputs`가 전략 북 / 맵 숙련을 `TeamMatchInputs`로 아직 채우지 않는다(시리즈의 `mastery.ts` M 값도 미연결).
- 데스크톱 리뷰 화면이 `decisions.plans[슬롯].choice`를 아직 그리지 않는다.
- 상대 스타일 관측은 "보인 적"만 쓴다. 발소리(정보 계층의 콜)까지 쓰면 러시 감지가 더 빨라지지만, 발소리 위치는 근사라 이번엔 뺐다.
- 상대 장비는 모른다고 보고 풀바이로 가정한다. 상대가 산 총을 본 것(observedWeaponId)으로 갱신하는 것은 다음 단계.
- dm(decisionMaking)과 cq(callQuality)가 attr-fill에서 같은 프록시(impact·clutch 평균)라 ρ의 실제 퍼짐이 좁다(0.55–0.75).
- main 머지(70290b9) 후: compTactics의 맵 사이트 선호(`tactics.siteBias`)와 조합 유틸 가중(`utilityWeights`)을 효용의 `ln boost`로 접었다(기존 추첨과 같은 곱셈 인자).
- 게이트를 main(추정 능력치 기본 꺼짐) 위에서 다시 재야 한다.
- 승리 모델 상수(κ 1.3, r 0.4/0.5, δ 0.15, CLOSE_BONUS 1.5, 30 s 창)는 측정값이 아닌 모델 가정.
