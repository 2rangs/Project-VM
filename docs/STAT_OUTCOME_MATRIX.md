# PROJECT V — 능력치 → 결과 케이스 (수식 명세)

**기준일:** 2026-11-19 · **범위:** 라운드 내 교전·설치 후 판단. 맵은 Ascent, 스킬은 기본 off.

엔진 원칙(풋볼매니저식): 결과를 먼저 정하지 않는다. 모든 결과는 **선수 능력치 × 상황 × 전술 판단**에서
나오고, 각 단계는 아래 수식 하나로 설명된다. 능력치는 0–1 척도이고 **리그 평균 0.6**인 선수는 각 수식의
기본값을 그대로 받는다.

## 1. 능력치 출처

| 엔진 능력치 | 쓰이는 곳 | 실제 데이터(game-data) |
|---|---|---|
| aim, reaction, tracking, firstBulletAccuracy, crosshairPlacement | 결투의 명중·반응(전투 엔진) | 동명 속성 |
| movement, weaponControl | 이동 사격·연사 | 평점 없음 → 0.6 |
| gameSense | 양각 대응 | `impact` |
| trading | 정보(콜) 활용 시간 | `trading` |
| clutch | 마지막 생존 시 침착함, 압박 라운드 폼 | `clutch` |
| consistency | 라운드별 기복 | `consistency` |
| aggression | 쓰로잉, 영웅 플레이 | `entryAggression` |
| discipline | 쓰로잉 억제 | `consistency` (teamworkDiscipline 평점 없음) |
| decisionMaking | 쓰로잉 억제 | `(impact + clutch) / 2` |

평점이 없는 선수·팀은 리그 평균(전술 능력치 0.6, 성향 0.5)을 쓴다.
코드: `packages/match-runner/src/teams.ts` (`rosterTraits`, `rosterProfiles`, `rosterConsistency`).

## 2. 결투 상황 수식 (round-simulator)

코드: `packages/round-simulator/src/situational.ts`, `simulator.ts`.

### 2.1 양각(크로스파이어) — 힉-하이먼 법칙

선택지가 늘면 반응시간이 로그로 늘어난다.

```
반응 지연 = b · log2(n + 1) · (1 − 1.25·(gameSense − 0.6))
```

- `n` = 결투 상대 외에 나를 겨눌 수 있는 적 총구 수. 나를 실제로 보고 있거나 나까지 **선이 열린**
  (`lineOfSight`, 위치 기반 — 2026-11-23부터. 이전에는 Zone 시야선 표) 적 중에서
  - 자리 잡고 **정지**한 적은 1,
  - 이동 중이지만 결투 상대와 **30° 이상 다른 방향**에서 오는 적은 1,
  - 같은 방향으로 뒤따라 달려오는 적은 0.2(양각이 아니라 트레이드 압박)로 센다.
- `b` = 60ms/bit (옵션 `crossfireMsPerBit`).
- 양각에 걸린 쪽은 프리에임 이점도 잃는다.

| 상황 | 결과 |
|---|---|
| 총구 1개 추가, gameSense 0.6 | +60ms |
| 총구 2개 추가 | +95ms |
| 총구 4개 추가 | +139ms |
| gameSense 1.0 | 지연 절반 |
| gameSense 0.2 | 지연 1.5배 |

### 2.2 정보 — 지수 감쇠(반감기)

```
w = 2^(−경과시간 / 반감기),   반감기 = 2000ms · (1 + 1.5·(trading − 0.6))
먼저 못 본 쪽의 기습 지연 = 300ms · (1 − w)
```

- 팀이 그 적을 본 적이 있고, 적이 그 구역을 떠나지 않았을 때만 정보가 있다.
- `w ≥ 0.5`(반감기 이내)면 상대의 프리에임도 무효가 된다(위치를 알고 조준하며 진입).
- 정보가 없으면 `w = 0` → 기습 지연 300ms 전부 + 상대 프리에임. **정보 없는 영역 먹기는 도박이다.**

| 상황 | 결과 |
|---|---|
| 방금 콜된 위치로 진입 | 지연 0, 상대 프리에임 없음 |
| 2초 전 콜 | 지연 150ms |
| 4초 전 콜 | 지연 225ms, 상대 프리에임 유지 |
| trading 1.0 | 반감기 3.2초 |
| trading 0.2 | 반감기 0.8초 |

### 2.3 클러치 — 마지막 생존자 vs 2명 이상

```
반응 보정 = (0.6 − clutch) · 250ms      (clutch 1.0 → −100ms, 0.2 → +100ms)
```

음수 보정은 다른 지연(양각·기습)을 상쇄하는 데만 쓰이고 0 아래로는 내려가지 않는다.

### 2.4 앵글 어드밴티지와 피커스 어드밴티지 (옵션 아님)

코너와 지연이 있으면 반드시 생기는 효과라 경기 전 옵션이 아니다.

```
앵글:  Δt = (몸 반폭 35 ÷ 옆걸음 속도) × (1 − 피커의 코너 거리 ÷ 홀더의 코너 거리)
피커스: 정지한 홀더는 움직이는 상대에게 180ms 늦게 반응 (보정 집계값)
```

| 상황 (달리기 피킹, 피커는 코너에서 3m) | 결과 |
|---|---|
| 홀더가 6m 뒤 | 피커 +26ms |
| 홀더가 30m 뒤 | 피커 +47ms |
| 홀더가 코너 1m에 붙음 | 홀더 +104ms (상한) |
| 걸어서 피킹(속도 절반) | 지연 약 2배 |

선수 능력치는 이 기하를 바꾸지 못한다. 위치 선택(깊게 잡기, 넓게 피킹)이 바꾼다.

### 2.5 소모전(옵션)

```
결투 후 체력 = 체력 − carryover · (이번 결투에서 입은 피해)
```

`damageCarryover` 기본 **0.4** (2026-11-23, 이전 0). 체력 재생이 없으니 물리적 값은 1이고, 1과의 차이는
결투 사이에 모델링하지 않는 회복(엄폐, 빠지기, 스킬 OFF 모드에 없는 저지)의 대리값이다. 실제 로스터 시드 1–160으로
맞추고 161–320 · 321–480에서 확인했다(`docs/ENGINE_TRUTH.md` §4.2): 0 → 6/8(공격 0.460), 0.4 → 8/8(0.501),
0.7 → 6/8(전멸·해체 이탈), 1 → 설치 0.70 · 해체 0.25. 살아남은 선수는 남은 실드도 그대로 다음 라운드로 가져간다.

### 2.6 발소리 — 거리 규칙 (perception-engine)

```
달리는 선수의 발소리는 3D 거리 d ≤ R 인 모든 적에게 들린다 (벽 통과). 걷기·정지는 무음.
R = 스파이크 폭발 반경        단서 신뢰도 = 1 − d / R
```

- 들리는지는 반경 안에서 전부 아니면 전무다(게임의 감쇠 곡선이 평평해 범위 안의 발소리는 항상 들린다).
  거리가 깎는 것은 **어디인지**에 대한 확신이다 — 바로 옆 1, 반경 끝 0.
- 단서는 구역 수준(그 구역 중심)이고 **달리는 선수 1명당 1개**다. 서로 다른 선수의 발소리는 다른 소리로 구분되지만
  누구인지는 담기지 않는다. 팀 단위로는 장소로 맞춘다: 구역마다 "한 명의 청취자가 그곳에서 들은 최대 수"가 그 구역의
  러너 수다(세 명이 같은 두 명을 들어도 2명). 아군의 발소리는 단서가 아니다.
- 총성·스킬 단서는 이전과 같이 사운드 그래프로 전파된다.
- **R은 확인된 수치가 아니다.** 출처(VALORANT 위키 Spike 문서)는 "폭발의 최대 반경은 플레이어의 오디오 범위와 거의 같다"는
  관계만 적고 숫자를 주지 않는다. 50 m는 달리기 발소리 범위에 대한 비공식 커뮤니티 추정치 하나를 옮긴 **manual-approx**이며
  `game-rules/src/spike.ts`의 `SPIKE_RULES.blastRadiusM`에 `verified: false`로 들어 있다. 라이브 빌드로 검증이 필요하다.

| 상황 (Ascent, R = 50 m) | 결과 |
|---|---|
| A 메인(21 m)에서 달림 | A 사이트에서 들림, 신뢰도 0.58 |
| A 로비(40 m)에서 달림 — 사이트와 소리 연결·시야선 없음 | 그래도 들림(벽 통과), 신뢰도 0.20 |
| B 로비(62 m)에서 달림 | B 사이트에서는 안 들림, 미드 코트야드(42 m)에서는 들림 |
| 같은 자리에서 걸음 | 안 들림 |

코드: `packages/perception-engine/src/hearing.ts`, `packages/round-simulator/src/view.ts`(`teamFootsteps`, `roundPerceptionParams`).

### 2.7 이동 사격 — 정지 시간 (combat-engine)

교전이 시작될 때 움직이고 있던 선수는 **멈출 때까지만** 이동 사격 페널티를 받는다. 예전에는 결투가 끝날
때까지 계속 받았다(존 호핑 엔진에서는 상대 구역에 "도착한" 순간 정지 상태였기 때문에 드러나지 않았고,
실제로 걸어 들어가는 지금은 진입하는 쪽이 항상 이동 사격자가 되었다).

```
정지 시각 = (적을 인지한 시각) + stopMs(이동 방식) × lerp(1.4, 0.6, movement) × movingStopScale
stopMs: 달리기 700ms, 걷기 350ms   (걷기/달리기 속도 비 340 : 675 ≈ 0.5 와 같은 비율)

정지 시각 이전의 사격:  명중률 × (0.55 + 0.45 · movement · 0.5),  헤드샷 확률 × 0.5,  상대에게는 움직이는 표적
정지 시각 이후의 사격:  정지 사격과 동일
```

코드: `packages/combat-engine/src/skills.ts` `stoppedAtMs` / `movingAt`, `params.ts` `accuracy.stopMs`.
`stopMs`는 몸이 멈추는 시간만이 아니라 **이동 중에 걸린 선수가 자리 잡은 선수처럼 싸우게 되기까지**(발을
멈추고 조준이 안정될 때까지)의 시간이라 카운터 스트레이프 한 번보다 길다.

| 능력치 · 상황 | 결과 |
|---|---|
| movement 0.0 | 달리다 멈추는 데 980ms, 그동안 명중률 ×0.55 |
| movement 0.5 | 700ms, ×0.66 |
| movement 1.0 | 420ms, ×0.78 — 잘 움직이는 선수는 빨리 멈추고 이동 중에도 덜 빗나간다 |
| 걸어서 진입 | 정지 시간 절반(350ms) — 조용하고(§2.6) 교전에서도 덜 불리하지만 느리다(§3.7) |
| 늦게 인지(기습·양각으로 지연) | 인지한 뒤에야 멈추기 시작하므로 정지 시각도 그만큼 늦다 |
| 뱅달 vs 뱅달 15m, 동급(5,000회) | 서서 0.607 · 걸어 들어가서 0.467 · 달려 들어가서 0.382 · 끝까지 못 멈추면 0.377 (동률이면 a가 먼저 쏘는 엔진 규칙 때문에 서서가 0.5가 아니다) |

짧은 교전(한두 발에 끝나는 소총 근·중거리)은 멈추기 전에 끝나므로 진입 불리함은 그대로 남고, 길어지는
교전(권총, 원거리, 서로 빗나감)에서 진입자가 회복한다.

**보정.** `stopMs`는 측정값이 아니라 보정값이다. Ascent 160경기(시드 1–160)에서 달리기 정지 시간을
150–1200ms로 바꿔 가며 실측 라운드 결과 분포와 맞췄다(§6): 500ms 이하에서는 공격 승률이 57–65%로 치솟고,
800ms 이상에서는 해체가 실측보다 낮고 피스톨 라운드가 범위를 벗어난다. 경기 전 옵션 `movingStopScale`
(기본 1)로 배율을 바꿀 수 있고, `Infinity`면 예전 모델(끝까지 이동 사격)이다.

### 2.8 시야·스모크·설치·해체 — 위치로 (2026-11-23)

전체 명세는 `docs/ENGINE_TRUTH.md` §2–3.

```
선이 열림(a, b) = 맵 가시성 표(nav.sees, 위치) ∨ [표 없음: Zone 시야선 표, 같은 Zone은 열림]
                  ∧ 어떤 스모크 구(중심 = 착탄점, 반지름 = 카탈로그)도 눈↔눈 선분(바닥 + 150uu)을 지나지 않음
눈으로 봄 = 생존 ∧ 거리 ≤ 4500 ∧ 시야각 ≤ 55° ∧ 선이 열림
플래시 적중 = 반경 안 ∧ 선이 열림(터진 점, 눈) ∧ 터진 점을 바라봄
정찰 노출 = 반경 안 ∧ 선이 열림(장치, 몸)
트레이서 목격 = 선이 열림(관찰자, 사수 ∨ 표적)  — 스모크 무시
착탄점 = 목표 Zone의 바닥 중 던진 사람(또는 명령의 aimZone)에 가장 가까운 점
설치 가능 = 사이트 설치 다각형 안(isPointPlantable)
해체 가능 = 스파이크에서 150uu 이내, 같은 층
```

### 2.9 손에 든 무기 — 칼을 언제까지 들고 뛰는가 (옵션 `drawnWeapon`, 기본 OFF)

```
칼을 든다  ⇔  추정 접촉 시간 > 장착 시간 + marginMs          (다시 꺼낼 때는 × hysteresis)
추정 접촉 시간 = 참값 × (1 + misjudge · (1 − gameSense) · (2u − 1))
걸렸을 때 첫 발 지연 = 남은 장착 시간  (칼을 든 채면 장착 시간 전부)
이동 속도 = 기준 속도 × knifeSpeed × (칼이면 1, 총이면 carrySpeed[무기 종류])
```

참값의 정의와 속도 기준점은 `docs/ENGINE_TRUTH.md` §13.

| 능력치 | 높을 때 | 낮을 때 |
|---|---|---|
| gameSense | 접촉 시점을 정확히 읽는다 — 칼을 한계까지 들고 뛰어 로테이션이 빠르고, 걸리는 일이 거의 없다 | 오차가 커진다(0.2면 ±40%) — 일찍 넣어 늦게 도착하거나, 늦게 넣어 총을 올리다 맞는다 |

| 무기 | 총 든 속도(칼 대비) | 장착 시간 |
|---|---|---|
| 권총 · SMG | 0.85 | 750–1000ms |
| 라이플 · 샷건 | 0.80 | 1000ms |
| 저격 · 중화기 | 0.76 | 1100–1500ms |

무거운 총일수록 칼과의 속도 차가 크고 올리는 데도 오래 걸린다 — 오퍼레이터를 든 선수가 로테이션에서 얻는 것도, 걸렸을 때 잃는 것도 가장 크다.

## 3. 팀 판단 수식 (team-engine)

코드: `packages/team-engine/src/policy.ts`.

### 3.1 리테이크 vs 세이브 — 란체스터 제곱 법칙

```
P(리테이크) = D² / (D² + κ·A²)        D = 생존 수비, A = 생존 공격, κ = 1
P < 0.15 이면 세이브
```

| 수비 vs 공격 | P | 판단 |
|---|---|---|
| 3v3 | 0.50 | 리테이크 |
| 2v3 | 0.31 | 리테이크 |
| 1v2, 2v4 | 0.20 | 리테이크 |
| 2v5 | 0.14 | 세이브 |
| 1v3 | 0.10 | 세이브 (aggression ≥ 0.75인 선수는 시도, 기준 0.08) |
| 1v4 | 0.06 | 세이브 |

- 이동 + 해체 7초가 폭발 타이머보다 길어도 세이브한다.
- 세이브 콜은 그 라운드 동안 유지되고, 인원이 동수 이상이 되면 다시 리테이크한다.
- 세이브하는 선수는 설치 구역에서 보이지 않는 가장 가까운 구역으로 숨는다.

### 3.2 협동 리테이크 — 최소 노출 접근

설치 구역을 지키는 공격은 그 구역에서 나가는 시야선을 정지·조준 상태로 보고 있다. 그 시야선을 가로지르는
리테이커는 걸음 중에 먼저 보인다(엔진에서 가장 불리한 결투). 그래서 수비수는 설치 구역의 진입로 E마다

```
노출(E) = 경로 (현재 → E → 설치) 중 설치 구역에서 보이는 구역에 머무는 시간의 합
이동(E) = time(현재 → E) + time(E → 설치)
```

을 계산해, `이동 + 해체 7초 + 여유 3초 ≤ 폭발 타이머`인 진입로 중 **노출이 가장 적은 길**을 택한다(같으면 빠른 길).
시간 안에 드는 길이 없으면 가장 빠른 길. 접근로는 리테이크 콜 때 한 번 정하고, 그 길에서 설치 구역이 보지 못하는
마지막 구역에 모였다가 함께 진입한다. 전원이 모였거나 `가장 느린 선수의 남은 이동 + 해체 7초 + 여유 3초 ≥ 폭발 타이머`면 진입.
리테이크 가능 여부(§3.1의 시간 조건)도 최단 경로가 아니라 **택한 접근로**의 시간으로 판단한다.

맵 고유 규칙은 없다. Ascent B는 마켓·링크가 사이트에서 보이고 수비 스폰 쪽은 보이지 않아 스폰 쪽으로 돌아 들어가고,
A는 가든이 보이지 않아 가든으로 들어간다 — 맵의 시야선에서 나오는 결과다.

| 상황 (Ascent B 설치, A 앵커) | 결과 |
|---|---|
| 타이머 45초 | 래프터 → 수비 스폰 → B (노출 0) |
| 타이머가 돌아갈 시간을 못 줌 | 마켓 직행(노출 있음), 미드 바텀에서 집결 |
| 마켓에 시야선이 없는 맵이라면 | 짧은 마켓 길 |

### 3.3 쓰로잉 — 비례위험(해저드) 모델

유리한 자세를 버리고 혼자 나가는 실수. 자세는 세 가지다.

| 자세 | 쓰로잉 |
|---|---|
| 설치 후 공격의 사이트 홀드 | 리테이크 쪽으로 한 구역 나가 피킹 |
| 설치 후 수비의 리테이크 대기 | 집결을 기다리지 않고 혼자 진입 |
| **설치 전, 이미 이긴 라운드의 수비** (공격의 승산 `A²/(A²+κD²)` < 리테이크 최소 승산, 시야에 적 없음) | 자리를 버리고 세이브하는 공격을 쫓아 상대 스폰 쪽으로 달림 |

세 번째는 세이브(§3.6)의 짝이다. 가만히 있으면 시간이 라운드를 끝내 주는데 킬을 잡으러 나가는 것이고,
쫓는 쪽은 자리 잡은 상대에게 걸어 들어가므로 역으로 잡히기도 한다(인원이 동수가 되면 공격은 세이브를 풀고 다시 친다).

```
z = (aggression − 0.5) − (discipline − 0.5) − (decisionMaking − 0.5)
λ = max(최소 쓰로잉률, λ₀ · exp(3·z))        λ₀ = 0.006 /초
결정 1회(0.5초)당 확률 p = 1 − e^(−λ·0.5)
```

| 성향 | 초당 발생률 | 20초 홀드 중 쓰로잉 확률 |
|---|---|---|
| 중립 | 0.006 | 11% |
| aggression 0.9, discipline 0.3, decisionMaking 0.3 | 0.066 | 73% |
| aggression 0.3, discipline 0.9, decisionMaking 0.9 | 0.0003 | 1% 미만 |

**최소 쓰로잉률**은 팀·선수별로 지정한다. 선수의 하한은 팀 값과 선수 값 중 큰 쪽이고,
능력치가 아무리 좋아도 그 밑으로 내려가지 않는다.

### 3.5 계획의 실행 경로 (공격)

- **최소 노출 경로**: 두 후보(최단 경로 / 자기 스폰 경유)의 “사이트가 보는 구역에 머무는 시간”을 비교해 적은 쪽을
  택한다(같으면 빠른 쪽). 사이트를 바꾸는 팀이 방금 치지 않기로 한 사이트를 걸어서 통과하지 않는다.
- **설치는 계획의 사이트에서만**: 캐리어가 다른 설치 가능 구역을 지나가더라도 거기서 설치하지 않는다.
- **페이크**: 소수(2명 — 스파이크를 들지 않은 가장 공격적인 선수)가 보여줄 사이트에서 **보이지 않는 마지막 구역**까지만
  접근해, 그 구역과 바로 뒤 구역 사이를 **일부러 달려서** 소리를 낸다. 본대와 스파이크는 실제 목표 쪽에 조용히 집결한다.
  보여주는 시간(18초)이 끝나면 쇼를 하던 선수들이 돌아와 합류하고, 전원이 모이면 진입한다. 생존자가 3명 미만이면 페이크하지 않는다.
  시야선 안에 서 있는 것은 보여주기가 아니라 계획에 없던 교전이다.
- **도착 후 조준**: 팀 이동 명령은 도착했을 때 볼 구역(목표 사이트)을 함께 가진다.
- **러커**: 로스터에서 가장 소극적인(`aggression` 최저) 1명으로 **지정**한다. 죽어도 대체하지 않고, 생존 3명 이하면
  두지 않는다. 느린 플레이가 사이트를 정하기 전까지만 반대편 접근로(그 사이트에서 보이지 않는 구역)를 잡고,
  사이트가 정해지면 팀에 합류하며 진입은 그를 기다린다.

### 3.6 공격의 세이브 — 란체스터 × 지킬 가치

수비의 리테이크/세이브(§3.1)와 같은 수식을 설치 전 공격에 적용하되, **문턱은 따로 둔다**.

```
P(진입) = A² / (A² + κ·D²)        A = 생존 공격, D = 생존 수비, κ = 1
P < attackSaveMinWinChance(0.09) 이고, 생존자 중 누군가의 무기 가격 ≥ saveMinWeaponValue(1900) 이면 세이브
```

| 공격 v 수비 | P | 소총(2900) | 스펙터(1600)·클래식 |
|---|---|---|---|
| 1v2, 2v4 | 0.20 | 진행 | 진행 |
| 2v5 | 0.14 | 진행 | 진행 |
| 1v3 | 0.10 | 진행 | 진행 |
| 1v4 | 0.06 | 세이브 | 진행 |
| 1v5 | 0.04 | 세이브 | 진행 |

- **왜 수비(0.15)보다 낮은가.** 설치 전의 공격은 아직 스파이크와 사이트 선택권을 쥐고 있고, 실제 경기에서
  시간 초과로 끝나는 라운드는 4.3%뿐이다. 문턱을 수비와 같은 0.15로 두면 1v3·2v5에서도 포기해 시간 초과가
  7–9%로 실측의 두 배 가까이 된다. 0.09는 Ascent 160경기에서 시간 초과 비율을 실측에 맞춘 보정값이다(§6).
- 수비의 추격(엑싯 킬, §3.3)도 같은 문턱을 읽는다: 공격의 승산이 이 값 아래로 떨어졌을 때만 "이긴 라운드"다.
- 영웅 플레이(aggression ≥ 0.75인 마지막 1명)는 `heroMinWinChance`(0.08)와 이 문턱 중 낮은 쪽을 쓴다.
  기본값에서는 둘 사이에 해당하는 인원 구성이 없어 차이가 없고, 문턱을 올린 팀(예: 0.15)에서 1v3을 받아들이는 차이가 난다.
- `saveMinWeaponValue` 기본값 1900은 최소 패배 보너스다. 져도 받는 돈으로 다시 살 수 있는 무기를 위해 라운드를 포기하지 않는다.
- 세이브하는 선수는 자기 스폰으로 물러나 버티고, 시간이 다 되면 수비 승(시간 초과). 콜은 계획 수정으로 기록되고
  그 라운드 동안 유지되며, 인원이 동수가 되면 풀린다. 설치 후에는 세이브하지 않는다.
- 한계: 팀 단위 경제라 세이브한 무기가 다음 라운드로 이월되지는 않는다(행동만 모델링).

### 3.7 걷기 / 달리기 — 결정이다

달리면 빠르고 시끄럽다(§2.6). 걸으면 들리지 않지만 시간이 두 배 든다. 이동 방식은 선수가 실제로 아는 세 가지에서 정한다.

```
의도 = loud (들리려고 — 페이크의 쇼)                         → 달린다
의도 = fast (시간이 승부 — 진입 콜, 리테이크, 추격, 세이브, 급한 로테이션)  → 달린다
의도 = quiet (들키지 않고 도착 — 집결, 러크, 느린 플레이, 조심스러운 로테이션):
    들릴 위치가 아니면 (적이 있다고 믿는 모든 곳에서 R 밖)        → 달린다  (소음이 공짜)
    여유 = 남은 시계 − (걸어서 갈 시간 + 진입 + 설치 + 여유 8초) < 0  → 달린다  (시계가 소음보다 급하다)
    그 외                                                  → 걷는다
```

- "적이 있다고 믿는 곳": 공격은 사이트(수비가 지키는 곳)와 이번 라운드에 본 적의 위치, 수비는 보거나 들은 적의 위치.
- 계획 단계와의 연결: 집결(stage)·러크·느린 플레이 = quiet, 진입(go) = fast, 페이크의 쇼 = loud.
- 개인이 고른 이동은 `aggression > 0.6`이면 fast(속도를 택함), 아니면 quiet. 무작위는 없다.

코드: `packages/team-engine/src/movement.ts`, `policy.ts`(`paceFor`, `audible`, `quietSlackMs`).

### 3.8 소음 읽기 — 가설에 대한 베이즈 갱신

소음은 방아쇠가 아니라 **가설의 근거**다. 수비는 "지금 맵에서 무슨 일이 일어나고 있는가"에 대한 사후확률을 유지한다.
사이트마다 역할이 하나씩 — **hit**(실제 타격), **show**(페이크의 쇼: 보이려고 낸 존재감), **quiet**(아무것도 없음) —
이고, 스파이크는 하나이므로 상태는 다음 넷 중 하나다.

```
none            전부 quiet (아직 안 움직였거나, 조용히 접근 중)
hit(t)          t에 실제 타격, 나머지 quiet
show(s)         s에서 쇼, 실제 목표는 아직 quiet (타격 전의 페이크)
hit(t)+show(s)  t에 타격, s의 쇼도 계속
```

**갱신.**  `P(S | e) ∝ P(S) · Π_사이트 L(e_사이트 | 그 사이트의 역할)^τ`

사이트별 근거(최근 창: 발소리 4초, 목격 8초, 사격·스킬 단서 10초):
`n` = 근거가 있는 적의 수 = max(들린 러너 수, 본 적 수), `c` = 접촉(목격 또는 사격·탄 궤적), `u` = 스킬 단서.

| 우도 | hit | show | quiet | 뜻 |
|---|---|---|---|---|
| `n ~ Binomial(N, p)` — N = 생존 적 수 | p = 0.80 | 0.35 | 0.03 | 실제 타격은 팀 대부분이 온다. 페이크는 소수. 조용한 곳엔 러커 하나 정도 |
| `c ~ Bernoulli(q)` | q = 0.85 | 0.15 | 0.03 | 실제 타격은 교전이 난다. 페이크는 교전을 피한다 |
| `u ~ Bernoulli(v)` (스킬이 있는 경기에서만) | v = 0.70 | 0.50 | 0.03 | 둘 다 스킬을 쓰지만 타격이 더 쓴다 |

사전확률:

```
P(none) ∝ 1          P(hit(t)) ∝ (1 − φ)·π_t
P(show(s)) ∝ ½φ · Σ_{t≠s} π_t/(K−1)          P(hit(t)+show(s)) ∝ ½φ · π_t/(K−1)
π_t = 상대가 치는 사이트 성향(라운드 간 모델)
φ   = 상대의 페이크 비율(라운드 간 모델) × 시계상 페이크 가능성
      페이크 비율 = (n_fake + 0.2·s) / (N + s)      — 자료가 없으면 기저율 0.2, s = 사전 강도
      가능성 = clamp((남은 시계 − T) / T, 0, 1),  T = 사이트 간 이동 + 설치   — 늦으면 페이크할 시간이 없다
τ   = ½ + 생존 수비의 decisionMaking 평균    — 패턴 인식이 좋은 팀은 근거를 더 날카롭게 반영(τ > 1)
```

페이크 관측: 수비가 2명 이상을 처음 듣거나 본 사이트(`shownSite`)와 설치 사이트가 다르면 페이크 1회, 같으면 정직한 타격 1회.

**대응은 믿음에 비례한다.**  `보내는 인원 = round(P(hit s) × 그 사이트에 배치되지 않은 생존 수비 수)`, 가까운 순.

| P(hit) (가용 3명) | 대응 |
|---|---|
| < 1/6 | 유지 |
| 1/6 – 1/2 | 지원 1명(로테이터), 먼 쪽 앵커는 남는다 |
| 1/2 – 5/6 | 2명 |
| ≥ 5/6 | 전원(스택) |

쇼라는 믿음이 강하면 아무리 시끄러워도 아무도 가지 않는다 — 확률 질량이 hit(s)가 아니라 show(s)에 있기 때문이다.
늘릴 때는 즉시, 줄일 때는 5초 뒤(발소리는 깜빡이지만 로테이션은 그렇지 않다). 로테이터는 사이트가 아직 유지되고 있으면
가장 빠른 진입로로 합류하고, 이미 넘어갔으면 리테이크와 같은 최소 노출 접근로의 집결 구역에서 기다린다. 해제되면 원래 자리로 돌아간다.
모든 변경은 계획에 사유와 함께 남는다: `"5 runners heard on B, no contact on A — P(hit B) 0.94, fake 0.06 — rotate 3"`.

| 근거 (5v5, 사전: φ 0.2, π 균등, τ 1 — 코드 계산값) | P(hit B) | P(fake) | P(none) | 대응 (가용 3명) |
|---|---|---|---|---|
| 아무것도 없음 | 0.00 | 0.01 | 0.99 | 유지 |
| B에 러너 1 | 0.00 | 0.10 | 0.90 | 유지 (러커로 읽음) |
| B에 러너 2, 접촉 없음 | 0.12 | 0.56 | 0.31 | 유지 (페이크로 읽음) |
| B에 러너 3, 접촉 없음 | 0.61 | 0.38 | 0.01 | 2명 |
| B에 러너 4, 접촉 없음 | 0.92 | 0.08 | 0.00 | 스택 3 |
| B에 러너 5, 접촉 없음 | 0.99 | 0.01 | 0.00 | 스택 3 |
| B에 러너 2 + 접촉 | 0.86 | 0.12 | 0.01 | 스택 3 |
| B에 러너 2, 상대가 페이크를 거의 안 함(φ 0.02) | 0.29 | 0.11 | 0.60 | 지원 1 |
| B에 러너 2, 상대가 페이크를 자주 함(φ 0.6) | 0.03 | 0.82 | 0.15 | 유지 |
| B에 러너 2, 페이크할 시계가 없음 | 0.33 | 0.00 | 0.67 | 지원 1 |

코드: `packages/team-engine/src/hit-belief.ts`, `policy.ts`(`gatherEvidence`, `readNoise`, `decideDefenseRotation`), `opponent-model.ts`.
우도의 숫자(p, q, v)와 P(none)의 가중치 1은 측정값이 아니라 위 표의 "뜻"을 옮긴 모델 가정이다.

### 3.9 IGL의 오프닝 콜 — 효용 + 소프트맥스 (플래그 `iglUtility`, 기본 꺼짐)

꺼져 있으면 기존 고정 가중 추첨(`igl.ts selectStrategy`, 에코·포스 공격은 항상 `default`)이 그대로 돈다(바이트 동일).
켜면 후보 전략마다 효용을 계산하고 소프트맥스로 뽑는다(`packages/team-engine/src/igl-utility.ts`).

```
U(s) = ln π(s)                                    감독 플레이북 사전값(팀의 습관)
     + ρ·[ W·(P(s) − P̄) − A·lean_own(s) − R·risk(s) ]   믿음 기반 기대 승리 · 자기 예측 가능성 · 위험
     + K_m·d·(f(s) − f̄)                            맵 숙련 × 전략 숙련
     + ln boost(s)                                  utility-intel 힌트(그 플래그가 켜졌을 때)
p(s) = softmax(U/T)
ρ = clamp(0.40·dm + 0.30·cq + 0.15·aw + 0.15·tac, 0, 1)      IGL의 읽기
T = T₀·(1.5 − ρ)
```

| 기호 | 출처 |
|---|---|
| IGL | 살아 있는 팀원 중 callQuality 최고(정보 계층의 콜러 규칙과 같음) |
| dm, cq, aw | 그 선수의 decisionMaking, callQuality, awareness(= mapAwareness) |
| tac | 감독 tactical(`teamInputs[슬롯].managerTactical`, 기본 0.6) |
| π(s) | 기본 습관 × 플레이북 가중치/5 (`teamInputs.playbook`, 0–10, 5 = 기본, 0 = 금지) |
| d | 맵 숙련 M − 0.612(리그 중앙값, §5.1) ∈ [−0.5, 0.5]. 기본 0 → 항 없음 |
| f(s) | 숙련도 = π(s) / max π |
| lean_own(s) | 이 팀이 같은 상황(공격/수비 × 풀바이/에코·포스)에서 최근 부른 콜의 디리클레 편향 (감쇠 0.85) |

약한 IGL(ρ→0)은 U ≈ ln π, T ≈ 1.5·T₀ → 플레이북 습관대로 섞는다. 날카로운 IGL은 근거로 움직이고, 반복을 피하고(lean_own),
더 결단 있게 고른다(T 낮음).

**기대 승리 P(s)** — 접촉 지점의 란체스터 제곱 법칙(§3.1과 같은 법칙):

```
P = e·Nₐ² / (e·Nₐ² + κ·N_d²),   κ = 1.3 (사이트 홀더 우위)
N_d(X) = 5·(s_X + r·(1 − s_X))                 사이트 X에서 만나는 수비 = 거기 선 수비 + 제시간에 오는 로테이터
e = g·(1 + 1.5·(1 − g)·closeness(s))           g = 내 장비(풀 1, 하프 0.7, 포스 0.6, 에코 0.3), 근접전은 싼 총을 평준화
```

| 전략 | 공격 N_d와 보정 |
|---|---|
| a/b/cExecute (에코·포스에선 스택 러시) | r = 0.4, closeness 1 |
| fakeXtoY | Y의 수비가 쇼에 끌려감: N_d = 5·(s_Y·(1 − δ) + 0.4·(1 − s_Y)), δ = 0.15·(0.5 + 상대 스택률)·(1 − 2·우리 페이크 편향)⁺, Nₐ = 4.7 |
| default(픽 플레이) | 느린 힛: r = 0.5, 정보로 가장 얇은 사이트를 고를 확률 = ρ, 그 전에 픽 0.8·(상대 전진 수비율)명 |
| midControl | default와 같되 사이트 선택 확률 ρ + 0.3, Nₐ = 4.8 |

수비: a_X = 상대가 X로 올 확률, 스택은 s_X = 0.7, 기본 홀드는 균등. P_def = Σ a_X · (1 − P_att(X)), 공격 장비는 풀바이로 가정.
aggroPush는 + 0.12·2·(상대 느린 공격률 − 0.5) (느린 공격에 전진 수비가 픽을 딴다, 러시에는 진다).

**믿음 s_X / a_X** — 경기 간 상대 리딩(`opponent-model.ts`의 defenseSite / attackSite 사후 평균, 3사이트 맵의 C는 균등)에
이번 라운드 증거를 로그오즈로 기울임: s_X ∝ P_X · e^(1.0·bias_X).

**위험 risk(s)** — 공격: 믿음대로의 배치(신뢰도 c)와 균등 배치(1 − c) 사이 P의 표준편차 + 포스 라운드면 0.5·(1 − P)·투입도(실행 1, 기본 0.5).
수비: 공격 사이트별 결과의 표준편차(스택은 맞히면 크게, 틀리면 크게 진다).

**상대 스타일(안티 전략) — 우리 선수가 본 것만** — 라운드마다 팀 관측(`view.observation.visibleEnemies`, 지금 보이는 적만;
믿음의 가설은 관측이 아니다)으로 기록: 적 id별 처음 본 지역·시각, 설치 전 사이트별로 본 적 수, 한 사이트에 두 명 이상이 처음 보인 시각.
다음 라운드에 그 진영을 다시 할 때 접는다(디리클레, 사전 의사카운트 1, 감쇠 0.85).

| 성향 | 관측 |
|---|---|
| 상대 공격 러시/느림 | 두 명 이상이 한 사이트에 보인 시각 ≤ 30 s → 러시, 그 후 → 느림(아무도 안 보이고 30 s 넘김 → 느림 0.5) |
| 상대 수비 스택/분산 | 설치 전 한 사이트에서 서로 다른 수비 3명 이상을 봤으면 스택 |
| 상대 수비 전진/수동 | 30 s 안에 사이트 밖에서 처음 본 수비가 2명 이상이면 전진 |

**에코·포스** — 공격 후보: default(픽 플레이) 2, 각 사이트 실행(스택 러시) 0.5. 수비 에코: defaultHold 2, 스택 0.4, aggroPush 0.4.
"세이브" 오프닝은 후보가 아니다 — 에코 자체가 크레딧 세이브이고, 총을 지키는 세이브는 라운드 중 §3.6이 결정한다.

튜닝(`MatchConfig.tuning`): `iglWinWeight` W = 6, `iglTemperature` T₀ = 1, `iglRiskWeight` R = 1, `iglPredictWeight` A = 1,
`iglMasteryWeight` K_m = 2. 나머지 상수(κ, r, δ, CLOSE_BONUS, 창 30 s 등)는 `igl-utility.ts`의 이름 붙은 상수 — 측정값이 아닌 모델 가정.

기록: `RoundRecord.decisions.plans[슬롯].choice` — 고른 콜, 상황, IGL id, ρ, T, 후보 전부(확률 순, 효용·항별 기여·P), 한 줄 이유,
믿음(사이트 비율·스타일 비율). 리뷰 화면의 "왜"가 읽을 자리다.

## 4. 라운드 폼 (match-runner)

```
폼 k = 1 + σ·z + 압박 보정
σ = 0.08 · (1 − consistency),   z ~ N(0,1), ±2로 제한
압박 보정 = (clutch − 0.6) · 0.05      (매치포인트·연장 라운드에서만)
```

그 라운드의 모든 기계적 능력치에 `k`를 곱한다. consistency 1.0은 항상 제 실력, 0.4는 ±9.6%까지 흔들린다.

## 5. 경기 전 옵션

`MatchConfig.tuning` / `MatchConfig.minThrowRates` (`packages/match-runner/src/match.ts`).

| 옵션 | 기본값 | 의미 |
|---|---|---|
| `crossfireMsPerBit` | 60 | 양각 기울기 b |
| `infoHalfLifeMs` | 2000 | 정보 반감기 |
| `damageCarryover` | 0.4 | 결투 피해 누적 비율 (§2.5) |
| `formSigmaMax` | 0.08 | 폼 표준편차 상한 |
| `throwRatePerSec` | 0.006 | 쓰로잉 기본 발생률 λ₀ |
| `throwProfileBeta` | 3 | 쓰로잉 성향 민감도 β |
| `postPlantHolderEdge` | 1 | 란체스터 κ (자리를 잡고 있는 쪽의 전투력 배수) |
| `retakeMinWinChance` | 0.15 | 수비가 리테이크를 계속할 최소 승산 (§3.1) |
| `attackSaveMinWinChance` | 0.09 | 설치 전 공격이 라운드를 계속할 최소 승산 (§3.6) |
| `movingStopScale` | 1 | 이동 사격자가 멈추는 데 걸리는 시간의 배율 (§2.7). `Infinity` = 끝까지 이동 사격 |
| `heroMinWinChance` | 0.08 | 영웅 플레이 최소 승산 |
| `saveMinWeaponValue` | 1900 | 공격이 라운드를 포기하고 지킬 최소 무기 가격(크레딧) |
| `guardCrosshairPost` | 0.55 | 설치 후 정지한 공격(가드)이 내는 피커스 어드밴티지 비율 F_post (§9.3). 1 = 끔 |
| `minThrowRates.teams[팀ID]` | 0 | 팀 최소 쓰로잉률(/초) |
| `minThrowRates.players[선수ID]` | 0 | 선수 최소 쓰로잉률(/초) |

```ts
runMatch({
  teamA, teamB, map: "Ascent", seed: 7,
  tuning: { crossfireMsPerBit: 80, retakeMinWinChance: 0.2, attackSaveMinWinChance: 0.15, movingStopScale: 1.2 },
  minThrowRates: { teams: { [teamB.id]: 0.01 }, players: { "4462": 0.02 } },
});
```

## 5.1 팀별 입력 — 맵 숙련도 · 스카우팅 · 게임 플랜 (시리즈 계층)

`MatchConfig.tuning`은 양 팀 공통이다. 시리즈 계층은 **같은 수식에 팀별·맵별 값**을 넣는다
(`MatchConfig.teamInputs[슬롯]`, `packages/match-runner/src/team-inputs.ts`). 결과에 직접 더하는 값은 없다.
상세·출처·측정값: `docs/SERIES_AND_VETO.md`.

### 맵 숙련도 M (0–1)

```
M = 0.5·H + 0.3·C + 0.2·F
H = min(1, E·2R)        E = n/(n+K_E),  R = 0.5 + n/(n+10)·(맵 승률 − 팀 전체 승률[→0.5로 수축])
C = 10개 쌍 평균  g_ij/(g_ij+3),   g_ij = min(g_i, g_j)      (g = 이 팀에서 이 맵을 뛴 경기 수)
F = max_조합  [5명↔5요원 최적 배정의 평균 커버리지] × [조합 수축 승률 ÷ 최고]
```

| 구성요소 | 데이터 | 데이터가 없을 때 | 불확실성(1σ) |
|---|---|---|---|
| H 전적 | 맵별 경기 수·승수(`map-history.json`, 2025 시즌 이후, 46팀) | 경기 수만(`mapPool`), 결과 항 R = 0.5 | `2E·sd(p̂)`; 승패 미상이면 sd = 0.15 |
| C 연속성 | 선수별 맵 출전 수(`map-history.json`) | `g_i = n × 출전 비율`로 배분 | 실측 0 / 배분이면 0.1 |
| F 조합 적합 | `map-comps.json`(풀의 9개 맵), 선수 역할, 요원 풀 | 역할 구성만(0.75/역할) | 0.05 / 역할만이면 0.15, 정보 없는 선수당 +0.02 |

### 숙련도 → 기존 수식의 값

`d = clamp(M − M₀, ±0.5)`, `M₀` = 리그 중앙값(현재 0.612). `d = 0`이면 전부 기본값.

| 수식 | 팀별 값 |
|---|---|
| 쓰로잉 해저드 (§3.3) | `λ₀' = λ₀ · e^(−2d)` |
| 라운드 폼 (§4) | `σ' = σ · clamp(1 − 1.2d, 0.5, 1.6)` |
| 정보 반감기 (§2.2) | `trading' = trading + 0.4d` |
| 양각 지연 (§2.1) | `gameSense' = gameSense + 0.4d` |
| 상대 모델 사전 의사카운트 α | `패턴 인식' = 인식 + 0.6d` |

### 스카우팅 사전 근거와 게임 플랜 → 상대 모델

```
스카우팅:  seed_k = [6·N/(N+12)] · 비율_k          N = 가중 근거 라운드 (최근성 0.85/경기, 다른 맵 0.35, 리포트 흡수율)
           관측마다 0.85씩 바램 → 경기 중 근거가 뒤집을 수 있음
게임 플랜: 강도 s의 사이트 성향 = 바래지 않는 의사관측 s개 → 오프닝 콜 가중치 × (1 + 3·lean),  lean = (s/(s+2))²
```

| 경기 전 옵션 (`SeriesTeamConfig`) | 기본값 | 의미 |
|---|---|---|
| `staff.analyst` | 0.5 | 분석관 수준: 검토 경기 수 `ceil(a·min(가용, 8))`, 상대 맵 숙련도 추정의 정확도 |
| `scouting` | true | 상대 사전 분석 여부 |
| `gamePlan.attack / defense` | 없음 | 사이트 성향 `{ site, strength }` |
| `lineup` | 로스터 앞 5명 | 숙련도 계산용 오늘의 5인 |
| `mapRecords` | game-data | 팀의 맵별 전적(커리어 누적 전적 주입) |

## 5.2 경기 중 감독 계층 — 선수 상태와 지시 (managed session만)

`createManagedSession`에서만 작동한다(`runMatch`·밸런스 판정에는 없음). 상세: `docs/MATCH_MANAGEMENT.md`.

```
상태  c_i ← 0.75·c_i + Δ_i;  패배 Δ = −(1 − k_i)(0.22 + 0.08·[킬 없이 사망]),  승리 Δ = 0.12 + 0.06·[2킬+]
      k_i = (clutch + consistency)/2,  틸트 T = mean max(0, −c),  자신감 K = mean max(0, c)
효과  폼 σ' = σ(1 + 0.8T) · 쓰로잉 λ₀' = λ₀·exp(2T − K) · trading −0.15T + 0.05K · gameSense −0.10T
리스크 지시  리테이크/세이브/영웅 기준 ×0.6(과감) / ×1.5(안전), 쓰로잉 ×1.3 / ×0.75
타임아웃     c_i += (0.25 + 0.35·motivating)(0.6 + 0.4·k_i)·τ_i,  상대 양수 상태 ×0.75
팀 토크      Δ_i = (0.5 + motivating)·f(토크, 상황, 침착함·승부욕·틸트)
```

| 능력치 | 높을 때 | 낮을 때 |
|---|---|---|
| clutch + consistency (침착함) | 진 라운드에 덜 흔들림, 타임아웃이 더 잘 듣고 다그치기에도 버팀 | 연패에 빨리 틸트, 다그치면 무너짐 |
| entryAggression (승부욕) | 다그치기에 불붙음 | 다그치기가 역효과 |
| 감독 motivating | 타임아웃·토크 효과 큼 | 효과 작음, AI는 늘 격려만 |
| 감독 tactical | AI가 연패를 한 라운드 먼저 끊고 리딩으로 스택·템포 조정 | 4연패에서야 타임아웃, 지시 조정 없음 |

## 5.3 맵별 요원 조합 선택 "CC" (`MatchConfig.compSelection`, match-runner `comp-select.ts`)

경기 전, `comps`(감독 지정)가 없는 팀은 맵마다 다섯 요원을 고른다. 후보는 ① 그 맵의 **검증된 조합**
(game-data `map-comps.json` `topComps`, 국제전 팀-맵) ② 맵의 상위 역할 템플릿 2개(`roleTemplates`)로
**선수 풀에서 만든 조합**(좌석별로 그 역할 요원 중 `숙련 + w_meta·픽률` 최대, 중복 없음). 맵 데이터가 없으면
(Icebox·Breeze 등) 리그 평균 픽률 + 표준 1/1/2/1 템플릿.

```
U(c) = w_fit·fit(c) + w_meta·meta(c) + w_proven·proven(c) + w_wr·(wr̃(c) − 0.5)
  fit(c)    = 다섯 좌석 ↔ 다섯 요원 최적 배정(120가지)의 평균 숙련
              숙련 = player-humanity deriveAgentMastery (풀 포함 0.9·exp, 풀 밖 0.5·exp, 역할 일치 ±0.1, 넓은 풀 −0.06)
  meta(c)   = 요원 맵 픽률 평균
  proven(c) = ln(1 + maps(c)) / ln(1 + 맵 최다 조합 maps)        (선수 풀 조합 = 0)
  wr̃(c)     = (wins + κ/2)/(maps + κ), κ = 20                   (선수 풀 조합 = 0.5)
U'(c) = U(c) + σ·ε(team, map, c)   ε ~ Gumbel(0,1), (팀, 맵, 조합)마다 해시로 고정 — 팀의 습관·정체성 (recal2, σ = compTasteSpread 0.12)
P(c) = softmax(U' / T),   T = T₀ · (1.4 − decisionMaking̅)   — 판단력 높은 팀은 최선 조합에 집중, 낮으면 습관대로 흩어진다
추첨 = mulberry32(deriveSeed(seed, "comp-A"|"comp-B")) 한 번 → 시드마다 결정적
좌석 배정: 고른 조합을 최적 배정 순서로 → 좌석 i(엔진 슬롯 i+1)의 선수가 agents[i]
```

| 옵션 (`MatchTuning`) | 기본값 | 효과 |
|---|---|---|
| `compFitWeight` | 1 | 선수 숙련 적합 비중 |
| `compMetaWeight` | 0.3 | 맵 메타(픽률) 비중, 선수 풀 조합의 요원 선택에도 쓰임 |
| `compProvenWeight` | 0.15 | 실제로 쓰인 조합 선호 |
| `compWinRateWeight` | 0.5 | 조합 승률(수축) 비중 |
| `compTemperature` (T₀) | 0.05 | 0 = 항상 최고 효용 조합 |
| `compTasteSpread` (σ) | 0.12 | 팀 고유 취향의 크기. 최다 조합 점유율이 국제전 팀-맵 분포에 가깝게(Ascent 0.24 vs 실제 0.28; σ 0이면 46팀 전부 같은 다섯). 0 = 끔 |

조합이 바뀌면 스킬 OFF에서도 결과가 움직인다: 요원별 **유틸 킷 가격**(`utilityKitCost`)과 **궁 비용**이
경제(구매·궁 보유 판단)에 들어간다. 스킬 ON이면 카탈로그는 두 팀 요원의 합집합, 휴머니티는 실제 배정 요원을 읽는다.
감독 지정 `comps[slot]`이 항상 우선(시리즈: `SeriesTeamConfig.comps[맵]`). 결과는 `MatchResult.comps` /
세션 상태 `comps`에 기록된다.

## 6. 검증 (2026-11-19 밸런스 복구, 160경기 · 3,388라운드 · 시드 1–160)

## 6. 검증 (2026-11-19 발소리·소음 읽기, 160경기 · 3,454라운드 · 시드 1–160)

| 지표 | 시뮬 | 실측 | 판정 |
|---|---|---|---|
| 전멸 | 0.696 | 0.714 | ✅ |
| 스파이크 폭발 | 0.093 | 0.082 | ✅ |
| 해체 | 0.182 | 0.160 | ✅ |
| 시간 초과 | 0.029 | 0.043 | ✅ |
| 공격 승률 | 0.499 | 0.509 | ✅ |
| 공격 오프닝 듀얼 | 0.461 | 0.437 | ✅ |
| 풀바이 vs 풀바이 | 0.492 | 0.500 | ✅ |
| 피스톨 vs 피스톨 | 0.388 | 0.500 | ❌ |

기존 8개 지표 기준 7/8(이번 배치에는 에코 vs 풀바이 0.000 / 실측 0.040이 판정에 추가되어 리포트 표기는 8/9).
설치 시점 인원별 공격 승률은 공격 인원에 대해 단조 증가: A(수비 3) 1v3 0.00 · 2v3 0.35 · 3v3 0.56 · 4v3 0.83 · 5v3 0.92,
B(수비 2) 1v2 0.05 · 2v2 0.46 · 3v2 0.74 · 4v2 0.90 · 5v2 1.00. 페이크·로테이션 표와 경과는
`docs/CONTINUOUS_TACTICAL_INTELLIGENCE.md` §9.5.

## 6. 검증 (2026-11-20 실제 이동 엔진 + 이동 사격·세이브 보정, 160경기 × 3개 시드 구간)

내비게이션 엔진(선수가 실제 바닥 위를 걷는다, `docs/research/NAVIGATION_ENGINE.md`)으로 바뀐 뒤 §2.7과 §3.6을
보정한 결과다. 보정은 시드 1–160에서 했고, 본 적 없는 두 구간에서 다시 확인했다.

| 지표 | 실측 | 허용 | 시드 1–160 (보정) | 시드 161–320 | 시드 321–480 |
|---|---|---|---|---|---|
| 전멸 | 0.714 | ±0.04 | 0.704 ✅ | 0.725 ✅ | 0.717 ✅ |
| 스파이크 폭발 | 0.082 | ±0.04 | 0.106 ✅ | 0.098 ✅ | 0.099 ✅ |
| 해체 | 0.160 | ±0.04 | 0.148 ✅ | 0.141 ✅ | 0.144 ✅ |
| 시간 초과 | 0.043 | ±0.04 | 0.042 ✅ | 0.037 ✅ | 0.040 ✅ |
| 공격 승률 | 0.509 | ±0.04 | 0.521 ✅ | 0.535 ✅ | 0.519 ✅ |
| 공격 오프닝 듀얼 | 0.437 | ±0.04 | 0.462 ✅ | 0.472 ✅ | 0.459 ✅ |
| 피스톨 vs 피스톨 | 0.500 | ±0.05 | 0.528 ✅ | 0.512 ✅ | 0.494 ✅ |
| 풀바이 vs 풀바이 | 0.500 | ±0.05 | 0.495 ✅ | 0.508 ✅ | 0.484 ✅ |
| **판정** | | | **8 / 8** | **8 / 8** | **8 / 8** |

보정 전(같은 엔진, 정지 시간 없음 · 공격 세이브 문턱 0.15)은 6/8이었다: 해체 0.104, 시간 초과 0.092.
보정 과정에서 본 값들(달리기 정지 시간 / 공격 세이브 문턱 → 공격 승률 · 해체 · 시간 초과):

| 정지 시간 | 세이브 문턱 | 경기 수 | 공격 승률 | 해체 | 시간 초과 | 판정 |
|---|---|---|---|---|---|---|
| 없음(∞) | 0.15 | 160 | 0.480 | 0.104 | 0.092 | 6 / 8 |
| 500ms | 0.15 | 40 | 0.570 | 0.178 | 0.053 | 공격 승률 초과 |
| 650ms | 0.15 | 80 | 0.545 | 0.149 | 0.072 | — |
| 750ms | 0.15 | 160 | 0.518 | 0.136 | 0.074 | 8 / 8 |
| **700ms** | **0.09** | **160** | **0.521** | **0.148** | **0.042** | **8 / 8 (채택)** |
| 750ms | 0.09 | 160 | 0.524 | 0.144 | 0.044 | 9 / 9 (피스톨 0.544로 경계) |
| 800ms | 0.09 | 160 | 0.509 | 0.134 | 0.048 | 7 / 8 (피스톨 0.553) |
| 650ms | 0.15, 리테이크 0.10 | 80 | 0.548 | 0.147 | 0.071 | 폭발 0.044로 실측에서 멀어짐 — 리테이크 문턱은 그대로 둠 |

700ms를 고른 이유: 통과하는 값들 가운데 여덟 지표의 실측과의 차이 합이 가장 작고(0.117), 피스톨 라운드가
허용 범위 가장자리에서 가장 멀다.

## 6. 검증 (2026-11-23 실제 로스터 · 위치 기반 시야/스모크/설치 · 소모전 0.4, 160경기 × 3개 시드 구간)

**이전의 모든 §6 검증은 양쪽이 리그 평균(0.6) 선수인 미러 경기였다**(`HANDOFF.md` §3). 이 절부터 기준은 실제 로스터다.

| 지표 | 실측 | 허용 | 시드 1–160 (보정) | 시드 161–320 | 시드 321–480 | 이전 엔진 1–160 |
|---|---|---|---|---|---|---|
| 전멸 | 0.714 | ±0.04 | 0.686 ✅ | 0.685 ✅ | 0.684 ✅ | 0.728 ✅ |
| 스파이크 폭발 | 0.082 | ±0.04 | 0.082 ✅ | 0.081 ✅ | 0.084 ✅ | 0.085 ✅ |
| 해체 | 0.160 | ±0.04 | 0.185 ✅ | 0.186 ✅ | 0.179 ✅ | 0.136 ✅ |
| 시간 초과 | 0.043 | ±0.04 | 0.047 ✅ | 0.048 ✅ | 0.053 ✅ | 0.051 ✅ |
| 공격 승률 | 0.509 | ±0.04 | 0.501 ✅ | 0.485 ✅ | 0.507 ✅ | 0.455 ❌ |
| 공격 오프닝 듀얼 | 0.437 | ±0.04 | 0.448 ✅ | 0.433 ✅ | 0.467 ✅ | 0.422 ✅ |
| 피스톨 vs 피스톨 | 0.500 | ±0.05 | 0.463 ✅ | 0.394 ❌ | 0.484 ✅ | 0.444 ❌ |
| 풀바이 vs 풀바이 | 0.500 | ±0.05 | 0.491 ✅ | 0.473 ✅ | 0.475 ✅ | 0.457 ✅ |
| **판정** | | | **8 / 8** | **7 / 8** | **8 / 8** | 6 / 8 |

스킬 ON(시드 1–160): 3/8, 공격 0.281 — 원인과 판단은 `ENGINE_TRUTH.md` §5.

## 7. 알려진 한계 / 다음 작업

- **2026-11-23 갱신**: 아래 항목 중 "연막은 벽이 아니다"는 위치 기반 스모크(§2.8)로 해결, 스킬 ON은 이제 공격 0.281(실제 로스터),
  피스톨은 실제 로스터에서 0.394–0.484로 다시 경계. 남은 틈 전체는 `ENGINE_TRUTH.md` §6.

- **피스톨 라운드** — 2026-11-19까지 공격 승률 0.397로 실패하던 지표다(이동 중인 클래식이 정지한 클래식에게
  끝까지 이동 사격으로 싸웠다). 정지 시간(§2.7)이 들어간 뒤 0.494–0.528로 통과한다. 다만 정지 시간을 800ms
  이상으로 늘리면 0.553으로 범위를 벗어나므로, `movingStopScale`을 바꿀 때 가장 먼저 볼 지표다.
- **`stopMs`와 `attackSaveMinWinChance`는 Ascent에서 보정한 값**이다. 다른 맵이 플레이 가능해지면 다시 확인해야 한다.
- 수비의 `aggroPush` 오프닝은 아직 고정 가중치(1:2)이고 선수들이 무작위로 흩어진다.
- **스킬 on 모드는 여전히 수비 우세**(공격 23%, 판정 4/10).
- **스킬로 진입 저지**(몰리·슬로우·연막으로 실행을 끊어 시간을 버는 것)가 기본 모드에 없다.
  이게 들어가야 소모전을 켜고도 수비가 사이트를 지킬 수 있다.
- **연막은 벽이 아니다** — 통과할 수 있어야 하고, 플래시류 없이 뚫으면 도박(정보 없는 진입과 같은
  불리함)이어야 한다. 현재는 시야 차단만 모델링되어 있다.
- 20경기 표본에서는 피스톨 라운드가 40개뿐이라 피스톨 지표가 흔들린다(0.425). 판정은 160경기 기준.

## 8. 스킬 메커닉 (ability mechanics — `MatchConfig.abilityMechanics`, 기본 OFF)

입력 속성(선수별, `match-runner/teams.ts rosterUtility`): `agentMastery`(배정 요원 숙련 — player-humanity 사전값), `utilityUsage`(없으면 `impact`), `communication`(없으면 `trading`), `awareness`(`mapAwareness`, 없으면 `impact`). 미평가 0.6. 추정 속성(attr-fill, 아래 절)은 `PV_ENGINE_ESTIMATES=1`일 때만 읽힘 — 기본은 대체값. 공식: `packages/ability-engine/src/mechanics.ts`, 런타임: `packages/round-simulator/src/ability-mechanics.ts`. 튜너블은 모두 `MatchConfig.tuning.abilityMechanics`(= `AbilityMechanicsTuning`, 기본값 괄호).

| 이름 | 공식 | 속성 → 결과 | 튜너블 |
|---|---|---|---|
| `utilitySkill` | s = w·agentMastery + (1−w)·utilityUsage | 이 요원으로 유틸을 얼마나 잘 쓰나 | `masteryWeight` (0.5) |
| `lineupKnownProbability` (Rasch 1PL) | P = 1 / (1 + exp(−(s − b)/τ)) | 라이브러리 라인업을 아는가 (해시 추첨) | `lineupDifficulty` {easy .30, medium .45, hard .60}, `lineupRaschScale` τ (0.08) |
| `throwDispersionUnits` (Fitts 형태) | 알면 σ = σK(1−s); 즉흥 σ = (σ0 + σ1·d/1000)(1.5−s); 맵 지정형 × k | 착지 오차 σ (2-D 정규, 오차 거리는 Rayleigh, 평균 σ√(π/2)) | `knownSigmaUnits` σK (60), `improvSigmaBaseUnits` σ0 (90), `improvSigmaPerKUnits` σ1 (50), `mapPlacedSigmaScale` k (0.35) |
| 라인업 선택 `pickLineup` | 같은 스킬·사이드·목표 존(또는 covers); 순위: 목적 → 정확한 존 → 서는 존 안 → 거리; 서는 곳까지 ≤ reach 이면 사용; post-plant-deny 는 설치 후·스파이크 ≤ match 일 때만 | 강한 선수 = 알려진 라인업으로 정확, 약한 선수 = 즉흥 + 큰 오차 | `lineupStandReachUnits` (900), `lineupSpikeMatchUnits` (350) |
| `deviceDestroyChance` (상수 위험률) | λ = rate·(0.5+gameSense)/1.1 /s × 강도, P = 1 − e^(−λΔt); 강도 = min(1.5, √(20/hp)) | 시야가 있는 적이 장치를 쏴서 부숨(리콘 다트·드론·개·칼) | `destroyRatePerSec` (0.5), `destroyRangeUnits` (3000) |
| 정보 전달 (개인 → 팀) | 공개자: 즉시. 팀: t = callReactionMs + speechMs("sighting") (decision-engine 정보 레이어, `communication`). 외곽선(리콘·하운트) 은 min(콜, `outlineNoticeMs`·(1.6 − 최고 아군 awareness)) | 소통이 좋을수록 장치 정보가 팀에 빨리 감 | `outlineNoticeMs` (900) |
| 잘못된 콜 | P(wrong) = `callErrorChance(prof).wrong` → 인접 존으로 전달 (외곽선은 오류 없음) | 소통이 나쁘면 위치가 틀림 | (정보 레이어 튜닝) |
| 클리어 콜 | 아무도 안 잡힌 펄스 → "clear" (speechMs("clear") 후), 그 존의 오래된 팀 정보 삭제 | 다트 시야 밖에 숨은 적이 있으면 **거짓 정보** | — |
| 부분 정보 (KAY/O 칼) | 반경 안 적 전원 억제(벽 무시), 팀에는 "칼 위치에 있음" (`feedback` 채널, 신뢰도 0.5) | 누가 있는지는 알지만 정확한 위치는 모름 | — |
| 신뢰도 | outline 1.0 · deviceSight 0.85 · feedback 0.5, 기억 15 s | 의사결정 `infoWeight`가 개인/팀 중 최신 사용 | — |

장치 모델 (`packages/game-data/data/ability-mechanics.json`, 출처 `datasets/community/ability-constants.json`):
- **pulse**: Sova Recon(무장 500 ms, 2 펄스 × 1600 ms, 공개 750 ms, 30 m, 다트 시야 필요, HP 20), Fade Haunt(3 × 500 ms, 무장 1500 ms), KAY/O 칼(1 펄스, 15 m, 시야 무관, 억제 8 s).
- **scout**: Sova Owl Drone(조종, 7 s, 시야 30 m, 태그 → +1.6 s·+2.8 s 핑), Skye Trailblazer(조종, 접촉 시 기절), Fade Prowler(자동, 접촉 시 근시 — 엔진에선 실명으로 근사), Gekko Wingman(자동, 접촉 기절). 로드맵 경로로 이동, 이동 경로를 이벤트에 기록.
- **hitFeedback**: Skye Guiding Light — 플래시가 적을 맞히면 시전자에게 "맞았다" 피드백, 팀에는 "플래시 터진 곳에 적" (`feedback` 채널, 정확한 위치 아님).
- **line**: Breach Fault Line(길이 56 m × 폭 8 m, 지연 1 s, 기절 2.5 s, 벽 관통).
- **wallLine**: Viper Toxic Screen·Harbor High Tide — 시전자→착지 방향 선분, 1.6r 간격 구 체인으로 시야 차단(`wallOccluderCenters`, r = 150).
- 맵 지정형(Omen·Brimstone·Astra·Harbor Cove·Clove 연막)은 오차 × 0.35.

결정성: 모든 추첨은 `deriveSeed(seed, "mech:…")` 해시, RNG 스트림 불변. OFF면 런타임이 생성되지 않아 결과 바이트 동일.

### 8.2 v2 — 섬광·기절·충전·스모크 가장자리 (2026-12-07, `claude/pv7-abilities2`, 인수인계 `docs/handoff/abilities2.md`)

`abilityMechanics` ON일 때만. 부품별 끄기: `tuning.abilityMechanics.disabled` ∋ `"flash" | "concuss" | "charges" | "smokeEdge"`.

| 이름 | 공식 | 속성 → 결과 | 튜너블 (기본) |
|---|---|---|---|
| **FT** 섬광 고개 돌리기 | P = 1 − exp(−W / (RT·(1.6 − gameSense))), RT = lerp(260, 140, reaction) ms, W = 스킬 예고(`flash.telegraphMs`) | 반응·게임 센스 → 섬광을 피함 | `flashTelegraphMs` (400, 표에 없을 때) |
| **FB** 체감 실명 | 돌림 min(명목, 250); 못 돌림 명목 + 1000·0.5. 실명이 끝나면 놀람 지연(`SURPRISE_DELAY_MS`·(1 − 정보)) 후 사격 — 결투 내내 명중 ×0.15 규칙은 v2에서 안 씀 | 섬광 결투가 확정 패배가 아님 | `flashTurnedBlindMs` (250), `flashFadeMs` (1000), `flashFadeBlindShare` (0.5) |
| **FR** 돌린 뒤 재조준 | 팝부터 DS = `displaceResetMs`·(1.4 − 0.8·positioning) 창, 결투 반응에 남은 창 시간 추가 | 포지셔닝 → 각을 빨리 되찾음 | `displaceResetMs` (300, 시드 1–40 맞춤) |
| **CZ** 기절 | 시야 유지; 반응 + `concussReactionMs`·min(1, 남은/1000)·(1.3 − 0.5·clutch); 이동 × `concussSpeedScale` | 침착 → 덜 손해 | `concussReactionMs` (400), `concussSpeedScale` (0.5) |
| **CB** 충전·구매 | 무료(시그니처 1, 가격 0 전부) + `PlayerBuy.utility`로 1개씩: 모든 스킬 1개(섬광 → 연막 → 화염/감속 → 정찰 → 기타, 같으면 싼 것) → 2번째 충전 | 경제 → 유틸 양 | — (`ability-mechanics.json buy`) |
| **SW** 스모크 가장자리 감시 | 감시 = 정지·비실명 + 나오는 사람이 반각 `smokeWatchConeDeg`·(0.5 + crosshairPlacement) 안 (v1: 시야 ±51.5°) | 크로스헤어 → 지키는 가장자리 폭 | `smokeWatchConeDeg` (12) |

## Estimated attributes (FM rule: no holes) — 2026-12-03

The dataset measures ten attributes; twelve more were `null` for every player and clutch was a flat 0.6. Like
Football Manager's researchers, we now **estimate every attribute** and let scouting knowledge, not a shared
placeholder, carry the uncertainty (`packages/game-data/src/estimates.ts`, applied at load to real players and in
`career/generate.ts` to generated ones; `PV_ATTR_ESTIMATES=0` loads the raw dataset).

    raw_k   = Σ_j w_kj · z_j + r_k(role)          z_j = (measured_j − 0.6) / 0.144
    est_k   = √ρ · std(raw_k) + √(1−ρ) · n_k(p)   ρ = 0.5, n ~ N(0,1) hashed per (player, attribute)
    value_k = clamp(0.6 + 0.10 · est_k, 0.15, 0.97),  uncertainty ≈ 0.14, flagged `estimated`

| attribute | from (weights, z) | role prior (z) |
|---|---|---|
| movement | entryAggression .3, aim .3, reaction .2 | duelist +.3 |
| weaponControl | tracking .4, aim .3, firstBulletAccuracy .2 | — |
| positioning | consistency .3, impact .3, entryAggression −.2 | sentinel +.2 |
| utilityUsage | impact .25, trading .15 | initiator/controller +.35, duelist −.3 |
| mapAwareness | impact .4, trading .3 | — |
| rotations | trading .35, impact .25 | sentinel/controller +.3, duelist −.2 |
| communication | trading .45, consistency .2 | initiator/controller +.2 |
| teamworkDiscipline | consistency .4, trading .3 | duelist −.2 |
| lurking | entryAggression −.35, impact .2 | sentinel +.4, controller +.2, duelist −.4 |
| anchoring | consistency .3, entryAggression −.3 | sentinel +.5, duelist −.4 |
| agentMastery | impact .3, log(maps/60) .4 | — |
| clutch (was flat) | impact .35, consistency .25, aim .15 | — |

weaponPreference is a choice, not a rating, and stays null. Engine reads now on real values:
gameSense = mean(impact, mapAwareness); discipline = teamworkDiscipline; awareness = mapAwareness;
communication = communication; clutch everywhere it was read (decisionMaking, callQuality, composure, pressure form,
clutch reaction). Still to wire (ENG-3 part 2): positioning → cover term, lurking → lurker choice/timing,
anchoring → hold persistence, utilityUsage → utility timing/effect, agentMastery → ability efficiency.

**Engine flag (2026-12-04).** The match engine reads estimated values only with `PV_ENGINE_ESTIMATES=1`
(`setEngineEstimates(true)`); default OFF, where each estimated slot's `raw` (null / old flat 0.6) is read and sims are
byte-identical to the raw dataset. The UI and career always show the full estimated set. Gate, 160 matches:

| seeds | engine estimates OFF | ON |
|---|---|---|
| 1–160 | 14/15 (semi-vs-eco 0.981; defuse 0.196) | 14/15 (defuse 0.208) |
| 161–320 | 13/15 (eco-vs-full 0.098, semi-vs-eco 0.990) | 13/15 (defuse 0.200, semi-vs-eco 0.980) |

ON trades the semi-vs-eco/eco-vs-full failures for a defuse-share failure (+0.012), so it stays off until
the defuse-share recalibration.

## Attribute hooks (ENG-3 part 2, ENG-7) — 2026-12-03

One named engine term per attribute that used to be read nowhere. Flag: `MatchConfig.tuning.attrHooks`
(`true` = defaults, an object overrides coefficients; round-simulator `SimConfig.attrHooks`). **Default off; off is
byte-identical** (3-match bundle compared with `cmp` against claude/pv7-attr-fill). Every term is **centred on the
league-average 0.6**: a 0.6 player plays exactly as before, so the validated means hold and only the spread between
players moves. Code: `packages/round-simulator/src/attr-hooks.ts` (formulas + `DEFAULT_ATTR_HOOKS`),
combat-engine `CombatCalibration.attr` (duel terms), team-engine `assignRoles` / `throwChance` (lurker, anchor).

| attribute | term (r = rating, Δ = r − 0.6) | default coefficient | high (0.8) vs low (0.4) |
|---|---|---|---|
| positioning | **cover**: a stationary holder's `behindCover = 0.5·Δ` → incoming hit chance × (1 − 0.5Δ) (`skills.ts` cover term, was dead: hardcoded 0) | `coverPerPoint 0.5` | 0.8: −10% hits taken on its post · 0.4: +10% (an open, bad spot) |
| positioning | **off-angle**: holder vs peeker, `d = 250 ms·Δ`; d > 0 delays the peeker (it clears the common spot first), d < 0 delays the holder (its common angle was pre-aimed). Exactly one side pays | `offAngleMsPerPoint 250` | 0.8: peeker +50 ms · 0.4: holder +50 ms |
| lurking | **lurker designation**: lowest of `aggression − 1.5·Δ` (was: lowest aggression) | `lurkSelectWeight 1.5` (PolicyTuning) | a born lurker is chosen over a merely passive player |
| lurking | **pinch approach**: the lurker walks its last `1500·(1 + 2Δ)` uu quietly (LURK_QUIET_UNITS) — arrives later and unheard | `lurkQuietPerPoint 2` | 0.8: 2100 uu walked · 0.4: 900 uu |
| anchoring | **hold persistence**: throw hazard `z −= 1·Δ` (λ = λ₀·e^{3z}) | `anchorHoldWeight 1` (PolicyTuning) | 0.8: throw rate ×0.55 · 0.4: ×1.82 |
| utilityUsage | **effect radius** of a thrown/placed ability × `(1 + 0.5Δ)` (smoke / molly / flash reach) | `utilityRadiusPerPoint 0.5` | 0.8: +10% radius · 0.4: −10% |
| agentMastery | **cast windup** (weapon-down time) × `(1 − 0.75Δ)` | `masteryWindupPerPoint 0.75` | 0.8: −15% windup · 0.4: +15% |
| weaponControl | **spray decay**: after 3 free bullets (auto fire, ≥ 6 rounds/s) hit chance × `1 + 0.6Δ·min(1, (n−3)/5)`; a reload resets n | `combat.spray` | 0.8: +12% on a long spray · 0.4: −12% |
| crosshairPlacement (+angle) | **leg share** of a non-head hit `clamp(0.15 + 0.25·(0.6 − cp) + 0.002·|pitch°|, 0.02, 0.4)` (was a flat 0.15; ENG-7) | `combat.legs` | cp 0.8: 0.10 · cp 0.4: 0.20 |
| movement | **counter-strafe**: stop = `stopMs·0.92 + brake·1.5·(0.6 − m)`, brake = v / 34 m/s² (open-aim: run 5.4 m/s → 159 ms, walk 2.97 → 87 ms) — replaces `× lerp(1.4, 0.6, m)` | `combat.counterStrafe` | 0.8: −48 ms from a run · 0.4: +48 ms (legacy lerp was ±112 ms on 700 ms) |

Plumbing: match-runner `rosterTraits` / `rosterProfiles` fill `positioning, lurking, utilityUsage, agentMastery` /
`lurking, anchoring` only when the flag is on (`teams.ts`); `match.ts` passes `tuning.attrHooks` to the simulator.
utilityUsage and agentMastery act only with `enableAbilities` (off in the gate), so the gate cannot see them.
Abilities-on player humanity (origin/main `playerHumanity`, agent-pool mastery → cast errors) is separate and
complementary: it reads agent-pool membership, this term reads the agentMastery rating.

### ENG-7 constant ledger (this pass)

| item | before | now |
|---|---|---|
| leg 15% | `rng() < 0.15`, no attribute | `legChance` (crosshairPlacement, vertical angle) under the flag; 0.15 exactly when off — `LEG_SHARE` |
| `armor.shieldAbsorb 0.66` | defined, never read; `applyDamage` absorbs 1:1 (VALORANT shields absorb fully — Operator body 150 kills 100 + 50) | **deleted** (dead) |
| `behindCover` | hardcoded 0 → `skills.ts` cover term dead | positioning term; range widened to [−0.5, 1] (negative = bad spot) |
| `ASCENT_OPENING_DUEL_CALIBRATION` | exported, used by no engine path, comment "peeker 210" | **deleted** (+ its test) |
| `SimConfig.peekerAdvantageMs` comment | "210 is a calibrated aggregate" | 180 (the default) — still a proxy |
| `MatchTuning.damageCarryover` comment | "Default 0" | "Default 0.4" |
| spray / recoil | none | weaponControl term (flagged) |

## 9. 재보정 (2026-12-07, `claude/pv7-recalibrate`) — 기준선이 걸리던 세 지표의 원인

인수인계·게이트 전체: `docs/handoff/recalibrate.md`.

### 9.1 판정 정의 — `economy_matchup`은 팀 관점

VCT 기준값(data-collector `priors.economy_matchup`)은 라운드마다 두 팀이 한 줄씩 들어가는 **팀 관점**(진영 무관)이다.
하네스는 공격 관점만 셌다(공격 티어 vs 수비 티어 → 공격 승). 이제 대각선이 아닌 칸은 두 팀의 줄을 모두 센다.
대각선은 팀 관점이면 항상 0.5라 공격 관점 그대로 둔다. 공격 관점 값은 `economy_matchup_attacker`(보고 전용)로 남는다.

vct.duckdb(국제, Ascent) 진영별 실제 값 — 시뮬 공격 관점과 비교할 참고치:

| 공격 티어 / 수비 티어 | 공격 승 (실제) | 95% CI |
|---|---|---|
| semi / eco | 0.933 (n 134) | [0.877, 0.964] |
| eco / semi | 0.078 (n 129) | [0.043, 0.137] |
| eco / full | 0.000 (n 10) | [0.000, 0.278] |
| full / eco | 0.933 (n 15) | [0.702, 0.988] |
| full / full | 0.521 (n 1065) | [0.491, 0.551] |

### 9.2 에코의 남길 돈 — 3,900 규칙 (match-runner `economy.ts nextBuyReserve`)

```
남길 돈(선수별) = max(0, 가격(라이플) + 가격(중방패) − 들고 있는 라이플 가격 − 다음 패배 보너스)
              = 3,900 − 2,400 = 1,500   (한 번 진 뒤)
에코 지출(선수별) ≤ 크레딧 − 남길 돈,  팀 로드아웃 < 5,000
```

전에는 2,900 + 1,000 대신 VCT 풀바이 선(20,000 ÷ 5 = 4,000)을 남겼다. 피스톨에 800을 다 쓰고 1,900을 받은 선수는
300만 쓸 수 있어 경방패(400)도 못 샀다.

| 피스톨 진 팀의 2라운드 | 로드아웃 중앙값 | 은행 중앙값 | 에코 수비 승 |
|---|---|---|---|
| VCT Ascent | 2,500 | 8,400 | 0.069 |
| 시뮬 4,000 (전) | 1,150 | 8,950 | 0.000 (n 125) |
| 시뮬 3,900 (지금) | 2,350 | — | 0.008 (n 119) |

### 9.3 홀더의 크로스헤어 — 아는 선 위의 피커스 어드밴티지 (round-simulator, 시선 모델 OFF 경로)

시선 모델(gaze)은 정지한 홀더의 조준이 피커의 선 위에 있으면 피커스 어드밴티지(180 ms)를 대부분 지운다(바닥값
설치 전 0.8, 설치 후 0.55). 기본 경로(gaze OFF)는 이 항이 없어 **아는 선을 지키는 홀더도 180 ms 전부**를 냈다.
그 결과 설치 후 교전의 66%에서 리테이커가 먼저 보고(가드는 스파이크 쪽 진입로 하나를 본다), 리테이크가 실제보다
강했다(설치 후 공격 승 0.693 vs 실제 0.738, 해체 0.196 vs 0.160).

```
낸다 = peekerAdvantageMs · share,   share = clamp(F_post − κ·(crosshairPlacement − 0.6), 0.2, 1),   κ = 1
F_post = guardCrosshairPost — 설치 후, 정지한 공격(가드): 모든 리테이크는 스파이크로 온다
F ≥ 1 = 끔 (설치 전, 수비 쪽 홀더는 이 항 없음 — 180 ms 그대로)
```

| crosshairPlacement | 설치 후 가드가 내는 지연 (F_post 0.55) |
|---|---|
| 0.8 | 63 ms |
| 0.6 (리그 평균) | 99 ms |
| 0.4 | 135 ms |

시도하고 버린 것 ① 설치 전 수비 홀더에도 같은 항(F_pre 0.8, 시선 모델의 설치 전 바닥값): 오프닝 듀얼 0.447 → 0.392,
공격 승 0.516 → 0.445로 무너졌다. 180 ms는 설치 전 오프닝 듀얼에 맞춘 집계값이라 설치 전에는 건드리지 않는다.
② 가드가 진입로를 나눠 보게(`guardEntryFor`, 시선 모델의 규칙) — 해체 0.195 → 0.215, 설치 후 공격 승
0.697 → 0.667로 **악화**(리테이크가 가장 많이 오는 수비 스폰 쪽 진입로의 양각이 풀린다). 코드에서 뺐다.

### 9.4 기본 ON이 된 것 (2026-12-07)

`drawnWeapon` · `iglUtility` · `playerHumanity` 기본 ON, `tuning.guardCrosshairPost` 기본 0.55
(`GUARD_CROSSHAIR_POST`, match-runner). 각각 `false` / 1로 끈다. 게이트: 160경기 × 시드 1–160 · 161–320 모두 15/15
(표: `docs/handoff/recalibrate.md` §3). compTactics · attrHooks · PV_ENGINE_ESTIMATES · compSelection은 이 위에서 제거율이 상한(0.754)을
넘어 옵트인으로 남는다.

### 9.5 재보정 2 (2026-12-08, `claude/pv7-recal2`) — 원인은 찾았고, 게이트를 통과한 것은 조합 취향뿐

상세 `docs/handoff/recal2.md`.

- **설치율 0.53–0.55 (VCT 0.601)**: drawnWeapon의 칼 배수 k가 칼 든 달리기 비율 s = ½을 가정(k = 10/9). 측정 s = 0.29(공격 0.26,
  수비 0.35) → 공격의 총 든 진입이 맞춘 속도보다 느렸다(공격의 총 든 달리기만 속도 1로 하면 설치율 0.64). k = 1/(s + 0.8(1−s)) = 1.165는
  설치율 +0.01에 그치고 공격 승·제거율을 올려 게이트 실패 — 커밋 안 함. 더 깊은 원인: 설치 없는 공격 전멸승(13–15% vs VCT 6.5%)은
  공격이 메인에 있을 때 사이트 수비 3–5명이 1–3초 안에 전부 죽는 라운드다.
- **3라운드 semi 49% (VCT 28%)**: 피스톨에 800을 다 쓰고(VCT는 평균 200 남김) 남길 돈이 3,900이라 3라운드에 정확히 라이플 + 중방패,
  팀 19,500. 피스톨 은행 200 + 남길 돈 4,000이면 semi 0.28 / full 0.72로 VCT와 같아지지만 공격 승 0.538/0.555, 제거율 0.762/0.768로
  게이트 실패 — 커밋 안 함.
- **에코 수비**: 교전 17–19 m, 샷건 0/66. `holdClose`는 `move` 명령의 자리 선택에만 쓰여 셋업 자리에서 `hold`하는 에코 수비에는 발동하지 않는다.
- **compSelection**: 팀 취향 항(§5.3) + `undefined` 덮기 버그 수정. 게이트 elim 0.758/0.756 → 옵트인 유지.

## 10. 경기 흐름 (Flow) — 2026-12-08, `claude/pv7-vct-flow`

라운드 집계(끝나는 방식·공격 승·오프닝·경제 매치업)가 맞아도 **시간 축**이 다르면 VCT처럼 보이지 않는다. 흐름은 두 층:
라운드 안(언제 죽고 언제 설치하나)과 맵 안(라운드에서 라운드로 — 연승, 모멘텀, 하프·최종 스코어, 연장, 역전).

### 10.1 측정 (보고 전용, `GATED_FLOW` 비어 있음)

정의는 한 곳: `tools/data-validator/src/pv_data_validator/flow.py` — 같은 코드가 VCT 맵과 시뮬 맵을 잰다.
VCT 값: `datasets/derived/priors/map_flow.json` (vct.duckdb 국제전 1,208맵 / 474매치, 완전한 맵만, Wilson + 매치 클러스터 부트스트랩).
하네스 행: `flow` (measure별 VCT 값·CI·gap z·in-band = |gap| ≤ max(0.03, 2·SE_sim)), `plant_time_s`(평균에 Riot 2023 지역 평균
52.3–60.4 s), `plant_timing`, `kill_timing`, `attack_win_no_plant`(VCT = 공격 승 − 설치율 × 설치 후 공격 승, Ascent 0.066 / 전체 0.013),
`site_wipe_3s`(설치 전 3초 안에 수비 3명+ 사망 라운드 비율, 시뮬 전용). 표: `python -m pv_data_validator.flow_table A.json B.json`.

VCT Reference에 **킬·설치 타임스탬프가 없다** — 라운드 내 타이밍 분포(첫 킬 시각, 킬 히스토그램, 트레이드, 리테이크 시각,
디폴트 vs 빠른 실행 비율, 1–3초 사이트 전멸)는 실제 값이 없고, 설치 평균 시각(Riot 2023)만 있다. 시리즈(Bo3 결정전 0.427,
Bo5 3-0/3-1/3-2)는 VCT 값만 — sim-batch는 단판 맵만 돈다.

### 10.2 히트 타이밍 (team-engine `policy.ts` `paceHit` / `hitReady`, 옵트인)

기준선은 라운드가 **계단식**이다: a/bExecute(라운드의 53%)는 스테이징이 끝나는 즉시 들어가 19–27 s에 설치, default/midControl은
커밋 시계(40 s 남음) 하나에서만 결정해 70–90 s에 설치, 50–60 s 설치 0%, 설치 전 킬의 53%가 10–20 s.

```
실행 콜:  스테이징 후 대기  hold = H·E,  E ~ Exp(1) (라운드당 1회),  H = hitHoldMeanMs · e^(−g·(Ā − 0.5))   (에코: H = 0)
          대기는 수적 우위 · 아군 사망 · 시계(기존 강제)에서 즉시 깬다
느린 플레이: 결정마다 콜 확률 1 − e^(−h·Δt),  h = slowCommitHazardPerSec · e^(g·(Ā − 0.5)),  라운드 나이 ≥ slowCommitMinElapsedMs (25 s)
          기존 트리거(수적 우위, 미드 장악, 커밋 시계)는 그대로
Ā = 살아 있는 공격수의 평균 aggression(entryAggression),  g = hitAggressionGain = 2
```

| 튜닝 키 | 기본값 | 의미 |
|---|---|---|
| `hitHoldMeanMs` | 0 (끔) | 실행 콜의 평균 대기 H (리그 평균 성향 기준) |
| `hitAggressionGain` | 2 | 성향 민감도 g |
| `slowCommitHazardPerSec` | 0 (끔) | 느린 플레이의 콜 해저드 h |
| `slowCommitMinElapsedMs` | 25,000 | 해저드가 켜지는 라운드 나이 |

끄면(기본) 난수를 하나도 더 뽑지 않는다 — 기본 경로 바이트 동일(8경기 확인).

### 10.3 사이트 포기 (team-engine `policy.ts` `commitSiteGive`, 옵트인)

```
설치 전, 공격이 친 사이트의 수비:  P_hold = d² / (d² + a²/κ)   d = 그 사이트 쪽 수비 수, a = 그쪽에서 '본' 공격 수, κ = postPlantHolderEdge
P_hold < siteGiveMinWinChance 이고 a ≥ 2 → 스폰 쪽 첫 비(非)사이트 존으로 후퇴, 사이트를 보며 대기 → 설치 후 기존 리테이크 로직
영웅(aggression ≥ 0.75)은 P_hold ≥ heroMinWinChance면 남는다.  라운드 동안 유지.  `siteGiveMinWinChance` 기본 0 (끔)
```

### 10.4 측정값 (시드 1–40, 40경기; 판정 15개는 40경기라 노이즈 큼)

| 실행 | 판정 | elim | 공격 승 | 오프닝 | 설치율 | 설치 후 공격 | 설치 없는 공격 승 | 설치 평균 |
|---|---|---|---|---|---|---|---|---|
| 기본 | 14/15 | 0.754 | 0.482 | 0.428 | 0.490 | 0.682 | 0.148 | 49.9 s |
| hold 15 s | 12/15 | 0.734 | 0.470 | 0.379x | 0.546 | 0.688 | 0.094 | 54.8 s |
| **hold 15 s + 해저드 0.05** | **15/15** | 0.752 | 0.509 | 0.429 | **0.585** | 0.711 | **0.093** | 49.8 s |
| 사이트 포기 0.25 (발소리 포함) | 8/15 | 0.725 | 0.777x | 0.553x | 0.928 | 0.816 | 0.020 | 45.3 s |
| VCT (Ascent) | | 0.714 | 0.509 | 0.437 | 0.601 | 0.738 | 0.066 | 52.3–60.4 s |

hold + 해저드: 설치 시각 분포가 10초 구간별 [.01 .14 .15 .23 .16 .16 .11 .04] 로 연속이 되고(기준선 [.10 .34 .01 .12 .00 .01 .21 .20]),
설치 전 킬도 고르게 퍼진다. **160경기 × 두 구간 게이트 전이라 기본값은 바꾸지 않았다.** 사이트 포기는 발소리까지 세면 과하게 발동 —
'본' 공격 수만 세도록 고친 뒤 미측정.
