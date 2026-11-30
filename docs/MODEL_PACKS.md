# 모델 팩 (MODEL_PACKS.md)

PROJECT V의 팀 캠 3D 장면은 기본적으로 **오리지널 절차적 모델**로 동작합니다. 모델 팩은 **선택 사항**이며,
풋볼 매니저의 페이스/킷 팩처럼 **앱은 아무 모델도 담거나 받지 않고**, 사용자가 로컬 폴더에 넣은 모델을
런타임에 불러오는 구조입니다. 넣지 않은 슬롯은 오리지널 모델로 폴백합니다.

> **권리 안내:** 여기에 넣는 모델은 사용자가 직접 설치하는 로컬 콘텐츠입니다. 앱은 내용을 검사하거나 배포하지
> 않습니다. **권리가 있는 모델만 사용하세요** — 직접 만든 오리지널, 또는 라이선스가 확인된 모델. 저작권이 있는
> 게임 캐릭터를 복제한 모델은 앱에 배포·커밋되지 않지만, 재배포 책임은 사용자에게 있습니다.

## 어디에 넣나

| 환경 | 경로 |
|---|---|
| 개발(저장소) | `apps/desktop/assets/user-models/` |
| 설치된 앱 | 앱 userData 폴더의 `mods/models/` (예: macOS `~/Library/Application Support/<앱>/mods/models/`) |

폴더에 `pack.json` 하나와 glTF 파일들을 넣습니다. `pack.example.json`을 복사해 시작하세요. **이 폴더의 파일은
저장소에 커밋되지 않습니다**(`.gitignore`). 개발 도구 → **모델 팩 뷰어**에서 불러와 슬롯별로 미리 보고,
누락·예산 경고를 확인하고, 앱 재시작 없이 **다시 불러오기** 할 수 있습니다.

## Blender에서 내보내기 (범용 glTF 2.0)

1. 모델을 **+Y 위**, 대략 실제 키(사람 ≈ 1.8 m)로 맞춥니다. 크기가 다르면 `scale` 필드로 보정할 수 있습니다.
2. 캐릭터는 **스킨(아마튜어 + 가중치)** 을 포함해 내보냅니다. File → Export → **glTF 2.0 (.glb)**:
   - Format: **glTF Binary (.glb)**
   - Include: **Selected Objects**(필요 시), **Armature**
   - Transform: **+Y Up** 체크
   - Animation: **Animations** 체크, 각 동작을 **액션(Action)** 으로 만들어 이름을 지어둡니다(아래 클립 매핑에 사용).
3. 무기·프롭은 스킨 없이 메시만 내보내도 됩니다.

## pack.json 구조

최상위: `name`, `author`, `version`(현재 1), 그리고 슬롯 묶음 `characters` / `firstPerson` / `weapons` / `props`.
하나가 틀려도 나머지는 로드되고, 틀린 슬롯만 폴백합니다. 뷰어가 **어느 슬롯의 어느 필드**가 문제인지 한국어로
알려 줍니다.

### 1) 3인칭 캐릭터 `characters`
키는 **game-data 요원 id**(예: `jett`, `omen`) 또는 **역할**(`controller`/`initiator`/`sentinel`/`duelist`).
요원 id가 우선, 없으면 역할, 둘 다 없으면 오리지널 오퍼레이터로 폴백.

| 필드 | 필수 | 설명 |
|---|---|---|
| `file` | ✅ | glTF 경로(폴더 기준 상대) |
| `scale` | | 모델 배율(기본 1). 키가 다르면 맞춤 |
| `forwardAxis` | | 모델의 정면 축: `+x/-x/+y/-y/+z/-z`(기본 `+z`). 우리 규약은 +X 정면 |
| `originY` | | 바닥 보정(기본 0). 발이 떠 있거나 묻히면 조정 |
| `bones` | | 본 이름 매핑: `hips, spine, head, handR, handL, weaponSocket` |
| `clips` | | 클립 매핑(아래) |

**애니메이션 클립**(`clips`): `idle, walk, run, crouch, aim, shoot, reload, plant, defuse, throw, death`.
값은 glTF 액션 이름입니다. 없는 상태는 기존 절차적 포즈로 폴백합니다. 최소한 **걷기·조준·사망**만 있어도
크게 좋아집니다.

### 2) 1인칭 팔 `firstPerson`
키는 요원 id 또는 `default`. **1인칭 카메라에서 보이는 다른 선수는 3인칭 캐릭터 슬롯을 씁니다.**

| 필드 | 필수 | 설명 |
|---|---|---|
| `file` | ✅ | 팔 모델 경로 |
| `camOffset` | | 카메라 기준 위치 `[x,y,z]` |
| `fov` | | 1인칭 시야각(기본 70) |
| `weaponBone` | | 무기를 붙일 본 이름 |
| `clips` | | `equip, idle, fire, reload, inspect, ability` |

### 3) 무기 `weapons`
키는 무기 id 또는 클래스(`rifle, carbine, sniper, marksman, smg, shotgun, pump, sawnoff, lmg, pistol, autopistol, handcannon`).

| 필드 | 필수 | 설명 |
|---|---|---|
| `file` | ✅ | 무기 모델 경로 |
| `tpSocket` / `fpSocket` | | 3인칭/1인칭 손 소켓 오프셋 `{ pos:[x,y,z], rot:[x,y,z] }` |
| `muzzle` | | 총구 위치 `{ pos:[x,y,z] }` — 총구 섬광·트레이서 시작점 |
| `clips` | | `fire, reload, equip, inspect` |

무기 상호작용(장착·교체·줍기·드랍·사망 드랍, 발사 섬광·재장전)은 라운드 구매와 엔진 이벤트(킬·발사·재장전
타이밍)에 맞춰 자동 동기화됩니다.

### 4) 스파이크·스킬 `props` (선택)
키는 `spike, smoke, wall, area, flash, orb`. 필드: `file`(필수), `scale`, `originY`.

## 저사양

- 사용자 모델은 그래픽 품질 **중/고**에서만 켜집니다. **저**는 기존처럼 2D만 씁니다.
- **중**에서는 로드 시 텍스처를 예산(기본 1024px)으로 자동 축소합니다. **고** 예산은 2048px입니다.
- 삼각형/텍스처가 예산(중 40k tris·1024px, 고 90k tris·2048px)을 넘으면 뷰어가 경고합니다.
- 더 강한 최적화(메시 LOD·압축)는 오프라인 스크립트 `apps/desktop/scripts/gltf-optimize.mjs`로 미리 처리하세요.

## 문제 해결

| 증상 | 해결 |
|---|---|
| 모델이 옆/뒤를 봄 | `forwardAxis`를 모델의 실제 정면 축으로 설정 |
| 너무 크거나 작음 | `scale` 조정(사람 ≈ 1.8 m 기준) |
| 발이 뜨거나 바닥에 묻힘 | `originY`로 보정 |
| 애니메이션이 안 움직임 | glTF에 액션이 포함됐는지, `clips`의 이름이 액션 이름과 정확히 일치하는지 확인(뷰어의 "누락 클립" 경고) |
| 무기가 손에서 어긋남 | `tpSocket`/`fpSocket`의 `pos`/`rot` 조정, `bones.weaponSocket` 확인 |
| 총구 섬광 위치가 틀림 | `muzzle.pos` 조정 |
| 특정 상태만 어색함 | 그 상태의 클립이 없으면 절차적 포즈로 폴백됩니다 — 해당 클립을 추가 |

문제가 있는 슬롯만 폴백되므로, 일부만 채워도 안전하게 동작합니다.
