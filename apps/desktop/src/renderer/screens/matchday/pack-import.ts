// Import-wizard heuristics (PURE: no three.js, no fs/DOM). Given a parsed glTF/GLB, guess what kind of
// model it is (full-body 3rd-person character / first-person arms / weapon / ability prop), auto-map
// its bones and animation clips to our generic slots by common rig naming conventions (Mixamo, Unreal
// mannequin, Rigify, plain R_Hand / Hand_R …), and estimate scale / forward axis / muzzle from the
// bounding box. Everything is a best guess with a confidence and Korean reasons — the wizard shows it
// and lets the user override before anything is written. buildSlot() emits a pack.json slot that
// validatePack (model-packs.ts) accepts. This module NEVER throws on bad input (returns empty/guesses).
//
// Kept free of three.js so it is unit-testable against synthetic glTF JSON with Mixamo/UE/Rigify names.

import {
  CHAR_BONES, CHAR_CLIPS, FP_CLIPS, WEAPON_CLIPS, PROP_SLOT_KEYS,
  type Axis, type CharBone, type CharClip, type FpClip, type WeaponClip, type PropKind,
} from './model-packs.ts';

// ── glTF JSON summary ─────────────────────────────────────────────────────────────────────────

export interface Box3 { readonly min: [number, number, number]; readonly max: [number, number, number] }
export interface GltfSummary {
  /** Node names (all nodes). */
  readonly nodeNames: readonly string[];
  /** Skin joint (bone) names — the actual skeleton. Empty when the model has no skin. */
  readonly boneNames: readonly string[];
  /** Mesh names. */
  readonly meshNames: readonly string[];
  /** Animation clip names (glTF action names). */
  readonly clipNames: readonly string[];
  /** Triangle count (summed over primitives; indexed or not). */
  readonly tris: number;
  /** Texture image count (sizes need decoding, so only the count is known here). */
  readonly textureCount: number;
  /** Union of POSITION accessor min/max (model/local space — approximate but enough for aspect/height). */
  readonly box: Box3 | null;
}

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"

/** Unwrap a .glb binary container to its JSON chunk, or parse a .gltf JSON buffer. Returns null on junk. */
export function gltfJsonFromBuffer(buf: ArrayBuffer): unknown {
  try {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(buf);
    if (buf.byteLength >= 12 && dv.getUint32(0, true) === GLB_MAGIC) {
      // glb: 12-byte header, then chunks [u32 length][u32 type][bytes]
      let off = 12;
      while (off + 8 <= buf.byteLength) {
        const len = dv.getUint32(off, true);
        const type = dv.getUint32(off + 4, true);
        const start = off + 8;
        if (type === CHUNK_JSON) return JSON.parse(new TextDecoder().decode(u8.subarray(start, start + len)));
        off = start + len + (len % 4 === 0 ? 0 : 4 - (len % 4));
      }
      return null;
    }
    return JSON.parse(new TextDecoder().decode(u8));
  } catch { return null; }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Build a defensive summary from parsed glTF JSON. Never throws; missing parts become empty/zero. */
export function summarizeGltf(json: unknown): GltfSummary {
  const g = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const nodes = arr(g.nodes) as Array<Record<string, unknown>>;
  const meshes = arr(g.meshes) as Array<Record<string, unknown>>;
  const skins = arr(g.skins) as Array<Record<string, unknown>>;
  const anims = arr(g.animations) as Array<Record<string, unknown>>;
  const accessors = arr(g.accessors) as Array<Record<string, unknown>>;
  const images = arr(g.images);

  const nodeNames = nodes.map((n) => str(n.name)).filter(Boolean);
  const meshNames = meshes.map((m) => str(m.name)).filter(Boolean);
  const clipNames = anims.map((a) => str(a.name)).filter(Boolean);

  const boneSet = new Set<number>();
  for (const s of skins) for (const j of arr(s.joints)) if (typeof j === 'number') boneSet.add(j);
  const boneNames = [...boneSet].map((i) => str(nodes[i]?.name)).filter(Boolean);

  let tris = 0;
  let min: [number, number, number] | null = null;
  let max: [number, number, number] | null = null;
  const acc3 = (key: 'min' | 'max', v: unknown): [number, number, number] | null => {
    const a = arr(v);
    return a.length >= 3 && a.every((x) => typeof x === 'number' && Number.isFinite(x)) ? [a[0] as number, a[1] as number, a[2] as number] : null;
  };
  for (const m of meshes) for (const p of arr(m.primitives) as Array<Record<string, unknown>>) {
    const attrs = (p.attributes && typeof p.attributes === 'object' ? p.attributes : {}) as Record<string, unknown>;
    const posIdx = attrs.POSITION;
    const idxIdx = p.indices;
    if (typeof idxIdx === 'number' && accessors[idxIdx]) tris += Math.floor((Number(accessors[idxIdx].count) || 0) / 3);
    else if (typeof posIdx === 'number' && accessors[posIdx]) tris += Math.floor((Number(accessors[posIdx].count) || 0) / 3);
    if (typeof posIdx === 'number' && accessors[posIdx]) {
      const lo = acc3('min', accessors[posIdx].min);
      const hi = acc3('max', accessors[posIdx].max);
      if (lo && hi) {
        min = min ? [Math.min(min[0], lo[0]), Math.min(min[1], lo[1]), Math.min(min[2], lo[2])] : lo;
        max = max ? [Math.max(max[0], hi[0]), Math.max(max[1], hi[1]), Math.max(max[2], hi[2])] : hi;
      }
    }
  }
  return {
    nodeNames, boneNames, meshNames, clipNames, tris,
    textureCount: images.length,
    box: min && max ? { min, max } : null,
  };
}

// ── name normalisation ──────────────────────────────────────────────────────────────────────────

const RIG_PREFIXES = ['mixamorig:', 'mixamorig', 'def-', 'def_', 'def.', 'ctrl-', 'ctrl_', 'mch-', 'mch_', 'org-', 'org_', 'arp_', 'root_', 'rig_', 'bip01', 'bip_', 'bip-', 'b_', 'bone_'];

/** Lowercase, strip a known rig prefix, drop separators — so "mixamorig:RightHand", "hand_r",
 *  "DEF-hand.R" and "R_Hand" collapse toward comparable tokens. */
export function normalizeBoneName(name: string): string {
  let s = name.toLowerCase().trim();
  for (const p of RIG_PREFIXES) if (s.startsWith(p)) { s = s.slice(p.length); break; }
  return s.replace(/[\s\-_.:]/g, '');
}

export type Side = 'R' | 'L' | null;
/** Which body side a bone name denotes, from words (Right/Left), suffixes (.R/_r/Hand_R) or R_/L_
 *  prefixes. Word match wins; otherwise a trailing/leading isolated r/l. */
export function sideOf(name: string): Side {
  const s = name.toLowerCase();
  if (/right/.test(s)) return 'R';
  if (/left/.test(s)) return 'L';
  // isolated r/l at a separator boundary or the very end: hand_r, hand.r, r_hand, handR→handr
  if (/(^|[\s\-_.:])r($|[\s\-_.:])/.test(s) || /[a-z]r$/.test(s) && /[\s\-_.:]r$/.test(s)) return 'R';
  if (/(^|[\s\-_.:])l($|[\s\-_.:])/.test(s) || /[a-z]l$/.test(s) && /[\s\-_.:]l$/.test(s)) return 'L';
  // camelCase / glued suffix: "RightHand" handled above; "hand_r"/"hand.r" handled; plain "handr"/"handl"
  if (/hand r$|handr$|wrist r$|wristr$/.test(s)) return 'R';
  if (/hand l$|handl$|wrist l$|wristl$/.test(s)) return 'L';
  return null;
}

// ── bone auto-mapping ─────────────────────────────────────────────────────────────────────────

/** Keyword bases per target bone; sided targets additionally require matching Side. */
const BONE_KEYS: Record<CharBone, { keys: readonly string[]; side?: Side; avoid?: readonly string[] }> = {
  hips: { keys: ['hips', 'hip', 'pelvis'] },
  spine: { keys: ['spine', 'chest', 'torso', 'spine1', 'spine2'], avoid: ['upperchest'] },
  head: { keys: ['head'], avoid: ['headtop', 'end', 'headend'] },
  handR: { keys: ['hand', 'wrist'], side: 'R', avoid: ['thumb', 'index', 'middle', 'ring', 'pinky', 'finger', 'fore', 'lower', 'upper', 'shoulder', 'clavicle', 'palm'] },
  handL: { keys: ['hand', 'wrist'], side: 'L', avoid: ['thumb', 'index', 'middle', 'ring', 'pinky', 'finger', 'fore', 'lower', 'upper', 'shoulder', 'clavicle', 'palm'] },
  weaponSocket: { keys: ['weapon', 'ikhandgun', 'handgun', 'gun', 'weaponsocket', 'prop', 'item', 'attach', 'muzzle', 'socket'] },
};

export interface BoneGuess { readonly name: string | null; readonly confidence: number }

/** Score the best bone for a target slot across the model's bone (or node) names. */
export function matchBone(target: CharBone, names: readonly string[]): BoneGuess {
  const spec = BONE_KEYS[target];
  let best = -1, bestName: string | null = null, second = -1;
  for (const raw of names) {
    const norm = normalizeBoneName(raw);
    if (spec.avoid?.some((a) => norm.includes(a))) continue;
    if (spec.side && sideOf(raw) !== spec.side) continue;
    let score = 0;
    for (let i = 0; i < spec.keys.length; i++) {
      const k = spec.keys[i]!;
      if (norm === k) { score = Math.max(score, 1); }
      else if (norm.endsWith(k) || norm.startsWith(k)) { score = Math.max(score, 0.85); }
      else if (norm.includes(k)) { score = Math.max(score, 0.65); }
    }
    // weapon socket: an explicit "weapon"/"socket" bone is a strong hit; a mere right hand is a weak one
    if (target === 'weaponSocket' && score === 0 && sideOf(raw) === 'R' && /hand/.test(norm)) score = 0.4;
    if (score > best) { second = best; best = score; bestName = raw; }
    else if (score > second) second = score;
  }
  if (best <= 0) return { name: null, confidence: 0 };
  // confidence blends the raw score with the margin over the runner-up
  const margin = second > 0 ? Math.min(0.25, (best - second)) : 0.2;
  return { name: bestName, confidence: Math.min(1, best * 0.8 + margin) };
}

/** Auto-map every character bone slot. Unmatched slots are omitted (the loader falls back). */
export function autoBones(names: readonly string[]): { bones: Partial<Record<CharBone, string>>; conf: Partial<Record<CharBone, number>> } {
  const bones: Partial<Record<CharBone, string>> = {};
  const conf: Partial<Record<CharBone, number>> = {};
  for (const b of CHAR_BONES) {
    const g = matchBone(b, names);
    if (g.name) { bones[b] = g.name; conf[b] = g.confidence; }
  }
  // the weapon socket often isn't a real bone — if we only found the right hand, keep it as the mount
  if (!bones.weaponSocket && bones.handR) { bones.weaponSocket = bones.handR; conf.weaponSocket = Math.min(0.5, conf.handR ?? 0.4); }
  return { bones, conf };
}

/** Find a single weapon-mount bone for first-person arms (right hand or an explicit weapon bone). */
export function autoWeaponBone(names: readonly string[]): BoneGuess {
  const sock = matchBone('weaponSocket', names);
  if (sock.name && sock.confidence >= 0.5) return sock;
  const hand = matchBone('handR', names);
  if (hand.name) return hand;
  if (sock.name) return sock;
  // last resort: any bone that looks like a hand/wrist/weapon mount, even without a side token
  for (const raw of names) {
    const n = normalizeBoneName(raw);
    if (/(hand|wrist|weapon|gun|socket)/.test(n)) return { name: raw, confidence: 0.4 };
  }
  return { name: null, confidence: 0 };
}

// ── clip synonym mapping ──────────────────────────────────────────────────────────────────────

const CHAR_CLIP_SYNS: Record<CharClip, readonly string[]> = {
  idle: ['idle', 'stand', 'standing', 'breathing', 'base', 'tpose'],
  walk: ['walk', 'walkfwd', 'walkforward', 'step', 'strafe'],
  run: ['run', 'sprint', 'jog', 'runfwd', 'runforward'],
  crouch: ['crouch', 'duck', 'crouchidle', 'crouchwalk', 'sneak', 'kneel'],
  aim: ['aim', 'ads', 'zoom', 'sight', 'scope'],
  shoot: ['shoot', 'fire', 'shot', 'attack', 'firing', 'recoil', 'shooting'],
  reload: ['reload', 'reloading', 'reloadmag'],
  plant: ['plant', 'planting', 'deploy', 'spikeplant'],
  defuse: ['defuse', 'disarm', 'defusing', 'spikedefuse'],
  throw: ['throw', 'grenade', 'toss', 'lob', 'cast'],
  death: ['death', 'die', 'dead', 'dying', 'killed', 'hitdeath'],
};
const FP_CLIP_SYNS: Record<FpClip, readonly string[]> = {
  equip: ['equip', 'draw', 'ready', 'pullout', 'holster', 'deploy', 'raise'],
  idle: ['idle', 'stand', 'breathing', 'base'],
  fire: ['fire', 'shoot', 'shot', 'attack', 'firing', 'recoil'],
  reload: ['reload', 'reloading'],
  inspect: ['inspect', 'examine', 'check', 'look'],
  ability: ['ability', 'skill', 'cast', 'special', 'signature', 'use'],
};
const WEAPON_CLIP_SYNS: Record<WeaponClip, readonly string[]> = {
  fire: ['fire', 'shoot', 'shot', 'attack', 'firing', 'recoil'],
  reload: ['reload', 'reloading'],
  equip: ['equip', 'draw', 'ready', 'deploy'],
  inspect: ['inspect', 'examine', 'check'],
};

const normClip = (s: string): string => s.toLowerCase().replace(/[\s\-_.]/g, '');

export interface ClipGuess { readonly name: string | null; readonly confidence: number }
/** Best clip name for a target from a synonym list, scored by exact / prefix / contains. */
export function matchClipFrom(syns: readonly string[], names: readonly string[]): ClipGuess {
  let best = 0, bestName: string | null = null;
  for (const raw of names) {
    const n = normClip(raw);
    let score = 0;
    for (const syn of syns) {
      if (n === syn) score = Math.max(score, 1);
      else if (n.startsWith(syn) || n.endsWith(syn)) score = Math.max(score, 0.8);
      else if (n.includes(syn)) score = Math.max(score, 0.6);
    }
    if (score > best) { best = score; bestName = raw; }
  }
  return { name: best > 0 ? bestName : null, confidence: best };
}

function autoClips<T extends string>(syns: Record<T, readonly string[]>, names: readonly string[]): { clips: Partial<Record<T, string>>; conf: Partial<Record<T, number>> } {
  const clips: Partial<Record<T, string>> = {};
  const conf: Partial<Record<T, number>> = {};
  const used = new Set<string>();
  // map most-specific first so e.g. "reload" isn't eaten by a loose "fire" rule (independent here, but
  // we still avoid giving the same clip to two targets)
  for (const target of Object.keys(syns) as T[]) {
    const g = matchClipFrom(syns[target], names.filter((n) => !used.has(n)));
    if (g.name) { clips[target] = g.name; conf[target] = g.confidence; used.add(g.name); }
  }
  return { clips, conf };
}
export const autoCharClips = (names: readonly string[]) => autoClips(CHAR_CLIP_SYNS, names);
export const autoFpClips = (names: readonly string[]) => autoClips(FP_CLIP_SYNS, names);
export const autoWeaponClips = (names: readonly string[]) => autoClips(WEAPON_CLIP_SYNS, names);

// ── kind detection ───────────────────────────────────────────────────────────────────────────

export type ImportKind = 'character' | 'firstPerson' | 'weapon' | 'prop';
export interface KindGuess { readonly kind: ImportKind; readonly confidence: number; readonly reasons: string[] }

const LEG_WORDS = ['leg', 'thigh', 'calf', 'shin', 'foot', 'feet', 'toe', 'knee', 'upleg', 'lowerleg', 'ankle'];
const ARM_WORDS = ['hand', 'arm', 'wrist', 'forearm', 'elbow', 'shoulder', 'clavicle', 'finger'];
const WEAPON_WORDS = ['gun', 'rifle', 'vandal', 'phantom', 'weapon', 'barrel', 'magazine', 'mag', 'trigger', 'scope', 'pistol', 'knife', 'blade', 'sniper'];
const PROP_WORDS = ['smoke', 'wall', 'orb', 'spike', 'flash', 'skill', 'ability', 'dome', 'cage', 'molly', 'turret', 'trap', 'drone', 'grenade'];

const dims = (b: Box3): [number, number, number] => [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];

/** Guess the model kind from bones, meshes, animations and bounding-box shape. */
export function guessKind(s: GltfSummary): KindGuess {
  const reasons: string[] = [];
  const bones = s.boneNames.map((n) => n.toLowerCase());
  const meshes = s.meshNames.map((n) => n.toLowerCase()).join(' ');
  const clips = s.clipNames.map((n) => n.toLowerCase()).join(' ');
  const text = `${meshes} ${s.nodeNames.join(' ').toLowerCase()}`;
  const hasLegs = bones.some((b) => LEG_WORDS.some((w) => b.includes(w))) || LEG_WORDS.some((w) => text.includes(w));
  const hasArms = bones.some((b) => ARM_WORDS.some((w) => b.includes(w))) || ARM_WORDS.some((w) => text.includes(w));
  const boneCount = s.boneNames.length;
  const d = s.box ? dims(s.box) : null;
  const sorted = d ? [...d].sort((a, b) => b - a) : null;
  const elongated = !!(sorted && sorted[0] > sorted[1] * 2.2); // one axis dominates → weapon-ish
  const tall = !!(d && d[1] >= Math.max(d[0], d[2]) * 1.3);    // vertical → a standing figure
  const weaponName = WEAPON_WORDS.some((w) => text.includes(w));
  const propName = PROP_WORDS.some((w) => text.includes(w));

  // weapon: no/low skeleton, elongated or explicitly named, not leggy
  if (!hasLegs && (weaponName || (boneCount <= 3 && elongated && !hasArms))) {
    reasons.push(boneCount <= 3 ? `본이 거의 없음(${boneCount})` : `본 ${boneCount}개`);
    if (weaponName) reasons.push('메시/노드 이름이 무기 계열');
    if (elongated) reasons.push('한 축이 길쭉함(총기형)');
    return { kind: 'weapon', confidence: weaponName ? 0.85 : 0.6, reasons };
  }
  // full-body character: real skeleton with legs
  if (hasLegs && boneCount >= 8) {
    reasons.push(`다리 본 있음 · 본 ${boneCount}개` + (tall ? ' · 세로로 긴 바운딩박스' : ''));
    return { kind: 'character', confidence: Math.min(0.95, 0.6 + boneCount / 60 + (tall ? 0.1 : 0)), reasons };
  }
  // first-person arms: arm/hand bones but no legs
  if (hasArms && !hasLegs) {
    reasons.push(`팔/손 본은 있으나 다리 본 없음 · 본 ${boneCount}개`);
    if (/inspect|equip|ads/.test(clips)) reasons.push('클립 이름이 1인칭 계열(inspect/equip)');
    return { kind: 'firstPerson', confidence: 0.75, reasons };
  }
  // prop / ability: named, or a small bone-less blob
  if (propName || boneCount <= 2) {
    reasons.push(propName ? '메시/노드 이름이 스킬/프롭 계열' : `본이 거의 없는 소품(${boneCount})`);
    return { kind: 'prop', confidence: propName ? 0.7 : 0.45, reasons };
  }
  reasons.push('뚜렷한 단서가 없어 소품으로 추정');
  return { kind: 'prop', confidence: 0.3, reasons };
}

// ── geometry estimates ──────────────────────────────────────────────────────────────────────

/** Human-height scale so a character stands ~targetM tall (default 1.8 m). 1 when no box / already right. */
export function estimateScale(box: Box3 | null, targetM = 1.8): number {
  if (!box) return 1;
  const h = box.max[1] - box.min[1];
  if (!(h > 1e-4)) return 1;
  const s = targetM / h;
  // snap near-1 to exactly 1, and round to 3 dp
  return Math.abs(s - 1) < 0.05 ? 1 : Math.round(s * 1000) / 1000;
}

/** Guess the forward axis: a person is shallower front-to-back than shoulder-width, so the facing axis
 *  is the SHALLOWER horizontal axis. Sign is unknown → default +. Falls back to +z (our fixtures). */
export function estimateForwardAxis(box: Box3 | null): Axis {
  if (!box) return '+z';
  const dx = box.max[0] - box.min[0], dz = box.max[2] - box.min[2];
  return dz <= dx ? '+z' : '+x';
}

/** The loader drops feet to y=0 from the bbox, so originY is 0 unless the model sits oddly. */
export function estimateOriginY(): number { return 0; }

/** Muzzle at the far end of the longest axis (flash/tracer origin). */
export function estimateMuzzle(box: Box3 | null): [number, number, number] {
  if (!box) return [0, 0, 0];
  const d = dims(box);
  let axis = 0; for (let i = 1; i < 3; i++) if (d[i] > d[axis]) axis = i;
  const far = Math.abs(box.max[axis]) >= Math.abs(box.min[axis]) ? box.max[axis] : box.min[axis];
  const out: [number, number, number] = [0, 0, 0];
  out[axis] = Math.round(far * 1000) / 1000;
  return out;
}

// ── a full proposal the wizard renders & edits ────────────────────────────────────────────────

export interface FieldConf { readonly value: string; readonly confidence: number }
export interface ImportProposal {
  readonly kind: ImportKind;
  readonly kindGuess: KindGuess;
  readonly summary: GltfSummary;
  /** Suggested default slot key (agent/role/class/ability kind). */
  readonly suggestedKey: string;
  readonly scale: number;
  readonly forwardAxis: Axis;
  readonly originY: number;
  readonly bones: Partial<Record<CharBone, string>>;
  readonly boneConf: Partial<Record<CharBone, number>>;
  readonly weaponBone?: string;
  readonly clips: Record<string, string>;
  readonly clipConf: Record<string, number>;
  readonly muzzle: [number, number, number];
  readonly warnings: string[];
}

/** Produce the auto-proposal for one file at a chosen (or guessed) kind. The wizard overrides freely. */
export function proposeImport(summary: GltfSummary, forcedKind?: ImportKind): ImportProposal {
  const kindGuess = guessKind(summary);
  const kind = forcedKind ?? kindGuess.kind;
  const warnings: string[] = [];
  const scale = kind === 'character' ? estimateScale(summary.box) : 1;
  const forwardAxis = kind === 'character' ? estimateForwardAxis(summary.box) : '+z';
  let bones: Partial<Record<CharBone, string>> = {}, boneConf: Partial<Record<CharBone, number>> = {};
  let weaponBone: string | undefined;
  let clips: Record<string, string> = {}, clipConf: Record<string, number> = {};

  if (kind === 'character') {
    const b = autoBones(summary.boneNames.length ? summary.boneNames : summary.nodeNames);
    bones = b.bones; boneConf = b.conf;
    const c = autoCharClips(summary.clipNames); clips = c.clips as Record<string, string>; clipConf = c.conf as Record<string, number>;
    for (const need of ['handR', 'head'] as CharBone[]) if (!bones[need]) warnings.push(`본 "${need}"를 자동으로 찾지 못했습니다 — 드롭다운에서 지정하세요`);
    for (const need of ['walk', 'aim', 'death'] as CharClip[]) if (!clips[need]) warnings.push(`클립 "${need}"가 없어 해당 상태는 절차적 포즈로 폴백됩니다`);
  } else if (kind === 'firstPerson') {
    const wb = autoWeaponBone(summary.boneNames.length ? summary.boneNames : summary.nodeNames);
    weaponBone = wb.name ?? undefined;
    const c = autoFpClips(summary.clipNames); clips = c.clips as Record<string, string>; clipConf = c.conf as Record<string, number>;
    if (!weaponBone) warnings.push('무기를 붙일 본을 찾지 못했습니다 — 루트에 부착됩니다(드롭다운에서 지정 가능)');
    if (!clips.fire && !clips.idle) warnings.push('fire/idle 클립이 없어 애니메이션 없이 정적으로 보입니다');
  } else if (kind === 'weapon') {
    const c = autoWeaponClips(summary.clipNames); clips = c.clips as Record<string, string>; clipConf = c.conf as Record<string, number>;
  }
  const muzzle = kind === 'weapon' ? estimateMuzzle(summary.box) : [0, 0, 0] as [number, number, number];

  if (summary.boneNames.length === 0 && kind === 'character') warnings.push('스킨(아마튜어)이 없어 보입니다 — 전신 캐릭터는 리그가 필요합니다');

  return {
    kind, kindGuess, summary,
    suggestedKey: defaultKeyFor(kind),
    scale, forwardAxis, originY: estimateOriginY(),
    bones, boneConf, weaponBone, clips, clipConf, muzzle, warnings,
  };
}

function defaultKeyFor(kind: ImportKind): string {
  switch (kind) {
    case 'character': return 'duelist';
    case 'firstPerson': return 'default';
    case 'weapon': return 'rifle';
    case 'prop': return 'smoke';
  }
}

// ── pack.json slot builders + merge ───────────────────────────────────────────────────────────

/** The editable state the wizard holds per import item, from which a slot is built. */
export interface ImportEntry {
  readonly kind: ImportKind;
  /** slot key: agent id / role (character), agent id / 'default' (fp), weapon id / class, ability key (prop). */
  readonly key: string;
  /** path the file was saved at, relative to the pack folder. */
  readonly file: string;
  readonly scale: number;
  readonly forwardAxis: Axis;
  readonly originY: number;
  readonly bones: Partial<Record<CharBone, string>>;
  readonly weaponBone?: string;
  readonly camOffset?: [number, number, number];
  readonly fov?: number;
  readonly clips: Record<string, string>;
  readonly muzzle?: [number, number, number];
}

type Section = 'characters' | 'firstPerson' | 'weapons' | 'props';
const SECTION_OF: Record<ImportKind, Section> = { character: 'characters', firstPerson: 'firstPerson', weapon: 'weapons', prop: 'props' };

const pick = <T extends string>(obj: Record<string, string>, allowed: readonly T[]): Partial<Record<T, string>> => {
  const out: Partial<Record<T, string>> = {};
  for (const k of allowed) if (obj[k]) out[k] = obj[k]!;
  return out;
};

/** Build the single pack.json slot object for one entry (validatePack-compatible). */
export function buildSlot(e: ImportEntry): Record<string, unknown> {
  if (e.kind === 'character') {
    return {
      file: e.file, scale: e.scale, forwardAxis: e.forwardAxis, originY: e.originY,
      bones: Object.fromEntries(Object.entries(e.bones).filter(([, v]) => v)),
      clips: pick(e.clips, CHAR_CLIPS),
    };
  }
  if (e.kind === 'firstPerson') {
    return {
      file: e.file, camOffset: e.camOffset ?? [0, -0.1, -0.3], fov: e.fov ?? 70,
      ...(e.weaponBone ? { weaponBone: e.weaponBone } : {}),
      clips: pick(e.clips, FP_CLIPS),
    };
  }
  if (e.kind === 'weapon') {
    return {
      file: e.file,
      ...(e.muzzle ? { muzzle: { pos: e.muzzle } } : {}),
      clips: pick(e.clips, WEAPON_CLIPS),
    };
  }
  return { file: e.file, scale: e.scale, originY: e.originY };
}

/** Merge entries into a base pack.json object (add or replace slots), ready for validatePack + write. */
export function buildPackJson(base: unknown, entries: readonly ImportEntry[], meta?: { name?: string; author?: string }): Record<string, unknown> {
  const out: Record<string, unknown> = base && typeof base === 'object' && !Array.isArray(base) ? JSON.parse(JSON.stringify(base)) : {};
  out.name = meta?.name ?? (typeof out.name === 'string' ? out.name : '내 모델 팩');
  if (meta?.author ?? out.author) out.author = meta?.author ?? out.author;
  out.version = 1;
  for (const section of ['characters', 'firstPerson', 'weapons', 'props'] as Section[]) {
    if (!out[section] || typeof out[section] !== 'object') out[section] = {};
  }
  for (const e of entries) {
    const section = SECTION_OF[e.kind];
    (out[section] as Record<string, unknown>)[e.key] = buildSlot(e);
  }
  return out;
}

export { PROP_SLOT_KEYS };
