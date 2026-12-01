# open-aim (openVaim) 데이터 분석 — PROJECT V 6묶음 세션 T

> 요약: open-aim은 **MIT 라이선스**의 발로란트 에임 트레이너다. 맵별로 **손으로 찍은 프리에임/홀드/리테이크
> 적 위치**를 담고 있어, 우리의 *파생형* `holdSpots`/`plantSpots`(가시성 테이블에서 계산)와 대비되는
> **실측 각도 레퍼런스**가 된다. 좌표는 우리 uu로 **8/9 맵에서 1cm 미만 오차**로 정확히 변환된다.
> 변환 데이터는 `datasets/external/open-aim/`, 재현 스크립트는 `tools/open-aim-import/`.
> 엔진 코드는 건드리지 않았다(반영은 다음 묶음).

작업 브랜치: `claude/pv6-open-aim-analysis`. 저장소: <https://github.com/unkwsr/open-aim>.

---

## 1. 출처·라이선스

| 항목 | 내용 |
|---|---|
| 프로젝트 | open-aim / "openVaim" — 실제 발로란트 맵에서 도는 오픈소스 에임 트레이너(데스크톱+웹) |
| 라이선스 | **MIT**, © 2026 unkwsr |
| 적용 범위 | MIT가 **저장소 코드와 `scenarios/` 드릴 파일**을 명시적으로 커버한다(LICENSE 본문). |
| 제외 | **게임 파일**(`app/site/`, `base/`, `site_meta.json` — 발로란트에서 추출한 맵 메시·텍스처)은 MIT 범위 **밖**. `docs/game-files.md`에 "이 저장소는 공개이고 그 파일들을 포함한다"고 적혀 있으나 라이선스는 안 덮는다. **우리는 이 파일을 읽지도 복사하지도 않는다.** |
| 데이터 출처 | 드릴의 적/플레이어 위치는 제작자가 **맵 위에서 직접 찍은** 것(Creator 툴로 저작). 좌표계는 valorant-api.com 미니맵 변환을 그대로 임베드(아래 §4). 즉 "게임에서 추출한 메시"가 아니라 "맵 위에서 수동 배치한 좌표"다. |

**결론: 재사용 가능.** MIT는 재배포·수정·파생을 허용하고, 조건은 저작권/허가 고지 포함뿐이다.
우리는 보수적으로 **원본 scenario JSON은 vendoring 하지 않고**, 우리 좌표계·zone id로 **변환한 파생
데이터만** 출처 표기와 함께 커밋했다(`datasets/external/open-aim/`). 비수익 데모라는 전제와도 충돌 없음.

---

## 2. 데이터 구조

각 드릴(`scenarios/<name>.json`)은 `item`(로비 표시)과 `scene.doc`(로드되는 씬)로 구성된다. `doc`의 핵심:

- `environment.map` — 맵 내부 코드명(`ascent`, `bonsai`=Split, `triad`=Haven …).
- `playerSpawn` — `{position, yaw}`: 사람이 서는 곳(공격/리테이크/홀드 주체).
- `spawners[]` — `{name, position, kind:"fixed", faceTarget}`: **적 위치**. `name`은 사람이 읽는 구역명("A Main 1", "A Site 2"). 이것이 실측 프리에임/홀드 지점이다.
- `actors[].behaviors[]` — 봇 난이도(`iron`…`radiant` 대응 `easy/hard`), 반응시간, 조준 오차.
- `rules` — `duration`, `weapon`, `playerDeath`(높은 랭크는 `endRound`).

드릴 역할 분류(이름·타입 기반)와 그때 `spawners`가 뜻하는 것:

| playerRole | 뜻 | `spawners` = | 우리에게 주는 것 |
|---|---|---|---|
| `attacker` | 공격수가 라인 진입·프리에임 | **수비 홀드 위치** | 실측 수비 홀드 각 |
| `retaker` | 수비가 설치 후 리테이크 | **설치 후 가드(홀더) 위치** | 38° 가드 진단, 수색 구역 |
| `defender-hold` | 수비가 사이트 홀드/안티플래시 | 공격 피커 위치 | 홀드 시 상대 피크 각 |

난이도 분포: easy 42 / hard 31(나머지는 태그 없는 aim·flash·hold). 90개 중 54개가 `endRound`(상위 랭크 변형).
가장 많이 플레이된 드릴 상위: Ascent Mid→A Short(194만), Haven Mid→Garage(136만), Ascent B retake from Mid(127만).

---

## 3. 맵별 커버리지

11개 open-aim 맵 중 **9개가 우리 맵과 대응**(내부 코드명 → 우리 id). open-aim의 **Corrode**(`rook`, 8드릴)·
**Summit**(`plummet`, 6드릴)은 우리에 없어 제외. 우리 **Breeze·Fracture**는 open-aim 드릴이 없다.

| 우리 맵 | open-aim 코드 | 드릴 | 적 지점 | 변환오차(평균/최대, m) | 비고 |
|---|---|---:|---:|---|---|
| ascent | ascent | 16 | 209 | 0.003 / 0.005 | 리테이크 5, 공격·믹스 |
| split | bonsai | 15 | 242 | 0.003 / 0.006 | 리테이크 8(가장 풍부) |
| sunset | juliett | 15 | 224 | 0.000 / 0.005 | 홀드·리테이크 다수 |
| haven | triad | 13 | 193 | 0.004 / 0.006 | 3사이트, 롱홀드 |
| lotus | jam | 7 | 104 | 0.004 / 0.006 | |
| icebox | port | 6 | 121 | 0.000 / 0.005 | |
| abyss | infinity | 6 | 110 | 0.000 / 0.000 | |
| bind | duality | 6 | 123 | 0.004 / 0.006 | |
| pearl | pitt | 6 | 109 | 8.672 / 12.874 | ⚠ 아래 |
| **합계** | | **90** | **~1,345** | | |

12개 드릴은 fixed `spawners`가 0개(대부분 커뮤니티 제작 hold/flash — 라운드마다 봇이 랜덤 위치에서
등장하는 1.4.0 기능). 공식 프리에임 드릴 78개는 모두 완전한 위치 데이터를 가진다.

---

## 4. 좌표 매핑과 오차

open-aim의 월드 좌표는 **uu/100(미터)에 축 스왑**이다. 둘의 미니맵 변환이 valorant-api에서 온 동일 출처라는
점을 이용해, 공유 미니맵 UV를 거쳐 변환하면 패치에 강건하다:

```
uu.x = (worldZ*scaleV + offsetV − yScalarToAdd) / yMultiplier
uu.y = (worldX*scaleU + offsetU − xScalarToAdd) / xMultiplier
uu.z =  worldY * 100
```

`scaleU/V`, `offsetU/V`는 open-aim `<code>.minimap.json`, `*Multiplier`/`*ScalarToAdd`는 우리
`datasets/spatial/<map>/coordinate-system.json`. 결정적 단서: 두 쪽의 `offsetU/V`가 소수점까지
일치하고(예 Ascent 0.813895 / 0.573242), open-aim `scaleU`(0.007)가 우리 `xMultiplier`(7e-5)의 정확히 100배다.

**검증**(open-aim 콜아웃 → uu → 가장 가까운 valorant-api 콜아웃까지 거리):

| 맵 | n | 평균 오차 | 최대 |
|---|---:|---|---|
| abyss | 23 | **0.000 m** | 0.000 m |
| ascent | 22 | 0.003 m | 0.005 m |
| bind | 24 | 0.004 m | 0.006 m |
| haven | 21 | 0.004 m | 0.006 m |
| icebox | 25 | 0.000 m | 0.005 m |
| lotus | 28 | 0.004 m | 0.006 m |
| split | 24 | 0.003 m | 0.006 m |
| sunset | 17 | 0.000 m | 0.005 m |
| **pearl** | 7 | **8.672 m** | 12.874 m |

8개 맵은 **1cm 미만**(사실상 완전 일치). **pearl만 ~8.7m**인데, 이는 변환 오류가 아니라 open-aim의 Pearl
미니맵이 **거친 구역 마커 7개만** 담고 있어(valorant-api의 세밀한 26개 콜아웃이 아님) 최근접 매칭이
엉뚱한 콜아웃에 붙기 때문이다(오프셋 벡터 표준편차 748uu로 일관된 평행이동이 아님). Pearl 드릴의 적
지점은 다른 맵과 같은 구역-거리(아래)로 안착하므로 **Pearl 변환 자체는 정상**으로 본다.

**zone 매핑**: 변환된 uu → 가장 가까운 navgraph zone **중심점**(region-level). 적 지점의 중심점까지 거리
중앙값은 전 맵 **6–10m**, p90 ≤ 17m, 최대 ≤ 24m로 균일하다(zone 반경이 15–30m이므로 모두 구역 내부).
즉 "이 각은 어느 구역인가"는 신뢰할 수 있고, "구역 안 정확한 노드"는 아니다.

---

## 5. 엔진 비교 결과

우리의 `holdSpots`/`plantSpots`(`spatial-engine/src/spots.ts`)는 nav의 sight/exposure에서 **계산된** 값이고,
`defenderStarts`(`tactics.ts`)는 사이트별 수비 스택에서 **파생된** 값이다. open-aim은 반대로 **사람이 실제로
체크하는 각에 손으로 찍은** 값이다. 핵심 비교(엔진을 돌리지 않고 zone·각도 수준에서):

### 5.1 수비 홀드는 사이트가 아니라 "전진 각"에 있다 (aimZone / defenderStarts)

공격 드릴의 적(=실측 수비 홀드) 지점을 zone별로 집계하면, **전 맵에서 홀드의 61–92%가 사이트가 아닌
구역**(메인/믹스/엄폐 전진 각)에 있다.

| 맵 | off-site 비율 | 상위 홀드 구역 |
|---|---|---|
| split | **92%** | a-ramps, b-tower, mid-vent, b-garage |
| pearl | 84% | a-dugout, mid-doors, a-main |
| sunset | 82% | b-market, b-boba, a-elbow, a-link |
| lotus | 80% | a-stairs, b-main, a-link |
| abyss | 76% | b-link, a-main, a-tower |
| icebox | 75% | b-yellow, a-rafters, a-screen |
| ascent | 65% | b-main, mid-cubby, a-tree |
| haven | 64% | a-long, a-lobby, a-tower |
| bind | 61% | **a-bath(22)**, a-teleporter, a-lamps, b-garden |

**Bind 구체 사례**: 우리 authored `defenderStarts = [a-site, a-site, b-site, b-site, b-teleporter]`(모두
사이트/텔레포터). 그러나 실측 상위 홀드는 `a-site:24, b-site:23, **a-bath:22**, a-teleporter:8, a-lamps:8,
b-garden:8…` — 수비가 **a-bath(= A 샤워/숏의 전진 각)**를 사이트만큼 강하게 홀드한다. 우리 배치는 사이트
깊숙이 앉아 있어 **오프닝 듀얼에서 전진 홀드 각이 빠져 있다**. (주의: 집계는 드릴 수 가중이지 수비 인원
가중이 아니다 — "a-bath가 상위 홀드 구역"이라는 사실이 요점이고 정확한 비중은 아니다.)

→ 30차 진단의 **"접촉 시점 수적 열세/오프닝 듀얼 0.236"**과 직접 연결: 실제 수비는 전진 각에서 먼저
정보/교전을 가져간다. 우리 `defenderStarts`가 사이트에 스택하면 이 선제 교전이 통째로 빠진다.

### 5.2 설치 후 가드 = 단일 포스트가 아니라 50–130° 크로스파이어 아크 (gaze 38° 진단)

리테이크 드릴(ascent 5, split 8, sunset 4)에서 적 = 설치 후 가드다. 전면 클리어 드릴(봇이 360° 사방에서
등장, bearingSpread≈350°)을 제외한 "CT에서/숏에서 리테이크" 드릴에서, **리테이커가 마주하는 가드들의
방위 스프레드는 ~50–130°(중앙값 ~84°)**다:

```
ascent A retake 51°, B from CT 66–67°
split  A from CT 84°, B from CT 89°, B via ramp 128°
sunset B from Def 92°, A from short 77°
```

즉 실제 설치 후 수비는 **가드를 한 포인트에 두지 않고 ~50–90° 아크로 분산**해 리테이커의 단일 스윙이
전부를 클리어하지 못하게 한다. `plant-gaze.md`가 지목한 "가드가 가장 빠른 anchor→spike 경로 입구 한 점을
조준(`guardPostFor`)"하는 모델은 구조적으로 이 아크를 재현할 수 없다. **38° 평균 오프셋의 크기를 줄이는
것이 아니라, 가드를 2+ 홀더의 아크로 모델링**하는 것이 핵심 레버다(리테이커가 한 스윙으로 못 깨고, 가드도
한 명이 전 lane을 못 봄 → 폭발/해체 밴드가 동시에 맞을 여지).

### 5.3 큰 맵 세이버 사냥 수색 구역 (30차 세션 D)

30차 진단: 큰 맵 폭발 과다는 "공격이 세이버(세이브하는 수비)를 사냥하지 않음". open-aim의 공격 드릴
off-site 홀드 구역이 곧 **수비가 실제로 숨는 곳 = 공격이 설치 후 수색할 후보**다:

| 맵 | 수색 후보 구역(빈도순) |
|---|---|
| haven | a-long, a-lobby, a-tower, c-window, a-sewer, c-garage, c-cubby, c-link |
| icebox | b-yellow, a-rafters, a-screen, b-cubby, a-nest, b-orange, b-hall |
| abyss | b-link, a-main, a-tower, a-bridge, b-danger, b-tower |
| split | a-ramps, b-tower, mid-vent, b-garage, b-back, b-rafters, mid-top |
| sunset | b-market, b-boba, a-elbow, a-link, a-alley, mid-top, mid-courtyard |

`postPlantDecision`에 "리테이크 포기 감지 → 홀더 일부가 이 구역들을 수색"을 넣을 때, 맵별 수색 우선순위를
이 목록으로 줄 수 있다(각 구역은 이미 우리 zone id).

### 5.4 에코 수비 근접 배치 (30차 P0-2)

open-aim은 **경제를 모델링하지 않으므로** 에코 특화 데이터는 직접 없다. 다만 상위 랭크(`endRound`) 단일
홀더 앵커가 전진 각(§5.1)에 있다는 점은 30차가 제안한 **"통제된 러크로 집행 전 5v4"(공격적 에코 픽)**의
위치 후보로 쓸 수 있다 — 에코 수비 1명이 설 전진 각을 `datasets/external/open-aim`의 해당 구역에서 고르면
된다. 우선순위는 낮다(간접 증거).

### 5.5 plantTactics / aimZone 겹침 요약

- `plantSpots`(default/safe/open)와 open-aim의 설치 후 가드 위치는 **같은 사이트 구역**에 안착 — 겹침 양호,
  빠진 사이트 없음. 차이는 "점"의 정확도(우리는 노드 파생, open-aim은 수동).
- `aimZone`/`aim`(수비가 보는 방향): 공격 드릴의 적 프리에임 콘이 **전진 입구를 향하는 좁은 각(예 Ascent A
  Main 53° 콘)**으로 일관 — 우리 aim 방향성(입구를 본다)과 부합. 보강할 것은 방향이 아니라 §5.1의 **깊이
  (전진 홀드)**다.

---

## 6. 반영 제안 (우선순위·크기·손댈 파일)

> 엔진 반영은 다음 묶음 별도 세션. 아래는 그 세션을 위한 설계 지시.

1. **[P0, 중] 전진 수비 홀드 보정** — `defenderStarts`가 사이트에 스택하는 문제. 맵별 실측 전진 홀드
   구역(§5.1)을 authored override로 반영(예 Bind에 `a-bath`/`a-lamps` 앵커 추가). 손댈 곳:
   `datasets/spatial/<map>/<map>.tactics.json`(override)와 파생 규칙 `packages/spatial-engine/src/tactics.ts`.
   게이트: 오프닝 듀얼·에코 셀(30차 P0-2) 재측정. 비 Ascent는 own-geometry 게이트와 함께.

2. **[P0, 큼] 설치 후 가드 = 크로스파이어 아크** — `guardPostFor` 단일 포스트를 2+ 홀더의 ~50–90° 아크로.
   손댈 곳: `packages/round-simulator/src/simulator.ts`(`guardPostFor`), `gaze.ts`. `plant-gaze.md`의 P0-3
   재보정과 같은 묶음(gaze ON 상태에서 폭발/해체 밴드 동시 맞춤). open-aim 리테이크 드릴을 보정 레퍼런스로.

3. **[P0, 중] 세이버 사냥 수색 구역 테이블** — §5.3 맵별 수색 후보를 `postPlantDecision`의 "리테이크 포기 →
   홀더 일부 수색" 레버에 공급. 손댈 곳: `packages/round-simulator`(postPlant 결정), 데이터는
   `datasets/external/open-aim`에서 생성 가능(구역 id 그대로). 30차 세션 D의 `saverHunt` 게이트와 결합.

4. **[P1, 중] holdSpots off-angle 실측 대조** — 우리 derived `holdSpots`를 open-aim 실측 홀드 점과 최근접
   대조해 "빠진 off-angle"을 정량화하고 `OFF_ANGLE_SHARE`/`MIN_SPOTS`(spots.ts) 튜닝 또는 실측 점을
   off-angle 후보로 주입. **엔진 derive 실행 필요**(이 세션은 미실행 — pnpm 미설치). 손댈 곳:
   `packages/spatial-engine/src/spots.ts` + 대조 스크립트.

5. **[P2, 소] 좌표 브리지 재사용** — open-aim↔uu 변환(§4, 8/9 맵 1cm)과 코드명 매핑은 검증된 인프라다.
   다른 외부 트레이너/VOD 좌표를 끌어올 때 `tools/open-aim-import/`의 `make_converter`를 재사용.
   Corrode/Summit은 우리 맵 추가 시 자동 편입.

### 이 세션이 만든 것
- `datasets/external/open-aim/`(index + 맵별 9개, ~1,345점) — 변환된 uu·zone·역할·방위.
- `tools/open-aim-import/import_open_aim.py` — 재현 스크립트(stdlib, 원본 미vendoring).
- 본 문서.

### 미처리·주의
- 엔진 derive(holdSpots/defenderStarts 런타임 값) 미실행 → 점 단위 겹침/빠진 각 정량화는 제안 #4로 이월.
- zone 매핑은 region-level(중심점 최근접). 정밀 노드 매핑은 nav 그래프 투영이 필요.
- 홀드 구역 집계는 드릴 수 가중(수비 인원 가중 아님).
- open-aim 게임 파일(추출 메시)은 읽지 않았고 커밋하지 않았다.
