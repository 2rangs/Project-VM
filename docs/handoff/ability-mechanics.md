# 스킬 메커닉 · 라인업 (branch `claude/pv7-ability-mechanics`)

> 요청: 커뮤니티 분석으로 수치를 들여오고, 라인업을 만들고, 이니시에이터 정보 스킬 같은 인게임 스킬 요소를 엔진에 넣기.
> 플래그 `MatchConfig.abilityMechanics` (기본 **OFF**, `enableAbilities` 필요). sim-batch `--abilities --ability-mechanics`. push·merge 안 함.

## 1. 데이터

| 파일 | 내용 | 수량 |
|---|---|---|
| `datasets/community/ability-constants.json` | 스킬 상수 원천(위키 CC BY-SA + 패치노트), 필드별 신뢰도·출처 | 37 스킬 · 330 필드 (high 140 / med 157 / low 25 / 없음 8), 출처 54 |
| `datasets/community/ability-usage-rates.json` | 프로 유틸 사용 관련 공개 수치 + 빈칸 목록 | 9 항목 (대부분 빈칸 — §5) |
| `datasets/community/lineups.json`, `lineups-other.json` | 라인업 원천 서술(우리 말), 출처 URL, 신뢰도 | Ascent 52 + 6맵 57 |
| `packages/game-data/data/ability-mechanics.json` | 엔진 단위 메커닉 표 (`tools/ability-mechanics/build_mechanics.py`) | 18 레코드 |
| `packages/game-data/data/lineups.json` | 우리 좌표로 해석한 라인업 (`tools/lineups/resolve_lineups.py`) | ascent 52, bind 11, haven 9, icebox 10, lotus 9, split 10, sunset 8 = **109** |

라인업 좌표는 우리가 유도한 값: valorant-api 콜아웃 점 → 우리 로드맵 노드(서는 곳은 목표 쪽으로 치우친 노드). 정밀도는 콜아웃 영역 수준(`coordinatePrecision: "region"`). 재생성: `python3 -I tools/lineups/resolve_lineups.py .`

로더: `getAbilityMechanics()`, `getLineups(mapId)` (`@pv/game-data`).

## 2. 엔진 동작 (플래그 ON)

- **라인업**: 시전 시 같은 스킬·사이드·목표 존의 라인업을 찾고, 서는 곳이 가까우면(≤ 9 m) Rasch 확률로 "아는지" 추첨 → 알면 라인업 목표점 + 작은 오차, 모르면 즉흥 투척 + 거리·실력 비례 오차. 설치 후에는 post-plant-deny 라인업(스파이크 근처)이 우선.
- **정보 장치**: Recon 2 펄스(다트 시야 필요, 사격으로 파괴 가능), Haunt 3 펄스, KAY/O 칼(벽 무시 억제 + 부분 정보), 드론·Trailblazer·Prowler·Wingman 이동(로드맵 경로, 시야 내 적 발견, 드론 태그, 접촉 효과), Guiding Light 적중 피드백, Fault Line 직선 기절, Viper/Harbor 선분 벽(시야 차단).
- **정보 흐름**: 공개된 적은 먼저 **공개자 개인 지식**(그 선수의 관측에 `revealedBy`로 주입), 팀에는 콜 지연(정보 레이어 `callReactionMs + speechMs`, `communication`) 또는 외곽선 인지 시간 후. 콜은 확률적으로 인접 존을 잘못 말함. 빈 펄스는 "클리어" 콜 → 다트 시야 밖에 숨은 적이 있으면 거짓 정보.
- 공식·튜너블: `docs/STAT_OUTCOME_MATRIX.md §8`. 튜닝: `MatchConfig.tuning.abilityMechanics`.

## 3. 이벤트 계약 (비주얼용)

### 3.1 `RoundResult.abilityEvents: AbilityVisualEvent[]` (플래그 ON일 때만 존재)

공통: `kind`, `tMs`, `instanceId`, `abilityId`, `agentId`, `casterId`, `side`, `effectType`.

| kind | 언제 | 추가 필드 |
|---|---|---|
| `cast` | 시전 순간 | `from`(시전자 위치), `landing`(착지점, 오차 반영), `zoneId`, `radiusUnits?`, `durationMs?`, `wall?{a,b,heightUnits,thicknessUnits}`, `line?{a,b,widthUnits}`, `path?`(드론 경로), `targets?`, `lineup?{id,known,errorUnits,standZone}` |
| `pulse` | 리콘/하운트/칼 펄스 | `landing`, `radiusUnits`, `pulseIndex`, `targets?`(공개·억제된 적) |
| `tag` | 드론 다트 명중 | `landing`, `targets`(revealed, 핑 2회 동안) |
| `contact` | 개·Prowler·Wingman 접촉 | `landing`, `targets`(concussed/nearsighted/flashed) |
| `lineFire` | Fault Line 발동(지연 후) | `line{a,b,widthUnits}`, `targets`(concussed) |
| `feedback` | Guiding Light 적중 | `landing`, `count` |
| `clearCall` | 빈 스캔 → "클리어" | `zoneId` |
| `destroyed` | 장치가 사격으로 파괴 | `landing`, `destroyedBy` |
| `expire` | 장치 수명 종료 | `landing` |

`targets[]`: `{ playerId, position, effect: "revealed"|"flashed"|"concussed"|"suppressed"|"nearsighted", durationMs }`.
좌표는 모두 uu(1 m = 100 uu), 맵 좌표계 그대로.

### 3.2 리플레이(abilityUse → abilitySpawn) — `claude/pv7-ability-visuals`와 이름 맞춤

`round-simulator/export.ts enrichAbilityUses`가 플래그 ON일 때 `abilityUse`에 아래를 붙이고, `replay-engine/convert-sim.ts`가 `abilitySpawn.data`로 그대로 넘김. 이름은 비주얼 브랜치 `timeline.abilityDetailOf`가 읽는 것과 같음 → **렌더러 변경 불필요**.

| 필드 | 비주얼 브랜치 대응 | 의미 |
|---|---|---|
| `at` (→ `abilitySpawn.pos`) | `pos` / `landing` | 착지점 |
| `wall: {a, b}` | `wall{a,b}` | 벽 양 끝(바닥) |
| `durationMs` | `durationMs` | 효과 지속 |
| `revealed`, `revealMs` | 같은 이름 | 이 장치가 공개한 적 전원(모든 펄스·태그 합), 최장 공개 시간 |
| `blinded`, `blindMs` | 같은 이름 | 섬광/기절된 적(접촉·Fault Line 포함), 최장 시간 |
| `radiusUnits`, `wallHeightUnits`, `wallThicknessUnits` | (새 필드, 없으면 렌더러 기본값) | 반경·벽 치수 |
| `lineup` | (새) | `{id, known, errorUnits, standZone}` |
| `abilityTimeline` | (새) | 이 장치의 `AbilityVisualEvent[]` 전체(펄스 시각, 드론 경로, 파괴) |
| `instanceId` | (새) | 장치 식별자 |

비주얼 브랜치의 `abilityLanding` 플래그(abilityUsed의 `position`/`blinded`/`revealed`)와는 독립: 둘 다 켜면 같은 이름이라 export에서 우리 값이 덮어씀(장치 전체 수명 기준이라 더 완전함). 병합 시 `export.ts`의 abilityUsed 줄과 `convert-sim.ts`의 abilitySpawn 줄이 인접 충돌할 수 있음 — 양쪽 다 유지하면 됨.

## 4. 게이트

`docs/handoff` 기준: 160경기 × 시드 1–160 / 161–320, abilities on 기준선 대비 abilities on + mechanics. 수치는 이 문서 하단 §6과 최종 보고에 기록. 통과 전까지 기본 OFF.

사용 리포트: `npx tsx tools/data-validator/scripts/ability-mechanics-report.mts --matches 20` (heavy-run으로) — 라운드당 시전, 공개 채널별 수, 장치 파괴, 라인업 아는 비율, 클리어 콜.

## 5. 한계 / 다음

- **프로 유틸 사용률 공개 데이터 없음**: 라운드당 시전 수·정보 유틸 적중률·궁 사용률 모두 빈칸. Riot API `AbilityCastsDto` 또는 로컬 `vct.duckdb`(이 세션에서 못 찾음)가 경로.
- 드론 조종 중에도 몸은 움직임(무기 내림만 `castBusy`로). 드론·Trailblazer 속도와 Recon 무장 지연은 수동 근사.
- 정보 레이어가 켜져 있으면 전달된 공개가 미니맵 공개로도 들어가 지연이 두 번 걸림.
- 라인업 좌표는 영역 수준. 6맵 라인업 다수가 출처 1개(med), Viper 벽 일부 low. Split "B Main" → B Garage, Icebox "A Main" → A Pipes 로 매핑. Sunset B는 2024년 10월 리워크 이전일 수 있음.
- 6맵 라인업은 자체 지오메트리 맵에서만 쓰임(Ascent 지오메트리 위의 다른 맵 이름은 Ascent 라인업 사용).
- 크로스 파일 수정(최소): `decision-engine/information.ts`(유틸 공개는 `fight`/`seenByAnyone` 아님), `perception-engine/shared-mirror.ts`(`revealedBy?`), `match-runner/match.ts`·`teams.ts`(플래그·속성 배선), `replay-engine/convert-sim.ts`(통과).

## 6. 게이트 결과 (2026-12-07, 160경기, Ascent, 실제 로스터, abilities on)

| 시드 | abilities on (기준) | abilities on + mechanics |
|---|---|---|
| 1–160 | 11/15 (3,433 라운드) | **14/15** (3,407) |
| 161–320 | 7/15 (3,331) | **14/15** (3,421) |

- 두 구간 모두 남은 실패는 eco-vs-full(0.115 / 0.094, 실제 0.04) — 기준선에서도 실패, OFF 메인에서도 알려진 실패.
- 라운드 종료: 폭파 0.133→0.119 / 0.131→0.105 (실제 0.082), 해체 0.125→0.172 / 0.134→0.176 (실제 0.160) — 포스트플랜트 부정 라인업·리테이크 정보로 리테이크가 현실 쪽으로 이동.
- 2경기 스모크(`ability-mechanics-report`): 라운드당 시전 공격 3.5 · 수비 2.4, 공개 3.75/라운드(deviceSight 107 · outline 26 · feedback 17), 장치 파괴 14, 클리어 콜 10, 라인업 사용 시 아는 비율 17 %(라이브러리 없는 시전 포함).
- 판단: 게이트는 두 구간 모두 통과(기준 대비 개선)지만 abilities 자체가 기본 OFF이고 abilities-on 배선은 agent-comps 소유 → 플래그는 **기본 OFF 유지**, abilities를 켤 때 함께 켜는 것을 권장(메인 세션 결정).
- OFF 동일성: 런타임·`abilityEvents`·export 보강 모두 `abilityMechanics`일 때만 생성. 단위 테스트(off → `abilityEvents` 없음, export `at:null`) + round-simulator 195/196·match-runner 158 통과.
