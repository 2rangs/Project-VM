# Handoff — 시뮬레이터 성능 최적화 + 검증된 라이브러리 평가 (브랜치 `claude/pv7-sim-perf`)

작성 2026-12-03. main `0a9bfe3`에서 시작. 두 갈래를 분리했다.

- **A. 결과 동일(byte-identical) 최적화** — 기본 ON. 같은 시드 → 같은 출력임을 해시로 증명.
- **B. 충실도용 검증 라이브러리** — 플래그 뒤, 기본 OFF(게이트 양 구간 통과 시에만 기본 ON).

## 0. 한 줄

<!-- NUMBERS: filled from the locked runs (§3, §4) -->

## 1. 바꾼 파일

| 파일 | 영역 | 내용 |
|---|---|---|
| `packages/spatial-engine/src/navigation.ts` | spatial (내 영역) | `locate`/`locateInZone` 가속(아래 §2.1), `segmentClear` 샘플 객체 할당 제거 |
| `packages/spatial-engine/test/locate-identity.test.ts` | 신규 테스트 | 원래 알고리즘(참조 구현) 대비 11맵 전부 무작위 점 2,500×6 질의 불일치 0 |
| `tools/data-validator/scripts/sim-batch.mts` | tools | `--workers N`(worker_threads 풀, 결과는 매치 순서대로 소비), `--sight-table` |
| `tools/data-validator/scripts/sim-batch-worker.mts` | tools 신규 | 워커: `runMatch(config)` → 구조화 복제로 반환 |
| `apps/desktop/src/main/career-host.ts` | **영역 밖(데스크톱 main)** | 커리어 "다른 경기 시뮬" 엔진 워커 풀(결과는 요청 순서) |
| `packages/match-runner/src/setup.ts` | **영역 밖(match-runner)** | `loadSpatial(mapId, sightTable)` — 기본 `"art"` 불변 |
| `packages/match-runner/src/match.ts` | **영역 밖(match-runner)** | `MatchConfig.sightTable` 필드 1개 + `loadSpatial` 호출 인자 1개(2줄) |
| `packages/match-runner/test/sight-table.test.ts` | 신규 테스트 | 기본=art, pawn 로드, 테이블 없는 맵은 art로 폴백 |
| `tools/map-mesh/los/build-vis-bvh.mjs` | tools 신규 | three-mesh-bvh로 노드쌍 시야표 생성(B) |
| `datasets/spatial/<8맵>/<map>.vis-pawn.json` | 데이터 신규 | 노드쌍 1비트(지오메트리 없음) |
| `docs/THIRD_PARTY_NOTICES.md` | 문서 | three/three-mesh-bvh(MIT) 도구 사용 고지 |

match.ts는 agent-comps 세션이 편집 중이므로 변경을 2줄(필드 선언, 호출 인자)로 한정했다. 병합 충돌 시 그대로 재적용하면 된다.

## 2. A — 결과 동일 최적화

### 2.1 `locate` / `locateInZone`
- `locate`는 해시 셀 (2r+1)²개를 Map으로 조회하며 노드마다 `Math.hypot`을 계산했다. 이제 **셀·반경별로 후보 노드를 Int32Array 하나로 평탄화해 메모**하고, `max(|dx|,|dy|)`가 컷오프나 현재 최고 점수보다 크면 hypot을 건너뛴다.
- 동일성 근거: `hypot(dx,dy) ≥ max(|dx|,|dy|)`(V8 구현은 max·sqrt(1+…)로 계산 → 항상 성립), `score ≥ d`. 그러므로 건너뛴 노드는 선택될 수도, 동점이 될 수도 없다. 답은 (점수, 노드 번호)의 최솟값이라 스캔 순서와 무관. `locateInZone`은 동점 시 먼저 나온 노드 규칙을 그대로 두기 위해 **엄격한 `>`** 로만 가지치기하고 파일 순서를 유지.
- `Math.hypot` 자체는 바꾸지 않았다(이전 perf 핸드오프: `Math.sqrt`로 바꾸면 ~38% 확률로 1 ULP 차이 → 시뮬 발산).

### 2.2 병렬화
- **sim-batch**: `--workers N`(기본 `min(4, 코어-1)`, 1이면 기존 단일 프로세스). 매치는 MatchConfig(시드 포함)의 순수 함수이고 부모가 결과를 **매치 순서대로** 소비하므로 번들·리포트가 N과 무관하게 동일.
- **데스크톱 커리어**: `CareerSimHost`가 엔진 워커 1개 → 풀(기본 `min(3, 코어/2)`, 4코어=2개, `PV_CAREER_WORKERS`로 조정). 워커당 RSS ~150–340 MB라 저사양을 고려해 상한 3. 결과는 요청 순서로 배열에 채움 → 커리어가 보는 결과 동일. 타임아웃 시 기존처럼 그 날 배치 전체가 실패(렌더러가 quick 추정으로 대체).

## 3. A — 측정 / 동일성 증명

<!-- job 1 (seeds 1–40, base vs head w1 vs head w4) and profiles -->

## 4. B — 라이브러리 평가

| 후보 | 라이선스 | 결론 |
|---|---|---|
| **three-mesh-bvh 0.8.3** (+three 0.170) | MIT | **도입(오프라인 도구)**: 인게임 충돌 메시(open-aim `pawn`)로 노드쌍 시야표 재측정. 런타임 메시 레이캐스트는 불가 — 메시는 게임 파생이라 커밋 금지, 엔진이 레포만으로 재현돼야 함 |
| recast-navigation-js (Recast/Detour) | MIT / zlib | **미도입**. 선행 측정(`docs/research/NAVIGATION_ENGINE.md`, `ascent-mesh.md`): 우리 아트 메시로 Ascent 연결 27%(22구역 중 3), 로드맵은 100%·벽충돌 0. navmesh는 걷는 면 폴리곤 = 커밋 불가 데이터. pawn 충돌 메시로 다시 만들 수는 있으나 역시 커밋 불가 → 런타임 자기완결 위반 |
| open-aim 가감속(가속 13.5, 감속 34 m/s²) 고정 틱 운동학 | MIT(상수) | **미도입(권고만)**. 우리 이동은 등속 + 교전의 `stopMs`(combat-engine, run 260 ms)로 정지 비용을 모델링. open-aim 물리 정지는 ~160 ms. 반영하려면 combat-engine `stopMs`를 건드려야 하는데 attr-hooks 세션이 그 파일을 편집 중 → 충돌 회피. 후속 과제 |

### 4.1 `vis-pawn` 시야표 (three-mesh-bvh)

`tools/map-mesh/los/build-vis-bvh.mjs` — `vis_map.py`와 같은 규칙(눈 160uu, 가슴 110uu, 46 m, 어느 쪽 눈이든 상대 눈/가슴을 보면 가시), 끝점 50uu 이내 충돌 무시(`collision_oracle.py`와 동일). open-aim 좌표 변환 `uu=(-Z·100, X·100, Y·100)`. 충돌 파일은 경로 인자(기본 `~/ProjectV-assets/open-aim/repo/app/site/aim-maps/<code>.collision.json`).

기존 아트 메시 시야표 대비(= OPEN_AIM_DEEP.md §1 오라클 측정을 BVH로 재현, 수치 일치로 좌표 정렬 검증):

| 맵 | 아트표 가시쌍 | 그중 실제 벽 통과 | (오라클) | 아트표가 막았지만 실제 보임 |
|---|---:|---:|---:|---:|
| ascent | 73,041 | **7.8 %** | 7.7 % | 2,088 |
| lotus | 89,298 | **50.1 %** | 51.2 % | 6,001 |
| icebox | 187,486 | **37.0 %** | 37.0 % | 14,284 |
| bind | 42,801 | **19.9 %** | 20.1 % | 3,243 |
| split | 33,839 | **15.4 %** | 15.6 % | 1,230 |
| sunset | 28,494 | 7.4 % | 7.6 % | 89 |
| pearl | 30,038 | 5.6 % | 6.0 % | 57 |
| haven | 20,372 | 2.8 % | 2.6 % | 1,829 |

abyss·breeze·fracture는 open-aim에 충돌 파일이 없어 `sightTable:"pawn"`이어도 아트표를 쓴다. 생성 시간은 맵당 16–70 s(무부하 기준; 이 세션은 부하 ~270에서 icebox 50분).

**커밋 판단(메인 세션 확인 요망)**: 산출물은 노드쌍당 1비트(형상 없음)로, 이미 커밋돼 있는 `<map>.vis.json`(사용자 제공 게임 파생 .blend에서 측정)과 같은 성격의 파생 사실이다. 메시는 커밋하지 않았다. 원치 않으면 `datasets/spatial/*/*.vis-pawn.json`만 빼면 되고, 플래그는 자동으로 아트표로 폴백한다.

### 4.2 게이트

<!-- gate numbers -->

## 5. 재실행

- 동일성 단위: `cd packages/spatial-engine && npx vitest run test/locate-identity.test.ts`
- 배치 해시: `node <scratch>/hash.mjs A.json B.json` — 번들의 `{engine, rounds}` SHA-256(`meta.generatedAt` 제외)
- 게이트: `PYTHON=<venv> npx tsx tools/data-validator/scripts/sim-batch.mts --matches 160 --seed-start 1 --workers 4 --python <venv>/bin/python --out A.json --report A` (+ `--seed-start 161`, `--sight-table pawn`)
- 시야표 재생성: `node tools/map-mesh/los/build-vis-bvh.mjs --map lotus --compare [--three-dir <three·three-mesh-bvh가 설치된 디렉터리>]`

## 6. 남은 일

<!-- filled at the end -->
