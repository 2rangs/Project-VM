# Handoff — map visuals: palette, materials, lighting (branch `claude/pv4-map-visuals`)

> 4차 세션 L. 맡은 범위: **맵 메시, 맵 재질·색, 조명, 2D 전술 맵 톤**. 요원·무기·소품 모델은 세션 K(`claude/pv4-models`).
> 시뮬 엔진(`packages/*`)은 건드리지 않음.

## 1. 한 줄
팀 캠(3D)과 전술 맵(2D)이 이제 **맵마다 실제 장소의 색과 조명**을 쓴다. 맵 메시가 없을 때 쓰는 네비그래프
**블록아웃 폴백**도 어두운 회색 도식 대신 각 맵의 팔레트로 칠하고 그 맵의 주광으로 비춘다.

## 2. 맵 메시 확보 경로 (조사 결론)

- **Kingdom Archives(kingdomarchives.com/models)에는 맵/환경 3D 모델이 없다.** 요원(캐릭터 선택·1인칭)·무기·스킬·플러시만
  있다(web-fetch + 웹검색으로 확인). 따라서 "KA에서 맵 glb를 받아 웹 파이프라인" 경로는 **적용 불가**.
- 기존 맵 메시는 사용자가 제공한 VALORANT **Blender 맵(.blend)을 Google Drive에서 받아** `tools/map-mesh`의
  Blender 파이프라인으로 뽑은 것(`~/ProjectV-assets/maps/glb/<map>.glb`, 버텍스 컬러, 390k tris, 16–19MB).
  **git에도 이 컨테이너에도 없다**(저장소 밖, 커밋 금지). 이 컨테이너엔 Blender도 없다.
- 그래서 선택지 (a) 사용자 Mac의 기존 glb를 그대로 쓰기 vs (b) 블록아웃에 재질·색 입히기 — **둘 다 한다**:
  - **(a) 메시**: 경로/로더는 그대로(`assets.ts` → `CamStage3D.setMapScene`). 메시는 자기 버텍스 컬러를 유지하고,
    우리는 **맵별 주광(조명)** 과 **가벼운 톤 틴트(`meshTint`)** 만 입힌다. (컨테이너에 glb가 없어 메시 경로의
    최종 화면은 여기서 스크린샷 못 함 — 사용자 Mac에서 `test/perf.maps.mjs`로 확인.)
  - **(b) 블록아웃**: 메시가 없으면 **모든 설치본이 보는 화면**이다. 여기에 팔레트+조명을 입혀 "기깔나게".
    이 컨테이너에서 전부 렌더·스크린샷·측정 가능(`test/perf.blockout.mjs`).
- (선택) 사용자 Mac glb를 웹용으로 줄이는 **Node glb 최적화 도구**는 `tools/map-mesh/web-glb/`에 두었다(아래 §7).
  이 컨테이너엔 glb가 없어 **실행 검증은 못 함** — 사용자 Mac에서 돌린다.

## 3. 구조 (어디에 뭐가 있나)

- `src/renderer/screens/matchday/map-visuals-data.ts` — **three.js 의존 없는 순수 데이터**.
  `MAP_LIGHTING`(주광 11개), `MAP_PALETTE`(표면색 11개), `lightingFor`/`paletteFor`, `isIndoorZone`.
  three를 안 쓰므로 2D(Pixi) 경로가 저사양 번들에 three를 끌어오지 않고 팔레트를 읽을 수 있다(검증: 메인 청크에 three 토큰 0).
- `src/renderer/screens/matchday/map-visuals.ts` — three 쪽. `applyMapLighting`만 있고 위 데이터를 재export.
- `models.ts` — 조명/팔레트 정의를 여기서 `map-visuals.ts`로 옮기고 **재export만** 남김(기존 import 경로 유지). 캐릭터 모델 코드는 그대로.
- `CamStage3D.ts` — 블록아웃을 팔레트로 칠하고(`paintBlockout`) 맵 주광으로 비춤(`lightScene`); 메시엔 틴트+주광(`lightForMap`/`tintMesh`).
  `setMapId`가 블록아웃을 새 맵으로 다시 칠하고 다시 비춘다.
- `MatchStage.ts` — 공식 미니맵 이미지가 없을 때 그리는 2D 도식 폴백을 맵 팔레트(구역=바닥색, 사이트=사이트색)로 칠함. `setMapId` 추가.
- `world3d.ts` — 블록아웃 방 바닥 폴리곤에 `zoneId`(옵션) 태그 → 실내/실외 구역을 나눠 칠할 수 있게.

## 4. 팔레트와 조명 근거 (맵별)

> 오케스트레이터 결정(2026-11-30): **원작 화면을 그대로 재현하지 않는다.** KA의 Riot 원본 맵 모델·텍스처도 쓰지 않는다(저작권).
> 대신 각 맵의 **배경 설정(도시·기후·시간대)에 어울리는 우리 팔레트**를 만들고, 감독 게임답게 구역·표면 가독성을 우선한다.

우리 스타일 팔레트(설정 기반). (색은 sRGB, ACES 톤맵·맵 주광 아래에서 보이는 값으로 고름.)

| 맵 | 조명(시간·기후) | 팔레트 요지 |
|---|---|---|
| Ascent | 베네치아 늦은 아침, 맑은 하늘, 따뜻한 해 | 크림 석회석 바닥·사암 벽, **청록 구리(사이트)** |
| Bind | 모로코 라바트 한낮, 밝고 먼지 섞인 더위 | 사암 황토, 청록 타일(사이트) |
| Haven | 부탄 사원 고지대 흐림, 부드러운 확산광 | 회색 돌·황토 목재, **사원 적색(엣지)**·사프란(사이트) |
| Split | 도쿄 흐린 오후, 차가운 콘크리트 | 콘크리트 회색, **Kingdom 청록 네온(엣지/사이트)** |
| Icebox | 북극 러시아 적재장, 차가운 흐림 | 눈 흰색·얼음빛, **주황 컨테이너(엣지/사이트)** |
| Breeze | 카리브 요새 열대 한낮, 강한 해 | 밝은 모래·흰 돌, **청록 바다(엣지/사이트)** |
| Fracture | 뉴멕시코 사막 연구소, 건조한 햇빛 | 사막 암석 vs 차가운 콘크리트, **형광 초록(엣지)** |
| Pearl | 리스본 수중 돔 도시, 차가운 청록 확산광 | 아쿠아 돌·청록, **산호(사이트, 아쿠아 바닥 대비)** |
| Lotus | 서고츠 정글 사원, 따뜻한 확산광 | 이끼 초록 바닥·라테라이트 적갈 벽, 황토(사이트) |
| Sunset | LA 골든아워, 낮고 따뜻한 해(긴 그림자) | 따뜻한 스투코, 골든 오렌지(사이트) |
| Abyss | 공허/야간, 차갑고 어두운 청회색, 낮은 노출 | 어두운 청회색, **시안 림(엣지/사이트)** |

**실내/실외**: 실시간 점광원을 더 두지 않고 **버텍스/머티리얼 색으로 굽는다**(저사양 원칙).
`isIndoorZone`(콜아웃 이름 키워드)로 실내로 읽히는 구역과 복도는 더 어둡고(살짝 따뜻/차갑게) `*Indoor` 변형을 쓴다.
메시 쪽 실내 음영(앰비언트 오클루전 베이크)은 glb가 있어야 조정·검증 가능 — 후속(§8).

## 5. 저사양 원칙 준수 (조명은 구워 넣기 우선)

- 조명은 **맵당 반구광 1 + 태양 1**뿐(기존과 동일한 개수). 실시간 점광원 추가 없음. 주광은 상수 교체라 비용 무시 가능.
- **그림자는 실시간 재계산이 아니라 한 번 굽는다**: 맵과 태양이 고정이라 그림자 맵은 **로드 시 한 번만** 그린다
  (`shadowMap.autoUpdate=false`, `lightScene`에서 `needsUpdate=true` 한 번). 프레임마다 다시 굽지 않는다.
- **그림자 해상도는 티어별**(`settings/graphics.tsx` PRESETS, 이번에 변경):
  - 저: 3D 자체 꺼짐(`cams3d:false`) — 영향 없음.
  - **중: 저해상도 그림자(1024) + MSAA 없음** — 오케스트레이터 지시("중은 그림자를 낮춰"). AA는 `shadows`에서
    분리(`CamRenderConfig.antialias`)해 중이 MSAA 비용은 안 지게 함.
  - 고: 고해상도 그림자(4096) + MSAA.
  - 플럼빙: `GraphicsConfig.shadowSize/antialias` → `CamRenderConfig` → `applyMapLighting(shadowMapSize)`·`init`.
- 2D가 three를 끌어오지 않음(위 §3, 메인 청크 three 토큰 0 확인). 지연 3D 청크(three)는 그대로 분리.

## 6. 측정·스크린샷 (게이트)

도구: `test/perf.blockout.mjs`(+ `test/perf/blockout-harness.ts`) — **glb 불필요**. 11개 맵 블록아웃을
각 맵 팔레트+주광으로 렌더해 스크린샷과 렌더 CPU·드로우콜·삼각형을 낸다.
```bash
cd apps/desktop
PLAYWRIGHT_REQUIRE_BASE=/opt/node-tools/ SHOT_DIR=<out> OUT=<json> Q=high xvfb-run -a node test/perf.blockout.mjs
#   Q=high(그림자 켜짐)·Q=medium(그림자 꺼짐). FRAMES로 프레임 수.
```
- 블록아웃 스크린샷은 **`docs/screenshots/pv4-map-visuals/`에 커밋**(오케스트레이터 이번 예외 허용, 장당 ≤300KB):
  11개 맵 "고" + "중" 비교 1–2장. 11개 맵 각각 뚜렷이 다른 톤으로 나옴.
- 메시 경로(`test/perf.maps.mjs`)는 이 컨테이너에 glb가 없어 못 돌림 → **사용자 Mac에서** `중`·`고` FPS/p95/메모리 확인(§6b).

### 수치 (이 컨테이너, xvfb 소프트웨어 렌더링 — lowspec.md처럼 절대 FPS가 아니라 렌더 CPU·드로우·삼각형으로 읽을 것)

블록아웃 폴백(맵 11개, 모니터 5 + 오퍼레이터 10), 프레임당 렌더 CPU ms (p50/p95).
**중=저해상도 그림자(1024), 고=고해상도 그림자(4096)+MSAA.** (haven은 하네스 카운트 이상치로 제외 — 스크린샷은 정상.)

| 티어 | 평균 cpuP95 | 드로우 | 삼각형 |
|---|---|---|---|
| 고(4096 그림자+MSAA) | 2.79 ms | 48 | ~129.9k |
| 중(1024 그림자, MSAA 없음) | 1.80 ms | 48 | ~129.9k |

- **변경 전후 구조 비교**: 삼각형 수 동일, 방 바닥 실내/실외 분리로 **드로우 +1**(무시 가능).
- 그림자는 **정적(로드 시 1회 베이크)**. 중 티어는 이번에 저해상도(1024) 그림자가 **새로 추가**됨(오케스트레이터 지시).
  저 티어는 3D 꺼짐이라 영향 없음. 소프트웨어 래스터라 벽시계 FPS는 상한에 걸리므로 CPU·드로우·삼각형으로 읽음(lowspec.md 방법).
- 메시 경로(390k tris)의 중·고 FPS/p95/메모리는 Mac에서 `perf.maps.mjs`로(§6b). 중에 그림자가 생겼으니 그 비용은 Mac에서 확인.

- 드로우콜: 방 바닥을 실내/실외로 쪼개 **+1 드로우콜**(무시 가능), 삼각형 수는 동일.
- "고"(그림자) vs "중"(그림자 없음) 렌더 CPU 차이 = 블록아웃 그림자 샘플 비용(고 전용).

## 6b. 사용자 Mac에서 메시 경로 확인하는 법

메시(실제 glb) 화면과 중·고 성능 게이트는 glb가 있어야 해서 이 컨테이너에선 못 한다. Mac에서:

1. **glb 위치**: 앱은 `apps/desktop/assets/maps/<map>.glb` → 없으면 **`~/ProjectV-assets/maps/glb/<map>.glb`**를
   자동으로 읽는다(`src/main/index.ts` IPC `mapMesh`). 즉 기존 `~/ProjectV-assets/maps/glb/`에 두면 **복사 불필요**.
   (원하면 `apps/desktop/assets/maps/`에 두거나 `PV_MAP_ASSETS_DIR`로 지정. 이 폴더는 gitignore — 커밋 금지.)
2. **앱으로 확인**: `cd apps/desktop && npm run dev` → 새 커리어/빠른 경기로 경기 진입 → 경기 화면에서 **팀 캠(3D) 전환**.
   메시가 로드되면 우리 주광·톤 틴트가 입혀진 실제 맵이 보인다(없으면 블록아웃 폴백). 콘솔에 `[cams] map mesh loaded: … triangles`.
   설정 메뉴에서 그래픽 품질 **중/고**를 바꿔 그림자(중=저해상도, 고=고해상도)와 AA 차이를 확인.
   (앱은 지금 ascent 하드와이어라 캠에서 보이는 메시는 ascent. 다른 맵은 아래 하네스로.)
3. **성능 게이트(중·고, 변경 전/후)**: 메시 경로는 `test/perf.maps.mjs`(glb 있는 맵만 돈다):
   ```bash
   cd apps/desktop
   PLAYWRIGHT_REQUIRE_BASE=<playwright가 있는 node_modules 상위> \
     OUT=/tmp/after.json FRAMES=360 node test/perf.maps.mjs      # 11개 맵 캠 FPS/p95/드로우/삼각형
   #   PV_ASSETS로 glb 폴더 지정(기본 ~/ProjectV-assets). SHOT_DIR로 맵별 스크린샷.
   ```
   변경 전 수치는 이 브랜치 머지 전 main에서 같은 명령으로 받아 비교. (주의: 이번 변경으로 **중 티어에 저해상도 그림자가
   생겼으니** 중에서 약간의 추가 비용이 예상됨 — 오케스트레이터 지시. +10% 넘으면 `shadowSize` 하향 검토.)
4. 공식 이미지와 나란히 비교는 Mac에서 메시 화면 캡처 후 수동으로.

## 7. Node glb 최적화 도구 (`tools/map-mesh/web-glb/`)
사용자 Mac의 16–19MB 버텍스 컬러 glb를 웹용으로 줄이는 Node 도구(Blender 불필요). meshopt 압축 + 양자화.
받기·출력 폴더는 gitignore, **바이너리 미커밋**. 이 컨테이너엔 glb가 없어 **미검증** — 사용자 Mac에서 실행.
(상세: 그 폴더 README.)

## 8. 다음 한 걸음
1. **메시 경로 라이브 확인**: 사용자 Mac에서 새 `MAP_LIGHTING`·`meshTint`로 11개 맵 캠을 눈으로 보고 `perf.maps.mjs`로 중·고 게이트.
   공식 스플래시와 나란히 비교해 톤 미세 조정.
2. **메시 실내 음영 베이크**: glb에 per-vertex AO를 로드 시 한 번 구워 실내/복도를 자연 음영 → 지금은 블록아웃만 실내/실외 분리.
   비용 때문에 "고"에서만, 로드 시간 측정 후.
3. **앱 멀티맵**: 지금 앱은 ascent 하드와이어(`LiveMatch`·`assets.ts`). `CamStage3D.setMapId`/`MatchStage.setMapId`는 준비됨 —
   매치 맵 id를 넘기면 폴백도 그 맵 톤으로 바뀐다.
4. `isIndoorZone` 분류를 맵별 `authoring.json`의 실내 플래그로 대체(키워드 휴리스틱 → 데이터).
