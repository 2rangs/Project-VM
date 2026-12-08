# PROJECT V — 문서 안내 (2026-12-08)

처음 보는 사람은 이 순서로 읽는다: [`HANDOFF.md`](HANDOFF.md)(**현재 상태의 정본** — 무엇이 켜져 있고 무엇이 플래그 뒤인지, 게이트 수치, 남은 일 P0–P3, 라이선스·자산)
→ [`DEVELOPMENT_PROCESS.md`](DEVELOPMENT_PROCESS.md)(일하는 방식·게이트·세션 규칙 §8) → 맡은 영역의 `handoff/<영역>.md`.

## 현재 상태
| 문서 | 내용 |
|---|---|
| [`HANDOFF.md`](HANDOFF.md) | 현재 상태의 정본: 기본 ON / 플래그 표와 최신 게이트, 실행 방법, 부족한 점(P0–P3), 라이선스·자산 |
| [`WORK_HISTORY.md`](WORK_HISTORY.md) | 머지별 기록(무엇을 합쳤고 어떤 수치로 검증했는지) — 43차(2026-12-08)까지 |
| [`DEVELOPMENT_PROCESS.md`](DEVELOPMENT_PROCESS.md) | 세션 운영, 검증 게이트, 무거운 실행 잠금, 바이트 동일 검사, 교훈 |
| [`research/FM_GRADE_PLAN.md`](research/FM_GRADE_PLAN.md) | FM급 계획: UI/UX·매치 엔진·플레이 시간 루프 격차와 로드맵(ENG-/UX-/LOOP- 항목 id의 출처) |

## 영역별 인수인계 (`handoff/`)
각 문서는 그 영역의 무엇이 기본이고 무엇이 플래그 뒤인지, 게이트 표, 다음 한 걸음을 담는다. 오래된 것은 해당 시점의 상태이므로 수치는 `HANDOFF.md`와 대조한다.

### 엔진 — 보정·검증
| 문서 | 한 줄 |
|---|---|
| [`recalibrate.md`](handoff/recalibrate.md) | 재보정(12-07): 팀 관점 경제 판정, 3,900 규칙, 설치 후 가드 크로스헤어 0.55, drawnWeapon·iglUtility·playerHumanity 기본 ON(15/15 두 구간) |
| [`recal2.md`](handoff/recal2.md) | 재보정 2(12-08): 설치율·3라운드·에코 수비 원인 진단(수정은 게이트 실패로 미커밋), compSelection 팀 취향 항 |
| [`vct-flow.md`](handoff/vct-flow.md) | VCT 맵 흐름 기준 35개(1,208맵), 흐름 지표, 실행 대기·결정 해저드·사이트 포기(옵트인) |
| [`validation-metrics.md`](handoff/validation-metrics.md) | 검증 지표·측정 묶음(`sim:suite`) |
| [`engine-truth.md`](handoff/engine-truth.md) | 시야·스모크·설치·피크 모델과 정책 상수(`ENGINE_TRUTH.md`의 인수인계) |
| [`stats.md`](handoff/stats.md) | 경기 후 박스스코어, 보고 전용 검증 지표 |

### 엔진 — 플레이·판단
| 문서 | 한 줄 |
|---|---|
| [`attr-hooks.md`](handoff/attr-hooks.md) | 능력치마다 엔진 항 1개(`tuning.attrHooks`, 옵트인) |
| [`igl-utility.md`](handoff/igl-utility.md) | IGL 오프닝 콜 효용 softmax + 포그 준수 안티 전략(`iglUtility`, 기본 ON) |
| [`player-humanity.md`](handoff/player-humanity.md) | 요원 숙련·샷 의존·압박 실수(`playerHumanity`, 기본 ON) |
| [`pv7-wall-sight.md`](handoff/pv7-wall-sight.md) | 벽 너머 시야 버그 원인·`wallSight`(옵트인)·공격 붕괴 분해·`attackPreaim`/`entryTrade` |
| [`information-layer.md`](handoff/information-layer.md) | 선수별 지식 → 보고 → IGL 융합(`informationLayer`) |
| [`mid-info.md`](handoff/mid-info.md) | `midControl`·`informationLayer` 게이트 |
| [`utility-intel.md`](handoff/utility-intel.md) | 스킬 소리 정보전 → 가설 기반 공격 플랜(`utilityIntel`) |
| [`plant-gaze.md`](handoff/plant-gaze.md) | 설치 전술·시선 모델(`plantTactics`, `gaze`) |
| [`map-aware-retake.md`](handoff/map-aware-retake.md) | 맵 인식 리테이크(`mapAwareRetake`) |
| [`attack-closing.md`](handoff/attack-closing.md) | 공격 마무리(인원 우위 정체, 스파이크 드랍), `ecoDefenseStack` |
| [`eco-defense.md`](handoff/eco-defense.md) | 에코 수비 스틸 진단 |
| [`forward-holds.md`](handoff/forward-holds.md) | 전진 수비 홀드(`forwardHolds`) |
| [`economy.md`](handoff/economy.md) | 선수별 경제(EC-01…05) |
| [`pistol-movement.md`](handoff/pistol-movement.md) | 피스톨·라운드 중 이동 스타일(`movementStyle`·`weaponModes` 기본 ON 근거) |
| [`movement.md`](handoff/movement.md) | 이동 다양성·바이 페이즈 |
| [`maps-tactics.md`](handoff/maps-tactics.md) | 맵별 전술 데이터 |
| [`maps-own-geometry.md`](handoff/maps-own-geometry.md) | 맵 자기 지형·궁 오브 |

### 스킬
| 문서 | 한 줄 |
|---|---|
| [`abilities2.md`](handoff/abilities2.md) | 스킬 v2(12-07): 섬광 고개 돌리기·체감 실명·기절·충전 구매·스모크 가장자리, 13/15 두 구간, 기본 ON의 막힘 |
| [`ability-mechanics.md`](handoff/ability-mechanics.md) | 정보 스킬 공개·라인업 109개·커뮤니티 스킬 상수(`abilityMechanics`) |
| [`ability-visuals.md`](handoff/ability-visuals.md) | 팀캠·2D 스킬 비주얼, 모니터별 섬광 화이트아웃(`abilityLanding`) |
| [`ability-realism.md`](handoff/ability-realism.md) | 스킬을 전술 환경으로(1·2차), 스킬 사용 실측 분석 요약 |
| [`pv6-utility-visuals.md`](handoff/pv6-utility-visuals.md) | 요원별 연막·벽·장판 표시, 스킬 id 해석 |

### 요원 조합
| 문서 | 한 줄 |
|---|---|
| [`agent-comps.md`](handoff/agent-comps.md) | 맵별 조합 선택 CC(`compSelection`), 감독 지정 조합, 실제 요원 배관 |
| [`comps-ui.md`](handoff/comps-ui.md) | 경기 화면 팀별 실제 조합, 조합 피커, 엔진 플래그 localStorage 키 |
| [`game-assets.md`](handoff/game-assets.md) | 실제 인게임 에셋(머리 초상·역할 아이콘·무기·맵) — `pvart://` 런타임 캐시, 오프라인 대체 |

### 커리어·구단
| 문서 | 한 줄 |
|---|---|
| [`career-depth.md`](handoff/career-depth.md) | 다회차 협상·선수단 역학·유스·AI 구단 의도(12-07) |
| [`career-loop.md`](handoff/career-loop.md) | 주요 라운드 관전·자동 진행·주간 정지·비시즌 장 |
| [`career-media-difficulty.md`](handoff/career-media-difficulty.md) | 기자회견·1:1 대화·스카우트 안개·튜토리얼·난이도(30차) |
| [`career-quicksim-morale.md`](handoff/career-quicksim-morale.md) | 빠른 시뮬 재적합, 사기 통합 |
| [`career-shell.md`](handoff/career-shell.md) | FM식 커리어 셸 |
| [`club-ops.md`](handoff/club-ops.md) | 계약·재정·이적·훈련·보드·스태프·사기 |
| [`generated-players.md`](handoff/generated-players.md) | 생성 선수·스카우팅 지식·성장·아카데미 |
| [`match-management.md`](handoff/match-management.md) | 경기 중 관리·시리즈·밴픽 |

### UI·경기 화면
| 문서 | 한 줄 |
|---|---|
| [`fm-ui.md`](handoff/fm-ui.md) | 엔진이 읽는 전술 화면, 내 스쿼드·프로필, 대시보드, VALORANT 시각 언어 |
| [`match-insight.md`](handoff/match-insight.md) | 경기 중 통계·어시스턴트·라운드 "왜"·경기 후 리포트 |
| [`matchday-uiux.md`](handoff/matchday-uiux.md) | 라이브 경기 화면·홈·로딩 화면 |
| [`spectate.md`](handoff/spectate.md) | 하이라이트·라이브 승률·스윙 모먼트·밴픽 연출 |
| [`ingame-maps.md`](handoff/ingame-maps.md) | 팀캠 인게임 맵(로컬 자산)·캠 월 성능 |
| [`map-visuals.md`](handoff/map-visuals.md) | 맵 팔레트·재질·조명 |
| [`models-asset-pipeline.md`](handoff/models-asset-pipeline.md) | 팀캠 3D 모델 파이프라인·사용자 모델 팩 |
| [`models-and-map-meshes.md`](handoff/models-and-map-meshes.md) | 3D 모델과 맵 메시(초기) |
| [`desktop-engine-host.md`](handoff/desktop-engine-host.md) | 데스크톱 엔진 호스트·패키징·리뷰 결정 |

### 성능·저사양
| 문서 | 한 줄 |
|---|---|
| [`sim-perf.md`](handoff/sim-perf.md) | 결과 동일 엔진 최적화, sim-batch 워커 풀, `bundle-hash.mjs`, `sightTable:"pawn"` |
| [`perf.md`](handoff/perf.md) | 틱 성능(P2-12)과 데스크톱 e2e 점검 |
| [`lowspec.md`](handoff/lowspec.md) | 저사양 그래픽 품질(저=2D만·30fps) |

## 설계·모델(영역별 정본)
| 문서 | 영역 |
|---|---|
| [`ARCHITECTURE.md`](ARCHITECTURE.md), [`ARCHITECTURE.integrated.md`](ARCHITECTURE.integrated.md) | 패키지 구조와 데이터 흐름 |
| [`ENGINE_TRUTH.md`](ENGINE_TRUTH.md) | 시야·스모크·설치·피크 모델, 손에 든 무기(§13), 실제 로스터 보정 기록 |
| [`STAT_OUTCOME_MATRIX.md`](STAT_OUTCOME_MATRIX.md) | 능력치 → 결과 공식(§8 스킬 메커닉, 추정 능력치·능력치 훅, §9 재보정) |
| [`DECISION_MODEL.md`](DECISION_MODEL.md), [`CONTINUOUS_TACTICAL_INTELLIGENCE.md`](CONTINUOUS_TACTICAL_INTELLIGENCE.md) | 팀·IGL 의사결정 |
| [`INFORMATION_LAYER.md`](INFORMATION_LAYER.md), [`MID_CONTROL.md`](MID_CONTROL.md) | 정보 계층, 미드 주도권 |
| [`ECONOMY_MODEL.md`](ECONOMY_MODEL.md) | 팀·개인 경제 |
| [`MOVEMENT_STYLE.md`](MOVEMENT_STYLE.md) | 선수별 이동·바이 페이즈 |
| [`SERIES_AND_VETO.md`](SERIES_AND_VETO.md), [`MATCH_MANAGEMENT.md`](MATCH_MANAGEMENT.md) | 시리즈·밴픽·맵 숙련도, 경기 중 관리 |
| [`CAREER_MODE.md`](CAREER_MODE.md), [`CLUB_OPERATIONS.md`](CLUB_OPERATIONS.md), [`GENERATED_PEOPLE.md`](GENERATED_PEOPLE.md) | 커리어·구단 운영·생성 인물 |
| [`MODELS_AND_MAP_MESHES.md`](MODELS_AND_MAP_MESHES.md), [`MODEL_PACKS.md`](MODEL_PACKS.md) | 3D 모델·맵 메시 파이프라인, 사용자 모델 팩 |
| [`GAME_RULES.md`](GAME_RULES.md), [`DATA_SCHEMA.md`](DATA_SCHEMA.md), [`DATA_AVAILABILITY.md`](DATA_AVAILABILITY.md) | 게임 규칙·데이터 스키마·가용 데이터 |
| [`VALIDATION_BASELINES.md`](VALIDATION_BASELINES.md), [`TEST_PLAN.md`](TEST_PLAN.md) | 검증 기준과 테스트 계획 |
| [`LICENSE_AUDIT.md`](LICENSE_AUDIT.md), [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md), [`SOURCES.md`](SOURCES.md) | 라이선스·출처 |

## 리서치 (`research/`)
| 문서 | 내용 |
|---|---|
| [`FM_GRADE_PLAN.md`](research/FM_GRADE_PLAN.md) | FM급 계획과 로드맵(2026-12-03) |
| [`COMP_TACTICS_DIVERSITY.md`](research/COMP_TACTICS_DIVERSITY.md) | 조합·맵별 전술 다양성(`compTactics`) |
| [`ABILITY_USAGE.md`](research/ABILITY_USAGE.md), [`ABILITY_COVERAGE.md`](research/ABILITY_COVERAGE.md) | 스킬 사용 실측 분석, 엔진이 지원하는 스킬 효과 목록 |
| [`OPEN_AIM_ANALYSIS.md`](research/OPEN_AIM_ANALYSIS.md), [`OPEN_AIM_DEEP.md`](research/OPEN_AIM_DEEP.md) | open-aim 프리에임·홀드 데이터, 인게임 로직·충돌·교전 심층 분석 |
| [`MAP_ENGAGEMENT_DATA.md`](research/MAP_ENGAGEMENT_DATA.md) | 맵별 교전·밸런스 데이터 |
| [`COMMUNITY_DATA.md`](research/COMMUNITY_DATA.md), [`GRID_ACCESS.md`](research/GRID_ACCESS.md) | 커뮤니티 VCT 통계, GRID Open Access 조사 |
| [`COMPARABLES.md`](research/COMPARABLES.md), [`UPGRADE_BACKLOG.md`](research/UPGRADE_BACKLOG.md) | 비슷한 게임 조사, 고도화 백로그 |
| [`PRO_TECHNIQUES.md`](research/PRO_TECHNIQUES.md), [`PRO_TECHNIQUES_BACKLOG.md`](research/PRO_TECHNIQUES_BACKLOG.md) | 프로 기술 카탈로그와 백로그 |
| [`LURKER_ROLE.md`](research/LURKER_ROLE.md), [`PLANT_POSTPLANT.md`](research/PLANT_POSTPLANT.md), [`MID_CONTROL.md`](research/MID_CONTROL.md) | 럴커, 설치·설치 후·리테이크, 미드 주도권 |
| [`STATUS_AUDIT_2026-11-23.md`](research/STATUS_AUDIT_2026-11-23.md) | 2026-11-23 상태 감사(기록) |

그 밖의 리서치(데이터 카탈로그, 맵·내비 데이터, 리플레이, 기준선 스냅샷 JSON 등)는 `research/` 폴더를 직접 본다. 코드 주석이 경로로 참조하는 문서가 많아 위치를 옮기지 않는다.

## 기록 보관
- `handoffs/PV-*.md` — 2026-11-18 초기 7개 에이전트의 인수인계(코드 주석이 참조하므로 위치 유지).
- `archive/` — 끝난 일회성 문서: 초기 통합 계획·리허설·결과, 초기 개발 로그(→ `WORK_HISTORY.md`로 대체), 초기 다음 과제 목록(→ `HANDOFF.md` §5로 대체), 시제품 체크리스트, 통합 리허설 하네스.
- 루트 `Handoff.md` — 최초 설계 명세(2026-11-18). 코드 주석의 "Handoff §N"은 이 문서를 가리킨다. 현재 상태는 `docs/HANDOFF.md`.
- 루트 `README.md` — 최초 마스터 프롬프트(설계 의도). 맨 위에 문서 지도·실행 방법 안내가 있다.
