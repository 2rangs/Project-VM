# Handoff — team-cam 3D model asset pipeline (branch `claude/pv4-models`)

Scope: the renderer only (`apps/desktop`). Nothing here touches the simulator (`packages/*`). Session K
(models) owns agents / weapons / spike / ability props; session L (`claude/pv4-map-visuals`) owns map
mesh, map materials/colour and lighting (`MAP_LIGHTING`, `applyMapLighting`). K does not edit L's areas.

## Decision context (2026-11-30)

The user asked to raise model quality and allowed Kingdom Archives (KA) assets. **But VALORANT agents,
weapons, spike and maps are Riot copyright**; a datamining archive hosting them does not license them,
and a non-commercial demo does not cure copyright. So **we do not scrape KA or bake Riot assets into the
app.** Instead:

- **Default stays the original procedural models** (`models.ts`) — the app is fully playable with no
  external assets (fallback).
- **A pluggable pipeline** lets the user drop in **models they have verified the rights to** (CC0/CC-BY
  etc.), mapped to game-data agent ids / weapon classes / props.

See `docs/LICENSE_AUDIT.md` §2.0c.

## What's in (default-on, renderer only, no flag)

- **`models-registry.ts`** (pure, no three.js): parses `assets/models/manifest.json`, validates every
  entry's licence (allowlist) + provenance, and resolves each agent/weapon/prop to either an external
  glTF file or the procedural fallback, per graphics quality. Defensive parsing: a malformed manifest
  can only drop entries, never crash. 6 unit tests (`test/matchday/models-registry.test.ts`).
- **Quality tiers** (`GraphicsQuality` low|medium|high): low = 3D off; medium = external `lod1` or
  procedural "medium"; high = external base or procedural "high". Matches `docs/handoff/lowspec.md`.
- **`scripts/fetch-models.mjs`**: reads a user-curated `assets/models/sources.json` (explicit URLs +
  licences — NOT a crawler), refuses non-allowed licences, downloads to `assets/models/` (gitignored),
  writes `manifest.json`. `--optimize` runs each file through the optimiser.
- **`scripts/gltf-optimize.mjs`**: `@gltf-transform`-based dedup/weld/prune + texture resize +
  meshopt/draco + a decimated `lod1` for the medium tier. Optional deps, lazy-loaded; degrades
  gracefully when a dep is missing (no build/CI risk — not added to package.json).
- **External loader + retarget hooks** (`models-external.ts`): see below.

## Graphics quality → source

| quality | operator / weapon / prop |
|---|---|
| low | 3D off (2D cams, 30 fps) — registry not consulted |
| medium | external `lods[0]` if present, else procedural **medium** (current detail) |
| high | external base file if present, else procedural **high** (added detail) |

## Licensing rules (enforced)

- Allowed licences: `CC0-1.0, CC-BY-4.0, CC-BY-3.0, CC-BY-SA-4.0, CC-BY-SA-3.0, MIT, Apache-2.0`
  (`ALLOWED_LICENCES`). Anything else is refused at fetch and dropped at load.
- Committed: scripts, registry, manifest **schema**, `assets/models/README.md`,
  `sources.example.json`. **Never committed:** model binaries, textures, generated `manifest.json`,
  user `sources.json` (all gitignored).

## Unfinished / next steps

1. **External humanoid retarget is wired but unverified end-to-end** — no licensed test asset was
   available in this environment. `models-external.ts` applies our AnimState to an external skeleton via
   the manifest `retarget.bones` map (and can play named glTF clips); the fallback path (procedural) is
   what the tests exercise. Validate against a real CC0 rigged character before relying on external
   agents; expect to tune `scale`/`yawDeg`/bone names per asset.
2. **Live quality switching** rebuilds the figure pool; today the quality is read once at cam-stage
   construction. Add a setter if the settings screen should switch 3D detail without a match reload.
3. **Map meshes** stay with session L. If KA-sourced map models ever come up, the same licence rule
   applies — hand any findings to L, don't integrate here.
4. **Optimiser deps** are not in package.json (native builds risk the low-spec/CI gate). Document-only
   install; CI runs the pipeline's graceful-degradation path.

## User model packs (local-only) + in-match swap

FM face-pack-style moddability: the app ships/downloads/commits NO models; a user drops their own glTF
files + `pack.json` into `assets/user-models/` (dev) or the installed app's `userData/mods/models/`.
Loaded at runtime into generic slots; every unfilled slot falls back to the original procedural model.
User guide: `docs/MODEL_PACKS.md`. Licence stance: `docs/LICENSE_AUDIT.md` §2.0c.

- `model-packs.ts` (pure): `pack.json` schema + defensive validator (Korean issues per slot/field; one
  broken slot never breaks others). `model-pack-loader.ts`: PackCharacter (clip cross-fade from
  AnimState, weapon socket, missing clip/bone report), PackWeapon (tp/fp sockets, muzzle, fire/reload
  synced to engine events), PackFirstPerson, PackProp; all null-on-fail. `model-pack-source.ts`:
  renderer loading via the `pv:asset:pack-manifest` / `pack-file` IPC, budget summary + runtime texture
  downscale for "medium". Dev **model-pack viewer** (DevScreen): per-slot 3D preview, clip playback,
  socket markers, missing-map/budget warnings, reload button.
- **In-match swap** (`CamStage3D.setModelPack` / `loadUserModelPack`, called from LiveMatch): per pooled
  figure, resolve the character (agent id → role), async-load and swap it in (stale loads ignored via a
  token); weapons load lazily per class (pack weapon, else our procedural weapon on the socket).
  `animate` routes to the pack character's clips (missing → procedural fallback) and syncs the weapon.
  Guards "low" quality (3D off → no pack load).
- **Verified with synthetic rigged glTF fixtures** (`test/fixtures/pack/`, original generic boxes): 3
  real-parse unit tests (GLTFLoader path, clips/socket/muzzle), and a synthetic-pack e2e
  (`PV_USER_MODELS_DIR`) runs a full match with **0 page errors**. Everything also passes with no pack /
  a broken pack (→ all procedural).
- **Perf** (10 pack characters + weapons, synthetic fixture): ~30 draw calls (char + socket weapon +
  muzzle-flash mesh each) vs ~40 for ten procedural operators+weapons; geometry ~0.01 MB (synthetic has
  no textures). Real counts scale with the user's models — "medium" auto-downscales textures to 1024px
  and the viewer warns past the budget (medium 40k tris/1024px, high 90k/2048px).

### Done since (branch claude/pv4-fp-pack)
- **First-person pack arms/weapon** are now wired into the FP cam: when a pack has a `firstPerson` slot
  (default/first), the followed player's FP view renders the pack arms in their own scene/camera (fov +
  camOffset), clips driven from AnimState (fire/reload/idle) with the weapon (pack fpMount, else our
  procedural weapon) on the arms' weapon bone; falls back to the procedural `FirstPersonRig` when absent.
- **SkeletonUtils.clone sharing**: a pack character file is parsed once, then deep-cloned per figure
  (independent skeleton + mixer) instead of re-parsing a separate glTF for each of the ten figures.
- Verified by a synthetic-pack FP-cam e2e (0 page errors) + clone/FP unit tests. 111/111 matchday.

### Done since (branch claude/pv4-pack-import) — import wizard
- **Import wizard** (dev tools, `ModelImportWizard.tsx`): drag-drop / pick GLB/glTF (multiple) → copy
  into the pack folder via new write IPC (`pv:asset:pack-write-file` / `pack-write-manifest` /
  `pack-optimize`, sanitised like the read path, writes stay inside the pack dir) → auto-detect kind,
  auto-map bones/clips, estimate scale/axis/muzzle → 3D preview + editable mapping (confidence badges) →
  pick a slot target → write `pack.json` (validator-checked) applied without a restart (cache-bust).
- **`pack-import.ts`** (pure, three.js-free, unit-tested): `summarizeGltf` (glb/gltf → bones, clips,
  bbox from accessor min/max, tris), `guessKind`, bone/clip auto-map across Mixamo/UE/Rigify/plain rigs
  with scoring + synonym dicts, geometry estimates, `buildPackJson`. 10 unit tests with synthetic rigs.
- **Per-agent cs/fp** via the target selector (agent id key) and **per-agent skill models**: pack `props`
  now take `agentSlug:kind` keys (`parsePropKey`/`propFor`); `CamStage3D` pre-loads pack props and
  clones the caster's per-agent (then bare-kind) prop in `updateAbilities`, falling back to procedural.
- Verified by a dedicated e2e (`test/e2e.pack-import.test.mjs`, `PV_USER_MODELS_DIR`): wizard imports a
  synthetic glTF, writes a valid `pack.json`, and a real medium-quality match loads it with 0 page errors.

### Still open (next)
- **Per-agent first-person arms IN-MATCH**: the wizard SAVES per-agent fp slots, but the FP cam still
  uses the `default` (or first) FP slot for every followed player; switching FP arms when the followed
  player's agent changes is not wired yet. (Per-agent 3rd-person characters and per-agent skill props
  DO swap live; the fixed demo comp means only those 5 agents' slots show in the current match.)
- The `inspect` / `ability` FP clips and the `equip` transition on a weapon swap are loaded but not yet
  triggered from match events.
- In-match **spike** model swap uses the generic path; the pack `spike` prop is previewable but the
  live spike stays procedural (ability props swap live; spike is a follow-up).

## Auto-motion: procedural retarget for clipless models (branch `claude/pv4-auto-motion`)

Lets a user drop in a bare rigged GLB (idle, or no clips) and still see it walk/run/crouch/aim/shoot/
reload/plant/defuse/throw/die — no Blender/Mixamo. Content-neutral, renderer only; the engine (`packages/*`)
is untouched. **Fallback is intact: no pack, or a clip-complete model, behaves exactly as before.**

- **Schema** (`model-packs.ts`): optional `characters.<key>.humanoid` map (`HUMANOID_BONES`: hips, spine,
  chest, neck, head, shoulder/upperArm/foreArm/hand L+R, thigh/calf/foot L+R). Validator extended (unknown
  roles are non-fatal). `humanoidIsDrivable()` = hips + one leg chain + one arm chain.
- **Engine** (`pack-retarget.ts`, pure three+models): `HumanoidRetarget` poses a hidden reference operator
  (bones-only use of `buildOperator`) each frame and copies each bone's **world-space rotation delta** onto
  the mapped target bone's bind orientation, converting to a local rotation under the (possibly clip-driven)
  parent. World-space transfer ⇒ rig-agnostic (Mixamo/UE/Rigify/plain, any bone axis) with no per-rig axis
  tables. Hip height scales the vertical bob. Death topples once at the hips (shared world rotation cancels
  in child locals). `pose(st,tMs,phase,{lower,upper})` drives regions independently; `bakeClips()` samples
  the motion into `AnimationClip`s (names = walk/run/… , one stride per loop).
- **Loader** (`model-pack-loader.ts`): `PackCharacter` builds the retarget when a drivable humanoid map is
  present. `animate()` plan: full-body clip when present; else per-region — locomotion clip drives the lower
  body if present (else procedural), action clip drives the upper body if present (else procedural), so a
  walk clip + procedural aim (or fully procedural) compose. Mixer underlay + procedural override after
  `mixer.update`. `findByName`/`resolveBone` tolerate GLTFLoader name sanitisation (drops `:`/`.`).
- **CamStage3D**: `Figure.animate` passes `phase`; weapon class synced to the retarget (sidearm vs long gun).
  Weapon stays on the hand socket; recoil/muzzle-flash already driven by `PackWeapon.update(st)`.
- **Wizard** (`pack-import.ts` + `ModelImportWizard.tsx`): `autoHumanoid()` maps the full skeleton with
  symmetry/chain/height confidence refinement (uses new joint hierarchy/height in `GltfSummary`). New editable
  "자동 모션 본" table, preview state buttons (idle/walk/run/crouch/aim/shoot/reload/death), and a
  "자동 모션을 클립으로 굽기" button → `GLTFExporter` → `<name>.auto.glb` (original preserved).
- **Tests**: `pack-retarget.test.ts` (straight + twisted-axis rigs: leg swing w/ opposite L/R phase, knee
  bend, region split, hand rides arm, death topple, bake count/length + out-of-phase leg tracks, partial
  maps); `pack-import.test.ts` (autoHumanoid on Mixamo+UE, symmetry/chain/height, pack.json round-trip);
  `model-pack-loader.test.ts` (clipless + idle-only blend); `model-pack-fixtures.test.ts` drives two **real
  skinned glTF fixtures** (`make-humanoid-fixtures.mjs`: Mixamo straight + UE 90°-twisted) through GLTFLoader.
- **Perf** (procedural retarget cost, 10 figures): each figure now poses a 13-bone reference operator and
  writes ~14 mapped bones with a few world-matrix updates — same order as `poseOperator` itself (≈0.1 ms/
  frame for ten in the existing numbers; no new draw calls). "저" quality keeps 3D off, so no impact there.
  (Not yet measured in the in-app FPS harness — assets live outside this container.)
- **Gates (this branch)**: typecheck, build, test:unit (80), test:matchday (146), test:engine (10) pass.
- **Still open / WIP**: e2e run (`test:e2e`, `e2e:pack`) and the two screenshots
  (`docs/screenshots/pv4-auto-motion/`) were not run/captured in this session (deadline); the feature paths
  are covered by the real-parse fixture unit tests. A dedicated clipless-humanoid e2e + screenshots are the
  natural next step. The reference operator is built per pack character (defaults to the `duelist` build);
  wiring the figure's real role/weapon through is a minor follow-up.

## IconProvider (for the valorant-api integration)

The FM-readability overlays and ability badges draw icons through a content-neutral `IconProvider`
(`screens/matchday/overlays.ts`). The committed default (`IconAtlas`) returns ORIGINAL glyphs; the
integration session can register a provider backed by the app's existing valorant-api cache (the one
`MatchLoadScreen.tsx` already uses for agent portraits / map splashes) without touching the overlay
code. The agent-id plumbing is already in place (`setSlotAgents` / `agentSlugOfSlot`; render passes the
slot's agent slug to each figure's overlay).

```ts
interface IconHandle { texture: THREE.Texture; uv: { offset:[number,number]; repeat:[number,number] } } // full texture → offset [0,0], repeat [1,1]
interface IconProvider {
  agent(agentId: string | undefined, role: Role): IconHandle;  // fall back to the role glyph when no per-agent art
  weapon(cls: WeaponClass): IconHandle;
  ability(kind: AbilityKind): IconHandle;
}
```

Registration points:
- Construction: `new CamStage3D(nav, blockout, { iconProvider })`.
- Runtime swap: `camStage.setIconProvider(provider)` — rebuilds the figure overlays, keeping role/weapon
  state. Pass `null` to drop overlays.
- A URL/portrait provider loads each image into a `THREE.Texture` (e.g. `TextureLoader`) and returns it
  with `uv = full`; it can lazy-load and update `texture.image` later (sprites share the image). Keep a
  small cache keyed by agent/weapon/ability id to avoid re-uploading, mirroring the valorant-api cache.
- 2D tactical tokens (`MatchStage.ts`) currently draw original role glyphs; to show agent icons there,
  read the same provider/cache in `roleMark`'s call site (it already has the slot → role; add the slug).

## Numbers (this branch)

Procedural operator tiers (10-figure scene = 5 ally + 5 enemy, one weapon each):

| tier | per-operator body tris | 10-figure scene tris | draw calls | pose CPU / frame (10 figures) |
|---|---|---|---|---|
| medium (= previous default) | ~8.4k | ~126.8k | **40** | ~0.10 ms |
| high (new) | ~25.7k | ~340.9k | **40** | ~0.05 ms (detail-independent) |

- **Draw calls are identical (40, at the existing budget):** detail adds triangles to the same two
  merged meshes per operator, never new draw calls. Verified by the matchday test's 40-call bound.
- **Pose CPU is detail-independent** (skeletal math on the 13-bone rig, not the mesh), so the only cost
  of "high" is GPU triangle submission (~2.7×). A 4× CPU-throttle row is therefore the same ratio; the
  figures' per-frame pose cost stays well under a millisecond for all ten.
- "high" (~341k tris for ten operators) is near one map mesh's budget (~390k); it is gated to the
  **high** graphics tier, while **medium** keeps the original ~127k. **low** turns 3D off entirely.
- Gates: typecheck, build, `test:unit` (78), `test:matchday` (70, incl. registry/external/high-tier),
  `test:engine` (10), and `test:e2e` (real Electron, default high detail renders with no error) all
  pass. All tests run on the **empty registry = procedural fallback** path (no external asset present),
  so the no-model case is covered.
- The full in-app FPS harness (`test/perf.maps.mjs`) needs the map GLBs in `~/ProjectV-assets`, which
  are outside this container; run it via `heavy-run.sh` where the assets exist for on-mesh FPS.
