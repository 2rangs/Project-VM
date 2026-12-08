# 핸드오프 — 인게임 에셋 (요원 초상화·실제 역할 아이콘·단일 캐시 리졸버) (브랜치 `claude/pv7-game-assets`)

작성 2026-12-08, `origin/main` `a2ca34d`에서 시작. **푸시·머지 안 함.**

사용자 지시: "요원 초상화 써. 전신사진 말고. 그리고 선수 아이콘도 실제 역할군 이미지 써야지. 임의로 만든거 쓰지마.
최대한 인게임 에셋을 활용하자"

## 1. 결과 요약

- 요원 이미지는 전부 **머리 초상화**(valorant-api `displayIcon`, 킬피드는 `killfeedPortrait`). `fullPortrait`(전신)는
  어디에서도 쓰지 않는다(카드·맵 결과 MVP가 전신이었음).
- 역할 아이콘은 전부 **실제 역할군 이미지**(`role.displayIcon` — 타격대/척후대/전략가/감시자). 우리가 그린 역할
  글리프(칼날/펄스/고리/벽, 2D 토큰의 육각형/쉐브론/방패/칼날, 3D 폴백 아틀라스의 역할 그림)는 **삭제**.
- 게임 에셋 요청은 **하나의 리졸버**로 통일: 메인 프로세스가 내려받아 `userData/game-assets/`에 캐시하고
  `pvart://` 스킴으로 제공 → 첫 실행 뒤에는 오프라인에서도 실제 아트가 보인다.
- 오프라인 + 캐시 없음: 텍스트/색 폴백(요원 이름 3글자 + 역할 색, 역할 머리글자, 무기 이름, 스킬 키 Q/E/C).
  지어낸 그림은 쓰지 않는다.
- 저장소에는 게임 이미지·Riot 글꼴/로고를 **하나도 커밋하지 않는다**. 고지는 `docs/THIRD_PARTY_NOTICES.md` §3(텍스트).

## 2. 에셋 서비스 설계

```
renderer ──fetch/img/mask/Texture── pvart://catalog/v1.json      (요약 카탈로그, 이미지 URL은 pvart://media/…)
                                    pvart://media/<path>.png     (media.valorant-api.com/<path>)
main/game-assets.ts ── net.fetch ── valorant-api.com/v1/{agents,weapons,maps,gear,competitivetiers}
                     └─ 디스크 캐시: <userData>/game-assets/{api/*.json, media/**}
```

| 파일 | 역할 |
|---|---|
| `src/shared/game-assets.ts` (신규, 순수) | `buildGameCatalog(raw, urlMapper)` — 원본 API 응답 → 요약 카탈로그(`agents{icon,iconSmall,killfeed,minimap,role,abilities,colors}`, `roles`, `weapons{killfeed,icon}`, `maps{splash,listIcon,minimap}`, `gear{light,heavy,regen}`, `tiers`). `assetKey`(“KAY/O”→`kayo`), `toCachedMediaUrl`, `mediaRemoteUrl`(경로 검증: 상대경로·이미지·`..` 금지) |
| `src/main/game-assets.ts` (신규) | `registerGameAssetScheme()`(ready 전, standard/secure/fetch/CORS 권한) + `installGameAssetProtocol()`. 원본 카탈로그: 신선한 캐시(7일) → 네트워크 → 오래된 캐시. 이미지: 캐시 → 네트워크(받으면 저장, 원자적 쓰기). 같은 키 동시 요청 1회. 응답 `access-control-allow-origin: *`(CSS mask·WebGL 텍스처용). 카탈로그를 못 만들면 503이고 다음 요청 때 다시 시도 |
| `src/main/index.ts` | 스킴 등록·핸들러 설치 2줄 |
| `src/renderer/index.html` CSP | `img-src`/`connect-src`에 `pvart:` 추가 |
| `src/renderer/game-assets/catalog.ts` (신규) | 카탈로그 1회 로드·구독(`useGameCatalog`, `loadGameCatalog`), 조회 함수(`agentIconUrl`, `roleIconUrl`(대소문자 무관), `abilityIconUrl`, `weaponIconUrl`(killStreamIcon 우선), `mapArt`, `gearIconUrl`, `minimapUrl`). 실패 시 빈 카탈로그, 60 s 뒤 재시도. 브라우저 폴백 런타임은 valorant-api에서 직접 만들기 |
| `src/renderer/game-assets/GameArt.tsx` + `game-art.css` (신규) | `AgentPortrait`(square/round/killfeed), `RoleIcon`(마스크로 currentColor 틴트 — 어디서나 같은 색 규칙), `AbilityIcon`, `WeaponIcon`, `ArmorIcon`, `MapImage`(splash/list/minimap), `AgentChip`. 모든 요소에 `data-art="real|fallback"`. 폴백 글자는 CSS `::after`(innerText에 안 섞임 → 기존 e2e 텍스트 검사 영향 없음) |

환경 변수: `PV_GAME_ASSETS=off`(네트워크·캐시 모두 끔 → 폴백), `PV_GAME_ASSETS=cache`(캐시만), `PV_GAME_ASSETS_DIR`(캐시 위치).
`apps/desktop/.gitignore`에 `assets/game-assets/`, `.capture/` 추가(캐시를 저장소 안으로 돌려도 커밋 안 됨).

기존의 직접 fetch 5곳(`broadcast-art.tsx`, `icons-valorant-api.ts`, `ability-icons-2d.ts`, `MatchLoadScreen.tsx`,
`assets.ts`의 `valorantApiMinimap`)은 모두 이 리졸버를 거친다. `ReplayViewer`(Dev·리뷰)는 `minimapResolver={minimapUrl}`.

## 3. 인벤토리 (전 → 후)

| 어디 | 전 | 후 |
|---|---|---|
| 경기 HUD 선수 카드(`BroadcastCards`) 초상화 | `fullPortrait`(전신) / 없으면 역할 글리프 | `displayIcon` 머리 / 없으면 요원 이름 글자 |
| 카드 궁극기 링 마크 | 지어낸 별 글리프 | 그 요원의 **궁극기 스킬 아이콘**(`abilities.Ultimate`) |
| 카드 스킬 칸 | 실제 아이콘 / 폴백 마름모 | 실제 아이콘 / 폴백 키 글자 Q·E·C |
| 카드 방어구 | 지어낸 방패 글리프 | **Light/Heavy Armor** gear 아이콘(25/50) |
| 카드 무기 | killStreamIcon / 폴백 총 글리프 | killStreamIcon / 폴백 무기 이름 |
| 킬피드 | 이름 + 지어낸 조준선 글리프 + 이름 | 킬러 요원 머리(`killfeedPortrait`) · 이름 · **킬러 무기 killStreamIcon** · 피해자 머리(반전) · 이름 |
| 캠 OSD·오더 패널 `AgentTag` | 지어낸 역할 글리프 + 요원 이름 | 둥근 요원 머리 + 요원 이름 |
| 2D 전술 맵 아군 토큰 | 지어낸 역할 문양(육각형/쉐브론/방패/칼날) | 요원 머리 아이콘(게임 미니맵처럼) → 없으면 실제 역할 아이콘(토큰 색 틴트) → 없으면 역할 머리글자 |
| 3D 팀 캠 피규어 배지 | displayIcon(직접 fetch) / 폴백 아틀라스(지어낸 역할·무기·스킬 그림) | 카탈로그 displayIcon → 실제 역할 아이콘 → 폴백 아틀라스는 **텍스트 라벨**(역할 머리글자·무기 약칭·스킬 종류) |
| 로딩 화면 요원 타일 | displayIcon(직접 fetch) / 역할 글리프 | 카탈로그 머리 / 이름 글자, 역할 줄 앞에 실제 역할 아이콘 |
| 맵 결과 MVP(`MapResult`) | `fullPortrait`(전신) | 머리 초상화 |
| 맵 결과 선수 행 | displayIcon / `squad` 글리프 | 머리 / 이름 글자 |
| 조합 선택기(`CompPicker`) | displayIcon / 역할 글리프 | 머리 + 모서리에 **실제 역할 아이콘** |
| `RoleChip`(내 선수단 표·프로필·적합도, 다이내믹스, 유스, 전술 핀) | 지어낸 역할 글리프 | 실제 역할 아이콘 |
| 내 선수단 — 요원 풀 | 역할 글리프 + 이름 | 둥근 머리 + 실제 역할 아이콘 + 이름 |
| 내 선수단 — 표 / 프로필 | 텍스트 | 선수의 주력 3요원 머리 / 프로필 상단에 주 요원 머리 |
| 박스스코어·인사이트 박스스코어·경기 리포트·샌드박스 선수단·요원 조합 통계 | 요원 이름 텍스트 | 둥근 머리 + 이름 |
| 밴픽(veto) 맵 카드 | 이름만 | 맵 **listViewIcon** 띠를 배경에 |
| 미니맵(2D·리플레이 뷰어·리뷰) | valorant-api 직접 | 같은 이미지, 캐시 경유 |
| 맵 스플래시(로딩·맵 결과) | 직접 fetch | 캐시 경유 |
| 랭크/티어 | 화면에 없음 | 카탈로그에만(`tiers`, 최신 에피소드) — 쓰는 화면이 생기면 바로 사용 |

### 인게임 대응물이 없어 남긴 것 (UI 크롬, valorant-api에 없음)
- **크레딧(₡) 아이콘** — valorant-api의 currencies는 VP/Kingdom Credits/Radianite 등 상점 화폐뿐, 경기 내 크레딧 아이콘 없음.
- **스파이크 / 설치·해체 마크**, 킬피드의 무기 미상 폴백(조준선), 사망 X, 공격/수비 진영 마크, 팀 궁 포인트 합계 별, 선수 상태 아이콘(대기/이동/교전).
- 내비게이션·재생 컨트롤 아이콘, 로딩 배너 엠블럼(`StreakBanner`), 맵 결과 대회 마크(`TourneyMark`, 실제 대회 로고는 Riot 로고라 커밋 불가 — 사용자 로컬 VCT 엠블럼은 로딩 화면에서 이미 사용).
- 2D 맵 스킬 효과의 “종류 글리프”(연기 구름 등) — **오프라인 폴백에서만** 보임(온라인은 시전자 스킬 아이콘).

## 4. 테스트 (Node 24, 모두 `heavy-run.sh` 경유)

(결과는 §6에 기록)

- 신규 `test/matchday/game-assets.test.ts`: 카탈로그 빌드(머리 초상화·킬피드·역할·스킬·무기·맵 중복·gear·최신 티어),
  `pvart://` URL 재작성(원격 URL 0개), 미디어 경로 검증(경로 탈출 거부), 조회 함수, 빈 카탈로그 → null, `AGENT_KITS` 키 = `assetKey`.
- `icons-valorant-api.test.ts`: 머리 아이콘 없는 요원 → 실제 역할 아이콘 → 폴백 순서.
- e2e(`e2e.electron/series/career/club/maps/pack-import/fp-pack/real-dump`)는 `PV_GAME_ASSETS=off`(기본) — 네트워크 없이 폴백 경로로 돈다.
  환경 변수로 덮어쓸 수 있음(`PV_GAME_ASSETS=on npm run test:e2e`).

## 5. 캡처

`node test/capture-game-assets.mjs [outDir]` (빌드 후). 기본 출력 `apps/desktop/.capture/shots/`(gitignore), 캐시는
`apps/desktop/.capture/game-assets/`(gitignore). `PV_CAPTURE_OFFLINE=1`이면 폴백 화면. 각 샷마다 `data-art` real/fallback 개수와
깨진 `pvart:` 이미지 수를 출력한다.

## 6. 검증 결과 (2026-12-08, `origin/main` `f55f6f3` 머지 후)

| 명령 | 결과 |
|---|---|
| `npx tsc --noEmit` | 통과 (워크트리에 `@pv/player-humanity` 링크가 없어 생기는 환경 오류 5건 제외 — 코드 무관) |
| `npm run test:unit` | 89/89 |
| `npm run test:matchday` | 237/237 (신규 game-assets 7, 아이콘 폴백 1) |
| `npm run build` | 통과 |
| `npm run test:engine` | 11/11 (첫 실행 9건 실패는 워크트리의 `packages/match-runner/node_modules`에 player-humanity 링크가 없어서 — 링크 후 통과, 코드 무관) |
| `npm run test:e2e:series` | `SERIES E2E OK` |
| `npm run test:e2e:career` | `CAREER E2E OK` |
| `npm run test:e2e` | `E2E OK` (오프라인 `PV_GAME_ASSETS=off`, 최종 빌드) · `PV_GAME_ASSETS=on`(실제 아트)으로도 `E2E OK` |

**e2e에서 잡은 버그:** 처음 off 모드는 카탈로그 요청에 404를 돌려줬고, 렌더러가 60초마다 다시 물었다. 이 상태에서
`test:e2e`가 3번 모두 능력 데모 경기 직후 "page closed"로 실패했다(같은 테스트 파일, main 소스로는 통과, `on`으로도 통과).
→ off 모드는 **빈 카탈로그(200)** 를 주고 렌더러는 한 번에 폴백으로 정착, 실패 응답은 빈 본문. 이후 `test:e2e` 통과.
정확한 닫힘 원인(Electron 쪽)은 확인하지 못했다 — 실제 오프라인(`on`인데 네트워크·캐시 없음)은 여전히 503 + 60초 재시도이므로
오프라인 사용자 환경에서 장시간 경기 중 같은 증상이 보이면 이 경로부터 볼 것.
series/career e2e는 이 마지막 수정 **전** 빌드로 통과(수정은 off 모드 응답만 바꿈).

캡처(네트워크, 실제 아트): `capture-game-assets.mjs` — 모든 샷에서 `data-art="fallback"` 0, 깨진 `pvart:` 이미지 0.
카탈로그: 요원 30, 역할 4. 눈으로 확인: 카드·로딩·리포트·조합 선택기·선수단·프로필의 요원 이미지는 모두 **머리 초상화**,
역할 아이콘은 **실제 역할군 이미지**(로딩 화면 역할 줄, 선수단 역할 열, 프로필 적합도, 조합 타일 모서리).

수정한 것: 킬피드에서 `killfeedPortrait`가 행 높이를 무시하고 크게 그려져 이름을 가림 → 둥근 머리 초상화(18px)로 교체.
