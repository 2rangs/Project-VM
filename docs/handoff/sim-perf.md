# Handoff — 시뮬레이터 성능 최적화 + 검증된 라이브러리 평가 (브랜치 `claude/pv7-sim-perf`)

작성 2026-12-07. `df34395`에서 시작, **origin/main `70290b9`(attr-fill 포함) 병합 후** 모든 측정을 다시 했다
(병합 커밋 `f4251d9`; 이후 최적화 2커밋). 두 갈래를 분리했다.

- **A. 결과 동일(byte-identical) 최적화** — 기본 ON. 같은 시드 → 같은 출력임을 해시와 게이트 리포트로 증명.
- **B. 충실도용 검증 라이브러리** — 플래그 뒤, 기본 OFF.

## 0. 한 줄

- **엔진 단일 스레드 −23 %**(같은 시드 1–40, base/head 교대 2회: 74.1 s → 57.0 s, 11.5 → 14.9 라운드/s),
  **perf 픽스처 −20 %**(39.2 → 31.3 ms/라운드), **커리어 엔진 시리즈 −28~−34 %**(league 시즌 13.1 → 9.4 분, full 65.1 → 43.8 분, 워커 1개 기준).
- **sim-batch 워커 풀**(기본 `min(2, 코어/2)`): 160매치 게이트 한 번이 main 직렬 ~296 s → **118 s(2.5×)**.
- **동일성**: 시드 1–40 번들 해시 base = head(워커 1) = head(워커 4) 동일, **160매치 게이트 두 구간(1–160, 161–320) 번들 해시 동일 + 리포트(.md/.json/.engine.json)가 생성 시각 외 완전 동일**.
- **B**: three-mesh-bvh로 인게임 충돌 메시 기준 시야표(`vis-pawn`)를 만들었다. 오라클 측정과 일치(lotus 50.1 %, icebox 37.0 % 등).
  `sightTable:"pawn"`은 **Ascent 게이트를 두 구간 모두 통과하고 기본보다 더 통과**(15/15, 14/15 vs 14/15, 13/15)하지만,
  자기 지형(커리어 기본)에서 Icebox·Bind 공격 승률을 더 낮춰(−3.9pp, −1.9pp) **기본은 OFF로 두고 결정을 메인 세션에 넘긴다**(§4.2).

## 1. 바꾼 파일

| 파일 | 영역 | 내용 |
|---|---|---|
| `packages/spatial-engine/src/navigation.ts` | spatial | `locate`/`locateInZone` 가속, A* 버퍼 재사용·휴리스틱 메모, 구역 간선 메모, `segmentClear` 샘플 할당 제거 |
| `packages/spatial-engine/test/locate-identity.test.ts` | 신규 테스트 | 원래 스캔(참조 구현) 대비 11맵 무작위 질의 불일치 0 |
| `packages/perception-engine/src/oracle.ts` | perception | 월드(=1 지각 틱)당 vision context 1개, 소리 원천 목록 1개(관찰자마다 재생성하던 것) |
| `tools/data-validator/scripts/sim-batch.mts` | tools | `--workers N`, `--sight-table` |
| `tools/data-validator/scripts/sim-batch-worker.mts`, `sim-batch-worker.mjs` | tools 신규 | 워커 본체 / tsx 등록 부트스트랩(`--import tsx` 로더는 워커 스레드로 안 넘어감) |
| `tools/data-validator/scripts/bundle-hash.mjs` | tools 신규 | 번들 `{engine, rounds}` SHA-256(동일성 확인용) |
| `apps/desktop/src/main/career-host.ts` | **영역 밖(데스크톱 main)** | 커리어 "다른 경기 시뮬" 엔진 워커 풀(결과는 요청 순서) |
| `packages/match-runner/src/setup.ts` | **영역 밖(match-runner)** | `loadSpatial(mapId, sightTable)` — 기본 `"art"` 불변 |
| `packages/match-runner/src/match.ts` | **영역 밖(match-runner)** | `MatchConfig.sightTable` 필드 + `loadSpatial` 호출 인자(2곳) |
| `packages/match-runner/test/sight-table.test.ts` | 신규 테스트 | 기본=art, pawn 로드, 테이블 없는 맵은 art 폴백 |
| `tools/map-mesh/los/build-vis-bvh.mjs` | tools 신규 | three-mesh-bvh로 노드쌍 시야표 생성(B) |
| `datasets/spatial/<8맵>/<map>.vis-pawn.json` | 데이터 신규 | 노드쌍 1비트(형상 없음), 합계 ~1.1 MB |
| `docs/THIRD_PARTY_NOTICES.md` | 문서 | three/three-mesh-bvh(MIT) 도구 사용 고지 |

match.ts(agent-comps)·oracle.ts(ability-mechanics) 변경은 몇 줄로 한정했다. 충돌 시 그대로 재적용하면 된다.

## 2. A — 결과 동일 최적화

프로파일(시드 1–6, 120라운드, `node --cpu-prof`, head 기준 포함 시간): 지각 17 %, A* `search` 15 %, 바이 페이즈 15 %,
정책 결정 23 %(team-engine — 다른 세션 영역이라 손대지 않음), `nearestZone`→`locate` 6 %. base 대비 같은 작업 CPU 24.0 s → 18.5 s.

### 2.1 `locate` / `locateInZone` (자기 시간 9.7 % → ~2.5 %)
- 해시 셀 (2r+1)²개를 Map으로 조회하던 것을 **셀·반경별 후보 노드 Int32Array로 평탄화해 메모**하고, `max(|dx|,|dy|)`가 컷오프나
  현재 최고 점수보다 크면 `Math.hypot`을 건너뛴다.
- 동일성 근거: `hypot(dx,dy) ≥ max(|dx|,|dy|)`(V8은 max·sqrt(1+…)로 계산), `score ≥ d` → 건너뛴 노드는 선택도 동점도 될 수 없다.
  `locate`의 답은 (점수, 노드 번호) 최솟값이라 스캔 순서 무관. `locateInZone`은 "동점이면 먼저 나온 노드" 규칙을 지키려고
  **엄격한 `>`** 로만 가지치기하고 파일 순서를 유지. `Math.hypot` 자체는 그대로(`Math.sqrt`로 바꾸면 ~38 % 확률로 1 ULP 차이).

### 2.2 A* / 바이 페이즈
- `search`: 노드 수 크기 배열 4개 + 힙을 탐색마다 새로 만들던 것을 **재사용**(같은 초기값으로 리셋). 비용 콜백이 다시 길찾기를
  하면(중첩) 새 버퍼를 쓴다. 휴리스틱 `dist(i,g)/vmax`는 **목표 노드별로 메모**(같은 값; 512개 목표 넘으면 비움).
- `NavBlockers.addZone`: 바이 페이즈가 라운드마다 양 팀 ~20개 구역을 막으며 **모든 걷기 간선을 매번 스캔**했다 →
  `Navigator.zoneEdges(zone)`로 구역당 1회 계산·메모(읽기 전용 공유).

### 2.3 지각(oracle)
- `canSee` 쌍마다 만들던 vision context, 관찰자마다 만들던 소리 원천 목록을 **월드 객체당 1회**로. oracle이 이미 쓰던
  per-world 메모(연막·노드 위치)와 같은 전제(한 지각 패스 동안 월드는 불변; 호출자는 매 틱 새 월드를 만든다).

### 2.4 병렬화
- **sim-batch** `--workers N`(기본 `min(2, 코어/2)` — 공유 머신 부하 고려, 잠금 안에서 2개 이하 규칙, 1이면 기존 단일 프로세스). 매치는 MatchConfig(시드 포함)의
  순수 함수이고 부모가 결과를 **매치 순서대로** 소비하므로 N과 무관하게 번들·리포트 동일(아래 증명). 워커는 구조화 복제로 MatchResult 전체를
  돌려주고 부모가 기존 코드 그대로 집계한다. 환경변수(`PV_ENGINE_ESTIMATES` 등)는 워커에 상속된다.
- **데스크톱 커리어**: `CareerSimHost`가 엔진 워커 1개 → 풀(기본 `min(3, 코어/2)`, 4코어=2, 8코어=3, `PV_CAREER_WORKERS`로 조정).
  워커당 RSS ~150–340 MB라 저사양 고려 상한 3. 결과는 요청 인덱스에 채워 순서 동일, 진행률 `done`은 완료 수. 시리즈 하나가 타임아웃되면
  기존처럼 그 날 배치 전체가 실패(렌더러가 quick 추정으로 대체). **Electron에서 실측은 안 했다**(e2e 미실행, §6).

## 3. A — 측정 / 동일성 증명

모든 시간 측정은 `heavy-run.sh` 잠금 안에서 base/head를 연달아 실행. base = origin/main `70290b9` 스냅샷(자기 sim-batch), head = 이 브랜치 스냅샷.

| 측정 | base | head | 변화 |
|---|---:|---:|---:|
| sim-batch 시드 1–40, 직렬, 교대 2회(849라운드) | 75.5 / 72.6 s | 56.8 / 57.1 s | **−23 %** (11.5 → 14.9 라운드/s) |
| `round-simulator` perf 픽스처 1,000라운드 | 39.22 ms/라운드 | 31.26 ms/라운드 | **−20 %** (25.5 → 32.0 라운드/s), 공격 승률 0.530 = 0.530 |
| CPU 프로파일 시드 1–6 | 24.0 s | 18.5 s | −23 % |
| 160매치 게이트(워커 4, 양쪽 같은 풀), 1–160 / 161–320 | 159.8 / 145.4 s | 117.6 / 115.8 s | −26 % / −20 % |
| 160매치: main 직렬(1–40 측정에서 환산 ~1.85 s/매치) vs head 워커 4 | ~296 s | 117.6 s | **2.5×** |
| 커리어 엔진 s/시리즈 (league / international / other) | 8.47 / 8.43 / 7.43 | 6.08 / 5.57 / 4.91 | **−28 / −34 / −34 %** |
| 커리어 시즌(워커 1개 환산) league / full 깊이 | 13.1 / 65.1 분 | 9.4 / 43.8 분 | −28 / −33 % (+ 데스크톱 풀로 최대 ÷3, 미실측) |

(같은 잠금 안의 첫 40매치 측정 한 번은 head 110 s로 튀었다 — 다른 측정들과 모순되는 단발 잡음이라 교대 반복으로 재측정했다.)

**동일성 증명** (`bundle-hash.mjs`, 번들 `{engine, rounds}` SHA-256):

| 실행 | 해시 |
|---|---|
| 시드 1–40: base, head 워커1, head 워커4, 교대 반복 4회 | 전부 `d22dd7b1…068c` |
| 160매치 1–160: base / head | `239b4af7…fd9d` = `239b4af7…fd9d` |
| 160매치 161–320: base / head | `94245113…367a` = `94245113…367a` |

**두 번째 main 병합(`61d03fe`: ability-mechanics·attr-hooks·IGL·fm-ui, 병합 커밋 `e3ab362`) 후 재확인**(잠금 안):

| 실행 | base(origin/main 61d03fe) | head | 해시 |
|---|---:|---:|---|
| 시드 1–40 기본, 직렬 / 워커 1 / 워커 2 | 74.2 s | 60.1 s / 45.5 s | 셋 다 `d22dd7b1…068c` |
| 시드 1–20, `--abilities --ability-mechanics`, Bind 자기 지형 | 47.8 s(직렬) | 24.3 s(워커 2) | `24647014…c93d` = `24647014…c93d` |

게이트 리포트 `.md`/`.json`/`.engine.json`: base와 head의 diff는 `generatedAt` 두 줄뿐. 판정 1–160 **14/15**, 161–320 **13/15**로 base와 같다
(실패 항목도 동일: semi-vs-eco, 161–320은 full-vs-eco 추가 — main 그대로).
단위 테스트: spatial-engine 468, perception-engine 34, match-runner 161, round-simulator 182(perf 제외) 전부 통과, 데스크톱 `tsc` 통과.

## 4. B — 라이브러리 평가

| 후보 | 라이선스 | 결론 |
|---|---|---|
| **three-mesh-bvh 0.8.3** (+three 0.170) | MIT | **도입(오프라인 도구)**: 인게임 충돌 메시(open-aim `pawn`)로 노드쌍 시야표 재측정. 런타임 메시 레이캐스트는 불가 — 메시는 게임 파생이라 커밋 금지, 엔진이 레포만으로 재현돼야 함. 새 의존성 없음(데스크톱 의존성 재사용) |
| recast-navigation-js (Recast/Detour) | MIT / zlib | **미도입**. 선행 측정(`docs/research/NAVIGATION_ENGINE.md`, `ascent-mesh.md`): 아트 메시로 Ascent 연결 27 %, 로드맵은 100 %·벽충돌 0. navmesh는 걷는 면 폴리곤 = 커밋 불가 데이터. pawn 메시로 다시 만들 수는 있으나 역시 커밋 불가 → 런타임 자기완결 위반. 길찾기 성능은 §2.2로 해결(A*는 이미 결정적·빠름) |
| open-aim 가감속(가속 13.5, 감속 34 m/s²) 고정 틱 운동학 | MIT(상수) | **미도입(권고)**. 우리 이동은 등속 + 교전의 `stopMs`(combat-engine, run 260 ms)로 정지 비용을 모델링. open-aim 물리 정지는 ~160 ms. 반영하려면 combat-engine을 건드려야 하는데 attr-hooks 세션이 편집 중 → 후속 과제 |

### 4.1 `vis-pawn` 시야표 (three-mesh-bvh)

`tools/map-mesh/los/build-vis-bvh.mjs` — `vis_map.py`와 같은 규칙(눈 160uu, 가슴 110uu, 46 m, 어느 쪽 눈이든 상대 눈/가슴을 보면 가시),
끝점 50uu 이내 충돌 무시(`collision_oracle.py`와 동일). 좌표 변환 `uu=(-Z·100, X·100, Y·100)`. 충돌 파일은 경로 인자
(기본 `~/ProjectV-assets/open-aim/repo/app/site/aim-maps/<code>.collision.json`).

아트 메시 시야표 대비(OPEN_AIM_DEEP.md §1 오라클을 BVH로 재현 — 수치 일치로 좌표 정렬 검증):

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

abyss·breeze·fracture는 open-aim에 충돌 파일이 없어 `"pawn"`이어도 아트표를 쓴다. 생성은 맵당 16–70 s(무부하).

**커밋 판단(메인 세션 확인 요망)**: 산출물은 노드쌍당 1비트(형상 없음)로, 이미 커밋된 `<map>.vis.json`(사용자 제공 게임 파생 .blend에서
측정)과 같은 성격의 파생 사실이다. 메시는 커밋하지 않았다. 원치 않으면 `datasets/spatial/*/*.vis-pawn.json`만 빼면 되고 플래그는 자동으로 아트표로 폴백한다.

### 4.2 게이트 (`--sight-table pawn`, Ascent 실로스터 160매치)

| 지표 (실제) | art 1–160 | **pawn 1–160** | art 161–320 | **pawn 161–320** |
|---|---:|---:|---:|---:|
| 판정 통과 | 14/15 | **15/15** | 13/15 | **14/15** |
| 전멸 / 폭발 / 해체 / 시간 (0.714 / 0.082 / 0.160 / 0.043) | 0.703 / 0.084 / 0.196 / 0.016 | 0.701 / 0.085 / 0.197 / 0.017 | 0.704 / 0.080 / 0.199 / 0.018 | 0.704 / 0.080 / 0.196 / 0.020 |
| 공격 승률 (0.509) | 0.511 | 0.512 | 0.513 | 0.522 |
| 오프닝 듀얼 공격 (0.437) | 0.450 | 0.451 | 0.449 | 0.451 |
| 피스톨 (0.500) | 0.487 | 0.484 | 0.481 | 0.484 |
| full-full (0.500) | 0.485 | 0.494 | 0.491 | 0.495 |
| semi vs eco (0.928) | 0.981 ✗ | 0.976 | 0.990 ✗ | 0.990 ✗ |
| eco vs full (0.040) | 0.062 | 0.071 | 0.098 ✗ | 0.081 |

**Ascent 게이트는 두 구간 모두 통과**(핵심 8 전부, 기본보다 판정 +1씩). 하지만 게이트는 Ascent만 보는데 Ascent는 바뀌는 쌍이 7.8 %로 가장 작다.
커리어 기본인 **자기 지형**에서 확인(시드 1–80, `--geometry own`, 검증 없이 요약만):

| 맵 | art 공격 승률 | pawn 공격 승률 | art 해체/폭발 | pawn 해체/폭발 |
|---|---:|---:|---:|---:|
| Lotus | 59.9 % | 60.1 % | 25.6 / 22.5 % | 24.4 / 21.4 % |
| Icebox | 44.1 % | **40.2 %** | 28.5 / 12.1 % | 32.3 / 12.9 % |
| Bind | 33.1 % | **31.2 %** | 14.0 / 8.3 % | 16.9 / 6.3 % |

Icebox·Bind는 이미 50 %에서 먼 공격 승률을 더 떨어뜨린다(wall-sight 핸드오프와 같은 양상: 벽 너머 시야를 없애면 각 잡은 수비가 유리).
그래서 **기본 `"art"`(OFF) 유지**. 켜는 건 `setup.ts`/`match.ts`의 기본값 한 곳. 권고: Ascent(게이트 대상)만 먼저 켜거나, 자기 지형 보정 패스와 함께 켤 것.

## 5. 재실행

- 동일성 단위: `cd packages/spatial-engine && npx vitest run --minWorkers=1 --maxWorkers=2 test/locate-identity.test.ts`
- 배치 해시: `node tools/data-validator/scripts/bundle-hash.mjs A.json B.json`
- 게이트: `PYTHON=<venv>/bin/python npx tsx tools/data-validator/scripts/sim-batch.mts --matches 160 --seed-start 1 --workers 4 --python <venv>/bin/python --out A-run.json --report A` (+ `--seed-start 161`, `--sight-table pawn`). **주의: `--out X.json --report X`는 둘 다 X.json이라 거부된다** — 이름을 다르게.
- 커리어: `npx tsx tools/career/season-timing.mts 2`
- 시야표 재생성: `node tools/map-mesh/los/build-vis-bvh.mjs --map lotus --compare [--three-dir <three·three-mesh-bvh가 설치된 디렉터리>]`
- 모든 테스트는 `heavy-run.sh "<라벨>" -- nice -n 15 <명령>` 안에서, vitest는 `--minWorkers=1 --maxWorkers=1`(둘 다 줘야 함; `--maxWorkers`만 주면 tinypool 오류). sim-batch 풀은 잠금 안에서 2개 이하.

## 6. 남은 일

1. **`sightTable:"pawn"` 기본화 결정**(§4.2): Ascent 게이트는 통과, 자기 지형 Icebox/Bind는 공격 쪽 악화. 지형별 재보정과 함께 다루기를 권고.
2. **데스크톱 커리어 풀 실측**: 단위·타입 검증만 했고 Electron e2e(`test:e2e:career`)는 안 돌렸다. 메모리(워커 3개 × ~300 MB)와 진행 표시 확인 필요.
3. 남은 핫스팟(손대지 않음): team-engine 정책 결정 23 %(IGL 세션 영역), `nearestZone` 6 %, tsx의 `__name` 래퍼 ~7 %(번들된 데스크톱 엔진엔 없음 — 데스크톱은 수치가 더 좋을 수 있음).
4. open-aim 가감속 운동학: combat-engine `stopMs` 기반이라 attr-hooks 병합 후 별도 플래그로.

## 메인 머지 시 조정 (2026-12-07)
- `datasets/spatial/*/*.vis-pawn.json`은 게임 충돌 메시에서 파생된 데이터라 커밋하지 않는다(.gitignore). 로컬 사본: `~/ProjectV-assets/vis-pawn/`. 파일이 없으면 `sightTable: "pawn"`은 기본 시야표로 돌아간다. 다시 만들려면 `tools/map-mesh/los/build-vis-bvh.mjs`.
- 커리어 백그라운드 엔진 워커 기본값: 최대 3 → 최대 2 (게임 중 렉 방지). `PV_CAREER_WORKERS`로 바꿀 수 있다.
