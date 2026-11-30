# PROJECT V — 라이선스 감사 (LICENSE_AUDIT.md)

**작성:** PV-1 Research · **기준일:** 2026-11-18

각 외부 자료의 라이선스, 사용 제한, 재배포 가능 여부를 기록한다.
**실제 LICENSE 파일을 직접 열람해 확인한 항목**과 **미확인 항목**을 구분한다.
법률 자문이 아니며, 상업적 배포 전 각 라이선스 원문과 Riot 지식재산권 정책을 별도 검토해야 한다.

---

## 0. 결정 — 프로 선수 핸들·팀 실명 사용 (DECISION, 2026-11-18)

**사용자 결정(2026-11-18, 오케스트레이터 전달):** 우선 출시가 아니므로 **VCT 공개 경기의 프로 선수
핸들과 실제 팀 이름을 그대로 사용(커밋)한다.** 이는 본 프로젝트 감사에서 **위반이 아니라 "허용"**으로
분류한다(출처: 공개 프로 경기 기록, VCT Reference 등).

- **허용 범위:** 공개 VCT 경기의 프로 선수 핸들(IGN/handle)과 프로 팀 실명·식별자.
  예) `pv-data:datasets/normalized/vct-reference/*`의 `name:"Team Vitality"`, 선수 `handle` 필드.
- **여전히 위반(계속 차단):**
  1. **비(非)프로 일반인 식별자** — `.vrf` 샘플의 `ProfileName`, 리그 밖 일반 RiotID(`name#tag`).
  2. **API 키·비밀정보**(`RGAPI-`, 토큰, `.env`, 자격 증명).
  3. **재배포 권한이 불명확한 원본 데이터**(예: valorant-api 대량 원본 → gitignore 유지).
- **⚠ 출시 전 재검토 필수:** 상업 출시 전 **프로 선수 초상권(likeness/NIL)과 팀/대회 상표(trademark)**,
  Riot/대회사 퍼블리시티 규정을 법무 검토한다. 출시 시 가명화 또는 라이선스 확보 여부를 결정한다.

이 결정은 `docs/research/PRE_MERGE_AUDIT.md` §3의 개인정보 분류에 반영되어 있다.

---

## 1. 라이선스 직접 확인 저장소 (PV-1 LICENSE 파일 열람)

| 저장소 | 라이선스 | 저작권자 | 상업적 사용 | 재배포 | 코드 통합 시 의무 |
|---|---|---|---|---|---|
| **C9 Gameplan** (`joshghal/c9-gameplan-backend`) | **MIT** | Joshua Galilea (2025) | ✅ 허용 | ✅ 허용 | 저작권·허가 고지 포함 |
| **vrfkit** (`yakisoba0728/vrfkit`) | **Apache-2.0** | vrfkit contributors (2026) | ✅ 허용 | ✅ 허용 | 고지·NOTICE 유지, 변경 표시, 특허 조항 |
| **ValoReview** (`dhinakar-v/ValoReview`) | **Apache-2.0** | dhinakar-v | ✅ 허용 | ✅ 허용 | 고지·THIRD_PARTY 유지(벤더된 VRP 포함) |
| **ValorantReplayParser** (`michel-giehl/ValorantReplayParser`) | **MIT** | Michel Giehl (2026) | ✅ 허용 | ✅ 허용 | 저작권·허가 고지 포함 |
| **ValorantWebReplayer** (`talhakoek/ValorantWebReplayer`) | **MIT** | Talha Kök and contributors (2026) | ✅ 허용 | ✅ 허용 | 저작권·허가 고지 포함 |

**근거:** 각 저장소 `LICENSE` 파일 헤더 및 `NOTICE.md`/`THIRD_PARTY.md`를 직접 열람(2026-11-18).

### 1.1 라이선스 상호 관계 / 주의
- **vrfkit:** v0.2.0까지는 MIT였고 이후 **Apache-2.0으로 전환**(`NOTICE.md`에 구 MIT 고지 보존). ValorantReplayParser(MIT)에서 파생 — MIT 코드 고지가 함께 유지됨.
- **ValoReview:** ValorantReplayParser의 4개 프로젝트를 `csharp/parser/`에 **벤더링**하고, 바이너리는 **OozSharp**(Oodle 디코더)와 링크 → 배포 전 OozSharp 라이선스 별도 확인 필요(THIRD_PARTY.md 명시). 폰트 4종(woff2)도 라이선스 동반.
- **ValorantWebReplayer:** `ValorantReplayParserPlayground`(MIT 계열) 바이너리 + 패치 사용.
- **공통(모든 리플레이 도구):** "Not affiliated with / endorsed by Riot Games" 명시. 디코딩 대상 `.vrf`·맵 지오메트리·요원 에셋의 **원 저작권은 Riot**. 코드 라이선스(MIT/Apache)는 **코드에만** 적용되며 **게임 자산/데이터 재배포 권리를 부여하지 않는다.**

---

## 2. 라이선스 미확인 / 독점·ToS 소스

| 소스 | 라이선스 상태 | 상업적 | 재배포 | 비고 |
|---|---|---|---|---|
| **valorant-api.com** | 미확인(OSS 라이선스 미발견) | unknown | unknown | 공개 무인증 API지만 라이선스/ToS 미명시. 데이터는 Riot 에셋 파생 → 재배포 보수적으로 |
| **Riot Developer API** | Riot Developer Policies(독점) | 제한 | 제한 | 일반/게임별 정책 준수 필수. 키 발급 조건 |
| **Riot × GRID** | GRID/파트너 약관(독점) | 제한 | ❌ | 파트너 데이터 재배포 금지 추정 |
| **VLR.gg** | ToS(재배포 라이선스 없음) | ❌ | ❌ | 스크래핑 정책 준수 |
| **분석 플랫폼 17종** | 독점/ToS | ❌ | ❌ | 분석 참고용 |
| **공식 패치노트/위키** | Riot 저작권 | ❌ | ❌ | 규칙 수치는 참조 가능, 콘텐츠 재배포 불가 |
| **사용자 Blender 맵** | 미확인(Riot 지오메트리 추정) | ❌ | unknown | 게임 맵 IP는 Riot. 내부 개발용 한정 권장 |
| **참고 게임(FM/OOTP 등)** | 독점 상용 | ❌ | ❌ | 설계 참고만, 내부 비공개 가정 금지 |

### 2.0 게임 데이터 카탈로그 결정 (PV-1 2차)
valorant-api 라이선스가 **불명확**하므로, 게임 데이터 카탈로그는 **수집 스크립트·스키마·문서만 커밋**하고
Riot 파생 생성 데이터(`datasets/catalog/release-*/`)는 **gitignore**하여 로컬 재생성한다(§3 권고 2·3 적용).
스키마(`datasets/catalog/schema/`)와 테스트 픽스처는 PV-1이 작성(합성 가짜 이름)한 것이라 커밋한다.

### 2.0b 맵 지오메트리 파생물 — 내비게이션 로드맵 커밋 결정 (DECISION, 2026-11-20)

**사용자 결정(2026-11-20, 오케스트레이터 전달):** 사용자가 제공한 Blender 맵에서 파생한 **내비게이션
로드맵 11개(`datasets/spatial/<map>/<map>.nav.json`)를 저장소에 커밋한다.** 메시와 워크 그리드는 계속
git 밖에 둔다.

- **커밋 대상(11개 맵, 합계 약 1.1 MB):** abyss, ascent, bind, breeze, fracture, haven, icebox, lotus, pearl,
  split, sunset 의 `<map>.nav.json`. 생성기는 `tools/map-mesh/pipeline/nav_map.py`.
- **파일에 들어 있는 것 — 점과 선분뿐:**
  - `nodes` — 서 있을 수 있는 지점. `[x, y, 바닥 z, 벽까지 여유(clearance), 구역 인덱스]`. 최소 간격 2.5 m
    (바닥 약 6 m² 당 한 점).
  - `edges` — 두 지점을 잇는 보행 가능 선분. `[a, b, 반폭(half-width)]`.
  - `drops` — 한 방향 낙하 선분. `links` — 텔레포터·집라인 같은 특수 이동(구역 그래프에서 저작).
  - `zones`, `anchors`(구역별 기준 지점), `params`, `stats`(생성 시 검증 수치).
- **들어 있지 않은 것:** 삼각형·정점 버퍼·면·법선·재질·텍스처, 워크 그리드 셀, 복셀, 높이맵 — 즉 맵의
  **표면(surface)** 은 어떤 형태로도 없다. 이 파일만으로 맵 메시를 복원할 수 없다.
- **계속 git 밖(변경 없음):** Blender 원본, 추출 메시(`mesh.npz`), 워크 그리드(`walkable.json`,
  `footprint.npz`), 그 밖의 표면 지오메트리. 저장소 밖 로컬 파생 디렉터리에서만 생성·사용하고 커밋하지 않는다.
- **권리 상태는 그대로:** 맵 IP는 Riot. 위 표의 "사용자 Blender 맵" 행(재배포 unknown, 내부 개발용 한정
  권장)은 바뀌지 않는다. 이 결정은 **내부 개발 저장소에 파생 좌표를 두는 것**에 대한 것이며 재배포 허가가
  아니다. **⚠ 출시·공개 배포 전 재검토 필수.**
- **앱 사본:** `apps/desktop/src/data/sim/ascent.nav.json` 은 `datasets/spatial/ascent/ascent.nav.json` 의
  사본(앱 번들 입력)으로 같은 결정의 적용을 받는다.
- **시야 표도 같은 결정에 포함 (사용자 확인, 2026-11-20):** `datasets/spatial/ascent/ascent.vis.json` 과
  그 앱 사본 `apps/desktop/src/data/sim/ascent.vis.json` 도 커밋 상태로 유지한다. 로드맵 지점 쌍 사이의
  시야 여부를 **쌍당 1비트**로 담은 표(147 KB)로, 좌표나 표면은 없고 `ascent.nav.json` 의 지점 번호만
  참조한다. 생성기는 `tools/map-mesh/pipeline/vis_map.py`. 권리 상태와 출시 전 재검토 조건은 로드맵과 동일하다.
- **나머지 10개 맵의 시야 표 (2026-11-23 생성·커밋, 같은 결정의 범위):**
  `datasets/spatial/{abyss,bind,breeze,fracture,haven,icebox,lotus,pearl,split,sunset}/<map>.vis.json`.
  Ascent 와 같은 방식(같은 가림 지오메트리, 눈 1.6 m · 가슴 1.1 m, 46 m 이내 지점 쌍)으로 만들었고 내용도 같다:
  지점 쌍당 1비트, 좌표·표면 없음. 11개 맵 합계 1.96 MB. 생성에 쓴 추출 메시(`mesh.npz`)는 저장소 밖에서만
  만들었고 생성 직후 삭제했다. 메시·워크 그리드·`.blend`·`.glb` 는 여전히 커밋하지 않는다.

상세: `docs/research/NAVIGATION_ENGINE.md` §3.

### 2.0c 팀 캠 3D 모델 자산 파이프라인 (DECISION, 2026-11-30)

**배경:** 사용자가 "모델링이 부족하다"며 kingdomarchives.com의 VALORANT 3D 자료 사용을 허락했으나,
**요원·무기·스파이크 등은 Riot 저작권물이고, 아카이브 사이트가 호스팅해도 재배포 권리가 생기지 않으며,
비수익/데모라도 복제·재배포 자체가 쟁점**이다. 따라서 **KA에서 Riot 원본 3D 자산을 받아 앱에 통합하지
않는다**(오케스트레이터·세션 K 판단, 2026-11-30). 바이너리 미커밋은 용량 문제만 해결할 뿐 저작권 문제를
해소하지 않는다.

- **기본값은 오리지널 절차적 모델:** 팀 캠은 `apps/desktop/src/renderer/screens/matchday/models.ts`의
  오리지널 모델(역할별 오퍼레이터, 12종 무기, 스파이크, 스킬 플레이스홀더)로 동작한다. 외부 자산이 없어도
  완전히 동작한다(폴백). 이 모델들은 게임 캐릭터·무기·스킨을 본뜨지 않은 자체 실루엣이다.
- **외부 자산은 선택적·라이선스 명시 자산만:** `apps/desktop/assets/models/`(gitignore)에
  **사용자가 권리를 검증한 CC0/CC-BY 등** 모델만 둘 수 있다. `scripts/fetch-models.mjs`는 사용자가 작성한
  `sources.json`(명시적 URL+라이선스)만 읽고, 허용 라이선스(`CC0-1.0, CC-BY-4.0/3.0, CC-BY-SA-4.0/3.0,
  MIT, Apache-2.0`)가 아니거나 출처가 없는 항목은 **거부**한다. 사이트 스크래핑·크롤링은 하지 않는다.
- **런타임 게이트:** `models-registry.ts`가 로드 시 라이선스 없는 항목을 폐기하므로, 앱은 권리가 확인된
  자산만 참조한다. 라이선스·출처·저작자는 생성된 `manifest.json`에 기록되고 이 문서에 반영한다.
- **커밋 대상:** 스크립트, 레지스트리, manifest 스키마, `assets/models/README.md`,
  `sources.example.json`만 커밋한다. **모델 바이너리(.glb/.fbx), 텍스처, 생성된 manifest.json·sources.json은
  커밋 금지**(gitignore).
- **권리 상태:** 요원·무기·스파이크 3D 모델은 오리지널로 유지. 외부 CC 자산을 추가하면 그 항목의 라이선스·
  저작자·CC-BY 고지를 여기와 manifest에 남긴다. **⚠ 출시·공개 배포 전 재검토 필수.**

상세: `docs/handoff/models-asset-pipeline.md`.

### 2.1 VCT Reference / vctstats (PV-2 확정 예정)
- **VCT Reference:** `/terms` 미열람 → 라이선스 **UNVERIFIED**. PV-2가 약관 원문 확인 후 확정.
- **vctstats:** 저장소 LICENSE 미열람 → **UNVERIFIED**. PV-2 확인.

### 2.2 기타 미검증 저장소
§7/§8/§9/§10/§12의 ETL·예측·VOD·맵·ML 저장소는 **개별 LICENSE 미열람 → 전부 UNVERIFIED.** 사용 전 각 저장소 라이선스 확인 필수.

---

## 3. 프로젝트 통합 시 권고

1. **코드 참고/통합은 MIT·Apache-2.0 5종이 안전.** 통합 시 각 고지(MIT 고지문, Apache NOTICE/변경표시, ValoReview의 THIRD_PARTY·OozSharp)를 PROJECT V 저장소에 보존.
2. **게임 자산·경기 데이터는 코드 라이선스와 별개.** `.vrf` 디코딩 결과, 맵 지오메트리, 요원/무기 에셋, GRID/VLR 경기 데이터의 **재배포는 Riot/제공자 권리에 종속**. 내부 개발·검증 목적과 공개 배포를 구분.
3. **재배포할 산출물에는 원시 경기 데이터를 포함하지 않는 것을 기본**으로 하고, 파생·집계·합성 데이터만 공개 후보로 둔다(합성은 실데이터와 명확히 구분 — README §37).
4. **Riot 비제휴 고지**를 산출물에 포함.
5. PV-2는 VCT Reference·vctstats·VLR 계열의 약관을 확정해 이 문서를 갱신한다.

---

*변경 이력: v1.0 (2026-11-18, PV-1) — 5개 저장소 LICENSE 직접 확인, 나머지 분류.*
*v1.1 (2026-11-20) — §2.0b 추가: 내비게이션 로드맵(`<map>.nav.json`, 점·선분) 커밋 결정 기록. 메시·워크 그리드는 계속 git 밖.*
*v1.2 (2026-11-20) — §2.0b: 지점 간 시야 표(`<map>.vis.json`, 쌍당 1비트)도 같은 결정에 포함됨을 기록.*
*v1.3 (2026-11-23) — §2.0b: 나머지 10개 맵의 시야 표 파일 목록 추가.*
