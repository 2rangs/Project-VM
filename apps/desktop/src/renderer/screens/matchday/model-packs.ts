// User model packs (local-only, FM face-pack style): the app ships NO models and downloads/distributes
// NOTHING. A player drops their own glTF files into a local folder with a pack.json manifest; the app
// loads them at runtime into generic slots and falls back to the original procedural models for any
// slot a pack does not fill. Nothing here is ever committed to the repo.
//
// This path is deliberately SEPARATE from the licensed-fetch manifest (models-registry.ts): local user
// content is not downloaded or redistributed by us, so it is not licence-gated — it is simply marked as
// "user-provided local content" (and shown that way in the credits). What a user installs locally is
// their own responsibility, exactly like a game's mod / face-pack support.
//
// This module is PURE (no three.js, no fs/DOM): it validates and normalises a parsed pack.json and
// reports problems in Korean, per slot and field. It NEVER throws — one broken slot or field drops
// just that entry (the renderer then falls back), so a malformed pack can only reduce coverage, never
// crash. The actual file loading / slot wiring lives in model-pack-loader.ts.

import { cleanMaterialTable, type MaterialTable, cleanFixups, cleanHeld, cleanTiming, type SlotFixups, type HeldTable, type WeaponTiming } from './pack-materials.ts';
import { WEAPON_CLASSES, type WeaponClass } from './models.ts';

// ── slot keys and clip names ──────────────────────────────────────────────────────────────────

/** Animation clip names a pack may map (per slot; a missing clip falls back to the procedural pose). */
export const CHAR_CLIPS = ['idle', 'walk', 'run', 'crouch', 'aim', 'shoot', 'reload', 'plant', 'defuse', 'throw', 'death'] as const;
export const FP_CLIPS = ['equip', 'idle', 'fire', 'reload', 'inspect', 'ability'] as const;
export const WEAPON_CLIPS = ['fire', 'reload', 'equip', 'inspect'] as const;
export type CharClip = typeof CHAR_CLIPS[number];
export type FpClip = typeof FP_CLIPS[number];
export type WeaponClip = typeof WEAPON_CLIPS[number];

/** Skeleton bones a 3rd-person character maps (for retarget + weapon socket). Hands/head/spine + mount. */
export const CHAR_BONES = ['hips', 'spine', 'head', 'handR', 'handL', 'weaponSocket'] as const;
export type CharBone = typeof CHAR_BONES[number];

/** Full humanoid skeleton map (optional) so a model with no clips can be driven by the procedural motion
 *  system (pack-retarget.ts): hip + two spine joints + neck/head, both arms (shoulder→hand) and both legs
 *  (thigh→foot). Every role is optional — the retarget uses whatever is present and the rest just stays at
 *  bind. Separate from CHAR_BONES (which only needs the socket + a few bones for clip-based packs). */
export const HUMANOID_BONES = [
  'hips', 'spine', 'chest', 'neck', 'head',
  'shoulderL', 'upperArmL', 'foreArmL', 'handL',
  'shoulderR', 'upperArmR', 'foreArmR', 'handR',
  'thighL', 'calfL', 'footL',
  'thighR', 'calfR', 'footR',
] as const;
export type HumanoidBone = typeof HUMANOID_BONES[number];

const AXES = ['+x', '-x', '+y', '-y', '+z', '-z'] as const;
export type Axis = typeof AXES[number];

// ── normalised pack shapes ─────────────────────────────────────────────────────────────────────

export interface Vec3Offset { readonly pos?: readonly [number, number, number]; readonly rot?: readonly [number, number, number] }

export interface CharacterSlot {
  readonly file: string;
  /** Textures for materials the glTF names but does not embed (sidecar import). */
  readonly materials?: MaterialTable;
  /** Parts the export tool assembles at view time (sidecar import): objects hung on bones, hidden helpers. */
  readonly fixups?: SlotFixups;
  readonly scale: number;
  readonly forwardAxis: Axis;
  readonly originY: number;
  readonly bones: Readonly<Partial<Record<CharBone, string>>>;
  /** Optional full humanoid map: when present (enough bones), states without a clip are filled by the
   *  procedural motion system retargeted onto these bones (pack-retarget.ts). */
  readonly humanoid?: Readonly<Partial<Record<HumanoidBone, string>>>;
  readonly clips: Readonly<Partial<Record<CharClip, string>>>;
  readonly tris?: number;
}
export interface FirstPersonSlot {
  readonly file: string;
  /** Textures for materials the glTF names but does not embed (sidecar import). */
  readonly materials?: MaterialTable;
  /** Parts the export tool assembles at view time (sidecar import): objects hung on bones, hidden helpers. */
  readonly fixups?: SlotFixups;
  readonly camOffset: readonly [number, number, number];
  readonly fov: number;
  readonly weaponBone?: string;
  /** Per-weapon hold (bone + rotation) from the rig's sidecar; a weapon not listed uses the rig default. */
  readonly held?: HeldTable;
  readonly clips: Readonly<Partial<Record<FpClip, string>>>;
}
export interface WeaponSlot {
  readonly file: string;
  /** Textures for materials the glTF names but does not embed (sidecar import). */
  readonly materials?: MaterialTable;
  /** Parts the export tool assembles at view time (sidecar import): objects hung on bones, hidden helpers. */
  readonly fixups?: SlotFixups;
  readonly tpSocket: Vec3Offset;   // 3rd-person hand socket offset
  readonly fpSocket: Vec3Offset;   // 1st-person hand socket offset
  readonly muzzle: Vec3Offset;     // muzzle flash / tracer origin
  /** Real action lengths (sidecar), used to fit the playback of this weapon's motion clips. */
  readonly timing?: WeaponTiming;
  readonly clips: Readonly<Partial<Record<WeaponClip, string>>>;
  readonly tris?: number;
}
export interface PropSlot { readonly file: string; readonly scale: number; readonly originY: number; readonly materials?: MaterialTable; readonly fixups?: SlotFixups }

/** Animation-only library: glTFs that carry just clips (no renderable mesh), keyed by weapon id or
 *  class, to be layered onto a loaded first-person-arms rig (`fp`: FP_<Gun>.glb) or a loaded weapon
 *  model (`weapon`: GN_<Gun>.glb). The clips bind by bone name, so a dumped fire/reload/equip/inspect
 *  animation drives whatever rig uses the same skeleton. Resolution falls back id → class, like weapons. */
export interface AnimationLibrary {
  readonly fp: Readonly<Record<string, string>>;      // weapon id/class → first-person arms animation file
  readonly weapon: Readonly<Record<string, string>>;  // weapon id/class → weapon animation file
}

export interface ModelPack {
  readonly name: string;
  readonly author?: string;
  readonly version: number;
  /** Always true for local packs — shown in credits as user-provided local content, never licence-gated. */
  readonly local: true;
  readonly characters: Readonly<Record<string, CharacterSlot>>;  // key: agent id or role
  readonly firstPerson: Readonly<Record<string, FirstPersonSlot>>; // key: agent id or 'default'
  readonly weapons: Readonly<Record<string, WeaponSlot>>;          // key: weapon id or class
  readonly props: Readonly<Record<string, PropSlot>>;              // key: 'spike' or ability kind
  /** Clip-only animation files layered onto loaded fp arms / weapons at runtime (never shown alone). */
  readonly animations: AnimationLibrary;
}

export const PACK_VERSION = 1;

/** Engine weapon id → model class (weapon slots may be keyed by either). `bandit`/`warden` are the
 *  game's internal dev codenames (not in the economy catalogue): bandit = Spectre (smg), warden =
 *  Guardian (marksman). They appear on dumped first-person/weapon animation files (FP_/GN_ prefix) and
 *  skin folders, so we map them onto the same model class their retail weapon uses. */
const WEAPON_ID_CLASS: Readonly<Record<string, WeaponClass>> = {
  classic: 'pistol', ghost: 'pistol', shorty: 'sawnoff', frenzy: 'autopistol', sheriff: 'handcannon',
  stinger: 'smg', spectre: 'smg', bandit: 'smg', bucky: 'pump', judge: 'shotgun', bulldog: 'rifle', vandal: 'rifle',
  phantom: 'carbine', guardian: 'marksman', warden: 'marksman', marshal: 'marksman', outlaw: 'marksman', operator: 'sniper',
  ares: 'lmg', odin: 'lmg',
};

/** Optional sidecar texture table (pack-materials.ts), shared by every slot kind. */
const mats = (v: unknown): { materials?: MaterialTable } => { const t = cleanMaterialTable(v); return t ? { materials: t } : {}; };
/** Optional sidecar fixups (attached parts, hidden helper materials), shared by every slot kind. */
const fix = (v: unknown): { fixups?: SlotFixups } => { const f = cleanFixups(v); return f ? { fixups: f } : {}; };
export const PROP_SLOT_KEYS = ['spike', 'smoke', 'wall', 'area', 'flash', 'orb'] as const;
export type PropKind = typeof PROP_SLOT_KEYS[number];

/** A prop/ability key is either a bare ability kind ("smoke") or an agent-scoped one ("jett:smoke"),
 *  so a user can give one agent its own skill model and still fall back to a generic kind. */
export function parsePropKey(k: string): { agent?: string; kind: PropKind } | null {
  const i = k.indexOf(':');
  const agent = i >= 0 ? k.slice(0, i) : undefined;
  const kind = (i >= 0 ? k.slice(i + 1) : k) as PropKind;
  if (!(PROP_SLOT_KEYS as readonly string[]).includes(kind)) return null;
  if (agent !== undefined && !/^[a-z0-9_-]{1,40}$/i.test(agent)) return null;
  return { agent, kind };
}

/** A validation problem, in Korean, naming the slot and field. `fatal` drops the whole entry. */
export interface PackIssue { readonly where: string; readonly message: string; readonly fatal: boolean }
export interface PackResult { readonly pack: ModelPack; readonly issues: readonly PackIssue[] }

// ── defensive validation / normalisation (never throws) ─────────────────────────────────────────

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isVec3 = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every(isNum);

function offset(v: unknown, where: string, issues: PackIssue[]): Vec3Offset {
  if (v == null) return {};
  if (typeof v !== 'object') { issues.push({ where, message: `${where}: 오프셋은 { pos, rot } 객체여야 합니다`, fatal: false }); return {}; }
  const o = v as Record<string, unknown>;
  const out: { pos?: [number, number, number]; rot?: [number, number, number] } = {};
  if (o.pos != null) { if (isVec3(o.pos)) out.pos = o.pos; else issues.push({ where: `${where}.pos`, message: `${where}.pos: [x, y, z] 숫자 3개여야 합니다`, fatal: false }); }
  if (o.rot != null) { if (isVec3(o.rot)) out.rot = o.rot; else issues.push({ where: `${where}.rot`, message: `${where}.rot: [x, y, z] 라디안 3개여야 합니다`, fatal: false }); }
  return out;
}

function clips<T extends string>(v: unknown, allowed: readonly T[], where: string, issues: PackIssue[]): Partial<Record<T, string>> {
  const out: Partial<Record<T, string>> = {};
  if (v == null) return out;
  if (typeof v !== 'object') { issues.push({ where: `${where}.clips`, message: `${where}.clips: 클립 맵은 객체여야 합니다`, fatal: false }); return out; }
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (!allowed.includes(k as T)) { issues.push({ where: `${where}.clips.${k}`, message: `${where}.clips.${k}: 알 수 없는 클립 이름입니다(허용: ${allowed.join(', ')})`, fatal: false }); continue; }
    if (isStr(val)) out[k as T] = val; else issues.push({ where: `${where}.clips.${k}`, message: `${where}.clips.${k}: glTF 클립 이름(문자열)이어야 합니다`, fatal: false });
  }
  return out;
}

function character(v: unknown, key: string, issues: PackIssue[]): CharacterSlot | null {
  const where = `characters.${key}`;
  if (!v || typeof v !== 'object') { issues.push({ where, message: `${where}: 슬롯은 객체여야 합니다`, fatal: true }); return null; }
  const o = v as Record<string, unknown>;
  if (!isStr(o.file)) { issues.push({ where: `${where}.file`, message: `${where}.file: 모델 파일 경로(문자열)가 필요합니다 — 이 슬롯은 건너뜁니다`, fatal: true }); return null; }
  const forwardAxis = AXES.includes(o.forwardAxis as Axis) ? (o.forwardAxis as Axis) : '+z';
  if (o.forwardAxis != null && !AXES.includes(o.forwardAxis as Axis)) issues.push({ where: `${where}.forwardAxis`, message: `${where}.forwardAxis: ${AXES.join('/')} 중 하나여야 합니다(기본 +z)`, fatal: false });
  const bones: Partial<Record<CharBone, string>> = {};
  if (o.bones && typeof o.bones === 'object') for (const [k, val] of Object.entries(o.bones as Record<string, unknown>)) {
    if (!CHAR_BONES.includes(k as CharBone)) { issues.push({ where: `${where}.bones.${k}`, message: `${where}.bones.${k}: 알 수 없는 본 슬롯입니다(허용: ${CHAR_BONES.join(', ')})`, fatal: false }); continue; }
    if (isStr(val)) bones[k as CharBone] = val; else issues.push({ where: `${where}.bones.${k}`, message: `${where}.bones.${k}: 모델의 본 이름(문자열)이어야 합니다`, fatal: false });
  }
  const humanoid: Partial<Record<HumanoidBone, string>> = {};
  if (o.humanoid && typeof o.humanoid === 'object') for (const [k, val] of Object.entries(o.humanoid as Record<string, unknown>)) {
    if (!HUMANOID_BONES.includes(k as HumanoidBone)) { issues.push({ where: `${where}.humanoid.${k}`, message: `${where}.humanoid.${k}: 알 수 없는 휴머노이드 본입니다(허용: ${HUMANOID_BONES.join(', ')})`, fatal: false }); continue; }
    if (isStr(val)) humanoid[k as HumanoidBone] = val; else issues.push({ where: `${where}.humanoid.${k}`, message: `${where}.humanoid.${k}: 모델의 본 이름(문자열)이어야 합니다`, fatal: false });
  }
  return { file: o.file, ...mats(o.materials), ...fix(o.fixups), scale: isNum(o.scale) ? o.scale : 1, forwardAxis, originY: isNum(o.originY) ? o.originY : 0, bones, ...(Object.keys(humanoid).length ? { humanoid } : {}), clips: clips(o.clips, CHAR_CLIPS, where, issues), tris: isNum(o.tris) ? o.tris : undefined };
}

function firstPerson(v: unknown, key: string, issues: PackIssue[]): FirstPersonSlot | null {
  const where = `firstPerson.${key}`;
  if (!v || typeof v !== 'object') { issues.push({ where, message: `${where}: 슬롯은 객체여야 합니다`, fatal: true }); return null; }
  const o = v as Record<string, unknown>;
  if (!isStr(o.file)) { issues.push({ where: `${where}.file`, message: `${where}.file: 1인칭 팔 모델 경로가 필요합니다 — 이 슬롯은 건너뜁니다`, fatal: true }); return null; }
  return { file: o.file, ...mats(o.materials), ...fix(o.fixups), camOffset: isVec3(o.camOffset) ? o.camOffset : [0, 0, 0], fov: isNum(o.fov) ? o.fov : 70, weaponBone: isStr(o.weaponBone) ? o.weaponBone : undefined, ...(cleanHeld(o.held) ? { held: cleanHeld(o.held) } : {}), clips: clips(o.clips, FP_CLIPS, where, issues) };
}

function weapon(v: unknown, key: string, issues: PackIssue[]): WeaponSlot | null {
  const where = `weapons.${key}`;
  if (!v || typeof v !== 'object') { issues.push({ where, message: `${where}: 슬롯은 객체여야 합니다`, fatal: true }); return null; }
  const o = v as Record<string, unknown>;
  if (!isStr(o.file)) { issues.push({ where: `${where}.file`, message: `${where}.file: 무기 모델 경로가 필요합니다 — 이 슬롯은 건너뜁니다`, fatal: true }); return null; }
  return { file: o.file, ...mats(o.materials), ...fix(o.fixups), tpSocket: offset(o.tpSocket, `${where}.tpSocket`, issues), fpSocket: offset(o.fpSocket, `${where}.fpSocket`, issues), muzzle: offset(o.muzzle, `${where}.muzzle`, issues), clips: clips(o.clips, WEAPON_CLIPS, where, issues), ...(cleanTiming(o.timing) ? { timing: cleanTiming(o.timing) } : {}), tris: isNum(o.tris) ? o.tris : undefined };
}

function prop(v: unknown, key: string, issues: PackIssue[]): PropSlot | null {
  const where = `props.${key}`;
  if (!v || typeof v !== 'object') { issues.push({ where, message: `${where}: 슬롯은 객체여야 합니다`, fatal: true }); return null; }
  const o = v as Record<string, unknown>;
  if (!isStr(o.file)) { issues.push({ where: `${where}.file`, message: `${where}.file: 모델 경로가 필요합니다 — 이 슬롯은 건너뜁니다`, fatal: true }); return null; }
  return { file: o.file, ...mats(o.materials), ...fix(o.fixups), scale: isNum(o.scale) ? o.scale : 1, originY: isNum(o.originY) ? o.originY : 0 };
}

/** The weapon-slot key rule, shared by `weapons` and the animation library (weapon id or class). */
const weaponKeyErr = (k: string): string | null =>
  (WEAPON_CLASSES as readonly string[]).includes(k) || /^[a-z0-9_-]+$/i.test(k) ? null : `무기 키는 무기 id 또는 클래스(${WEAPON_CLASSES.join(', ')})여야 합니다`;

/** Validate the optional top-level `animations` library ({ fp, weapon }: weapon-key → file path). */
function animationLibrary(v: unknown, issues: PackIssue[]): AnimationLibrary {
  const empty: AnimationLibrary = { fp: {}, weapon: {} };
  if (v == null) return empty;
  if (typeof v !== 'object' || Array.isArray(v)) { issues.push({ where: 'animations', message: 'animations: { fp, weapon } 객체여야 합니다', fatal: false }); return empty; }
  const o = v as Record<string, unknown>;
  const sub = (sv: unknown, name: 'fp' | 'weapon'): Record<string, string> => {
    const out: Record<string, string> = {};
    if (sv == null) return out;
    if (typeof sv !== 'object' || Array.isArray(sv)) { issues.push({ where: `animations.${name}`, message: `animations.${name}: 객체여야 합니다`, fatal: false }); return out; }
    for (const [k, val] of Object.entries(sv as Record<string, unknown>)) {
      const keyErr = weaponKeyErr(k);
      if (keyErr) { issues.push({ where: `animations.${name}.${k}`, message: `animations.${name}.${k}: ${keyErr}`, fatal: false }); continue; }
      if (isStr(val)) out[k] = val; else issues.push({ where: `animations.${name}.${k}`, message: `animations.${name}.${k}: 애니메이션 파일 경로(문자열)여야 합니다`, fatal: false });
    }
    return out;
  };
  return { fp: sub(o.fp, 'fp'), weapon: sub(o.weapon, 'weapon') };
}

function section<T>(v: unknown, name: string, keyOk: (k: string) => string | null, make: (val: unknown, key: string, issues: PackIssue[]) => T | null, issues: PackIssue[]): Record<string, T> {
  const out: Record<string, T> = {};
  if (v == null) return out;
  if (typeof v !== 'object') { issues.push({ where: name, message: `${name}: 이 슬롯 묶음은 객체여야 합니다`, fatal: false }); return out; }
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    const keyErr = keyOk(k);
    if (keyErr) { issues.push({ where: `${name}.${k}`, message: keyErr, fatal: false }); continue; }
    const e = make(val, k, issues);
    if (e) out[k] = e;
  }
  return out;
}

/** Validate a parsed pack.json into a ModelPack + a list of Korean issues. Never throws. */
export function validatePack(v: unknown): PackResult {
  const issues: PackIssue[] = [];
  const o = (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  // Absent (null/undefined) is the normal "no pack installed" case — not an error. Only flag content
  // that is present but not a JSON object (e.g. an array or a primitive).
  if (v != null && (typeof v !== 'object' || Array.isArray(v))) issues.push({ where: 'pack', message: 'pack.json: JSON 객체가 아닙니다', fatal: true });
  const anyKey = (): string | null => null;
  const propKey = (k: string): string | null => parsePropKey(k) ? null : `props.${k}: 알 수 없는 프롭 슬롯입니다(허용: ${PROP_SLOT_KEYS.join(', ')} — 요원별은 "요원id:종류", 예: jett:smoke)`;
  const pack: ModelPack = {
    name: isStr(o.name) ? o.name : '(이름 없는 팩)',
    author: isStr(o.author) ? o.author : undefined,
    version: isNum(o.version) ? o.version : PACK_VERSION,
    local: true,
    characters: section(o.characters, 'characters', anyKey, character, issues),
    firstPerson: section(o.firstPerson, 'firstPerson', anyKey, firstPerson, issues),
    weapons: section(o.weapons, 'weapons', (k) => (weaponKeyErr(k) ? `weapons.${k}: ${weaponKeyErr(k)}` : null), weapon, issues),
    props: section(o.props, 'props', propKey, prop, issues),
    animations: animationLibrary(o.animations, issues),
  };
  if (isNum(o.version) && o.version !== PACK_VERSION) issues.push({ where: 'version', message: `version: 이 앱은 pack 버전 ${PACK_VERSION}을 지원합니다(파일은 ${o.version}). 호환되지 않는 필드는 무시됩니다`, fatal: false });
  return { pack, issues };
}

/** True when a pack actually fills at least one slot (else the app stays fully procedural). */
export function packHasContent(p: ModelPack): boolean {
  return !!(Object.keys(p.characters).length || Object.keys(p.firstPerson).length || Object.keys(p.weapons).length || Object.keys(p.props).length);
}

/** True when a humanoid map carries enough bones to drive a believable procedural pose: at least the
 *  hips plus one leg joint and one arm joint. Below this the retarget is skipped (clips / bind pose). */
export function humanoidIsDrivable(h: Readonly<Partial<Record<HumanoidBone, string>>> | undefined): boolean {
  if (!h) return false;
  const has = (k: HumanoidBone) => isStr(h[k]);
  const legs = (has('thighL') && has('calfL')) || (has('thighR') && has('calfR'));
  const arms = (has('upperArmL') && has('foreArmL')) || (has('upperArmR') && has('foreArmR'));
  return has('hips') && (legs || arms);
}

/** Look a per-agent slot up by agent id, tolerant of punctuation: the match's comp slug ("kayo") and the
 *  game-data id the import wizard writes ("kay-o") name the same agent. Exact key first. */
function agentKeyIn(map: Readonly<Record<string, unknown>>, agentId: string | undefined, suffix = ''): string | null {
  if (!agentId) return null;
  if (map[agentId + suffix]) return agentId + suffix;
  const flat = (x: string) => x.toLowerCase().replace(/[^a-z0-9:]/g, '');
  const want = flat(agentId + suffix);
  for (const k of Object.keys(map)) if (flat(k) === want) return k;
  return null;
}
/** The gun id ("vandal", "ghost", …) a buy's weapon name denotes, or undefined for an unknown name —
 *  so a pack can show the exact gun (and its own motion files) instead of one stand-in per class. */
export function weaponIdOf(name: string | null | undefined): string | undefined {
  const n = (name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!n) return undefined;
  if (WEAPON_ID_CLASS[n]) return n;
  return Object.keys(WEAPON_ID_CLASS).find((k) => n.includes(k));
}

/** Resolve the character slot for an agent id, else its role, else null (→ procedural operator). */
export function characterFor(p: ModelPack, agentId: string | undefined, role: string): CharacterSlot | null {
  const k = agentKeyIn(p.characters, agentId);
  if (k) return p.characters[k]!;
  return p.characters[role] ?? null;
}
/** Resolve the weapon slot for a weapon id, else its class, else null (→ procedural weapon). */
export function weaponFor(p: ModelPack, weaponId: string | undefined, cls: WeaponClass): WeaponSlot | null {
  if (weaponId && p.weapons[weaponId]) return p.weapons[weaponId]!;
  if (p.weapons[cls]) return p.weapons[cls]!;
  // a slot keyed by a gun name ("vandal", from a skin import) stands in for its whole class
  for (const k of Object.keys(p.weapons).sort()) if (WEAPON_ID_CLASS[k] === cls) return p.weapons[k]!;
  return null;
}
/** Resolve the prop/ability slot for an ability kind, per-agent first ("jett:smoke") then the bare
 *  kind ("smoke"), else null (→ procedural ability prop). Spike ignores the agent. */
export function propFor(p: ModelPack, kind: PropKind, agentId?: string): PropSlot | null {
  const k = agentKeyIn(p.props, agentId, `:${kind}`);
  if (k) return p.props[k]!;
  return p.props[kind] ?? null;
}
/** Resolve the first-person arms slot for a followed player's agent: the agent's own slot first,
 *  then 'default', then the first entry (legacy single-slot packs), else null (→ procedural arms). */
export function firstPersonFor(p: ModelPack, agentId?: string): FirstPersonSlot | null {
  const k = agentKeyIn(p.firstPerson, agentId);
  if (k) return p.firstPerson[k]!;
  return p.firstPerson['default'] ?? Object.values(p.firstPerson)[0] ?? null;
}

/** Resolve an animation file in `map` for a weapon id then its class, then any id of that class
 *  (shared by fp-arms and weapon animation libraries). Returns the file path, or null. */
function animFileFor(map: Readonly<Record<string, string>>, weaponId: string | undefined, cls: WeaponClass): string | null {
  if (weaponId && map[weaponId]) return map[weaponId]!;
  if (map[cls]) return map[cls]!;
  for (const k of Object.keys(map).sort()) if (WEAPON_ID_CLASS[k] === cls) return map[k]!;
  return null;
}
/** First-person-arms animation file (FP_<Gun>.glb) for a carried weapon id/class, or null. */
export function fpAnimFor(p: ModelPack, weaponId: string | undefined, cls: WeaponClass): string | null {
  return animFileFor(p.animations.fp, weaponId, cls);
}
/** Weapon animation file (GN_<Gun>.glb) for a weapon id/class, or null. */
export function weaponAnimFor(p: ModelPack, weaponId: string | undefined, cls: WeaponClass): string | null {
  return animFileFor(p.animations.weapon, weaponId, cls);
}
