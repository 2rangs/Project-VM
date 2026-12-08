# 스킬 비주얼 — 팀캠·전술맵에 인게임처럼 (branch `claude/pv7-ability-visuals`)

> 사용자: "스킬세팅도 맵이랑 팀캠을 통해 보일정도로 디테일에 미쳐야함" + "플래시 화면 채우는것도".
> `claude/pv7-ingame-maps` 위. push·merge 안 함.

## 1. 무엇이 보이나

| 종류 | 3D 팀캠 (`ability-fx3d.ts`) | 2D 전술맵 (`MatchStage.drawAbilities`) |
|---|---|---|
| 연막 | 요원 색 셰이더 구체: 울퉁불퉁한 실루엣, 프레넬 림, 흐르는 노이즈, 안에서 보면 거의 불투명(시야 차단). 반경·중심높이·지연/전개/유지/수축은 game-data → open-aim `JQ` 표 순. Astra 별, Viper 독 소용돌이, Harbor 물결, Cypher 띠. 던지는 연막은 시전 전에 손에서 날아감 | 실측 반경 원 + 요원 질감 테두리 + 남은 수명 호(12시부터 시계방향으로 줄어듦) |
| 벽 | 실제 선분: Viper/Harbor/Phoenix/Neon/Astra는 시전자→착지점 방향으로 뻗음(뻗어나가는 애니), Sage/Vyse/Iso/Deadlock는 착지점에서 가로로 솟음. 독가스·물·불꽃·얼음 블록·전기·우주·강철 셰이더. Neon 두 줄, Iso 전진. 바닥 높낮이 따라 밑단 | 양 끝점 사이 실길이 띠 + 밝은 심선, 뻗는 동안 길이 증가 |
| 장판 | 반경 원판 셰이더(불·산성·나노·충격) + 고품질은 짧은 불꽃/증기 커튼 | 반경 원 + 질감 |
| 플래시 | 퓨즈만큼 날아간 뒤 엔진이 실명시키는 그 순간 요원 색 팝 | 흰 폭발 + 퍼지는 링 + 광선 |
| 리콘 | Sova 볼트 2펄스(30 m), Fade Haunt, KAY/O 칼, Cypher 궁: 퍼지는 펄스 껍질 + 다트 | 펄스 링 |
| 장치/트랩 | 팩 모델(있으면) 또는 작은 장치, 트랩와이어는 문 가로 레이저(7 m), 캠·터렛 라운드 내내 | 사각 마커 + 와이어 선 |
| **실명** | **그 선수 자신의 모니터만** 화이트아웃(모니터 시저 안 전체화면 쿼드 1드로). 엔진 실명 시간 동안 풀 화이트 → 450 ms 동안 바깥부터 걷힘. 팝 방향 광선·코어는 유지 구간 75→90 %에서 소멸(open-aim `uSource`). 바라본 각도로 세기(50°까지 1, 80°에 0.62 바닥 — 엔진이 이미 실명 판정). HUD '실명'도 같은 데이터로 동기화 | 토큰에 흰 헤일로 |
| **리콘 공개** | 공개된 적이 우리 모든 캠에서 벽 너머 붉은 맥동 실루엣(레이어 1 패스, depthTest 끔) | 붉은 다이아 핑 + 맥동 링 + 장치까지 옅은 선 |

- 사용자 팩 모델은 **물체**(캐니스터, 이미터, 터렛, 날아가는 KAY/O·Skye 플래시)로만 씀. 이펙트는 항상 우리 셰이더(요원 자신의 슬롯만 매칭 — 엉뚱한 요원 모델 방지).
- 적 유틸: 팀이 본 적 있으면(시전자가 보였거나 우리 선수가 그 가장자리 반경+8 m 안) 그 수명 끝까지 표시(sticky). 3D에선 실제 맵이 모니터별로 가림.

## 2. 데이터 — 엔진에 없던 것 (플래그, 기본 OFF)

- 원래 `abilityUse.at`은 항상 `null` → 모든 스킬이 **시전자 위치**에 그려졌음. 실명도 sight 이벤트가 convert-sim에서 버려져 앱에 **한 번도 도달하지 않았음**(HUD 실명 표시가 사실상 죽어 있었음).
- `SimConfig.abilityLanding` / `MatchConfig.abilityLanding` (기본 OFF, 출력 전용 — 어떤 결정도 안 읽음): abilityUsed에 착지점(`position`), 플래시 `blinded`+`blindMs`, 리콘 `revealed`+`revealMs`. export `at` → replay `abilitySpawn.pos`/`data`.
- 데스크톱은 스킬 데모 토글(`pv-demo-abilities`)이 켜졌을 때만 같이 켬 → 기본 경기 바이트 동일(test:engine bundle=source 통과). `round-simulator/test/ability-landing.test.ts`: OFF면 `at:null`, ON이면 새 필드 외 이벤트 동일.
- `timeline.abilityDetailOf`는 `claude/pv7-ability-mechanics`가 쓸 법한 철자도 읽음(`landing`, `wall{a,b}`/`wallA`+`wallB`/`endpoints[2]`, `revealTargets`, `revealDurationMs`, `durationMs`). 있으면 엔진 벽 끝점·지속을 쓰고 없으면 파생 → 두 브랜치 병합 시 렌더러 변경 불필요(필드명이 다르면 이 함수에 한 줄).

### 아직 엔진에 없는 것 (렌더러가 근사)
- 벽 길이·높이: game-data에 없음 → `ability-visual.ts` `WALL_SPECS` (manual-approx, 행마다 표시).
- 투척 비행시간: 엔진은 시전 틱에 바로 착지 → 비행을 시전 **전**으로 당겨 그림(착지=엔진 시야차단 시점 일치). 하늘 연막 형성 지연은 게임 값의 절반.
- 리콘은 엔진상 시전 순간 스냅샷, 캠은 공개 시간 동안 **현재 위치**로 표시. 드론/개의 이동 경로 없음 → 착지점 장치로.

### 2.1 v2 필드 (abilities2, `abilityMechanics` ON일 때)
- `abilityCast.targets[].durationMs`: 이제 **대상별 체감 실명**(고개 돌린 대상은 ≤ 250 ms, 못 돌린 대상은 명목 + 0.5 s).
- `abilityCast.targets[].turnedAway?: boolean`: 팝 전에 고개를 돌려 섬광을 피한 대상. 렌더러 제안 — 실명 비네트 대신 짧은 흰 테두리.
- `abilityUsed.blindMs`: 대상 중 최대 체감 실명.
- 기절 전용(Fault Line·Relay Bolt 등) 대상은 `effect: "concussed"`이고 실명이 아님(시야 유지, 느린 사격·이동).
- 엔진 `flashApplied` 이벤트에 `effectType: "concuss"`(기절 시작)가 생김. 상세: `docs/handoff/abilities2.md` §2.2.

## 3. 성능

- 공유 지오메트리, 사용별 머티리얼(같은 프로그램), 프레임당 할당 없음. 셰이더는 `warmUp`에서 전부 컴파일.
- 드로콜: 연막 1, 벽 1–2, 장판 1–2, 플래시 2, 리콘 2+, 장치 1–2. 실명 모니터당 +1, 리콘 공개 중 +적 메시 수.
- 측정: `test/capture-ability-visuals.mjs`(heavy-run으로) — 스킬 OFF/ON 재생 중 `__mdxPerf` 평균, `__mdxPerfProbe(6|10)`. 실제 GPU, in-game 맵(glb), 모니터 3대 동시 렌더, Ascent R5 B 사이트(다른 세션 160경기 배치와 겹친 부하 상태라 절대값은 다소 높음):

  | 상황 | 평균 | 최대 | draw calls | tris |
  |---|---|---|---|---|
  | 스킬 OFF (재생 중) | 8.11 ms | 10.8 ms | 1283 | 2.16 M |
  | 스킬 ON (재생 중, 실제 기록된 유틸) | 9.46 ms | 25.1 ms | 1361 | 2.37 M |
  | 쇼케이스 10종 (포커스 모니터) | 9.67 ms | – | 1871 | – |
  | probe 6 이펙트 (단일 모니터) | 3.20 → 2.64 ms | | +7 | |
  | probe 10 이펙트 (단일 모니터) | 2.52 → 3.29 ms | | +12 | |

  이펙트 하나당 드로콜 ~1.2, 10개 동시에도 단일 모니터 +0.8 ms 이내. 최대 25 ms 스파이크는 원인 미확인 — 첫 유틸 등장 시 팩 디바이스 텍스처 업로드로 추정(warmUp은 프로그램만 컴파일), 배치 부하 영향일 수도 있음.

## 4. 개발 훅 (스크린샷)

`window.__mdxShowcase(true|false)` 포커스 모니터 앞에 10개 스킬 루프, `__mdxFlash(ms, agent)` 포커스 모니터 실명, `__mdxReveal(ms)` 살아있는 적 전원 공개, `__mdxPerfProbe(n)`.

## 5. 검증

typecheck · build · test:matchday 209 · test:unit 80 · test:engine 10 통과. round-simulator vitest 173/175(1 skip): 실패 1개는 `perf.test.ts`의 1,000라운드 <60 s 벽시계 테스트 — 동시에 돌던 160경기 배치들로 기기가 포화돼 3,290 s; 이 브랜치 변경(OFF 경로는 조건 스프레드 하나)과 무관.

## 6. 다음

- 스크린샷 보고 룩 반복(연막 밀도·벽 색), 성능 수치 기록.
- open-aim의 게임 유래 연막/플래시 텍스처는 로드하지 않음(절차 셰이더). 원하면 맵처럼 메인 IPC로 런타임 로드 가능 — 커밋 금지.
