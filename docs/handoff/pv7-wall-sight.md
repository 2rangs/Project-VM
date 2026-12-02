# Handoff — 벽 너머 시야(wall-sight) 버그 수정 (세션 PV7-E, 브랜치 `claude/pv7-wall-sight`)

작성 2026-12-02. 사용자 보고("수비가 벽 너머로 총을 쏜다") 대응. main `9c093f5`에서 시작.
게이트 기준은 전부 `sim-batch`(실제 로스터 46팀, Ascent 기본 지형), `PYTHON=python3`(jsonschema 설치됨).

## 0. 한 줄

**원인은 벽 관통 메커니즘이 아니라 시야(LoS) 오판.** `lineOfSight`가 두 몸을 각각 가장 가까운 로드맵 노드 하나로 스냅한 뒤 그 **노드쌍**의 측정 가시성(`<map>.vis.json` 1비트)만 보기 때문에, 엄폐물 한 뼘 뒤에 선 몸이 옆의 트인 노드로 스냅되면 "보임"이 된다. 이게 엔진에서 벽 너머로 쏘는 **유일한** 경로다(벽 관통 모델은 없다). 실측: Ascent 교전의 **긍정 시야 11.65~11.81%가 실제로 벽을 통과**, 원인 100%가 이 노드 스냅.

수정은 **실제 좌표 선분을 측정 가시성으로 검증**하는 `Navigator.segmentClear`(커밋 `nav`+`vis`만, 메시·런타임 레이캐스트 없음)를 추가하고 `lineOfSight`에 `wallSight` 옵션으로 통합. 켜면 교전 벽관통 **11.81%→0.00%**. 다만 엔진 상수가 "버그 있는 시야"에 맞춰 보정돼 있어 켜면 교전 분포가 수비 쪽으로 크게 이동 → **Ascent 게이트 미통과**. 그래서 **`MatchConfig.wallSight` 플래그, 기본 OFF**로 머지(상수는 맞추지 않음, 지침대로). 데스크톱 2D 사격선은 플래그와 무관하게 **벽에서 잘리도록** 별도 수정.

## 1. 원인 정량화 (현재 엔진, wallSight OFF)

측정법: `perception-engine`에 `setSightProbe`(디버그 훅, 미설치 시 null 체크 1회·비용 0)를 추가해 **엔진이 실제로 내린 긍정 LoS 결정**을 그대로 받아(몸이 nav 경로를 따라 들고 다니는 진짜 `zoneId` 포함 — `nearestZone` 재계산으로는 ~46% 어긋남), 각 결정의 실제 선분을 `segmentClear`(커밋 vis = 메시 레이캐스트 산물이 진리값)로 재판정. 재현 스크립트: `tools/map-mesh/los/measure-wall-sight.mts`(맵·매치수·own 지형 인자).

| 맵 | 긍정 시야 | **벽관통 %** | 원인(분기별 share) | off<40uu 거짓차단* |
|---|---|---|---|---|
| **Ascent** | 5296 | **11.65 %** | node-vis 스냅 **100 %** | 0.00 % |
| Fracture | 4459 | 8.81 % | node-vis 100 % | 5.90 % |
| Breeze | 5307 | 4.86 % | node-vis 100 % | 0.00 % |
| Sunset | 5753 | 4.80 % | node-vis 100 % | 8.09 % |
| Split | 4648 | 4.00 % | node-vis 100 % | 0.00 % |
| Abyss | 4769 | 3.59 % | node-vis 100 % | 0.11 % |
| Icebox | 5656 | 3.34 % | node-vis 100 % | 0.35 % |
| Haven | 4589 | 2.96 % | node-vis 100 % | 0.00 % |
| Pearl | 5730 | 2.43 % | node-vis 100 % | 0.00 % |
| Bind | 3725 | 2.15 % | node-vis 100 % | 0.19 % |
| Lotus | 4600 | 1.00 % | node-vis 100 % | 0.63 % |

(Ascent는 기본 지형, 나머지는 `--geometry own`, 맵당 8매치. 긍정 시야 수는 매치수에 비례.)

**원인 분해(핵심):**
- **노드 스냅 거짓양성이 전부(100%)다.** 의심했던 폴백 세 갈래 — 같은노드(`na===nb`), 같은구역(`sameZoneAlwaysVisible`), 구역표(`hasLineOfSight`) — 는 실전에서 **거의 발화하지 않는다**(맵당 0~48건, 벽관통 0건). 교전 위치는 거의 로드맵 위(평균 off ~110uu)라 `locateInZone(maxDist 700)`가 항상 노드를 찾고, 폴백으로 안 떨어진다. 즉 버그는 폴백이 아니라 **노드 해상도(간격 3~4.5m)** 자체.
- **off 거리 의존**이 결정적 증거다. 두 몸이 자기 노드에 매우 가까우면(off<40uu) 벽관통이 0.18%(거짓차단 바닥)인데, off 100~200uu(엄폐물 뒤/코너)에서 Ascent 23.1%로 급등. 즉 "노드에서 떨어져 설수록" 스냅이 틀린다 = 실제 벽이다.
- **Ascent가 압도적**(11.65%). 사용자가 Ascent(기본 맵)에서 목격한 이유이자, 게이트(Ascent)가 크게 흔들리는 이유.
- (*) Fracture·Sunset은 off<40에서도 거짓차단이 5.9/8.1%다. 이는 **`segmentClear`의 과차단**(노드 체인 재구성이 코너에서 측면 노드로 튀는 한계)이 그 두 맵 형상에서 섞인 것으로, 보고된 벽관통 수치 일부가 진짜 벽이 아닐 수 있음을 정직히 남긴다. 하드 보장(측정상 막힌 노드쌍을 뚫어 보는 일)은 세 맵(ascent/bind/haven) 단위 테스트에서 0건으로 지킴.

## 2. 수정 — 엔진

### `Navigator.segmentClear(na, nb, a, b)` (`packages/spatial-engine/src/navigation.ts`)
실제 선분 a→b를 ~180uu(노드 간격 절반) 간격으로 샘플링하며 각 샘플을 가장 가까운 노드로 스냅, **인접 스냅 노드 사이의 측정 가시성이 끊기지 않을 것**을 요구한다. 선이 벽을 지나면 근측·원측 노드가 (vis를 만든 바로 그 레이캐스트에서) 서로 안 보이게 측정돼 있어 체인이 끊긴다. 코너에서의 측면 스냅 튐은 "끊긴 노드가 선분 양끝 노드 모두에게도 안 보일 때만 벽"으로 한 번 더 확인해 완화. 커밋 데이터(`nav`+`vis`)만 사용, 틱당 메시 레이캐스트 없음. 비용: 샘플당 해시 locate + 비트 1회, 최대 28샘플.

자체 검증(커밋 vis = 메시 레이캐스트 진리값 대비, 노드쌍 2만 샘플/맵): 정확도 99.2~99.9%, **wallbang(막힘→보임 거짓) 0%**, 과차단(트인→막힘) 0.5~2.6%.

### `lineOfSight`에 `wallSight` 통합 (`packages/perception-engine/src/vision.ts`)
`wallSight` 옵션이 켜지고 맵에 vis가 있으면, 기존 단일 비트(`seesNodes`) 대신 `segmentClear`로 위치 판정을 대체. 노드가 구역 제약으로 off-roadmap이면 제약 없는 `locate`로 한 번 더 스냅한 뒤 판정(구역 폴백도 실좌표로 대체). `params.vision.wallSight` → `canSee` → oracle, `SimConfig.wallSight` → `simulator.lineOf` + `roundPerceptionParams(wallSight)`로 배선. `MatchConfig.wallSight`(기본 OFF) → 라운드 설정으로 전달.

플래그 OFF면 코드 경로가 기존과 동일(아래 게이트에서 byte-identical 확인). 디버그 프로브 `setSightProbe`는 영구 훅으로 남김(분석용, 미설치 시 비용 0).

## 3. 게이트 (Ascent 실제 로스터)

| 조건 | 핵심 8 | 전체 | 전멸/폭발/해체/시간 | 공격 | 오프닝 | 피스톨 | 풀-풀 |
|---|---|---|---|---|---|---|---|
| **OFF 1–160 (기본=main)** | **8/8** | 14/15 | 0.703 / 0.084 / **0.196** / 0.016 | 0.511 | 0.450 | 0.487 | 0.485 |
| **OFF 161–320 (기본=main)** | **8/8** | 13/15 | 0.704 / 0.080 / **0.199** / 0.018 | 0.513 | 0.449 | 0.481 | 0.491 |
| **ON 1–160** | **4/8** | 5/15 | 0.699 / 0.035 / **0.226** / 0.039 | **0.329** | **0.241** | 0.362 | 0.345 |
| **ON 161–320** | **4/8** | 5/15 | 0.716 / 0.033 / 0.209 / 0.042 | **0.325** | — | 0.359 | — |

- **OFF = main과 동일(양 구간).** 1–160 14/15·핵심 8/8(유일 실패 semi-eco 0.981, main과 동일), 161–320 13/15·핵심 8/8. 리팩터가 기본 경로를 바꾸지 않음을 실증.
- **ON은 게이트 미통과(5/15).** 공격 승률 0.511→**0.329**, 오프닝 듀얼 0.450→**0.241**, 해체 0.196→**0.226(상한 0.200 초과)**, 폭발 0.084→0.035. 161–320도 공격 0.325로 동일 양상.
- **원인(정직):** wallSight가 긍정 시야를 ~19% 줄이고(벽관통 11.8%p 제거 + 다운스트림), 그 손실이 **공격 쪽에 집중**된다 — 사이트에 진입하는 공격수는 트인 선에서만 수비를 보게 돼, 각을 잡고 선 수비가 유리해진다(현실적이긴 하나 과하다). 엔진 상수(damageCarryover 0.6, 크로스파이어 기울기, 피크 우위 등)가 전부 **버그 있는 시야로 Ascent에서 보정**됐기 때문. 지침대로 **상수를 맞추지 않고** 플래그 OFF로 둠. 재보정은 후속(§6).

### 3b. 큰 맵(own geometry) — Bind, 60매치, `--no-validate`

| | 공격 승률 | 전멸 | 해체 | 폭발 |
|---|---|---|---|---|
| OFF | 33.9 % | 71.6 % | 13.6 % | 8.9 % |
| ON | 35.4 % | 69.8 % | 14.9 % | **9.3 %** |

own 지형에선 효과가 작고(공격 +1.5%p, 폭발 +0.4%p) 오히려 공격이 약간 오른다. **큰 회귀는 Ascent 보정 특유**임을 뒷받침(own 지형은 보정 대상이 아님).

## 4. 성능 (ms/round)

`round-simulator` 1,000 합성 라운드:

| | ms/round | 비고 |
|---|---|---|
| OFF (기본) | 34.65 | 기본 경로 변화 없음 |
| ON | 33.89 | **-2.2 %** (시야 감소로 교전·연산 감소가 샘플링 비용 상쇄) |

저사양 +10% 상한 **통과**(오히려 음수). 기본 OFF라 기본 경로 비용은 0.

## 5. 수정 — 데스크톱 표시

2D 전술맵(`MatchStage.ts`)은 관측자→적 **사격선을 디스플레이 좌표 직선**으로 그어, 엔진이 벽 너머로 봤거나 보간 위치가 벽을 스치면 선이 벽을 넘어 보였다. `sightline.ts`에 순수 헬퍼 `sightClip`(기존 미니맵 벽 마스크/로드맵 floor로 선분을 첫 벽에서 자름)을 추가하고, 사격선을 이 클립점까지만 그리도록 수정. **플래그와 무관하게** 화면상 선이 벽을 넘지 않는다. 적 아이콘(엔진이 "봄"으로 친 접점)은 그대로 둬 접촉 정보는 유지. 3D 팀캠의 "spotted marker"(`depthTest:false`, 의도적 상시표시)는 접점 표식이라 손대지 않음. 단위 테스트 추가(`apps/desktop/test/matchday/sightline.test.ts`).

## 6. 벽 관통(wallbang) 조사 — 범위 밖 (구현 안 함)

- 무기별 `wallPenetration`(Low/Med/High)은 `game-data`(types.ts:16, 카탈로그 스키마)에 **있으나 엔진이 쓰지 않는다**.
- 관통을 구현하려면 **표면별 두께 + 재질(관통 가능/불가)** 이 필요한데, 이는 **맵 메시의 재질 정보**(예: Breeze extract-stats `materials: 452`)에 있고 **커밋돼 있지 않다**. 커밋된 `objects.json`은 breakables=[]·doors만, `vis.json`/los-matrix는 이진 occluder(재질 없음).
- 따라서 **커밋 데이터로는 관통 구현 불가**. 데이터 경로(메시 재질, 또는 open-aim `<map>.collision.json`의 killSets/noCollision 집합 — PV7-F가 측정 중)만 문서화하고 미구현으로 둔다.

## 7. 플래그·배선 요약

| 심볼 | 기본 | 켜기 |
|---|---|---|
| `PerceptionParams.vision.wallSight` | off | `canSee`가 `lineOfSight`에 `wallSight:true` 전달 |
| `SightOptions.wallSight` | off | `lineOfSight`가 `segmentClear` 사용 |
| `SimConfig.wallSight` | **false** | `simulator.lineOf` + 라운드 perception |
| `MatchConfig.wallSight` | **off** | `--wall-sight`(sim-batch), 앱 설정 |
| `SimConfig.attackPreaim` / `MatchConfig.attackPreaim` | **off** | `--attack-preaim`(sim-batch): 맵센스 프리에임 보정(§9) |

측정 재현: `npx tsx tools/map-mesh/los/measure-wall-sight.mts <Map> <matches> [own] [seedStart]`(벽관통 비율).
메커니즘 분해: `npx tsx tools/map-mesh/los/decompose-wall-sight.mts <Map> <matches> [own] [seedStart] [--preaim]`.
A/B 게이트: `sim-batch --wall-sight` / `--wall-sight --attack-preaim` / (기본 off).

## 8. 테스트

- 루트 `pnpm test` 324 통과(+ perception LoS wallSight 2, spatial segmentClear 4).
- `spatial-engine` 457 통과. 데스크톱 unit 80 / matchday 176 / engine 10 통과. e2e: _실행 결과 기록_.
- 단위 테스트: 벽 뒤 좌표쌍=안 보임(segmentClear false·wallSight로 뚫림 차단), 트인 쌍=보임; 디스플레이 사격선 클립.

## 9. wallSight ON 공격 붕괴 메커니즘 분해 (오케스트레이터 후속)

`traceEngagements`로 OFF/ON 교전을 분해(Ascent 실로스터, 24~30매치, 시드 1·161 재현). 도구: `tools/map-mesh/los/decompose-wall-sight.mts`.

| 지표 | OFF | ON | Δ |
|---|---|---|---|
| 공격 라운드 승 | 48~51 % | 32~36 % | **−16 pp** |
| 오프닝 듀얼 공격 승 | 43~47 % | 23~25 % | **−21 pp** |
| 첫발견: mutual | **67 %** | 43 % | −24 pp |
| 첫발견: **수비 선발견** | 29 % | **55 %** | **+26 pp** |
| 첫발견: 공격 선발견 | 3.6 % | 1.8 % | −2 pp |
| **수비 preAim(각 잡은 홀드)** | 0.6 % | **28 %** | **+27 pp** |
| 수비선발견 조건부 공격승 | 53 % | 37 % | −16 pp |
| 첫발견 거리(평균) | 19.0 m | 18.8 m | ~0 |
| duels/round | 7.1 | 7.0 | ~0 |
| 프리플랜트(carried) 공격승 | 44 % | 35 % | −9 pp |

**메커니즘(결론):** 거짓 벽 너머 시야가 사라지자, **움직이는 공격수가 각 잡은 수비를 "동시에" 보던 mutual 교전이 "수비 선발견 + 수비 preAim"으로 전환**된다(수비 선발견 +26pp, 수비 preAim +27pp). 그러면 엔진의 홀드/피커 우위 모델이 수비에게 오프닝을 넘긴다. 거리·교전수·공격 선발견은 불변 → "누가 먼저 보느냐"만 바뀐 것. 손실은 **프리플랜트 블라인드 진입**에 집중. 즉 **공격 정책이 벽 너머 정보로 홀드 각을 "미리 클리어"해 동등 교전으로 만들던 것을, 대체 수단(맵 지식 프리에임·유틸·트레이드) 없이 잃은 것**이 붕괴의 원인이다(실제 게임에선 공격이 유틸·크로스헤어 선배치·트레이드로 푼다 — 여기선 스킬 기본 OFF).

### 레버 (둘 다 기본 OFF, wallSight-ON 보정용, open-aim 근거, 상수 피팅 없음)

**L1 `attackPreaim` (맵센스 프리에임):** 각 잡은 수비에 블라인드 진입하는 공격수에게 맵 지식 기반 크로스헤어 선배치로 surprise 지연을 할인(infoWeight처럼, 하한 `ATTACK_MAPSENSE_PREAIM=0.35`). `toCombatant` surprise `base` 1줄, 공격·이동·정지홀더 상대만. 근거: open-aim `peekFacing` 고정 pre-aim 각.

**L2 `entryTrade` (엔트리 트레이드):** 듀얼 사망 시 킬러 위치를 패자 팀 intel에 높은 신뢰도로 주입 → 다음 아군이 그 킬러와의 듀얼을 프리에임 트레이드 스윙(infoWeight)으로. 킬 처리부 1블록. 근거: open-aim 트레이드(아군 사망 → ~1s 내 스윙, kill당 1회); 스윙 윈도우 = info 반감기(infoWindowMs).

**측정 — ON 기준 회복(Ascent 24매치, 공격 라운드승 / 오프닝 듀얼승):**

| 조건 | 공격승 | 오프닝승 | 공격갭 회복 | 오프닝갭 회복 |
|---|---|---|---|---|
| OFF | 50.5 % | 46.2 % | (기준) | (기준) |
| ON (wallSight) | 32.9 % | 23.3 % | 0 % | 0 % |
| ON + attackPreaim | 36.1 % | 25.6 % | 18 % | 10 % |
| ON + entryTrade | 34.6 % | 25.4 % | 10 % | 9 % |
| **ON + 둘 다** | **37.5 %** | **26.5 %** | **26 %** | **14 %** |

**결론(정직):** 두 레버는 가산적·원리 기반이지만 **합쳐도 공격 갭의 ~26%, 오프닝의 ~14%만 회복**한다. 나머지 ~3/4는 reaction/info 레버로 못 메우는 **구조적 원인**:
1. **홀더 preAim 자세 이점** — 크로스헤어가 준비돼 명중 타이밍/정확도에서 앞서는 것(combat posture)은 surprise 지연·트레이드 콜로 상쇄되지 않는다. 이를 줄이려면 gaze/combat의 posture(aimOffset) 수준 개입 필요(PV7-F 좌표).
2. **유틸 부재** — 실제 VALORANT에서 공격이 각 잡은 홀드를 푸는 1차 수단은 플래시·연막·리콜이다. 스킬 기본 OFF에서는 그 수단이 없어, 벽 정확 시야 + 스킬 OFF 조합은 **구조적으로 수비 쪽**이다(실제로도 유틸 없는 피스톨·에코 진입은 수비 유리). 스킬 ON 묶음은 이번 범위 밖(사용자 보류).

즉 **wallSight ON 기본화는 reaction 레버 추가만으로는 불가**하며, posture 수준 프리에임 + 유틸(스킬) + 재적합을 함께 가야 한다. 억지 상수 조정은 하지 않음.

두 레버 모두 플래그 OFF라 기본 경로 byte-identical(round-simulator 172·루트 324 테스트 통과, perf 32.24 ms/round 불변).

### vis 자체 오판 (PV7-F 측정) — 재생성 타당성

PV7-F가 open-aim 실충돌 메시로 측정한 우리 커밋 `vis.json`의 false_sight: haven 2.6%·pearl 6.0%·sunset 7.6%·ascent 7.7%(양호) / split 15.6%·bind 20.1%(동일층 누락 벽) / icebox 37.0%·lotus 51.2%(층간 수직 관통). segmentClear는 vis에 의존하므로 노드 스냅은 고쳐도 **vis 자체 오류는 남는다**.
- **근본 원인(파이프라인 코드 조사):** `vis_map.py`의 occluder는 `solid_k & ~see_k`이고 `measure_map.py`에서 바닥(`floor_ok`)·천장(수평 하향면)은 `solid`(비 foliage)라 occluder에 **포함된다**. 즉 파이프라인 로직은 바닥/천장을 막는다 → icebox/lotus 수직 관통과 bind/split 동일층 누수는 **그 맵들의 메시 자체가 층 슬래브·동일층 벽을 빠뜨린 것**(메시 불완전)이지 파이프라인 버그가 아니다.
- **재생성 타당성:** vis 재생성은 그 맵들의 **메시 개선**이 전제이며, 메시(`datasets/spatial/<map>/mesh/{raw,derived}`)는 **이 컨테이너·레포에 없다**(사용자 assets, 커밋 금지). 따라서 여기서 재생성 불가. 커밋 데이터만으로의 층간 mitigation은 실제 수직 오버룩(사이트 위 조망)을 과차단할 위험이 커 보류.
- **권장:** 메시 접근 가능한 세션/사용자가 (1) icebox/lotus 층 슬래브(바닥/천장) 삼각형이 메시에 있는지 확인·보강, (2) bind/split 동일층 벽 밀도 보강 후 `vis_map.py`로 재생성. 그 전/후 false_sight는 `tools/open-aim-import/collision_oracle.py`(open-aim 세션 로컬 클론, 커밋 금지)로 재측정. open-aim 2.5GB 클론은 디스크·중복 이유로 이 세션에선 생략, PV7-F 수치를 기준으로 사용.

## 10. 병렬 세션 주의

PV7-C(조합 전술)·PV7-D(선수 성향)·PV7-F(open-aim 깊이)가 엔진을 만진다. 머지 전 최신 main merge. wallSight 재보정(§3 ON 상수 재적합)은 그 세션들과 충돌 가능하니 **별도 후속**으로, 본 머지는 플래그 OFF(동작 불변)만 넣는다.
