// three.js stage for the team cams: real first-person 3D views, one per player of our team.
//
// ONE WebGLRenderer / one canvas covers the whole wall; each monitor is a scissored viewport of
// it with its own camera pose (no per-monitor WebGL context, no render targets). The scene is
// built once — the map (real GLB when installed, navgraph blockout otherwise), ten pooled
// player figures, sound beacons and the spike — and per monitor only visibility flags and the
// camera change. Rendering follows the display (every animation frame, capped at CAMS_FPS).
//
// What a monitor may show is decided by the Frame (matchday/frame.ts): teammates always, an
// enemy figure only while THAT player sees it, a sound beacon only if THAT player heard it.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';
import type { NavModel, Vec3 } from '../../matchday/nav.ts';
import type { Frame } from '../../matchday/frame.ts';
import { EYE_HEIGHT_M, firstPersonPose, toScene, type Blockout } from '../../matchday/world3d.ts';
import { HeadingSmoother } from '../../matchday/heading.ts';
import {
  FirstPersonRig, abilityKindOf, animInputFor, applyMapLighting, buildOperator, buildSpike, buildWeapon, drawCallsOf, poseOperator, pulseSpike,
  roleForSlot, selectAnimState, setOperatorWeapon, weaponClassOf,
  type AbilityKind, type AnimState, type Operator, type ProceduralDetail, type Role, type WeaponClass,
} from './models.ts';
import { ModelRegistry, proceduralDetailFor, type GraphicsQuality } from './models-registry.ts';
import { resolveAbility } from './ability-data-bundle.ts';
import { abilityVisual, type AbilityVisual } from './ability-visual.ts';
import { AbilityFx, BlindOverlay, warmFxObjects } from './ability-fx3d.ts';
import { blindAt, revealsAt, BLIND_TAIL_MS, type BlindState } from '../../matchday/blind.ts';
import { displayPos, type AbilityUse } from '../../matchday/timeline.ts';
import { IconAtlas, FigureOverlay, type IconProvider } from './overlays.ts';
import { packSource, packAnimClips, usePackCache, loadedPackSources } from './pack-preload.ts';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { characterFor, weaponFor, propFor, firstPersonFor, fpAnimFor, weaponAnimFor, weaponIdOf, PROP_SLOT_KEYS, type ModelPack, type PropKind } from './model-packs.ts';
import { instanceCharacter, instanceWeapon, instanceProp, instanceFirstPerson, type PackCharacter, type PackWeapon, type PackFirstPerson, type PackProp } from './model-pack-loader.ts';
import { loadUserPack } from './model-pack-source.ts';
import type { MaterialTable } from './pack-materials.ts';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FIXED_COMP, compAgents, flatAgent, sameComp, type MatchComps } from '../../matchday/comps.ts';
import { AGENT_KITS } from '../../matchday/agent-kits.ts';
import { loadValorantApiIcons } from './icons-valorant-api.ts';
import { isIndoorZone, paletteFor, type MapPalette } from './map-visuals.ts';
import { C, FONT } from '../../matchday/theme.ts';

/** Options for the cam stage: graphics quality (picks procedural detail) and an optional registry of
 *  licensed external models. With no registry (the default) the cams use the original procedural
 *  models; see models-registry.ts / docs/handoff/models-asset-pipeline.md. */
export interface CamStageOptions {
  readonly quality?: GraphicsQuality;
  readonly registry?: ModelRegistry;
  /** FM-style readability overlays (team ring + role/weapon glyphs over each figure). Default on. */
  readonly overlays?: boolean;
  /** Icon source for the overlays. Default = original glyph atlas; an integrator can pass a provider
   *  backed by the app's existing valorant-api cache. See models handoff for the interface. */
  readonly iconProvider?: IconProvider;
}

/** Upper bound on 3D wall renders per second: the display's own rate up to a 144 Hz panel. */
export const CAMS_FPS = 144;
/** Hard ceiling on wall redraws per second (the display may refresh faster). */
const CAMS_MAX_FPS = 60;
/** Small monitors redrawn per frame besides the biggest one (they take turns). */
const SMALL_PER_FRAME = 2;

/** The slice of the graphics-quality config the 3D wall reads. */
export interface CamRenderConfig {
  /** Ceiling on devicePixelRatio (1 keeps a HiDPI panel from rasterising 4× the pixels). */
  dprMax: number;
  /** Render soft shadow maps (the single most expensive 3D cost). Drawn once — the map/sun are static. */
  shadows: boolean;
  /** Shadow-map resolution (px); medium takes a low-res one, high full-res. Falls back by `shadows`. */
  shadowSize?: number;
  /** MSAA on the wall; kept to high only, independent of shadows. Falls back to `shadows`. */
  antialias?: boolean;
  /** Render frame-rate ceiling for the wall. */
  fpsCap: number;
}
const DEFAULT_CAM_CONFIG: CamRenderConfig = { dprMax: 1.5, shadows: true, shadowSize: 4096, antialias: true, fpsCap: CAMS_FPS };
/** Outdoor sky / haze for the real map mesh (the blockout keeps the dark tactical look). */
const SKY = 0xa9c3d6;



export interface CamView {
  readonly key: string;
  readonly x: number; readonly y: number; readonly w: number; readonly h: number;
  readonly followId: string;
}
export interface CamOptions { readonly nameOf: (id: string) => string }
/** Per-followed-slot first-person pack arms. `agent`/`file` record what is loaded so the arms swap
 *  when the slot's followed agent changes; `wcls` tracks the attached FP weapon so it reattaches
 *  only on a class change. `rig` null means "no pack FP slot for this agent → procedural arms". */
interface FpSlotArms { agent: string; file: string | null; rig: PackFirstPerson | null; wcls: WeaponClass | null; wid: string | null; weapon: PackWeapon | null; loading: boolean }
export interface CamPerf {
  /** CPU time of the last wall render (all monitors), ms. */
  lastMs: number;
  /** Rolling mean / max over the last 120 wall renders, ms. */
  avgMs: number; maxMs: number;
  renders: number;
  /** Triangles and draw calls submitted for the last wall render. */
  triangles: number; calls: number;
  map: 'blockout' | 'glb';
  views: number;
}

const BG = 0x0b131b;
/** The utility mix the perf probe lays out (smokes of several agents, walls, mollies — the "6+ utility" case). */
const PROBE_MIX = ['omen:Ability2', 'viper:Ability2', 'astra:Ability2', 'harbor:Ability2', 'jett:Grenade', 'brimstone:Ability1', 'clove:Ability2', 'brimstone:Ability2', 'sage:Grenade', 'phoenix:Ability1'];

/** Beyond this the in-game map's small props are not drawn (ingame-map3d.ts tags them userData.detail). */
const DETAIL_DRAW_M = 28;
const _cullV = new THREE.Vector3();
/** Hide the in-game map's small props far from `eye` — kept here so the 3D chunk need not pull in the
 *  in-game loader (and its texture transcoder) just to cull. */
function cullDetail(root: THREE.Object3D, eye: THREE.Vector3): void {
  for (const d of root.userData.details as { mesh: THREE.Mesh; sphere: THREE.Sphere }[]) d.mesh.visible = _cullV.copy(d.sphere.center).distanceTo(eye) - d.sphere.radius < DETAIL_DRAW_M;
}

function textSprite(text: string, color: string, px = 44): THREE.Sprite {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  ctx.font = `700 ${px}px ${FONT}`;
  const w = Math.ceil(ctx.measureText(text).width) + 24;
  canvas.width = w; canvas.height = px + 20;
  ctx.font = `700 ${px}px ${FONT}`;
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 8; ctx.strokeStyle = '#0b131b'; ctx.strokeText(text, 12, canvas.height / 2);
  ctx.fillStyle = color; ctx.fillText(text, 12, canvas.height / 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false }));
  sprite.scale.set((canvas.width / canvas.height) * 0.55, 0.55, 1);
  return sprite;
}

// ── figures and the first-person view model ────────────────────────────────────────────────
// Original models (./models.ts): role-shaped tactical operators and our own weapon family. The
// identity of a player comes from our data (team colour, handle label), not from a model.

const FIG_FORWARD = new THREE.Vector3(1, 0, 0);
/** Pack weapon / animation key of the knife, and how long a sprint lasts before it comes out. */
const KNIFE_ID = 'melee';
const KNIFE_AFTER_SPRINT_MS = 900;
const KNIFE_GUN_UP_BEFORE_MS = 3500, KNIFE_GUN_UP_AFTER_MS = 4000;

class Figure {
  readonly group = new THREE.Group();
  private readonly op: Operator;
  private readonly marker: THREE.Mesh | null = null;
  private label: THREE.Sprite | null = null;
  private labelText = '';
  private weaponCls: WeaponClass | null = null;
  /** FM-style readability: team ring + role glyph + weapon badge over the figure (original art). */
  private overlay: FigureOverlay | null;
  /** User model pack (local-only): when loaded, a pack character stands in for the procedural operator;
   *  a pack weapon (or our procedural weapon) hangs on its socket. Null → original procedural model. */
  private packChar: PackCharacter | null = null;
  private packWeapon: PackWeapon | null = null;
  private socketWeaponProc: THREE.Group | null = null; // procedural weapon on the pack char's socket

  private readonly role: Role;

  constructor(private readonly color: number, private readonly enemy: boolean, role: Role, detail: ProceduralDetail = 'medium', provider: IconProvider | null = null) {
    this.role = role;
    this.op = buildOperator(role, color, detail);
    this.group.add(this.op.root);
    this.overlay = provider ? new FigureOverlay(provider, color, role) : null;
    if (this.overlay) this.group.add(this.overlay.group);
    this.setWeapon('rifle');
    if (enemy) {
      // The engine's sightlines are zone-to-zone, so on the real mesh an enemy it counts as seen
      // can stand behind a wall. The body obeys depth; this spotted-contact marker never hides.
      const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.2), new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, fog: false }));
      m.position.y = 2.25; m.scale.set(0.8, 1.2, 0.8); m.renderOrder = 10;
      this.marker = m;
      this.group.add(m);
    }
    this.group.visible = false;
  }

  /** Which game-data agent this figure plays (icon by agent id, else role glyph). */
  setAgent(agentId: string | undefined, role: Role): void { this.overlay?.setAgent(agentId, role); }
  /** Grey the readability overlay when the player is down. */
  setDead(dead: boolean): void { this.overlay?.setDead(dead); }
  /** Swap the icon source (e.g. a valorant-api-backed provider); rebuilds the overlay, keeping state. */
  setIconProvider(provider: IconProvider | null): void {
    const hadWeapon = this.weaponCls ?? 'rifle';
    if (this.overlay) { this.group.remove(this.overlay.group); this.overlay.dispose(); this.overlay = null; }
    if (provider) {
      this.overlay = new FigureOverlay(provider, this.color, this.role);
      this.overlay.setWeapon(hadWeapon);
      this.group.add(this.overlay.group);
    }
  }

  /** Swap in a pack character (or null to restore the procedural operator). Keeps the overlay. */
  setPackCharacter(char: PackCharacter | null): void {
    if (char === this.packChar) return;
    if (this.packChar) { this.group.remove(this.packChar.root); this.packChar.dispose(); this.packChar = null; }
    this.clearSocketWeapon();
    this.packChar = char;
    if (char) { char.setWeaponClass(this.weaponCls ?? 'rifle'); this.group.add(char.root); this.op.root.visible = false; this.attachSocketWeapon(); }
    else { this.op.root.visible = true; }
  }
  /** Attach a pack weapon to the current pack character's socket (null → fall back to our procedural weapon). */
  setPackWeapon(weapon: PackWeapon | null): void {
    if (!this.packChar) { this.packWeapon = weapon; return; }
    this.clearSocketWeapon();
    this.packWeapon = weapon;
    this.attachSocketWeapon();
  }
  private socketParent(): THREE.Object3D | null { return this.packChar ? (this.packChar.weaponSocket ?? this.packChar.root) : null; }
  private clearSocketWeapon(): void {
    const parent = this.socketParent();
    if (this.packWeapon && parent) parent.remove(this.packWeapon.tpMount);
    if (this.socketWeaponProc && parent) parent.remove(this.socketWeaponProc);
    this.socketWeaponProc = null;
  }
  private attachSocketWeapon(): void {
    const parent = this.socketParent();
    if (!parent) return;
    if (this.packWeapon) { parent.add(this.packWeapon.tpMount); return; }
    // no pack weapon for this class → hang our original weapon model on the socket so one still shows
    this.socketWeaponProc = buildWeapon(this.weaponCls ?? 'rifle', this.color);
    parent.add(this.socketWeaponProc);
  }

  /** Carry the model for this weapon class (long guns in both hands, sidearms in the trigger hand). */
  setWeapon(cls: WeaponClass): void {
    if (cls === this.weaponCls) return;
    this.weaponCls = cls;
    this.overlay?.setWeapon(cls);
    if (this.packChar) { this.packChar.setWeaponClass(cls); this.packWeapon = null; this.clearSocketWeapon(); this.attachSocketWeapon(); } // class changed: drop the old pack weapon, show procedural until a new one loads
    else setOperatorWeapon(this.op, cls, this.color);
  }
  /** One-handed carry (knife out): the procedural arms hold as for a sidearm, whatever the gun class. */
  private sidearmPose = false;
  setCarrySidearmPose(on: boolean): void {
    if (on === this.sidearmPose) return;
    this.sidearmPose = on;
    this.packChar?.setWeaponClass(on ? 'pistol' : this.weaponCls ?? 'rifle');
  }
  /** The weapon class this figure currently holds (for the pack-weapon loader). */
  get currentWeapon(): WeaponClass { return this.weaponCls ?? 'rifle'; }
  /** True while a pack character stands in for the operator. */
  get hasPackChar(): boolean { return !!this.packChar; }

  setLabel(text: string): void {
    if (text === this.labelText) return;
    if (this.label) { this.group.remove(this.label); (this.label.material.map as THREE.Texture).dispose(); this.label.material.dispose(); }
    this.label = textSprite(text.toUpperCase(), `#${this.color.toString(16).padStart(6, '0')}`);
    this.label.scale.multiplyScalar(0.42); // a small name line over the head, as in game — not a billboard
    this.label.position.y = this.enemy ? 2.25 : 2.05;
    if (this.enemy) { this.label.material.depthTest = false; this.label.renderOrder = 11; }
    this.group.add(this.label);
    this.labelText = text;
  }

  /** Stand on the ground at a scene position, facing a scene-space direction (x/z). */
  place(x: number, groundY: number, z: number, dirX: number, dirZ: number): void {
    this.group.position.set(x, groundY, z);
    this.group.rotation.y = Math.atan2(-dirZ, dirX);
  }

  /** Pose from the animation state (idle/walk/run/crouch, aim/peek/shoot, reload, plant/defuse, throw, death); `tMs` is match time, so it pauses with playback. */
  animate(st: AnimState, tMs: number, phase: number): void {
    if (this.packChar) {
      this.packChar.animate(st, tMs, phase);
      const mount = this.packWeapon?.tpMount ?? this.socketWeaponProc;
      if (mount) this.packChar.aimWeaponMount(mount, this.packWeapon?.forward ?? FIG_FORWARD);
      this.packWeapon?.update(st, tMs);
    }
    else poseOperator(this.op, st, tMs, phase);
    if (this.marker) this.marker.rotation.y = tMs / 400;
  }

  /** Drop all pack models, restoring the procedural operator (pack cleared / quality low). */
  disposePack(): void { this.setPackCharacter(null); this.packWeapon = null; }
}

export class CamStage3D {
  private renderer: THREE.WebGLRenderer | null = null;
  private destroyed = false;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(72, 1, 0.08, 400);
  private readonly mapGroup = new THREE.Group();
  private readonly labelGroup = new THREE.Group();
  private readonly allies: Figure[] = [];
  private readonly enemies: Figure[] = [];
  private readonly beacons: THREE.Mesh[] = [];
  private readonly spikeProp = buildSpike(C.enemy);
  private readonly spike: THREE.Group = this.spikeProp.group;
  // Spike models swapped to the user pack's `spike` prop when it has one: the planted charge and the
  // one carried on the planter's back before the plant. Rebuilt when the pack's spike prop changes.
  private lastSpikeSrc: PackProp | null = null;
  private packSpike: THREE.Group | null = null;   // planted spike, pack model (null → procedural `spike`)
  private carriedSpike: THREE.Group | null = null; // carried spike (pack model, else procedural)
  private mapId = 'ascent';
  private readonly abilityProps = new Map<string, { fx: AbilityFx; seen: number }>();
  /** Resolved visuals and the enemy utility our team has seen, for the current round. */
  private readonly utilVis = new Map<string, AbilityVisual>();
  private readonly revealedUtil = new Set<string>();
  private utilRound = -1;
  /** Per-monitor flash white-out pass, and a dev override that blinds the focused monitor (screenshots). */
  private readonly blindFx = new BlindOverlay();
  private debugBlind: { startPerf: number; holdMs: number; agent: string } | null = null;
  private lastRoundAbilities: readonly AbilityUse[] | undefined;
  /** Cached tinted sprite materials for the real per-skill ability icons (valorant-api), keyed by
   *  (agent, slot, colour) so repeated utility never churns textures. Cleared on provider swap / destroy. */
  private readonly abilityBadgeMats = new Map<string, THREE.SpriteMaterial>();
  private abilitySweep = 0;
  private glb: THREE.Object3D | null = null;
  private readonly ray = new THREE.Raycaster();
  private readonly groundCache = new Map<string, number>();
  private lastRender = 0;
  private readonly heading = new HeadingSmoother();
  private readonly sun = new THREE.DirectionalLight(0xffe2bf, 2.4);
  private readonly hemi = new THREE.HemisphereLight(0xdcecff, 0x1a242e, 1.25);
  private clear = BG;
  // Blockout surface materials, kept so setMapId can recolour them to the new map's palette.
  private readonly blockoutMats = {
    roomOut:  new THREE.MeshStandardMaterial({ roughness: 0.96, side: THREE.DoubleSide }),
    roomIn:   new THREE.MeshStandardMaterial({ roughness: 0.97, side: THREE.DoubleSide }),
    corridor: new THREE.MeshStandardMaterial({ roughness: 0.97, side: THREE.DoubleSide }),
    wall:     new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide }),
    ground:   new THREE.MeshStandardMaterial({ roughness: 1 }),
    site:     new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false }),
    edge:     new THREE.LineBasicMaterial({ transparent: true, opacity: 0.6 }),
  };
  private lastSig = '';
  private blank = false; // the canvas is already cleared (no monitors to draw)
  private samples: number[] = [];
  private host: HTMLElement | null = null;
  private readonly fp: FirstPersonRig;
  /** Procedural detail for the pooled figures, chosen from the graphics quality. */
  private readonly detail: ProceduralDetail;
  /** Licensed external models, when a manifest is loaded (else everything is procedural). */
  private readonly registry: ModelRegistry;
  private readonly quality: GraphicsQuality;
  /** One shared glyph atlas for ability badges (one GPU texture); also the default icon provider. */
  private readonly iconAtlas: IconAtlas | null;
  /** Icon source for the figure overlays (default = the atlas' original glyphs; swappable). */
  private iconProvider: IconProvider | null;
  /** Both teams' agents (game-data slugs, slot order); defaults to the fixed comp. Set by setTeamComps. */
  private comps: { A: string[]; B: string[] } = { A: [...FIXED_COMP], B: [...FIXED_COMP] };
  /** The team the ally figures / first-person arms belong to (the frame's team; follows a POV switch). */
  private allyTeam: 'A' | 'B' = 'A';
  /** Agents the valorant-api icon provider was built for (rebuilt when a comp brings new agents). */
  private iconAgents: Set<string> | null = null;
  /** User model pack (local-only) currently in effect, and caches for its async loads. */
  private pack: ModelPack | null = null;
  /** Parsed source glTFs per file: a character file is parsed once, then SkeletonUtils-cloned per figure. */
  /** Parsed animation-library clips per file (FP_<Gun>/GN_<Gun>): each motion file is parsed once and the
   *  THREE.AnimationClips are reused across figures/rigs (clips bind by bone name, so they are shareable). */
  /** First-person pack arms, one rig per followed slot so each monitor shows ITS player's agent's
   *  arms (null rig → procedural FirstPersonRig for that slot). All rigs share one small scene; the
   *  render loop shows only the slot being drawn. */
  private readonly fpBySlot = new Map<number, FpSlotArms>();
  private readonly fpPackScene = new THREE.Scene();
  private readonly fpPackCamera = new THREE.PerspectiveCamera(70, 1, 0.01, 10);
  private fpPackLit = false;
  private readonly figWeaponLoaded = new Map<Figure, string>();
  /** Pre-loaded pack ability/skill props by slot key ("smoke" or "jett:smoke"); cloned per use in-match. */
  private readonly packProps = new Map<string, PackProp>();
  private packToken = 0; // bumped on each setModelPack so stale async loads are ignored
  private lastLayout = '';
  private rr = 0;
  readonly perf: CamPerf = { lastMs: 0, avgMs: 0, maxMs: 0, renders: 0, triangles: 0, calls: 0, map: 'blockout', views: 0 };

  constructor(private readonly nav: NavModel, blockout: Blockout, private readonly cfg: CamRenderConfig = DEFAULT_CAM_CONFIG, opts: CamStageOptions = {}) {
    this.quality = opts.quality ?? 'high';
    this.detail = proceduralDetailFor(this.quality);
    this.registry = opts.registry ?? ModelRegistry.empty();
    this.iconAtlas = opts.overlays === false ? null : new IconAtlas();
    this.iconProvider = opts.iconProvider ?? this.iconAtlas;
    this.fp = new FirstPersonRig(C.ally, 'duelist', this.detail);
    this.scene.add(this.hemi, this.sun, this.sun.target, this.mapGroup, this.labelGroup);
    this.buildBlockout(blockout);
    // Light the blockout like the real map (no mesh yet): sky/sun/haze from the map preset, the palette
    // already baked into its surfaces. When the real mesh later loads, lightForMap re-lights for it.
    this.lightScene(this.mapGroup);
    for (let i = 0; i < 5; i++) {
      this.allies.push(new Figure(C.ally, false, roleForSlot(i + 1), this.detail, this.iconProvider));
      this.enemies.push(new Figure(C.enemy, true, roleForSlot(i + 1), this.detail, this.iconProvider));
      this.scene.add(this.allies[i].group, this.enemies[i].group);
    }
    const beaconMat = new THREE.MeshBasicMaterial({ color: C.sound, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide, fog: false });
    for (let i = 0; i < 6; i++) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 7, 20, 1, true), beaconMat.clone());
      b.visible = false; this.beacons.push(b); this.scene.add(b);
    }
    this.spike.visible = false;
    this.scene.add(this.spike);
  }

  init(mount: HTMLElement): void {
    this.host = mount;
    // preserveDrawingBuffer: a monitor that is not redrawn this frame keeps its last picture (see render)
    const renderer = new THREE.WebGLRenderer({ antialias: this.cfg.antialias ?? this.cfg.shadows, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(this.cfg.dprMax, globalThis.devicePixelRatio || 1));
    renderer.setSize(Math.max(1, mount.clientWidth), Math.max(1, mount.clientHeight));
    renderer.autoClear = false;
    renderer.info.autoReset = false; // count triangles/calls across all monitors of one wall render
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    // The map and the sun never move: the shadow map is drawn once when the mesh loads, not per frame.
    renderer.shadowMap.enabled = this.cfg.shadows;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    mount.appendChild(renderer.domElement);
    this.renderer = renderer;
  }

  resize(w: number, h: number): void { if (this.renderer && w > 0 && h > 0) { this.renderer.setSize(w, h); this.lastSig = ''; } }

  /** Graphics quality and the procedural detail the figures were built at. */
  get graphicsInfo(): { quality: GraphicsQuality; detail: ProceduralDetail; usingExternalModels: boolean } {
    return { quality: this.quality, detail: this.detail, usingExternalModels: this.registry.hasAny };
  }
  /** Licences of any external models in use (for a credits screen / the licence audit). Empty when
   *  everything is the original procedural models. */
  externalLicences(): ReturnType<ModelRegistry['licences']> { return this.registry.licences(); }

  /** Both teams' agents per slot (1..5) — the match's real comps (LiveMatch; the fixed comp for old
   *  replays). Each team's figures get their own agents' models, first-person arms, skill props and
   *  overlay icons; changing a comp mid-view re-dresses the figures. */
  setTeamComps(comps: MatchComps): void {
    const next = { A: comps.A.slice(0, 5).map((s) => s.toLowerCase()), B: comps.B.slice(0, 5).map((s) => s.toLowerCase()) };
    if (next.A.length < 5) next.A = [...FIXED_COMP];
    if (next.B.length < 5) next.B = [...FIXED_COMP];
    if (sameComp(next.A, this.comps.A) && sameComp(next.B, this.comps.B)) return;
    this.comps = next;
    this.redress();
  }
  /** Same agents for both teams (legacy single-comp call). */
  setSlotAgents(slugs: readonly string[]): void { if (slugs.length) this.setTeamComps({ A: slugs, B: slugs }); }
  /** The agent slug engine slot `slot` of `team` plays. */
  agentOf(team: 'A' | 'B', slot: number): string { const c = this.comps[team]; return c[(slot - 1) % c.length] ?? ''; }
  /** The agent an ally slot plays (our figures, first-person arms). */
  agentSlugOfSlot(slot: number): string { return this.agentOf(this.allyTeam, slot); }
  /** The agent an enemy slot plays. */
  private enemyAgentOfSlot(slot: number): string { return this.agentOf(this.allyTeam === 'A' ? 'B' : 'A', slot); }
  /** The real role of an agent (procedural figure / overlay / pack role fallback), else the slot's default. */
  private roleOfAgent(agent: string, slot: number): Role {
    const r = AGENT_KITS[flatAgent(agent)]?.role;
    return r ? (r.toLowerCase() as Role) : roleForSlot(slot);
  }
  /** Every agent in play (both teams). */
  private agentsInPlay(): string[] { return compAgents(this.comps); }
  /** Re-dress after the comps or the ally team changed: pack bodies, skill props, FP arms, icons. */
  private redress(): void {
    if (this.pack) {
      this.packToken += 1;
      this.assignPackCharacters(this.packToken);
      this.clearFpArms();
      this.loadPackProps(this.packToken);
    }
    if (this.iconAgents && this.agentsInPlay().some((a) => !this.iconAgents!.has(a))) void this.useValorantApiIcons();
  }

  /** Diagnostics for the per-slot first-person pack arms (e2e / dev): which agent each followed slot
   *  loaded and whether it got pack arms (vs the procedural fallback). */
  /** Diagnostics for the spike model swap (e2e / dev): whether the planted and carried spike are using
   *  the user pack's spike prop (vs the procedural charge). syncSpikeModels must have run (in render). */
  spikeModelDebug(): { packSpike: boolean; carriedIsPack: boolean; carriedPresent: boolean } {
    return { packSpike: !!this.packSpike, carriedIsPack: !!this.carriedSpike && !this.carriedSpikeIsProcedural, carriedPresent: !!this.carriedSpike };
  }

  fpArmsDebug(): { pack: boolean; slots: Array<{ slot: number; agent: string; file: string | null; hasPackArms: boolean; loading: boolean }> } {
    return {
      pack: !!this.pack,
      slots: [...this.fpBySlot.entries()].map(([slot, st]) => ({ slot, agent: st.agent, file: st.file, hasPackArms: !!st.rig, loading: st.loading })).sort((a, b) => a.slot - b.slot),
    };
  }

  /** Diagnostics for the animation library: per followed slot, which weapon class the arms carry and the
   *  FP motion slots (fire/reload/equip/inspect/idle) currently bound from the gun's FP_<Gun> file. A
   *  non-empty `fpAnimSlots` means the team cam has actually layered the dumped motion onto the arms. */
  animLibDebug(): { hasFpLib: boolean; hasWeaponLib: boolean; slots: Array<{ slot: number; agent: string; wcls: string | null; weapon: string | null; clip: string; pose: { weaponPos: number[]; weaponDir: number[]; active: string[] } | null; fpAnimSlots: string[] }> } {
    return {
      hasFpLib: !!this.pack && Object.keys(this.pack.animations.fp).length > 0,
      hasWeaponLib: !!this.pack && Object.keys(this.pack.animations.weapon).length > 0,
      slots: [...this.fpBySlot.entries()].map(([slot, st]) => ({ slot, agent: st.agent, wcls: st.wcls, weapon: st.wid, clip: st.rig ? st.rig.activeClip : '', pose: st.rig ? st.rig.debugPose() : null, fpAnimSlots: st.rig ? st.rig.fpAnimSlots : [] })).sort((a, b) => a.slot - b.slot),
    };
  }

  /** Swap the icon source for the figure overlays (e.g. a valorant-api-backed provider). Rebuilds the
   *  overlays, keeping each figure's role/weapon state. Pass null to drop overlays. */
  setIconProvider(provider: IconProvider | null): void {
    this.iconProvider = provider;
    for (const m of this.abilityBadgeMats.values()) { m.map?.dispose(); m.dispose(); }
    this.abilityBadgeMats.clear();
    for (const f of [...this.allies, ...this.enemies]) f.setIconProvider(provider);
  }

  /** Swap the overlays to the real VALORANT 2D icons from valorant-api.com (agent icons, weapon
   *  silhouettes) once they have all loaded; keeps the original glyphs on any failure / offline. */
  async useValorantApiIcons(): Promise<boolean> {
    if (!this.iconAtlas) return false;
    const agents = this.agentsInPlay();
    this.iconAgents = new Set(agents);
    const p = await loadValorantApiIcons(this.iconAtlas, agents);
    if (!p || this.destroyed) return false;
    this.setIconProvider(p);
    return true;
  }

  // ── user model pack (local-only, FM face-pack style) ────────────────────────────────────────

  /** Pack sources come from the shared cache the loading screen fills (pack-preload.ts): a glTF is parsed
   *  once and cloned per figure; an animation-library file is parsed once and its clips shared. */
  private packSourceGltf(file: string, materials?: MaterialTable): Promise<GLTF | null> { return packSource(file, materials); }
  private packAnimClips(file: string): Promise<THREE.AnimationClip[]> { return packAnimClips(file); }

  /** Load the user's local pack (if any) and swap matching players to its models. Call on match start.
   *  Does nothing at "low" quality (3D is off). Safe to call repeatedly. */
  async loadUserModelPack(): Promise<void> {
    if (this.quality === 'low') return;
    const { pack } = await loadUserPack();
    usePackCache(pack, this.quality); // normally already filled by the loading screen's preload
    this.setModelPack(pack);
    // first-person arms for our five now, not on the first frame a monitor follows them
    for (let slot = 1; slot <= 5; slot++) this.fpArmsForSlot(slot);
    // upload what is already parsed, so opening the cams does not stall on first use
    const renderer = this.renderer;
    if (renderer && this.pack) void loadedPackSources().then((sources) => {
      if (this.destroyed || this.renderer !== renderer) return;
      const seen = new Set<THREE.Texture>();
      for (const g of sources) g.scene.traverse((o) => {
        const m = o as THREE.Mesh; if (!m.isMesh) return;
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'] as const) {
          const t = (mat as unknown as Record<string, THREE.Texture | null>)[k];
          if (t && t.image && !seen.has(t)) { seen.add(t); try { renderer.initTexture(t); } catch { /* uploaded on first draw instead */ } }
        }
      });
    });
  }

  /** Swap pooled figures to a model pack's characters (agent id → role), else keep the procedural
   *  operator. Weapons load lazily per class in render. Pass null (or at "low") to restore procedural. */
  setModelPack(pack: ModelPack | null): void {
    this.packToken += 1;
    const token = this.packToken;
    this.pack = this.quality === 'low' ? null : pack;
    this.figWeaponLoaded.clear();
    this.assignPackCharacters(token);
    this.clearFpArms(); // FP arms reload lazily per followed slot/agent in render
    this.loadPackProps(token);
  }

  /** Give every pooled figure its agent's pack body (allies: our comp, enemies: theirs), else procedural. */
  private assignPackCharacters(token: number): void {
    const figs: Array<{ fig: Figure; agent: string; slot: number }> = [];
    this.allies.forEach((fig, i) => figs.push({ fig, agent: this.agentSlugOfSlot(i + 1), slot: i + 1 }));
    this.enemies.forEach((fig, i) => figs.push({ fig, agent: this.enemyAgentOfSlot(i + 1), slot: i + 1 }));
    for (const { fig, agent, slot } of figs) {
      const slotDef = this.pack ? characterFor(this.pack, agent, this.roleOfAgent(agent, slot)) : null;
      if (!slotDef) { fig.setPackCharacter(null); continue; }
      // parse the file once (cached), then SkeletonUtils-clone an independent instance for this figure
      this.packSourceGltf(slotDef.file, slotDef.materials).then((gltf) => {
        if (token !== this.packToken) return;
        if (!gltf) { fig.setPackCharacter(null); return; }
        try { fig.setPackCharacter(instanceCharacter(gltf, slotDef)); } catch { fig.setPackCharacter(null); }
      }).catch(() => { if (token === this.packToken) fig.setPackCharacter(null); });
    }
  }

  /** Pre-load the pack's ability/skill props (and spike) so updateAbilities can clone them per use.
   *  Each loads async; a late load just starts getting used once ready. Fallback: procedural prop. */
  private loadPackProps(token: number): void {
    for (const p of this.packProps.values()) p.dispose();
    this.packProps.clear();
    if (!this.pack) return;
    // only what this match can show: the spike, bare kinds, and the skills of the agents in play — a
    // full dump carries dozens of other agents' skill models that would be parsed and uploaded for nothing
    const flat = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
    const inPlay = new Set(this.agentsInPlay().map(flat));
    for (const [key, slot] of Object.entries(this.pack.props)) {
      const i = key.indexOf(':');
      if (i >= 0 && !inPlay.has(flat(key.slice(0, i)))) continue;
      this.packSourceGltf(slot.file, slot.materials).then((gltf) => {
        if (token !== this.packToken || !gltf) return;
        // keyed by the flattened agent so the comp slug ("kayo") finds the pack's id ("kay-o")
        const k = i >= 0 ? `${flat(key.slice(0, i))}:${key.slice(i + 1)}` : key;
        try { this.packProps.set(k, instanceProp(gltf, slot)); } catch { /* keep the procedural ability prop */ }
      }).catch(() => { /* keep the procedural ability prop */ });
    }
  }

  /** The loaded pack prop for a caster's ability: per-agent ("jett:smoke") first, then the bare kind. */
  private packPropFor(agentSlug: string | undefined, kind: PropKind): PackProp | null {
    const k = agentSlug ? `${agentSlug.toLowerCase().replace(/[^a-z0-9]/g, '')}:${kind}` : '';
    if (k && this.packProps.has(k)) return this.packProps.get(k)!;
    return this.packProps.get(kind) ?? null;
  }

  /** Rebuild the planted / carried spike models when the pack's `spike` prop appears, changes or is
   *  cleared. With a pack spike: the planted charge and the carried one both use it; otherwise the
   *  planted spike stays the procedural `this.spike` and the carried one is a procedural spike. */
  private carriedSpikeIsProcedural = false;
  private syncSpikeModels(): void {
    const src = this.packProps.get('spike') ?? null;
    if (src === this.lastSpikeSrc) return;
    this.lastSpikeSrc = src;
    // Pack clones share geometry/materials with the loaded source (disposed on pack swap), so only
    // remove them from the scene — don't dispose. The procedural carried spike owns its geometry.
    if (this.packSpike) { this.scene.remove(this.packSpike); this.packSpike = null; }
    if (this.carriedSpike) { this.scene.remove(this.carriedSpike); if (this.carriedSpikeIsProcedural) this.disposeGroup(this.carriedSpike); this.carriedSpike = null; }
    if (src) {
      this.packSpike = new THREE.Group(); this.packSpike.add(src.root.clone(true)); this.packSpike.visible = false; this.scene.add(this.packSpike);
      this.carriedSpike = new THREE.Group(); this.carriedSpike.add(src.root.clone(true)); this.carriedSpike.visible = false; this.scene.add(this.carriedSpike);
      this.carriedSpikeIsProcedural = false;
    } else {
      this.carriedSpike = buildSpike(C.enemy).group; this.carriedSpike.visible = false; this.scene.add(this.carriedSpike); // planted uses this.spike
      this.carriedSpikeIsProcedural = true;
    }
  }

  private disposeGroup(g: THREE.Object3D): void {
    g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry?.dispose(); const mat = m.material; (Array.isArray(mat) ? mat : [mat]).forEach((x) => x?.dispose()); } });
  }

  /** A subtle scale blink for the pack planted spike (faster as the timer runs out) — the procedural
   *  spike has its own pulse (pulseSpike); pack models carry no light, so blink the whole charge. */
  private blinkSpike(g: THREE.Group, remainingMs: number | null, t: number): void {
    const hz = remainingMs != null && remainingMs < 10000 ? 6 : 2;
    g.scale.setScalar(1 + 0.05 * (0.5 + 0.5 * Math.sin((t / 1000) * hz * Math.PI * 2)));
  }

  /** Light the FP pack scene once (same mood as the procedural FP rig). */
  private litFpPackScene(): void {
    if (this.fpPackLit) return;
    this.fpPackScene.add(new THREE.HemisphereLight(0xe8f1ff, 0x3a3128, 1.4));
    const key = new THREE.DirectionalLight(0xffe7cc, 1.6); key.position.set(-1, 2, 1); this.fpPackScene.add(key);
    this.fpPackLit = true;
  }

  /** Drop every loaded FP arm rig (pack change / teardown). */
  private clearFpArms(): void {
    for (const st of this.fpBySlot.values()) if (st.rig) { this.fpPackScene.remove(st.rig.root); st.rig.dispose(); }
    this.fpBySlot.clear();
  }

  /**
   * Resolve the first-person arms for the slot a monitor is following, by that slot's agent. The
   * arms swap when the followed agent changes (a different monitor, or the same monitor re-pointed):
   * load the agent's own `firstPerson` slot, else 'default'/first, else keep procedural arms. One
   * rig per slot, so five monitors can each show their own player's agent's arms.
   */
  private fpArmsForSlot(slot: number): FpSlotArms {
    let st = this.fpBySlot.get(slot);
    if (!st) { st = { agent: '', file: null, rig: null, wcls: null, wid: null, weapon: null, loading: false }; this.fpBySlot.set(slot, st); }
    const agent = this.agentSlugOfSlot(slot);
    const slotDef = this.pack ? firstPersonFor(this.pack, agent) : null;
    const wantFile = slotDef?.file ?? null;
    if (st.agent === agent && st.file === wantFile && !(wantFile && !st.rig && !st.loading)) return st;
    // the agent (or the pack) changed: tear the old rig down and load the new arms
    if (st.rig) { this.fpPackScene.remove(st.rig.root); st.rig.dispose(); st.rig = null; }
    st.agent = agent; st.file = wantFile; st.wcls = null; st.wid = null; st.weapon = null;
    if (!this.pack || !slotDef) { st.loading = false; return st; } // procedural arms for this slot
    st.loading = true;
    const token = this.packToken;
    this.packSourceGltf(slotDef.file, slotDef.materials).then((gltf) => {
      if (token !== this.packToken || !gltf) { const cur = this.fpBySlot.get(slot); if (cur && token === this.packToken) cur.loading = false; return; }
      return Promise.resolve(instanceFirstPerson(gltf, slotDef)).then((fp) => {
        const cur = this.fpBySlot.get(slot);
        if (token !== this.packToken || !fp || !cur || cur.agent !== agent || cur.file !== wantFile) { fp?.dispose(); return; }
        this.litFpPackScene();
        if (!fp.rigCamera) fp.root.position.set(fp.camOffset[0], fp.camOffset[1], fp.camOffset[2]); // a rig with its own camera bone is viewed through it
        fp.root.visible = false;
        this.fpPackScene.add(fp.root);
        cur.rig = fp; cur.loading = false; cur.wcls = null; cur.wid = null;
      });
    }).catch(() => { const cur = this.fpBySlot.get(slot); if (cur) cur.loading = false; });
    return st;
  }

  /** Attach the FP weapon for a slot's arms (once per class change): the pack weapon's fp mount if the
   *  pack has one for this class, else our procedural weapon on the arms' weapon bone. */
  private ensureFpArmsWeapon(st: FpSlotArms, cls: WeaponClass, tMs: number, wid?: string): void {
    const id = wid ?? null;
    if (!st.rig || !this.pack || (st.wcls === cls && st.wid === id)) return;
    st.wcls = cls; st.wid = id; st.weapon = null;
    const same = () => st.wcls === cls && st.wid === id;
    const rig = st.rig;
    // layer the gun's first-person motion (FP_<Gun>.glb) onto the arms so fire/reload/equip/inspect/idle
    // play even when the arms glTF itself shipped no clips (binds by bone name)
    this.applyFpArmsAnim(st, cls, tMs, wid);
    const slotDef = weaponFor(this.pack, wid, cls);
    if (!slotDef) { rig.attachWeapon(buildWeapon(cls, C.ally)); return; } // no pack weapon → procedural arms gun
    const token = this.packToken;
    this.packSourceGltf(slotDef.file, slotDef.materials).then((gltf) => {
      if (token !== this.packToken || !gltf || st.rig !== rig || !same()) return;
      const w = instanceWeapon(gltf, slotDef);
      st.weapon = w; // driven each frame in render so the gun's own fire/reload motion plays in the hands
      rig.attachWeapon(w.fpMount, wid);
      this.applyWeaponAnim(w, cls, () => st.rig === rig && same(), wid);
    }).catch(() => { if (st.rig === rig && same()) rig.attachWeapon(buildWeapon(cls, C.ally)); });
  }

  /** When each player started their current unbroken sprint (match ms), for the knife-out rule. */
  private readonly sprintSince = new Map<string, number>();
  /** Knife out? A player who has been flat-out running for a moment with nothing else going on carries
   *  the knife, as players do when rotating; any other state puts the gun back at once. Presentation
   *  only — the engine does not model a drawn weapon — and only when the pack has a knife model. */
  private knifeOut(id: string, st: AnimState, t: number, shotsMs: readonly number[] = []): boolean {
    if (!this.pack?.weapons[KNIFE_ID]) return false;
    // the gun is already up going into a fight and stays up for a while after one
    const fighting = shotsMs.some((s) => s - t < KNIFE_GUN_UP_BEFORE_MS && t - s < KNIFE_GUN_UP_AFTER_MS);
    const sprinting = !fighting && st.name !== 'dead' && st.locomotion === 'run' && st.action === 'none';
    if (!sprinting) { this.sprintSince.delete(id); return false; }
    let since = this.sprintSince.get(id);
    if (since == null || t < since) { since = t; this.sprintSince.set(id, since); } // (re)started, or scrubbed back
    return t - since >= KNIFE_AFTER_SPRINT_MS;
  }

  /** Layer a gun's first-person animation library (FP_<Gun>.glb) onto a slot's arms rig: parse once
   *  (cached), then bind the clips by bone name and replay the equip transition so the now-present clip
   *  shows. No-op when the pack has no fp animation for this weapon. */
  private applyFpArmsAnim(st: FpSlotArms, cls: WeaponClass, tMs: number, wid?: string): void {
    const file = this.pack ? fpAnimFor(this.pack, wid, cls) : null;
    if (!file || !st.rig) return;
    const rig = st.rig, token = this.packToken, id = wid ?? null;
    this.packAnimClips(file).then((clips) => {
      if (token === this.packToken && st.rig === rig && st.wcls === cls && st.wid === id && clips.length) { rig.useAnimationClips(clips, this.pack ? weaponFor(this.pack, wid, cls)?.timing : undefined); rig.triggerEquip(tMs); }
    }).catch(() => { /* arms keep their own clips / static pose */ });
  }

  /** Layer a weapon's animation library (GN_<Gun>.glb) onto a loaded pack weapon so its fire/reload/
   *  equip clips sync to engine events. `alive` guards the still-current class/rig. No-op when none. */
  private applyWeaponAnim(w: PackWeapon, cls: WeaponClass, alive: () => boolean, wid?: string): void {
    const file = this.pack ? weaponAnimFor(this.pack, wid, cls) : null;
    if (!file) return;
    const token = this.packToken;
    this.packAnimClips(file).then((clips) => { if (token === this.packToken && alive() && clips.length) w.useAnimationClips(clips, this.pack ? weaponFor(this.pack, wid, cls)?.timing : undefined); }).catch(() => { /* weapon keeps its own clips */ });
  }

  /** Attach the pack's weapon for a figure's current class (once per class change); procedural otherwise. */
  private ensurePackWeapon(fig: Figure, cls: WeaponClass, wid?: string): void {
    if (!this.pack || !fig.hasPackChar) return;
    const wkey = `${cls}:${wid ?? ''}`;
    if (this.figWeaponLoaded.get(fig) === wkey) return;
    this.figWeaponLoaded.set(fig, wkey);
    const still = () => fig.hasPackChar && fig.currentWeapon === cls && this.figWeaponLoaded.get(fig) === wkey;
    const slotDef = weaponFor(this.pack, wid, cls);
    if (!slotDef) { fig.setPackWeapon(null); return; } // no pack weapon for this class → procedural on the socket
    const token = this.packToken;
    this.packSourceGltf(slotDef.file, slotDef.materials).then((gltf) => {
      if (token !== this.packToken || !gltf || !still()) return;
      const w = instanceWeapon(gltf, slotDef);
      fig.setPackWeapon(w); this.applyWeaponAnim(w, cls, still, wid);
    }).catch(() => { /* keep the procedural socket weapon */ });
  }

  destroy(): void {
    this.destroyed = true;
    // Free GPU/CPU buffers explicitly (three.js does not walk the scene for us): geometries,
    // textures and materials of every mesh, plus the sprite label textures, so leaving the match
    // screen reclaims the mesh and figures instead of waiting on GC + context loss.
    const seenMat = new Set<THREE.Material>();
    const disposeMat = (m: THREE.Material) => {
      if (seenMat.has(m)) return; seenMat.add(m);
      for (const v of Object.values(m)) { if (v && (v as THREE.Texture).isTexture) (v as THREE.Texture).dispose(); }
      m.dispose();
    };
    const disposeScene = (s: THREE.Object3D) => s.traverse((o) => {
      const mesh = o as THREE.Mesh; const sprite = o as unknown as THREE.Sprite;
      if (mesh.isMesh && mesh.geometry) mesh.geometry.dispose();
      const mat = (mesh.isMesh || sprite.isSprite) ? mesh.material : null;
      if (mat) (Array.isArray(mat) ? mat : [mat]).forEach(disposeMat);
    });
    disposeScene(this.scene);
    disposeScene(this.fp.scene);
    for (const st of this.fpBySlot.values()) st.rig?.dispose();
    this.fpBySlot.clear();
    disposeScene(this.fpPackScene);
    for (const p of this.packProps.values()) p.dispose(); this.packProps.clear();
    for (const m of this.abilityBadgeMats.values()) { m.map?.dispose(); m.dispose(); } this.abilityBadgeMats.clear();
    this.abilityProps.clear(); this.blindFx.dispose();
    this.renderer?.dispose();
    this.renderer?.domElement.remove();
    this.renderer = null;
    this.glb = null;
    this.host = null;
  }

  // ── map ────────────────────────────────────────────────────────────────────────────────

  private buildBlockout(b: Blockout): void {
    // Zones whose callout reads as interior get the darker/warmer indoor palette (a baked split —
    // no second real-time light); corridors are always interior connective space.
    const indoor = new Set<string>();
    for (const l of b.labels) if (!l.site && isIndoorZone(l.name)) indoor.add(l.id);
    type Bucket = 'roomOut' | 'roomIn' | 'corridor' | 'site';
    const tri: Record<Bucket, number[]> = { roomOut: [], roomIn: [], corridor: [], site: [] };
    for (const f of b.floors) {
      const p = f.pts.map(toScene);
      const bucket: Bucket = f.kind === 'site' ? 'site' : f.kind === 'corridor' ? 'corridor' : (f.zoneId && indoor.has(f.zoneId) ? 'roomIn' : 'roomOut');
      for (let i = 1; i < p.length - 1; i++) tri[bucket].push(p[0].x, p[0].y, p[0].z, p[i + 1].x, p[i + 1].y, p[i + 1].z, p[i].x, p[i].y, p[i].z);
    }
    const mesh = (pos: number[], mat: THREE.Material, receive = false) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = receive && this.cfg.shadows;
      return m;
    };
    this.mapGroup.add(
      mesh(tri.roomOut, this.blockoutMats.roomOut, true),
      mesh(tri.roomIn, this.blockoutMats.roomIn, true),
      mesh(tri.corridor, this.blockoutMats.corridor, true),
      mesh(tri.site, this.blockoutMats.site),
    );
    const wallPos: number[] = []; const edge: number[] = [];
    for (const w of b.walls) {
      const a = toScene(w.a), c = toScene(w.b); const h = w.height * 0.01;
      wallPos.push(a.x, a.y, a.z, c.x, c.y, c.z, c.x, c.y + h, c.z, a.x, a.y, a.z, c.x, c.y + h, c.z, a.x, a.y + h, a.z);
      edge.push(a.x, a.y + h, a.z, c.x, c.y + h, c.z, a.x, a.y, a.z, c.x, c.y, c.z);
    }
    const wall = mesh(wallPos, this.blockoutMats.wall, true);
    wall.castShadow = this.cfg.shadows;
    this.mapGroup.add(wall);
    const eg = new THREE.BufferGeometry();
    eg.setAttribute('position', new THREE.Float32BufferAttribute(edge, 3));
    this.mapGroup.add(new THREE.LineSegments(eg, this.blockoutMats.edge));
    const min = toScene(b.bounds.min), max = toScene(b.bounds.max);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(max.x - min.x + 80, max.z - min.z + 80), this.blockoutMats.ground);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set((min.x + max.x) / 2, min.y - 0.6, (min.z + max.z) / 2);
    ground.receiveShadow = this.cfg.shadows;
    this.mapGroup.add(ground);
    for (const l of b.labels) {
      const s = textSprite(l.name.toUpperCase(), l.site ? '#f2d95c' : '#ece8e1', 56);
      s.scale.multiplyScalar(2.6);
      const p = toScene(l.pos); s.position.set(p.x, p.y, p.z);
      this.labelGroup.add(s);
    }
    this.paintBlockout();
  }

  /** Colour the blockout surfaces from the current map's palette (floors, walls, sites, edges). */
  private paintBlockout(): void {
    const pal: MapPalette = paletteFor(this.mapId);
    const m = this.blockoutMats;
    m.roomOut.color.set(pal.room); m.roomIn.color.set(pal.roomIndoor); m.corridor.color.set(pal.corridor);
    m.wall.color.set(pal.wall); m.ground.color.set(pal.ground);
    m.site.color.set(pal.site); m.edge.color.set(pal.edge);
  }

  /**
   * Swap the blockout for the real map mesh prepared by `assets.ts` (parsed, in scene coordinates,
   * ray-cast index built). Attaching is cheap; `warmUp` then uploads it and compiles the shaders.
   */
  async setMapGlb(data: ArrayBuffer): Promise<boolean> {
    try {
      const gltf = await new GLTFLoader().parseAsync(data, '');
      const root = gltf.scene;
      let tris = 0;
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const src = m.material as THREE.MeshStandardMaterial;
        // Colour comes from the vertex colours the export painted from each material's albedo.
        // Flat shading keeps walls, steps and edges crisp on the decimated mesh.
        m.material = new THREE.MeshStandardMaterial({ color: src?.color ?? new THREE.Color(0x8a8f96), roughness: 0.9, metalness: 0, side: THREE.DoubleSide, vertexColors: !!m.geometry.getAttribute('color'), flatShading: true });
        m.castShadow = true; m.receiveShadow = true;
        m.geometry.computeVertexNormals(); // the GLB carries no normals; shadow bias and lighting need them
        (m.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH }).boundsTree = new MeshBVH(m.geometry);
        m.raycast = acceleratedRaycast;
        m.matrixAutoUpdate = false; m.updateMatrix();
        tris += (m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute('position').count) / 3;
      });
      root.updateMatrixWorld(true);
      this.lightForMap(root);
      // Compile the lit, shadowed map shaders before the mesh is shown (parallel compile where the
      // driver supports it), so the first frame with the real map does not stall playback.
      this.scene.add(root);
      root.visible = true;
      if (this.renderer) await this.renderer.compileAsync(this.scene, this.camera).catch(() => { /* compile on first draw */ });
      this.mapGroup.visible = false;
      this.labelGroup.visible = false;
      this.glb = root;
      this.groundCache.clear();
      this.perf.map = 'glb';
      this.lastSig = '';
      console.info(`[cams] map mesh loaded: ${Math.round(tris).toLocaleString()} triangles`);
      return true;
    } catch (e) {
      console.warn('[cams] map mesh failed to load, using the blockout', e);
      return false;
    }
  }

  /** Attach a map mesh already prepared by assets.ts (preloaded during the game load). */
  setMapScene(root: THREE.Object3D): void {
    if (this.glb === root) return;
    if (this.glb) this.scene.remove(this.glb);
    if (root.userData.ingame) {
      // the in-game map carries the game's own baked light (ingame-map3d.ts): no tint, and it neither
      // casts into nor receives the sun's shadow map — the scene lights still light the bodies
      root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = false; m.receiveShadow = false; } });
      this.lightScene(root);
      // the bake already holds the air and the distance: only a faint far haze, and open-aim's exposure
      if (this.scene.fog instanceof THREE.Fog) { this.scene.fog.near = 110; this.scene.fog.far = 520; }
      if (this.renderer) this.renderer.toneMappingExposure = 1.0;
    } else {
      root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      this.lightForMap(root);
    }
    this.mapGroup.visible = false;
    this.labelGroup.visible = false; // callouts float over the blockout only; on a real map the OSD names the zone
    this.glb = root;
    this.scene.add(root);
    this.groundCache.clear();
    this.perf.map = 'glb';
    this.lastSig = '';
  }

  /**
   * Upload geometry and compile shaders now (one render into a 1 × 1 viewport), so the first real
   * frame after switching to the cams is not the one that pays for it.
   */
  warmUp(): void {
    const renderer = this.renderer;
    if (!renderer) return;
    for (const f of [...this.allies, ...this.enemies]) f.group.visible = true;
    renderer.setScissorTest(true);
    renderer.setViewport(0, 0, 1, 1); renderer.setScissor(0, 0, 1, 1);
    this.camera.aspect = 1; this.camera.updateProjectionMatrix();
    this.spike.visible = true;
    // every ability-effect program (smoke / wall / field / pulse / flash) compiles now, not on first use
    const warm = warmFxObjects(this.detail === 'high' ? 'high' : 'medium');
    for (const f of warm) { f.group.position.copy(this.camera.position); f.group.frustumCulled = false; f.group.traverse((o) => { o.frustumCulled = false; }); this.scene.add(f.group); }
    renderer.render(this.scene, this.camera);
    for (const f of warm) f.dispose();
    const b = this.blindFx; b.set({ level: 1, phase: 'hold', rays: 1, pop: null, agent: '', ageMs: 0, holdMs: 1 }, this.camera, 1, 0);
    renderer.render(b.scene, b.camera);
    this.spike.visible = false;
    renderer.render(this.fp.scene, this.fp.camera);
    renderer.setScissorTest(false);
    renderer.setClearColor(0x000000, 0); renderer.clear();
    for (const f of [...this.allies, ...this.enemies]) f.group.visible = false;
    this.lastSig = '';
  }

  /**
   * Apply the map's daylight (map-visuals.ts MAP_LIGHTING) to the scene around `root` — the real mesh
   * or the blockout group: hemisphere, a sun whose static shadow map covers the whole object (drawn
   * once — see init), and a haze the colour of the sky. Sets the per-view clear (sky) colour.
   */
  private lightScene(root: THREE.Object3D): void {
    this.clear = applyMapLighting({ hemi: this.hemi, sun: this.sun, scene: this.scene }, root, this.mapId, this.cfg.shadowSize ?? (this.cfg.shadows ? 4096 : 1024));
    this.sun.castShadow = this.cfg.shadows;
    if (this.renderer) this.renderer.shadowMap.needsUpdate = true;
  }

  /** The real mesh keeps its vertex colours; nudge them toward the map's real hue with a gentle tint. */
  private tintMesh(root: THREE.Object3D): void {
    const tint = paletteFor(this.mapId).meshTint;
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry?.getAttribute('color')) return; // only meshes whose colour comes from vertices
      const mat = m.material as THREE.MeshStandardMaterial;
      if (mat && (mat as { isMeshStandardMaterial?: boolean }).isMeshStandardMaterial) mat.color.set(tint);
    });
  }

  /** Daylight + tint for the real map mesh. */
  private lightForMap(root: THREE.Object3D): void {
    this.tintMesh(root);
    this.lightScene(root);
  }

  /** Which map's light preset and palette the stage uses; recolours the blockout and re-lights it. */
  setMapId(mapId: string): void {
    this.mapId = mapId.toLowerCase();
    this.paintBlockout();
    if (!this.glb) this.lightScene(this.mapGroup); // no mesh yet: re-light the fallback for the new map
  }

  /** Floor height (scene metres) under a game position: the navgraph height on the blockout, a downward ray on the real mesh. */
  private groundY(pos: Vec3): number {
    const s = toScene(pos);
    if (!this.glb) return s.y;
    const key = `${Math.round(s.x * 2)},${Math.round(s.z * 2)},${Math.round(s.y / 2)}`;
    const hit = this.groundCache.get(key);
    if (hit !== undefined) return hit;
    this.ray.set(new THREE.Vector3(s.x, s.y + 2.2, s.z), new THREE.Vector3(0, -1, 0));
    this.ray.far = 9;
    (this.ray as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;
    // the in-game map is ray-cast through its walk mesh, never its two-million-triangle render mesh
    const target = (this.glb.userData.collider as THREE.Object3D | null | undefined) ?? this.glb;
    const y = this.ray.intersectObject(target, true)[0]?.point.y ?? s.y;
    this.groundCache.set(key, y);
    return y;
  }

  // ── frame ──────────────────────────────────────────────────────────────────────────────

  /**
   * Draw one wall frame. Returns true when the canvas is up to date for these inputs (rendered, or
   * nothing to draw / unchanged), false when the frame rate cap made it skip and the caller should
   * offer the same frame again.
   */
  render(frame: Frame | null, views: readonly CamView[], opts: CamOptions): boolean {
    const renderer = this.renderer; const host = this.host;
    if (!renderer || !host) return true;
    if (views.length === 0) {
      // tactical map mode: no monitors — clear the canvas once instead of 30 times a second
      if (!this.blank) { renderer.setScissorTest(false); renderer.setClearColor(0x000000, 0); renderer.clear(); this.blank = true; this.lastSig = ''; }
      return true;
    }
    this.blank = false;
    const now = performance.now();
    const sig = `${frame?.tMs ?? -1}|${this.animating ? Math.round(now / 16) : ''}|${views.map((v) => `${v.key}:${Math.round(v.x)},${Math.round(v.y)},${Math.round(v.w)},${Math.round(v.h)}:${v.followId}`).join('|')}|${this.perf.map}`;
    if (sig === this.lastSig) return true;
    // a broadcast wall: never more than 60 redraws a second, whatever the display's refresh
    if (now - this.lastRender < 1000 / Math.min(CAMS_MAX_FPS, Math.max(1, this.cfg.fpsCap)) - 1) return false;
    this.lastRender = now; this.lastSig = sig;

    const hostH = host.clientHeight;
    renderer.info.reset();
    // Which monitors to draw this frame. The biggest (the focused one, or the first on an even wall)
    // every frame; the small ones take turns, SMALL_PER_FRAME at a time, so each still moves at a
    // fraction of the rate a viewer cannot tell apart on a thumbnail. The canvas keeps the others'
    // last picture (preserveDrawingBuffer). A new layout or follow target redraws everything.
    const layout = views.map((v) => `${v.key}:${Math.round(v.x)},${Math.round(v.y)},${Math.round(v.w)},${Math.round(v.h)}:${v.followId}`).join('|') + `|${this.perf.map}`;
    const fullRedraw = layout !== this.lastLayout;
    this.lastLayout = layout;
    let drawSet: ReadonlySet<CamView>;
    if (fullRedraw || views.length <= 1 + SMALL_PER_FRAME) {
      renderer.setScissorTest(false);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      drawSet = new Set(views);
    } else {
      const big = views.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
      const small = views.filter((v) => v !== big);
      const pick = new Set<CamView>([big]);
      for (let k = 0; k < SMALL_PER_FRAME; k++) pick.add(small[(this.rr + k) % small.length]!);
      this.rr = (this.rr + SMALL_PER_FRAME) % small.length;
      drawSet = pick;
    }
    this.perf.views = 0;
    if (!frame) { this.sample(performance.now() - now, renderer); return true; }

    // scene state shared by all monitors
    const t = frame.tMs;
    for (const f of [...this.allies, ...this.enemies]) f.group.visible = false;
    const buys = frame.round.summary?.buys;
    const foe = frame.team === 'A' ? 'B' : 'A';
    // the POV team owns the ally figures: a switch re-dresses both sides with the right comp
    if (frame.team !== this.allyTeam) { this.allyTeam = frame.team; this.redress(); }
    const gunNameOf = (team: 'A' | 'B', slot: number) => buys?.[team]?.players?.[slot - 1]?.weapon ?? buys?.[team]?.weapon;
    const gunOf = (team: 'A' | 'B', slot: number): WeaponClass => weaponClassOf(gunNameOf(team, slot));
    const gunIdOf = (team: 'A' | 'B', slot: number): string | undefined => weaponIdOf(gunNameOf(team, slot));
    const round = frame.round;
    const abilityBy = new Map<string, number[]>();
    for (const a of round.abilities ?? []) { const l = abilityBy.get(a.playerId); if (l) l.push(a.tMs); else abilityBy.set(a.playerId, [a.tMs]); }
    const states = new Map<string, { st: AnimState; cls: WeaponClass; wid: string | undefined }>();
    const allyBy = new Map<string, Figure>();
    for (const u of frame.units) {
      const fig = this.allies[u.slot - 1]; if (!fig) continue;
      const s = toScene(u.pose.pos);
      const yaw = this.heading.get(u.id, u.facingRad, t);
      fig.place(s.x, this.groundY(u.pose.pos), s.z, Math.cos(yaw), Math.sin(yaw));
      fig.setLabel(opts.nameOf(u.id));
      const cls = gunOf(frame.team, u.slot);
      fig.setWeapon(cls);
      const pr = round.players.find((p) => p.id === u.id);
      const inp = animInputFor(round, { id: u.id, deathMs: pr?.deathMs ?? null }, u.pose, t, cls, abilityBy.get(u.id));
      const st = selectAnimState({ ...inp, headingRad: yaw });
      // sprinting between fights → knife in hand (when the pack has one); back to the gun the moment they slow or act
      const knife = this.knifeOut(u.id, st, t, inp.shotsMs);
      const wid = knife ? KNIFE_ID : gunIdOf(frame.team, u.slot);
      fig.setCarrySidearmPose(knife);
      this.ensurePackWeapon(fig, cls, wid);
      { const ag = this.agentSlugOfSlot(u.slot); fig.setAgent(ag, this.roleOfAgent(ag, u.slot)); }
      fig.animate(st, t, u.slot * 1.3);
      fig.setDead(st.name === 'dead');
      states.set(u.id, { st, cls, wid });
      allyBy.set(u.id, fig);
    }
    const enemyBy = new Map<string, { fig: Figure; seenBy: readonly string[] }>();
    for (const e of frame.seen) {
      const fig = this.enemies[e.slot - 1]; if (!fig) continue;
      fig.setLabel(opts.nameOf(e.id));
      const cls = gunOf(foe, e.slot);
      fig.setWeapon(cls);
      this.ensurePackWeapon(fig, cls, gunIdOf(foe, e.slot));
      { const ag = this.enemyAgentOfSlot(e.slot); fig.setAgent(ag, this.roleOfAgent(ag, e.slot)); }
      fig.setDead(false); // only alive enemies are reported as seen
      fig.animate(selectAnimState(animInputFor(round, { id: e.id, deathMs: null }, { alive: true, moving: false, moveMode: null }, t, cls, abilityBy.get(e.id))), t, e.slot);
      enemyBy.set(e.id, { fig, seenBy: e.seenBy });
    }
    // Enemies our recon revealed (bolt / drone / haunt / knife): drawn on every monitor of ours as a
    // highlighted silhouette through walls, where they are now, for the reveal's length.
    const revealed: Array<{ fig: Figure; pos: Vec3; left: number; life: number }> = [];
    const reveals = revealsAt(round.abilities, new Set(frame.units.map((u) => u.id)), t);
    if (this.debugRevealUntil > now) { // dev / screenshot: as if a recon bolt caught every living enemy
      for (const p of round.players) if (p.team !== frame.team && !reveals.has(p.id)) reveals.set(p.id, { leftMs: this.debugRevealUntil - now, lifeMs: 3000, from: null });
    }
    for (const [id, rv] of reveals) {
      const p = round.players.find((x) => x.id === id);
      if (!p || (p.deathMs != null && p.deathMs <= t)) continue;
      const fig = this.enemies[p.slot - 1]; if (!fig) continue;
      const pos = displayPos(p, t);
      if (!enemyBy.has(id)) {
        const cls = gunOf(foe, p.slot);
        fig.setWeapon(cls); fig.setDead(false);
        fig.animate(selectAnimState(animInputFor(round, { id, deathMs: null }, { alive: true, moving: false, moveMode: null }, t, cls, abilityBy.get(id))), t, p.slot);
      }
      revealed.push({ fig, pos, left: rv.leftMs, life: rv.lifeMs });
    }
    const { plant } = frame.round;
    const sp = frame.situation.spike;
    this.syncSpikeModels(); // swap to the pack's spike prop when it has one (planted + carried)
    // Planted spike: the pack model if present, else the procedural charge.
    const spikeOn = !!plant?.pos && (sp.phase === 'planted' || sp.phase === 'defusing');
    this.spike.visible = spikeOn && !this.packSpike;
    if (this.packSpike) this.packSpike.visible = spikeOn;
    if (spikeOn) {
      const s = toScene(plant!.pos!);
      const y = this.groundY(plant!.pos!);
      if (this.packSpike) { this.packSpike.position.set(s.x, y, s.z); this.blinkSpike(this.packSpike, sp.remainingMs ?? null, t); }
      else { this.spike.position.set(s.x, y, s.z); pulseSpike(this.spikeProp, sp.remainingMs ?? null, t); }
    }
    // Carried spike: on the eventual planter's back, from the buy phase until the plant begins, while
    // that player is visible (always for our team; a seen enemy when we defend). Pack model if present.
    if (this.carriedSpike) {
      let carried: { x: number; z: number; gy: number; facing: number } | null = null;
      const carrierId = plant?.playerId ?? null;
      const prePlant = !plant || t < plant.startMs; // not yet going down
      if (carrierId && prePlant && sp.phase !== 'planted' && sp.phase !== 'defusing') {
        const ally = frame.units.find((u) => u.id === carrierId && u.pose.alive);
        const foe = ally ? null : frame.seen.find((e) => e.id === carrierId);
        const pos = ally?.pose.pos ?? foe?.pos ?? null;
        if (pos) { const s = toScene(pos); carried = { x: s.x, z: s.z, gy: this.groundY(pos), facing: ally?.facingRad ?? 0 }; }
      }
      this.carriedSpike.visible = !!carried;
      if (carried) {
        // ride on the upper back: a little behind the facing direction, chest height
        this.carriedSpike.position.set(carried.x - Math.cos(carried.facing) * 0.3, carried.gy + 1.3, carried.z - Math.sin(carried.facing) * 0.3);
        this.carriedSpike.rotation.y = Math.atan2(-Math.sin(carried.facing), Math.cos(carried.facing));
      }
    }
    this.updateAbilities(frame, t);
    this.lastRoundAbilities = round.abilities;
    const bigView = views.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
    this.updateShowcase(frame.units.find((u) => u.id === bigView.followId) ?? null);

    renderer.setScissorTest(true);
    for (const view of views) {
      if (!drawSet.has(view)) continue;
      const me = frame.units.find((u) => u.id === view.followId);
      if (!me || !me.pose.alive) { // dead: the monitor shows "signal lost" (DOM) — wipe its kept picture
        const yy = hostH - (view.y + view.h);
        renderer.setScissorTest(true);
        renderer.setViewport(view.x, yy, view.w, view.h); renderer.setScissor(view.x, yy, view.w, view.h);
        renderer.setClearColor(0x000000, 0); renderer.clear();
        continue;
      }
      const eye = firstPersonPose(me.pose.pos, this.heading.get(me.id, me.facingRad, t), this.groundY(me.pose.pos));
      for (const [id, fig] of allyBy) {
        const u = frame.units.find((x) => x.id === id)!;
        // players of one zone share its centre in the engine: a teammate inside arm's reach would fill the lens
        const near = Math.hypot(fig.group.position.x - eye.position.x, fig.group.position.z - eye.position.z) < 2.4;
        // a fallen player stays on the floor for a few seconds (death animation, then the body)
        const pr = frame.round.players.find((p) => p.id === id);
        const down = !u.pose.alive && pr?.deathMs != null && t - pr.deathMs < 6000;
        fig.group.visible = id !== me.id && (u.pose.alive || down) && !near;
      }
      for (const [id, e] of enemyBy) {
        e.fig.group.visible = e.seenBy.includes(me.id);
        if (!e.fig.group.visible) continue;
        const fe = frame.seen.find((x) => x.id === id)!;
        const s = toScene(fe.pos);
        e.fig.place(s.x, this.groundY(fe.pos), s.z, eye.position.x - s.x, eye.position.z - s.z); // facing the viewer
      }
      let bi = 0;
      for (const b of this.beacons) b.visible = false;
      for (const snd of me.view.sounds) {
        if (snd.kind !== 'footstep' && snd.ageMs > 3000) continue;
        const z = this.nav.zone(snd.zone); const b = this.beacons[bi++];
        if (!z || !b) continue;
        const s = toScene(z.position);
        const ph = (t % 900) / 900;
        b.position.set(s.x, this.groundY(z.position) + 3.5, s.z);
        b.scale.set(0.6 + ph * 0.9, 1, 0.6 + ph * 0.9);
        (b.material as THREE.MeshBasicMaterial).opacity = 0.34 * (1 - ph * 0.7);
        b.visible = true;
      }

      this.camera.aspect = view.w / view.h;
      this.camera.updateProjectionMatrix();
      this.camera.position.set(eye.position.x, eye.position.y, eye.position.z);
      this.camera.lookAt(eye.target.x, eye.target.y, eye.target.z);
      const y = hostH - (view.y + view.h);
      renderer.setViewport(view.x, y, view.w, view.h);
      renderer.setScissor(view.x, y, view.w, view.h);
      renderer.setClearColor(this.clear, 1);
      renderer.clear();
      if (this.glb?.userData.details) cullDetail(this.glb, this.camera.position);
      renderer.render(this.scene, this.camera);
      if (revealed.length) this.renderReveals(renderer, revealed, enemyBy, me.id, eye.position, t);
      // first-person view model on top (own depth range) — the followed player's agent's pack arms
      // when the pack has them for that agent, else our procedural arms.
      const mine = states.get(me.id);
      const mineCls = mine?.cls ?? 'rifle';
      const mineSt = mine?.st ?? selectAnimState({ tMs: t, alive: true, moving: me.pose.moving, moveMode: me.pose.moveMode });
      renderer.clearDepth();
      const arms = this.fpArmsForSlot(me.slot);
      if (arms.rig) this.ensureFpArmsWeapon(arms, mineCls, t, mine ? mine.wid : gunIdOf(frame.team, me.slot));
      // a camera-bone rig only reads right once a gun's first-person motion poses it (its bind pose is
      // arms-out in body space); until then — or with no motion library — keep our own arms
      if (arms.rig && (!arms.rig.rigCamera || arms.rig.hasClips)) {
        for (const st of this.fpBySlot.values()) if (st.rig) st.rig.root.visible = st === arms; // show only this monitor's arms
        arms.rig.driveState(mineSt, t, { buyPhase: t < frame.round.startMs });
        arms.weapon?.update(mineSt, t);
        let cam = this.fpPackCamera;
        if (arms.rig.rigCamera) { cam = arms.rig.rigCamera; arms.rig.fitRigCamera(view.w / view.h); arms.rig.root.updateMatrixWorld(true); }
        else { cam.fov = arms.rig.fov; cam.aspect = view.w / view.h; cam.updateProjectionMatrix(); }
        renderer.render(this.fpPackScene, cam);
      } else {
        this.fp.update(mineCls, mineSt, t);
        this.fp.camera.aspect = view.w / view.h; this.fp.camera.updateProjectionMatrix();
        renderer.render(this.fp.scene, this.fp.camera);
      }
      // a flashed player's own monitor whites out (teammates only see the pop in the world): one
      // full-screen quad inside this monitor's scissor, held for the engine's blind, then clearing
      const bl = this.blindFor(me.id, me.facingRad, me.pose.pos, t, view === bigView);
      if (bl && bl.level > 0.004) {
        this.blindFx.set(bl, this.camera, view.w / view.h, t / 1000);
        renderer.render(this.blindFx.scene, this.blindFx.camera);
      }
      this.perf.views += 1;
    }
    this.sample(performance.now() - now, renderer);
    return true;
  }

  /**
   * The reveal pass: revealed enemies drawn again, alone (layer 1), with one flat highlight material that
   * ignores depth — the game's red silhouette through walls. Only their figures are submitted, so the pass
   * costs a few draw calls and only runs while a reveal is live.
   */
  private renderReveals(renderer: THREE.WebGLRenderer, revealed: ReadonlyArray<{ fig: Figure; pos: Vec3; left: number; life: number }>, enemyBy: ReadonlyMap<string, { fig: Figure; seenBy: readonly string[] }>, meId: string, eye: { x: number; z: number }, t: number): void {
    const was = new Map<Figure, boolean>();
    for (const e of this.enemies) { was.set(e, e.group.visible); e.group.visible = false; }
    let fade = 0;
    for (const r of revealed) {
      const seenHere = [...enemyBy.values()].some((e) => e.fig === r.fig && e.seenBy.includes(meId));
      if (!seenHere) { const s = toScene(r.pos); r.fig.place(s.x, this.groundY(r.pos), s.z, eye.x - s.x, eye.z - s.z); }
      r.fig.group.visible = true;
      r.fig.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.layers.enable(1); }); // bodies only, not the name sprite
      fade = Math.max(fade, Math.min(1, r.left / 400, (r.life - r.left) / 120));
    }
    const m = this.revealMat;
    m.opacity = (0.5 + 0.2 * Math.sin(t / 90)) * fade; // the game's pulsing highlight, out over the last 0.4 s
    this.scene.overrideMaterial = m;
    this.camera.layers.set(1);
    renderer.render(this.scene, this.camera);
    this.camera.layers.set(0);
    this.scene.overrideMaterial = null;
    for (const [e, v] of was) e.group.visible = v;
  }
  private readonly revealMat = new THREE.MeshBasicMaterial({ color: 0xff3b3b, transparent: true, opacity: 0.6, depthTest: false, depthWrite: false, fog: false });

  /** The blind on one monitor's player now: the recorded flash that caught them, or the dev override. */
  private blindFor(id: string, facingRad: number, pos: Vec3, t: number, focused: boolean): BlindState | null {
    const d = this.debugBlind;
    if (d && focused) {
      const age = performance.now() - d.startPerf;
      if (age > d.holdMs + BLIND_TAIL_MS) this.debugBlind = null;
      else return blindAt([{ tMs: 0, playerId: id, abilityId: `${d.agent}:Ability1`, pos: null, blinded: [id], blindMs: d.holdMs }], id, age);
    }
    return blindAt(this.lastRoundAbilities, id, t, facingRad, pos);
  }

  /** Dev / screenshot hook: reveal every living enemy on our cams for `ms` (as a recon pulse would). */
  debugReveal(ms = 3000): void { this.debugRevealUntil = performance.now() + ms; this.lastSig = ''; }
  private debugRevealUntil = 0;

  /** Dev / screenshot hook: blind the focused monitor's player now for `holdMs` (then the usual tail). */
  debugFlash(holdMs = 2250, agent = 'phoenix'): void { this.debugBlind = { startPerf: performance.now(), holdMs, agent }; this.lastSig = ''; }

  /**
   * Abilities in use, drawn as they look in game (ability-fx3d.ts): a thrown smoke / molly / flash flies
   * in from the caster's hand, then the smoke blooms at the agent's tint and radius, a wall runs out along
   * its true line, a field burns its radius, a flash pops, a recon bolt pulses — sized and timed from
   * game-data (ability-visual.ts). Our own team's utility is always drawn. An enemy's is drawn once the
   * team has seen it: its caster was in view at some point of its life, or one of our players stands at
   * its edge — and from then on for its whole life (you do not forget a smoke you saw land). The real map
   * occludes it per monitor like any other object.
   */
  private updateAbilities(frame: Frame, t: number): void {
    const uses = frame.round.abilities ?? [];
    const sweep = ++this.abilitySweep;
    const tSec = t / 1000;
    const rn = frame.round.roundNum;
    if (rn !== this.utilRound) { this.utilRound = rn; this.revealedUtil.clear(); this.utilVis.clear(); }
    uses.forEach((a, i) => {
      if (!a.pos) return;
      const age = t - a.tMs;
      if (age < -1500) return; // not yet in the air
      const key = `${rn}:${i}`;
      let rec = this.abilityProps.get(key);
      if (!rec) {
        const vis = this.visualOf(key, a, frame);
        if (age < vis.startMs || age >= vis.endMs) return;
        const ours = frame.units.some((u) => u.id === a.playerId);
        if (!ours && !this.enemyUtilSeen(key, a.playerId, vis, frame)) return;
        const device = this.deviceFor(vis);
        const badge = this.iconAtlas ? this.abilityBadge(vis.agent, a.abilityId, vis.kind, ours ? C.ally : C.enemy) : null;
        const fx = new AbilityFx(vis, { detail: this.detail === 'high' ? 'high' : 'medium', groundY: (p) => this.groundY(p as Vec3), device, badge });
        this.scene.add(fx.group);
        if (fx.projectile) this.scene.add(fx.projectile);
        rec = { fx, seen: sweep };
        this.abilityProps.set(key, rec);
      }
      rec.seen = sweep;
      if (!rec.fx.update(age, tSec)) rec.seen = -1;
    });
    for (const [key, rec] of this.abilityProps) {
      if (rec.seen !== sweep) { rec.fx.dispose(); this.abilityProps.delete(key); } // over, or scrubbed away
    }
  }

  /** The resolved visual of one use (cached for the round). */
  private visualOf(key: string, a: AbilityUse, frame: Frame): AbilityVisual {
    let vis = this.utilVis.get(key);
    if (vis) return vis;
    // the id's own agent is the truth for the style (the enemy comp is not in slotAgents)
    const res = resolveAbility(a.abilityId, undefined, abilityKindOf(a.abilityId));
    const caster = frame.units.find((u) => u.id === a.playerId);
    vis = abilityVisual({ abilityId: a.abilityId, at: a.pos!, from: a.from ?? null, wall: a.wall ?? null, durationMs: a.durationMs ?? null, ...(caster ? { facingRad: caster.facingRad } : {}) }, res.info, res.kind, res.style, res.radiusM, res.lifeMs);
    this.utilVis.set(key, vis);
    return vis;
  }

  /** Has our team seen this enemy utility? Sticky for its life once true. */
  private enemyUtilSeen(key: string, casterId: string, vis: AbilityVisual, frame: Frame): boolean {
    if (this.revealedUtil.has(key)) return true;
    const near = (vis.shape === 'wall' ? 6 : vis.radiusM + 8) * 100;
    const seen = frame.seen.some((e) => e.id === casterId)
      || frame.units.some((u) => u.pose.alive && Math.hypot(u.pose.pos.x - vis.at.x, u.pose.pos.y - vis.at.y) < near);
    if (seen) this.revealedUtil.add(key);
    return seen;
  }

  /** The user's pack model for the effect's physical object (canister, emitter, device, flying flash). */
  private deviceFor(vis: AbilityVisual): THREE.Object3D | null {
    if (!(PROP_SLOT_KEYS as readonly string[]).includes(vis.kind)) return null;
    // only an agent's OWN model: a bare-kind fallback prop would put the wrong object in someone's smoke
    const k = `${vis.agent.replace(/[^a-z0-9]/g, '')}:${vis.kind}`;
    const prop = this.packProps.get(k);
    return prop ? cloneSkinned(prop.root) : null;
  }

  /** A billboard icon over an ability prop: the casting agent's real per-skill icon when the provider
   *  has one (valorant-api), else the original kind glyph. Materials are cached and tinted by team. */
  private abilityBadge(agentSlug: string | undefined, abilityId: string, kind: AbilityKind, color: number): THREE.Sprite {
    const i = abilityId.lastIndexOf(':');
    const slot = i >= 0 ? abilityId.slice(i + 1) : '';
    const handle = this.iconProvider?.ability(kind, agentSlug, slot);
    if (handle && this.iconAtlas && handle.texture !== this.iconAtlas.texture) {
      const ck = `${agentSlug ?? ''}:${slot}:${color}`;
      let mat = this.abilityBadgeMats.get(ck);
      if (!mat) {
        const view = handle.texture.clone(); view.needsUpdate = true;
        view.offset.set(handle.uv.offset[0], handle.uv.offset[1]); view.repeat.set(handle.uv.repeat[0], handle.uv.repeat[1]);
        mat = new THREE.SpriteMaterial({ map: view, transparent: true, depthWrite: false, color, fog: false });
        this.abilityBadgeMats.set(ck, mat);
      }
      return new THREE.Sprite(mat);
    }
    return this.iconAtlas!.sharedSprite(`ability:${kind}`, color);
  }

  /** Number of ability props currently in the scene (perf diagnostics for the capture harness / dev). */
  get abilityCount(): number { return this.abilityProps.size; }

  /**
   * Dev/diagnostics only (not used in play): spawn `count` styled ability volumes — a mix of agents
   * and kinds (smoke/wall/molly) — at a steady state, measure the draw calls / triangles / render time
   * they ADD at the current quality, then remove them. Lets the capture harness record the cost of many
   * simultaneous smokes (the "6+ utility" perf check) deterministically, independent of match RNG.
   */
  perfProbeUtility(count = 8): { count: number; quality: GraphicsQuality; detail: ProceduralDetail; drawCalls: number; triangles: number; baseMs: number; ms: number } {
    const zero = { count: 0, quality: this.quality, detail: this.detail, drawCalls: 0, triangles: 0, baseMs: 0, ms: 0 };
    const r = this.renderer;
    if (!r || this.quality === 'low') return zero;
    const avg = (fn: () => void, n = 20): number => { let ms = 0; for (let i = 0; i < n; i++) { const t0 = performance.now(); fn(); ms += performance.now() - t0; } return ms / n; };
    const draw = () => r.render(this.scene, this.camera);
    const baseMs = avg(draw);
    // in front of the current camera so they are on screen (game units: scene x = game x, scene z = game y)
    const c = this.camera.position, dir = new THREE.Vector3(); this.camera.getWorldDirection(dir);
    const made = Array.from({ length: count }, (_, i) => PROBE_MIX[i % PROBE_MIX.length]!);
    const fxs = made.map((spec, i) => {
      const at = { x: (c.x + dir.x * (10 + (i >> 2) * 7) + ((i % 4) - 1.5) * 7 * -dir.z) * 100, y: (c.z + dir.z * (10 + (i >> 2) * 7) + ((i % 4) - 1.5) * 7 * dir.x) * 100, z: (c.y - 1.55) * 100 };
      const fx = this.showcaseFx(spec, at, { x: c.x * 100, y: c.z * 100, z: (c.y - 1.55) * 100 });
      fx.update(Math.max(0, fx.vis.fullMs) + 200, 1); // steady state (grown, not fading)
      this.scene.add(fx.group);
      return fx;
    });
    // draw calls from the added effects = one per visible mesh / sprite; triangles from a fresh render.
    const drawCalls = fxs.reduce((s, f) => s + drawCallsOf(f.group), 0);
    r.info.autoReset = true; r.info.reset(); draw();
    const triangles = r.info.render.triangles;
    const ms = avg(draw);
    for (const f of fxs) f.dispose(); // per-use materials only — geometry is shared
    r.info.autoReset = false;
    draw();
    return { count, quality: this.quality, detail: this.detail, drawCalls, triangles, baseMs, ms };
  }

  /** One effect for a showcase / probe entry (`[abilityId]`), landing at `at`, thrown from `from` (game units). */
  private showcaseFx(abilityId: string, at: Vec3, from: Vec3): AbilityFx {
    const res = resolveAbility(abilityId, undefined, abilityKindOf(abilityId));
    const vis = abilityVisual({ abilityId, at, from }, res.info, res.kind, res.style, res.radiusM, res.lifeMs);
    return new AbilityFx(vis, { detail: this.detail === 'high' ? 'high' : 'medium', groundY: (p) => this.groundY(p as Vec3), device: this.deviceFor(vis) });
  }

  /**
   * Dev / screenshot hook: lay out a looping set of real abilities (smokes of several agents, a Viper /
   * Sage / Phoenix wall, mollies, a recon bolt, a flash) in front of the focused monitor's player, so
   * the look can be checked without waiting for a match to throw them. Cleared by `debugShowcase(0)`.
   */
  /** True while a dev overlay (flash, reveal, showcase) animates on its own clock: redraw even when paused. */
  get animating(): boolean { return !!this.debugBlind || this.debugRevealUntil > performance.now() || this.showcaseReq; }
  debugShowcase(on = true): void { this.showcaseReq = on; this.lastSig = ''; }
  private showcaseReq = false;
  private showcase: { fx: AbilityFx[]; start: number } | null = null;
  private updateShowcase(me: { pose: { pos: Vec3 }; facingRad: number } | null): void {
    if (!this.showcaseReq) { if (this.showcase) { for (const f of this.showcase.fx) f.dispose(); this.showcase = null; } return; }
    if (!this.showcase && me) {
      const p = me.pose.pos, fx = Math.cos(me.facingRad), fy = Math.sin(me.facingRad);
      const put = (fwd: number, side: number): Vec3 => ({ x: p.x + fx * fwd * 100 - fy * side * 100, y: p.y + fy * fwd * 100 + fx * side * 100, z: p.z });
      const list: AbilityFx[] = [];
      const add = (id: string, fwd: number, side: number) => { const f = this.showcaseFx(id, put(fwd, side), p); this.scene.add(f.group); if (f.projectile) this.scene.add(f.projectile); list.push(f); };
      add('omen:Ability2', 16, -6); add('brimstone:Ability2', 22, 5); add('astra:Ability2', 30, -2); add('viper:Ability1', 12, 7);
      add('viper:Ability2', 26, -14); add('sage:Grenade', 9, 0); add('brimstone:Ability1', 7, -4); add('killjoy:Grenade', 8, 5);
      add('sova:Ability2', 20, 12); add('phoenix:Ability2', 6, 1.5);
      this.showcase = { fx: list, start: performance.now() };
    }
    if (this.showcase) {
      const age = (performance.now() - this.showcase.start) % 9000 - 1000; // loop: fly-in, bloom, hold
      for (const f of this.showcase.fx) f.update(f.vis.shape === 'flash' ? age : Math.min(age, f.vis.fadeMs - 1), performance.now() / 1000);
    }
  }

  private sample(ms: number, renderer: THREE.WebGLRenderer): void {
    const p = this.perf;
    p.lastMs = ms; p.renders += 1;
    this.samples.push(ms); if (this.samples.length > 120) this.samples.shift();
    p.avgMs = this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
    p.maxMs = Math.max(...this.samples);
    p.triangles = renderer.info.render.triangles; p.calls = renderer.info.render.calls;
  }
}

export { EYE_HEIGHT_M };
