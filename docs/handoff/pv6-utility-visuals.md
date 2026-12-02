# 요원별 스킬 비주얼 (claude/pv6-agent-utility-visuals)

> 목표(사용자): "스모크 표기도 요원의 연막에 맞게 에셋을 써야 할 것 같다." — 연막·벽·장판을 종류별 공통
> 플레이스홀더(2D 원·3D 단색 구)에서 **요원·스킬별**로 알아보게 바꾼다.
> 범위: `apps/desktop` 렌더링만. 시뮬 엔진(`packages/*`)은 건드리지 않았다. runMatch 기본 출력 바이트 동일(스킬은 opt-in 플래그 뒤, 기본 OFF).

## 1. 무엇을 바꿨나

| 영역 | 변경 | 파일 |
|---|---|---|
| **스킬 정확 식별** | 엔진 `abilityId`(`<slug>:<slot>`, 예 `omen:Ability2`)를 game-data 효과표에 맞춰 해석. `effectTypes`/`blocksVision`로 종류, `params.radiusMeters`/`durationMs`로 반경·지속. 반경·지속을 하드코딩하지 않음 | `ability-data.ts`(순수), `ability-data-bundle.ts`(JSON 결합) |
| **종류 분류 수정** | 기존 `abilityKindOf`는 `abilityId`의 키워드를 보는데 실제 id엔 'smoke'/'wall' 같은 단어가 없어 거의 전부 'orb'로 떨어졌다. 이제 game-data 기반 분류가 1차, 키워드는 **미등록 id 폴백**으로만 | `models.ts`(`abilityKindOf` 주석), `ability-data.ts`(`classifyKind`) |
| **요원별 스타일(2D·3D)** | 요원마다 색·테두리·질감 테마. Omen 어두운 보라(shadow), Brimstone 주황, Astra 보라·성운(nebula), Viper 녹색 독(toxic), Harbor 물(water)·물방울, Clove 분홍, Jett 흰 바람(wind), Cypher 청록 케이지(cage), Sage 얼음(ice), Phoenix 화염(fire) | `ability-data.ts`(`styleFor`, `AGENT_THEME`) |
| **3D 절차 볼륨** | `buildAbilityProp(kind, accent, {style, radiusM, detail})`. 반경=game-data m(=씬 단위). 고품질은 질감 장식(Astra 별·Cypher 케이지 기둥·Harbor 물결·Jett 얇은 바람·화염벽 깜빡임), 중품질은 단순 볼륨. 크기·페이드는 game-data 반경·지속 | `models.ts`, `CamStage3D.updateAbilities` |
| **2D 전술 맵** | 새 유틸 레이어: 연막·장판은 반경에 맞춘 색 원 + 질감별 테두리(독=이중 링, 물=물방울, 성운=별, 케이지=모서리 꺾쇠, 바람=점선, 화염=톱니, 그림자=헤일로), 벽은 시전자 방향 슬랩. 자라남·페이드, 적 유틸은 보일 때만 | `MatchStage.ts`(`drawAbilities` 등) |
| **2D·3D 스킬 아이콘** | valorant-api `/v1/agents`의 `abilities[].displayIcon`을 런타임 로드(요원+슬롯 키). 3D는 프롭 위 빌보드, 2D는 프롭 위 스프라이트. git 미저장, 오프라인이면 글리프 폴백 | `icons-valorant-api.ts`(three), `ability-icons-2d.ts`(Pixi), `overlays.ts`(IconProvider.ability 확장) |
| **저사양 티어** | 저=3D 끔(2D만, 기존), 중=단순 볼륨(장식·오버드로 감소), 고=풀 효과. 2D는 품질 무관 동작 | `CamStage3D`(detail), `models.ts`(`AbilityPropOpts.detail`) |
| **스킬 시뮬 데모 토글** | `MatchOptions.enableAbilities`(기본 OFF) → `RunMatchCfg` → runMatch. Match Day에서 localStorage `pv-demo-abilities='1'`면 켬. 기본 매치는 설정·결과 바이트 동일 | `shared/ipc.ts`, `engine/run-match.ts`, `screens/MatchDayScreen.tsx` |

## 2. 스킬 매핑 (핵심)

- 엔진 → 렌더 데이터 흐름: round-simulator `abilityUsed{detail: abilityId}` → export `abilityUse` → replay-engine `abilitySpawn{data:{abilityId}}` → `timeline.ts` `RoundTimeline.abilities[]` → `CamStage3D.updateAbilities` / `MatchStage.drawAbilities`.
- `abilityId`는 `<agent-slug>:<slot>`(예 `omen:Ability2`, `kay-o:Grenade`). KAY/O는 `kay-o`로 정규화하되 `kayo:`도 매핑.
- 종류 우선순위: `smoke > wall > molly(area) > flash > orb`. game-data `effectTypes`가 1차 신호, 비면 스킬 이름으로 폴백(예 Cypher Cyber Cage는 `effectTypes=[]`지만 이름으로 smoke/cage 처리).
- 반경·지속: game-data `radiusMeters`(m, 3D는 1:1 씬 단위·2D는 ×100 uu) / `durationMs`. 값이 없을 때만 종류별 기본값. flash·orb는 game-data 'duration'이 블라인드/장치 시간이라 짧은 프롭 기본값 유지.
- 단위 테스트: `test/matchday/ability-data.test.ts` — 실제 번들로 15개 요명 스킬(요원·스킬·종류·반경·지속)과 모든 번들 id를 검증.

## 3. 성능 (6+ 연막)

측정: `CamStage3D.perfProbeUtility(n)` — 현재 품질에서 n개 유틸 볼륨(요원·종류 혼합)을 올려 추가 드로콜을 **메시 수로 결정적으로** 센다. `test/capture-pv6-utility.mjs`가 호출.

| 동시 유틸 | 추가 드로콜(고품질) |
|---|---|
| 6개 | +14 |
| 8개 | +24 |
| 10개 | +29 |

- 프롭당 ~2–3 드로콜(스모크=본체+코어[+장식], 벽=슬랩+테두리, 장판=디스크+림). **지오메트리는 (종류,디테일)별로 공유**, 머티리얼만 인스턴스별(페이드용). 2D 스프라이트 아이콘은 (요원,슬롯,팀)별 머티리얼 캐시로 churn 없음.
- 중품질은 장식을 빼 프롭당 드로콜·오버드로가 더 적다(스모크 본체 1·장판 2·벽 2).
- ms/프레임은 이 컨테이너가 소프트웨어 렌더러(swiftshader)라 대표성이 없어 생략(캡처 로그엔 참고용으로 남김). 라이브 평균은 소프트웨어 한계로 ~31fps(유틸 무관). 드로콜 증가가 미미하므로 실기기 FPS 영향은 작다.

## 4. 스크린샷·재현

- `docs/screenshots/pv6-utility/tactical-2d.png`(2D 전술 맵), `cams-3d.png`(3D 팀 캠). 각 ≤300KB.
- 재현: `cd apps/desktop && npm run build && xvfb-run -a node test/capture-pv6-utility.mjs`
  (스킬 데모 토글·고품질을 localStorage로 켜고 Ascent 한 경기를 돌려 유틸이 뜬 프레임을 잡는다.)

## 5. 검증

- 데스크톱 typecheck·build 통과.
- test:matchday(`ability-data` 8 + `icons-valorant-api` 5 포함) / test:unit / test:engine 통과. test:engine의 bundle=source 바이트 동일 테스트 통과(엔진 미변경).
- 엔진 미변경 → runMatch 기본 해시 불변. `enableAbilities`는 기본 OFF opt-in.

## 6. 다음 한 걸음

- 라이브 경기 유틸은 코프(omen/sova/kayo/killjoy/jett) 특성상 동시 다수가 드물어 스크린샷의 유틸이 성기다. 더 화려한 샷은 요원 폭이 넓은 코프/라운드에서.
- 2D는 valorant-api 아이콘 로드 전까지 글리프로 표시(요원별 색은 즉시). 3D 벽은 game-data에 길이가 없어 고정 9m(반경이 길이를 정하지 않음).
- flash/orb는 종류 기본 수명을 쓰며(게임플레이 시간과 분리) 스타일은 미니멀. 필요 시 요원별 플래시 틴트 확장 가능.
