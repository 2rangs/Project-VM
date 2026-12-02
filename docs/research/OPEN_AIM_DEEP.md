# open-aim 심층 분석 — 인게임 로직·충돌·교전 (PROJECT V PV7)

> 이전 세션(`OPEN_AIM_ANALYSIS.md`)은 open-aim에서 **손으로 찍은 위치**(프리에임/홀드/리테이크 각)를
> 가져왔다. 이번 세션은 **게임 로직과 디테일**을 분석한다: 시야·충돌 모델, 벽 관통, 봇 교전 행동,
> 랭크별 파라미터, 무기, 이동. 그리고 **우리 시야 테이블을 open-aim의 인게임 충돌 형상으로 레이캐스트해
> 맵별 "벽 통과 오판 비율"을 측정**했다(PV7-E용). 작업 브랜치 `claude/pv7-open-aim-deep`.
>
> 저장소: <https://github.com/unkwsr/open-aim> (MIT, © unkwsr). 게임 파일(맵 충돌·모델·오디오)은 MIT 밖이며
> **우리 레포에 커밋하지 않는다** — 세션 안에서 오프라인 검증 오라클로만 썼다. 측정 스크립트
> (`tools/open-aim-import/collision_oracle.py`)는 데이터 경로를 인자로 받고 데이터를 포함하지 않는다.

---

## 핵심 발견 10

1. **시야와 사격은 서로 다른 메시를 쓴다.** 봇의 "플레이어가 보이나?"는 매 틱 **projectile BVH에 대한
   레이캐스트**지만(`patch-sight-cache.cjs`), 그 레이는 `sightSkip:{from,to}`로 **관통-볼륨 삼각형 범위를
   건너뛴다** — 즉 **시야는 solid(벽) 삼각형만 차단**한다. 총알은 추가로 관통 볼륨과 상호작용한다(아래 2).
2. **벽 관통(wallbang)이 실제로 구현돼 있다.** 충돌 데이터의 `projectile` 세트(맵당 ~76 인스턴스/1,400 tris,
   `pawn` 22,000 tris 대비 매우 성김)는 벽이 아니라 **총알이 뚫을 수 있는 표면(두께 포함)**이다. 총알은
   solid를 지나 관통 볼륨을 통과하며(`passThrough`), 관통 예산 사용률(`usedPercent`)만큼 데미지가 줄어든다
   (`maxPenetration`≈10). 우리 combat-engine엔 관통 개념이 없다.
3. **랭크별 봇 파라미터 완전 테이블(Iron~Radiant)** — 반응시간·조준오차·헤드조준. `app/enemy-rank.js`
   /`app/studio/drill.js`의 `RANKS`. Iron 반응 0.9–1.1s·오차 9°, Radiant 0.17–0.23s·오차 1.1°. **PV7-D에
   그대로 넘긴다**(§3).
4. **조준오차는 정적 각도가 아니라 "조준 지연(aim-lag)"이다.** 봇은 **당신이 `lag`초 전 있던 지점**을 쏘고,
   그 옛 지점이 지금도 히트박스에 겹칠 때만 맞힌다(몸 반폭 0.28m, 머리 0.12m). 랭크별 lag: Radiant 0.15s →
   Iron 0.35s(상한). **정면 돌진=오프셋 0(항상 명중), 스트레이프=속도만큼 빗나감.** 이는 우리 gaze 모델의
   `lateralSpeed × 지각시간` 드리프트와 **구조적으로 동일**하다(§3, PV7-D).
5. **우리 시야 테이블의 "벽 통과 오판"을 맵별로 측정**했다(pawn solid 메시 기준). 맵별 2.6%~51%로 크게 갈린다:
   haven 2.6%·ascent 7.7%가 양호, **lotus 51%·icebox 37%·bind 20%·split 16%가 과다**. 역방향(우리가 막았는데
   실제론 열림)은 전 맵 ≤3%로, 좌표 정렬과 pawn=완전 벽메시임이 검증된다(§1, PV7-E).
6. **과다 맵의 성격이 다르다.** split·bind의 오판은 거의 전부 **동일층 누락 벽**(split vert=8 vs sameflr=1238),
   icebox·lotus는 **층간 수직 관통**이 큰 비중(icebox vert=1676)이다 — 고칠 지점이 다르다(§1).
7. **봇 교전 = 멈춰서 쏜다(`engage:"stop"`), 기본 교전거리 80m.** 피커는 "엄폐에서 스윙 → 피크 지점에서
   A-D 스트레이프 → 다시 엄폐"를 반복(`backAfter` 1.5s 노출, `coverWait` 1s 엄폐). 피크 시 방향은 기본
   "당신을 향함"이지만 Studio는 **고정 각(pre-aim)** 설정 가능(`peekFacing`, `patch-peek-facing.cjs`).
8. **트레이드 타이밍이 명시돼 있다.** 트레이드 봇은 지정 아군이 죽은 뒤 **0.3–1.0s 후** 스윙해 들어온다
   (`tradeMin 0.3, tradeMax 1`, kill당 1회; `patch-trades.cjs`). 우리 round-simulator의 트레이드 지연 보정에
   직접 쓸 수 있는 수치.
9. **카운터스트레이프 물리 상수**: 가속 13.5 m/s², 감속 **34 m/s²**(0→90% ~0.37s, 90%→0 ~0.14s). 달리기
   5.4 m/s에서 **정지까지 ~0.16s, 전속 도달까지 0.40s**. 걷기 2.97 m/s. 피격 시 태깅으로 스트레이프 평균
   3.95→2.5 m/s로 감속. 우리 combat `stopMs`(run 260ms) 대비 open-aim 물리 정지는 더 빠르다(§5).
10. **봇은 사운드를 쓰지 않는다 — 순수 시야(레이캐스트).** open-aim엔 발소리 기반 탐지·마스킹 모델이
    전혀 없다(오디오는 플레이어용 큐일 뿐). 우리 `perception-engine/hearing.ts`는 open-aim에서 얻을 근거가
    없다(§6). 스모크 반경·플래시 실명 지속 등 **다른 인게임 상수**는 있다(§6).

---

## 1. 시야·충돌 — 그리고 벽 통과 오판 측정 (PV7-E 직결)

### (a) open-aim은 어떻게 하는가

**충돌 데이터 구조** (`app/site/aim-maps/<code>.collision.json`):
- `prims[]`: 로컬 UE cm 공간의 메시(각 `pos` 평면 정점 배열, `idx` 삼각형 인덱스).
- `sets{}`: 네임드 충돌 레이어. 각 인스턴스 = prim 인덱스 + 3×4 행우선 행렬(`m`, 축변환·0.01 스케일 포함
  → 월드는 미터). `world = m · local_vertex`, det(m)<0이면 와인딩 반전.
  - **`pawn`** (≈22,000 tris): 몸·시야를 막는 **solid 벽 메시**. (ascent 613 인스턴스)
  - **`projectile`** (≈1,400 tris): **벽이 아니라 총알 관통-볼륨**(두께 있는 표면). sparse.
  - `kill`: 낙사/아웃오브바운드 볼륨. `greybox`: 블록아웃(맵별 분해가 들쭉날쭉). `gameplay`: 혼합.
- `walkSets:["pawn"]`, `noCollision[]`: 문·장식 등 충돌 제외 이름들.

**런타임 판정** (`CnrSARj_.js`, `patch-sight-cache.cjs`로 확인):
- 봇 시야: 매 sim 틱, 모든 생존 봇이 `t.projectile` BVH에 레이캐스트(`Al`, 차단 ~8µs/가시 ~17µs).
  Hard-Haven Mid→Garage에서 틱당 ~18회, **91%가 벽에 차단**. (성능 때문에 마지막 32개 차단 삼각형 캐시.)
- **중요**: 이 레이는 `sightSkip:{from,to}`로 관통-볼륨 삼각형 범위를 건너뛴다. 즉 **시야=solid만 차단**.
- 총알: solid를 지나 관통 볼륨을 통과(`passThrough`), `pierced`면 wallbang, 데미지는 `usedPercent`로 감쇠.
- `pvs.json`(가시 집합): "도달 가능한 바닥 1m마다 1.6m·2.9m 눈높이에서 6면 큐브 렌더, 불투명 배치만 가림,
  26-이웃 팽창"으로 베이크한 **렌더링 컬링 구조**(셀→보이는 메시 배치). 교전 판정이 아니라 드로우콜 컬링용.
  `aim-ui/bot-visibility.mjs`의 벽뒤 컬링과 결합.

### (b) 우리 엔진은 어떻게 하는가

`packages/perception-engine/src/vision.ts` `lineOfSight`: (1) 로드맵 노드 간 **측정된 시야 테이블**
(`<map>.vis.json`, "solid·불투명 삼각형에 대한 exact segment/triangle 테스트, 눈높이 1.6m")을 먼저 쓰고,
(2) 없으면 구역 시야 테이블/동일구역 가시 폴백, (3) 그 위에 스모크 구체 오클루전. **개념적으로 open-aim과
동일**(solid 메시에 대한 눈높이 레이캐스트)이나 **우리 메시가 더 단순**하다. 우리 `vis.json`은 우리 맵
메시(`datasets/spatial/<map>/mesh`)에 대해 측정됐고, open-aim은 인게임 추출 형상이다.

### (c) 측정 — 맵별 벽 통과 오판 비율

**방법**: 우리 `<map>.nav.json` 노드(교전 위치)를 눈높이(+160uu)로 올려, 우리 `vis.json`이 "보인다"고 한
노드쌍을 open-aim `pawn`(solid) 메시로 레이캐스트. 좌표 변환은 검증된 브리지(offset 상쇄로 순수 축스왑+스케일:
`uu.x=-worldZ·100, uu.y=worldX·100, uu.z=worldY·100`). 샘플 8,000 가시쌍/맵, seed 7.
- **false_sight** = 우리=보임, open-aim=벽차단 → **벽 통과 오판**(벽 너머 사격 위험).
- **false_block**(역방향, 4,000 샘플) = 우리=막힘, open-aim=열림 → 과보수. **≤3%면 정렬·pawn=완전벽 검증**.
- 수직 정렬 검증: 노드에서 아래로 레이캐스트한 바닥까지 간격 중앙값 전 맵 ≤12uu(haven 94%·ascent 61%가
  ±30uu 내) → **수직 오정렬 artifact 없음**. 따라서 높은 false_sight는 실제 관통이다.

| 맵 | false_sight | cross-zone | 수직(Δz>1.5m) | 동일층 | false_block | 오판 중앙거리 |
|---|---:|---:|---:|---:|---:|---:|
| haven | **2.6%** | 2.4% | 49 | 162 | 1.6% | 16.2 m |
| pearl | 6.0% | 9.4% | 55 | 422 | 0.0% | 17.1 m |
| sunset | 7.6% | 7.6% | 293 | 319 | 0.1% | 17.6 m |
| ascent | 7.7% | 4.3% | 138 | 481 | 0.8% | 17.9 m |
| split | 15.6% | 2.4% | **8** | **1238** | 1.0% | 21.1 m |
| bind | 20.1% | 17.0% | 288 | 1317 | 2.7% | 17.5 m |
| icebox | 37.0% | 22.9% | **1676** | 1282 | 3.0% | 24.0 m |
| lotus | **51.2%** | 54.2% | **1863** | 2233 | 2.1% | 22.6 m |

> abyss(infinity)는 open-aim에 충돌 파일이 없어 제외(occlusion만 존재). greybox 세트는 맵별 분해가
> 불안정(haven/lotus 0%)이라 오라클로 쓰지 않았다. **pawn이 조밀·일관되고 false_block<3%로 검증된 기준**이다.

**해석**:
- haven·pearl·sunset·ascent(≤8%): 우리 시야 테이블이 인게임 형상과 잘 맞는다.
- **split·bind(16–20%)**: 거의 전부 **동일층 누락 벽**(split 수직 8 vs 동일층 1,238) — 우리 메시가 같은
  층의 벽/엄폐를 빠뜨려 사이트 내부/메인 각이 과도하게 열린다.
- **icebox·lotus(37–51%)**: **층간 수직 관통**이 큰 비중(icebox 수직 1,676, lotus 1,863) — 우리 시야
  테이블이 층 사이를 뚫어 본다(바닥/천장 누락). 동일층 누락도 병존.
- 주의: 이 비율은 **노드쌍 균등 샘플**이며 교전 빈도 가중이 아니다. cross-zone(다른 구역 간, 더 교전적)
  열이 보조 지표다.

### (d) 권리

측정 스크립트(`collision_oracle.py`)와 본 결과 표는 우리 산출물로 커밋 가능. open-aim 충돌 데이터 자체는
커밋 금지(인자 경로로만 사용). 개념(시야=solid 레이캐스트, 사격=관통 볼륨 분리)은 일반 기법으로 반영 자유.

### → PV7-E(`claude/pv7-wall-sight`)에 넘기는 것
- **우선 손볼 맵: lotus, icebox(수직 관통), bind, split(동일층 누락)**. haven/ascent/sunset/pearl은 양호.
- 재현: `python3 tools/open-aim-import/collision_oracle.py --vis datasets/spatial/<map>/<map>.vis.json
  --nav .../<map>.nav.json --collision <오프라인 open-aim>/<code>.collision.json --set pawn --max-pairs 0`.
  `--also-blocked N`로 역방향, 결과 JSON에 `false_sight_vertical`/`false_sight_samefloor` 분해 포함.
- **개념 수정 포인트**: 우리 `vis.json` 재생성 시 (1) 층간 바닥/천장 불투명 삼각형이 solid에 포함됐는지
  확인(수직 관통 원인), (2) 동일층 벽 누락 맵은 메시 밀도 보강. open-aim 코드명↔우리 맵:
  ascent=ascent, split=bonsai, sunset=juliett, haven=triad, lotus=jam, icebox=port, bind=duality,
  pearl=pitt (abyss=infinity는 충돌 없음).

---

## 2. 봇 교전 행동

### (a) open-aim (근거: `app/studio/drill.js`, `patch-*.cjs`, `CnrSARj_.js`)

**shooter behavior** (scenario `actors[].behaviors[]`, `kind:"shooter"`):
```
difficulty: easy|hard,  reaction:[min,max]s,  aimErrorDeg:N,
cadence:"weapon" | fireInterval:[min,max]s,  maxRangeM:80(기본),
engage:"stop"(멈춰서 쏨),  resumeDelay:[0.4,0.8]s(교전 후 이동 재개)
```
- **피크(peek)**: "엄폐에서 스윙 → 피크 지점에서 A-D 스트레이프 → 다시 엄폐"를 반복. `backAfter`(피크에서
  노출 시간, 기본 1.5s), `coverWait`(엄폐 뒤 대기, 1s), `peekWidth`(스트레이프 폭), `peekStrafe`(true=스트레이프/
  false=정지/"random"), `randomWait`(0~Ns 추가 랜덤 엄폐), `spots`(랜덤 등장 지점들).
- **피크 시 바라보는 방향**: `facing:null`=당신을 향해 회전(완벽 추적), 숫자=고정 yaw. 피커는 `peekFacing`
  로 **고정 pre-aim 각** 지정 가능(`patch-peek-facing.cjs`: 걷는 루트가 자기 rotationY를 갖게). 즉 현실적
  피커는 사람을 쫓지 않고 각을 미리 잡는다.
- **트레이드**(`patch-trades.cjs`, `patch-trade-pending-end.cjs`): 봇에 `tradeOf`(아군 id)와 `tradeMin/Max`
  지정 → 그 아군이 죽으면 **0.3–1.0s 후** 스윙(kill당 1회). `tradeStart`면 라운드 시작 때도 존재(트레이드
  링 시작). pending-end 패치: 트레이드가 들어오기 전 공백에 라운드를 "클리어됨"으로 오판하지 않게 처리.
- **시야 캐시**(`patch-sight-cache.cjs`): §1 참조. 숨은 봇은 직전 틱과 같은 벽 삼각형에 막히므로 마지막
  32개 차단 삼각형을 먼저 검사해 BVH 비용을 줄임(결과는 동일, 성능만).
- **웨이브/순서**: 디스패처 order `sequence|shuffle|random`, `repeat`(`patch-turns-repeat.cjs`: 랜덤이 방금
  죽은 봇도 다시 뽑게). 웨이브는 **훈련용 리스폰 그룹**이지 발로란트의 집행 웨이브가 아님.
- **태깅**: 피격 시 스트레이프 속도 3.95→2.5 m/s 평균 감속(`aimlag-bench.mjs`). Jett 대시(0.45s)는 전
  봇 합쳐 대시당 최대 1히트, 절반은 0히트.

### (b) 우리 엔진
`round-simulator`가 피크/트레이드/스윙을 결정하고, `combat-engine`이 duel을 해결(`EngagePosture`:
`preAim`, `aimOffsetDeg`, `lateralSpeedMps`, `exposedUntilMs`(지글/숄더피크로 LoS 종료), `seesEnemyAtMs`).
개념은 잘 대응하나, 트레이드 지연·피크 노출시간 같은 **구체 타이밍 상수**는 수동 근사다.

### (c) 반영 제안
- **트레이드 지연 0.3–1.0s**(레버: round-simulator 트레이드 스윙 타이밍). 근거 확실, 영향 중, 위험 낮음,
  저사양 비용 없음. **PV7-E/트레이드 담당 세션과 조율**(겹침 주의).
- **피크 노출 1.5s / 엄폐 1.0s**를 지글/스윙 기본 창(`exposedUntilMs`, `coverWait`)의 레퍼런스로.
- **피커 pre-aim**: 피커가 사람을 쫓지 않고 각을 미리 잡는 모델(`peekFacing`)은 우리 gaze의 `preAim`/
  `aimOffsetDeg`와 부합 — 수비 피커의 기본 posture를 "사람 추적"이 아니라 "각 홀드"로.

### (d) 권리
`patch-*.cjs`는 MIT. 타이밍 상수는 수치 인용으로 반영 자유. 코드 복사 아님(개념·수치만).

---

## 3. 랭크별 파라미터 (Iron~Radiant) — PV7-D 직결

### (a) open-aim (`app/enemy-rank.js`, `app/studio/drill.js` `RANKS`; 동일)

| 랭크 | reaction (s) | aimErrorDeg | 헤드조준 | **aim-lag(추적지연)** |
|---|---|---:|:---:|---|
| Iron | 0.90–1.10 | 9.0 | ✗ | ~0.35 s (상한) |
| Bronze | 0.75–0.90 | 7.0 | ✗ | — |
| Silver | 0.60–0.75 | 5.5 | ✗ | — |
| Gold | 0.50–0.62 | 4.5 | ✗ | ~0.25 s |
| Platinum | 0.42–0.52 | 3.5 | ✓ | — |
| Diamond | 0.34–0.44 | 2.8 | ✓ | — |
| Ascendant | 0.28–0.36 | 2.2 | ✓ | — |
| Immortal | 0.22–0.30 | 1.6 | ✓ | ~0.17 s |
| Radiant | 0.17–0.23 | 1.1 | ✓ | ~0.15 s |

- **reaction**: 봄에서 첫 발까지 지연(지각시간). 범위 내 랜덤.
- **aimErrorDeg → aim-lag**: 정적 각오차가 아니라 **"당신이 lag초 전 있던 지점을 조준"**(`aim-lag-v1`).
  봇은 그 옛 지점이 지금도 히트박스에 겹칠 때만 명중 — **몸 반폭 0.28m, 머리 0.12m, soft edge 0.1m**.
  정면 돌진(횡속 0)=오프셋 0=항상 명중; 스트레이프=횡속×lag만큼 빗나감. 헤드샷이 머리에서 벗어나면 몸에 맞음.
  랭크별 lag(코드 주석): Radiant 0.15s, Immortal ~0.17s, Gold 0.25s, Iron 0.35s(상한).
- **헤드조준**(`heads`): Platinum 이상만 머리를 노림(이하 몸/다리). (hard=heads, easy=body.)
- 교전거리 기본 80m, 멈춰서 사격.

### (b) 우리 엔진
`combat-engine` `CombatSkills`(aim/reaction/tracking/firstBulletAccuracy/crosshairPlacement/movement/
weaponControl, [0,1]) + `CombatParams`: reaction **140–260ms**(skill 1→0), perception 140/220ms,
flashReaction +700ms, stopMs run 260/walk 220, headshot base 0.05–0.45. gaze 모델: `aimOffsetDeg`와
`lateralSpeedMps`로 "지각시간 동안 LoS가 돌아 크로스헤어가 드리프트"를 이미 구현.

**격차**: 우리 reaction 범위(140–260ms)는 사실상 **Immortal~Radiant에 압축**돼 있다. open-aim은 Iron
900ms까지 넓다. 즉 우리는 저랭크 느린 반응을 모델링하지 못한다.

### (c) 반영 제안 (PV7-D가 선수 성향→교전 파라미터 매핑에 사용)
- **매핑 레시피**: 선수 능력치 → 랭크 보간 → (reaction 구간, aim-lag, heads 플래그). 핵심은 우리 gaze
  모델이 이미 "lag·횡속" 구조라는 것: open-aim의 lag(0.15–0.35s)를 **랭크별 지각/추적시간**으로 쓰고,
  히트박스(몸 0.28m 반폭=우리 bodyWidth 0.44m와 일치, 머리 0.12m)로 "스트레이프로 빗나감"을 재현.
- reaction 하한을 Iron쪽으로 넓혀 저티어 봇이 실제로 느리게 반응하도록(현재 140–260ms → ~170–1100ms 스팬).
- 영향 큼(저랭크 교전 승률·오프닝 듀얼), 위험: 상수 피팅 금지 — 랭크 테이블은 **근거(open-aim)** 로 고정.
  저사양 비용 없음.

### (d) 권리
`RANKS` 테이블은 MIT 코드의 상수. 수치 인용·개념 반영 자유. **상수 피팅이 아니라 외부 근거 이식**임을 명시.

---

## 4. 무기

### (a) open-aim (`app/site/next/js/*.js` 무기 카탈로그; 데이터 수치 인용)

open-aim은 **에임 트레이너**라 데미지 폴오프 밴드가 없다(헤드/몸 히트박스 + 사격정확도 모델). 무기별:

| 무기 | 발사속도(rounds/s) | 이동속도(m/s) | ADS |
|---|---:|---:|:---:|
| Vandal | 9.75 | 5.40 | ✓(adsRate 0.9) |
| Phantom | 11.0 | 5.40 | ✗ pose |
| Spectre | 13.333 | 5.7375 | ✗ |
| Classic/Frenzy/Ghost | — | 5.7375 | — |
| Sheriff/Guardian/Bulldog/Marshal/Outlaw | — | 5.40 | 일부 |
| Ares/Odin/Operator | — | 5.13 | ✓ |
| Bucky/Judge | — | 5.0625 | — |

- 발사속도는 **실제 발로란트와 일치**(Vandal 9.75, Phantom 11, Spectre 13.33/s).
- **반동·탄퍼짐은 완전한 커브 모델**: 무기별 `error`(샷당 스프레드 성장 커브), `pitch`/`yaw`(실제 반동
  패턴 키프레임). 예: Phantom `error.curve [[0,.2],[1,.28],[2,.36],[4,.9]]`, `pitch`/`yaw` 수십 키프레임.
  ADS는 `adsMult`/`adsAdd`로 스프레드 감소. (단, 완전 반동 모델은 vandal/phantom/spectre 3종만; 드릴이
  주로 vandal 사용.)
- 이동속도: 라이플 5.4, SMG/피스톨 5.7375, 머신건/오퍼 5.13, 샷건 5.06. 무기 없을 때(칼) 6.75 m/s.
- `aim-weapons/*.json`은 **3D 모델 데이터**(정점/텍스처)지 스탯이 아님.

### (b) 우리 엔진
`combat-engine` `WeaponSpec`: fireRate(rounds/s), **damageBands**(거리별 head/body/leg 폴오프), magazine,
reload, equip, runSpeedMultiplier, pellets/spreadDeg(샷건), movingAccuracy, altFire(Classic 우클릭).
우리는 **데미지 폴오프를 모델링**하고 open-aim은 안 한다(반대로 open-aim은 반동 패턴을 모델링, 우리는
weaponControl 스킬로 추상화).

### (c) 반영 제안
- **발사속도 교차검증**: 우리 `game-data` fireRate가 open-aim과 일치하는지 대조(Vandal 9.75/Phantom 11/
  Spectre 13.33). 불일치 시 보정. 저위험·소.
- 이동속도 배수(라이플 5.4 vs SMG/피스톨 5.7375 vs 샷건 5.06)로 우리 `runSpeedMultiplier` 검증.
- 반동 패턴 이식은 **불필요**(우리 추상화로 충분, 영향 대비 복잡도 과다). 데미지 폴오프는 우리가 이미 보유.

### (d) 권리
무기 스탯은 3rd-party 번들(ishoutu)의 데이터. **수치 인용만 가능, 코드 복사 금지**. 발사속도는 공개된
발로란트 실값이기도 함.

---

## 5. 이동 (카운터스트레이프·걷기/달리기·점프)

### (a) open-aim (`app/studio/strafe.js`, `drill.js`)
- **속도**: 걷기 2.97 m/s, 달리기 5.40 m/s(총 든 상태). speedScale 0.75–3×. 칼 6.75.
- **카운터스트레이프 물리**: 가속 **ACCEL 13.5 m/s²**, 감속 **DECEL 34 m/s²**("0→90% ~0.37s, 90%→0 ~0.14s",
  게임 sim에서 측정). 달리기 5.4 기준 정지 ~0.159s, 전속 ~0.40s. 짧은 탭은 전속 미달.
- **스트레이프 패턴**: dwell(양끝 정지) [0.15,0.6]s(unpredictable [0.03,0.25]), travel 폭 [0.6w,w].
  unpredictable은 짧은 탭(35%)과 긴 스트레이프 혼합, 항상 전속.
- **점프**: jumpMin 1.5 / jumpMax 3s 간격, 기본 높이 1.15m.
- **태깅 감속**: 피격 시 평균 3.95→2.5 m/s.

### (b) 우리 엔진
`combat-engine` posture: `moving`, `pace:run|walk`, `lateralSpeedMps`, `keepsMoving`(런앤건). stopMs
run 260/walk 220ms(지각+카운터스트레이프 포함 수동근사). movingPenalty 0.55.

### (c) 반영 제안
- **stopMs 보정**: open-aim 물리 정지(달리기 ~160ms, 걷기 2.97→정지 ~87ms)를 근거로 우리 stopMs의
  카운터스트레이프 성분 분리·보정. 현재 run 260ms은 지각 포함이라 직접 비교는 아니나, 물리 성분이 과대일
  수 있음. 저위험·소, 교전 TTK에 영향.
- **태깅(피격 감속)**: 현재 미모델. 추가 시 연사 교환에서 뒤에 맞는 쪽이 더 불리 — 영향 중, 위험 중
  (밸런스 변동). 플래그 OFF 기본으로만.

### (d) 권리
MIT(`strafe.js`). 물리 상수 인용 자유.

---

## 6. 기타 인게임 디테일

### 스모크 (`app/studio/drill.js` `SMOKE_SPECS`; 게임 JQ 함수)
수명(전개 후 풀사이즈 초)·중심 높이(착지점 위 m)·반경(m). 시야는 중심 기준 그 반경의 구와 교차하면 차단.

| 에이전트 | 수명(s) | 중심높이(m) | 반경(m) |
|---|---:|---:|---:|
| Brimstone | 19.25 | 0 | 4.10 |
| Omen | 14.7 | 0.65 | 4.10 |
| Astra | 15 | 0 | **4.75** |
| Clove | 13.5 | 0.65 | 4.10 |
| Harbor(miks) | 16.25 | 0 | 4.10 |
| Jett | 2.5 | 0.65 | 3.35 |

→ 우리 `vision.ts`의 `SightOccluder`(구체 center+radius)와 **정확히 같은 모델**. 우리 스모크 반경·수명
상수를 이 표로 검증 가능(직접 반영 후보).

### 플래시 (`drill.js` FLASH_*; 게임 BiMsX6Xn.js)
- **퓨즈**(던짐→팝): 기본 0.7s, Phoenix 0.6s, KAY/O 바운스 후 0.5s(던짐 후 1.3s).
- **던지는 높이**: 발 위 1.2m. 팝 높이 1.2/2.2/3.5m 선택.
- **실명 지속(maxDuration)**: 표준(Phoenix/Breach/Skye/Yoru) **~2.25s**, Reyna 1.6s, KAY/O 2.0s, Vyse 1.5s.
  **각도 기반 감소**: 안 볼수록 덜 실명(Phoenix `maxAim 35°`, Skye `maxYawDeg 52/maxPitchDeg 36`).
- Reyna 눈: 직선 0.4s·최대 8.41m(벽 관통), 0.4s 뒤 켜져 1.6s 지속. Phoenix 커브볼 20 m/s. Yoru 29 m/s 아크.

→ 우리 combat `flashBlindMs`(posture) + `flashReactionPenaltyMs 700` / `flashedAccuracy 0.15`와 비교:
open-aim 전면 실명 ~2250ms, 각도로 감쇠. 우리 플래시 지속·각도 감쇠 보정 근거.

### 사운드
**open-aim엔 발소리/총성 기반 봇 탐지가 없다** — 봇은 순수 시야 레이캐스트. 발소리 반경·마스킹 모델
부재. 우리 `hearing.ts`(footstepRadius 5000uu, 낙하 소리, dB 마스킹)는 open-aim에서 근거를 얻지 못한다.

### 히트박스·HP
- 몸 `bodyWidth 0.44m`(반폭 0.28m), 머리 반지름 0.12m, `headSize 1`. HP 기본 150, 방어구 100/125/150.
- 랭크 규칙: 봇이 쏘면 플레이어를 죽일 수 있고(죽으면 라운드 종료), Immortal+(홀드사이트는 Diamond+)는
  킬마다 HP 회복 — 훈련 편의 규칙, 우리 모델과 무관.

---

## 부록: 좌표 브리지

open-aim 월드(미터, 축스왑) ↔ 우리 uu(cm): open-aim 미니맵 `offsetU/V`가 우리 `xScalarToAdd/yScalarToAdd`와
일치해 offset이 상쇄되어 **순수 축스왑+×100**이 된다:
```
uu.x = -worldZ · 100 ;  uu.y = worldX · 100 ;  uu.z = worldY · 100
```
8/9 맵에서 콜아웃 1cm 미만 오차(이전 세션 검증). 충돌 인스턴스 행렬은 축변환·0.01 스케일 포함(월드=미터).
수직 정렬 독립 검증: 노드→바닥 간격 중앙값 전 맵 ≤12uu.

### 이 세션이 만든 것
- `tools/open-aim-import/collision_oracle.py` — 벽 통과 오판 측정기(데이터 경로 인자, open-aim 데이터 미포함).
- 본 문서(§1 측정 표, §3 랭크 테이블, 핸드오프 수치).
- 커밋 안 함: open-aim 클론, 충돌/모델/오디오 등 게임 자산(세션 오라클로만 사용).
