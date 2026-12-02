// Import-wizard heuristics (PURE: no three.js, no fs/DOM). Given a parsed glTF/GLB, guess what kind of
// model it is (full-body 3rd-person character / first-person arms / weapon / ability prop), auto-map
// its bones and animation clips to our generic slots by common rig naming conventions (Mixamo, Unreal
// mannequin, Rigify, plain R_Hand / Hand_R …), and estimate scale / forward axis / muzzle from the
// bounding box. Everything is a best guess with a confidence and Korean reasons — the wizard shows it
// and lets the user override before anything is written. buildSlot() emits a pack.json slot that
// validatePack (model-packs.ts) accepts. This module NEVER throws on bad input (returns empty/guesses).
//
// Kept free of three.js so it is unit-testable against synthetic glTF JSON with Mixamo/UE/Rigify names.

import type { MaterialTable, SlotFixups, HeldTable, WeaponTiming } from './pack-materials.ts';
import {
  CHAR_BONES, CHAR_CLIPS, FP_CLIPS, WEAPON_CLIPS, PROP_SLOT_KEYS, HUMANOID_BONES,
  type Axis, type CharBone, type CharClip, type FpClip, type WeaponClip, type PropKind, type HumanoidBone,
} from './model-packs.ts';

// ── glTF JSON summary ─────────────────────────────────────────────────────────────────────────

export interface Box3 { readonly min: [number, number, number]; readonly max: [number, number, number] }
/** One skeleton joint with just enough structure for confidence checks: its nearest joint ancestor and
 *  its approximate rest height (summed local translations; Y-up). */
export interface JointInfo { readonly name: string; readonly parent: string | null; readonly y: number }
export interface GltfSummary {
  /** Node names (all nodes). */
  readonly nodeNames: readonly string[];
  /** Skin joint (bone) names — the actual skeleton. Empty when the model has no skin. */
  readonly boneNames: readonly string[];
  /** Skeleton structure (named joints only): parent chain + rest height, for chain/symmetry/height
   *  confidence refinement. Empty when the model has no skin. */
  readonly joints: readonly JointInfo[];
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

  // joint structure: child→parent map, local Y, world Y (sum up the chain), nearest named joint ancestor
  const parentOf = new Int32Array(nodes.length).fill(-1);
  for (let i = 0; i < nodes.length; i++) for (const c of arr(nodes[i]?.children)) if (typeof c === 'number' && c >= 0 && c < nodes.length) parentOf[c] = i;
  const localY = (i: number): number => {
    const t = nodes[i]?.translation;
    if (Array.isArray(t) && typeof t[1] === 'number') return t[1];
    const m = nodes[i]?.matrix;
    if (Array.isArray(m) && typeof m[13] === 'number') return m[13];
    return 0;
  };
  const worldY = (i: number): number => { let y = 0, n = i, guard = 0; while (n >= 0 && guard++ < 512) { y += localY(n); n = parentOf[n]!; } return y; };
  const nearestJointAncestor = (i: number): string | null => {
    let n = parentOf[i]!, guard = 0;
    while (n >= 0 && guard++ < 512) { if (boneSet.has(n) && str(nodes[n]?.name)) return str(nodes[n]!.name); n = parentOf[n]!; }
    return null;
  };
  const joints: JointInfo[] = [];
  for (const i of boneSet) { const name = str(nodes[i]?.name); if (name) joints.push({ name, parent: nearestJointAncestor(i), y: worldY(i) }); }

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
    nodeNames, boneNames, joints, meshNames, clipNames, tris,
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

interface BoneSpec { keys: readonly string[]; side?: Side; avoid?: readonly string[] }

/** Score the best bone for a keyword spec across candidate names (exact/prefix/suffix/contains + margin). */
function scoreBoneSpec(spec: BoneSpec, names: readonly string[], weaponSocket = false): BoneGuess {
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
    if (weaponSocket && score === 0 && sideOf(raw) === 'R' && /hand/.test(norm)) score = 0.4;
    if (score > best) { second = best; best = score; bestName = raw; }
    else if (score > second) second = score;
  }
  if (best <= 0) return { name: null, confidence: 0 };
  const margin = second > 0 ? Math.min(0.25, (best - second)) : 0.2;
  return { name: bestName, confidence: Math.min(1, best * 0.8 + margin) };
}

/** Score the best bone for a CHAR_BONE slot across the model's bone (or node) names. */
export function matchBone(target: CharBone, names: readonly string[]): BoneGuess {
  return scoreBoneSpec(BONE_KEYS[target], names, target === 'weaponSocket');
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

// ── full humanoid auto-mapping (for procedural motion retarget on clipless models) ────────────────

/** Keyword specs for every humanoid role across Mixamo (RightArm/RightForeArm/RightUpLeg/RightLeg),
 *  Unreal mannequin (upperarm_r/lowerarm_r/thigh_r/calf_r), Rigify (DEF-upper_arm.R/forearm.R/shin.R)
 *  and plain rigs. Avoid lists keep neighbours apart (upper vs fore arm, thigh vs calf, chest vs spine). */
const HUMANOID_KEYS: Record<HumanoidBone, BoneSpec> = {
  hips: { keys: ['hips', 'hip', 'pelvis'], avoid: ['upperleg', 'thigh'] },
  spine: { keys: ['spine', 'spine1', 'spine01', 'torso', 'abdomen'], avoid: ['spine2', 'spine3', 'spine02', 'spine03', 'upperchest', 'chest', 'head', 'neck'] },
  chest: { keys: ['chest', 'spine2', 'spine3', 'spine02', 'spine03', 'upperchest', 'ribcage'], avoid: ['neck', 'head', 'shoulder'] },
  neck: { keys: ['neck'], avoid: ['head', 'headtop'] },
  head: { keys: ['head'], avoid: ['headtop', 'end', 'headend', 'neck'] },
  shoulderL: { keys: ['shoulder', 'clavicle', 'collar'], side: 'L', avoid: ['arm', 'pad'] },
  shoulderR: { keys: ['shoulder', 'clavicle', 'collar'], side: 'R', avoid: ['arm', 'pad'] },
  upperArmL: { keys: ['upperarm', 'uparm', 'arm'], side: 'L', avoid: ['fore', 'lower', 'hand', 'finger', 'clavicle', 'shoulder', 'forearm'] },
  upperArmR: { keys: ['upperarm', 'uparm', 'arm'], side: 'R', avoid: ['fore', 'lower', 'hand', 'finger', 'clavicle', 'shoulder', 'forearm'] },
  // 'elbow' is the Riot/VALORANT rig's name for the forearm bone (Clavicle→Shoulder→Elbow→Hand); the
  // "_Ndl" helper and twist bones are excluded. No standard rig names a non-forearm bone "elbow".
  foreArmL: { keys: ['forearm', 'lowerarm', 'loarm', 'elbow'], side: 'L', avoid: ['hand', 'finger', 'upper', 'wrist', 'ndl', 'twist'] },
  foreArmR: { keys: ['forearm', 'lowerarm', 'loarm', 'elbow'], side: 'R', avoid: ['hand', 'finger', 'upper', 'wrist', 'ndl', 'twist'] },
  handL: { keys: ['hand', 'wrist'], side: 'L', avoid: ['thumb', 'index', 'middle', 'ring', 'pinky', 'finger', 'fore', 'lower', 'upper', 'shoulder', 'clavicle', 'palm'] },
  handR: { keys: ['hand', 'wrist'], side: 'R', avoid: ['thumb', 'index', 'middle', 'ring', 'pinky', 'finger', 'fore', 'lower', 'upper', 'shoulder', 'clavicle', 'palm'] },
  // 'hip' (sided) is the Riot/VALORANT rig's name for the thigh — the same joint-named convention as the
  // arm's Shoulder/Elbow. The central hips root is "Pelvis" (an exact 1.0 match), so a per-side "L_Hip"
  // never outscores it for the root; here it is sided, so it only claims the thigh.
  thighL: { keys: ['thigh', 'upleg', 'upperleg', 'hip'], side: 'L', avoid: ['lower', 'calf', 'shin', 'foot', 'toe', 'knee', 'ball', 'twist', 'pelvis'] },
  thighR: { keys: ['thigh', 'upleg', 'upperleg', 'hip'], side: 'R', avoid: ['lower', 'calf', 'shin', 'foot', 'toe', 'knee', 'ball', 'twist', 'pelvis'] },
  // 'knee' is the VALORANT name for the calf (the lower-leg bone pivoting at the knee).
  calfL: { keys: ['calf', 'shin', 'lowerleg', 'loleg', 'knee', 'leg'], side: 'L', avoid: ['up', 'upper', 'thigh', 'foot', 'toe', 'ball', 'twist'] },
  calfR: { keys: ['calf', 'shin', 'lowerleg', 'loleg', 'knee', 'leg'], side: 'R', avoid: ['up', 'upper', 'thigh', 'foot', 'toe', 'ball', 'twist'] },
  footL: { keys: ['foot', 'ankle'], side: 'L', avoid: ['toe', 'ball', 'leg'] },
  footR: { keys: ['foot', 'ankle'], side: 'R', avoid: ['toe', 'ball', 'leg'] },
};

/** A role's symmetric partner (L↔R), for the symmetry confidence boost. */
const MIRROR: Partial<Record<HumanoidBone, HumanoidBone>> = {
  shoulderL: 'shoulderR', shoulderR: 'shoulderL', upperArmL: 'upperArmR', upperArmR: 'upperArmL',
  foreArmL: 'foreArmR', foreArmR: 'foreArmL', handL: 'handR', handR: 'handL',
  thighL: 'thighR', thighR: 'thighL', calfL: 'calfR', calfR: 'calfL', footL: 'footR', footR: 'footL',
};

export interface HumanoidResult {
  readonly bones: Partial<Record<HumanoidBone, string>>;
  readonly conf: Partial<Record<HumanoidBone, number>>;
}

/** Auto-map the full humanoid skeleton. Confidence is refined by symmetry (both sides found with mirror
 *  names), chain structure (calf under thigh, forearm under upper arm) and height order (hips<spine<
 *  chest<neck<head) when the summary carries joint info. Unmatched roles are omitted (left at bind). */
export function autoHumanoid(names: readonly string[], joints: readonly JointInfo[] = []): HumanoidResult {
  const bones: Partial<Record<HumanoidBone, string>> = {};
  const conf: Partial<Record<HumanoidBone, number>> = {};
  for (const role of HUMANOID_BONES) {
    const g = scoreBoneSpec(HUMANOID_KEYS[role], names);
    if (g.name) { bones[role] = g.name; conf[role] = g.confidence; }
  }

  // VALORANT / Riot rig convention (verified from real dumps): the arm chain is
  //   Clavicle → Shoulder → Elbow → Hand
  // so "Shoulder" is the UPPER ARM, not the clavicle (that is "Clavicle") — the opposite of Mixamo,
  // where "Shoulder" IS the clavicle. We only remap when BOTH a clavicle-named AND a shoulder-named bone
  // exist on a side; a Mixamo/UE/Rigify rig (a Shoulder with no separate Clavicle, or no Shoulder at all)
  // is left exactly as the keyword pass mapped it. This fixes the upper-arm (and clavicle) mapping that
  // otherwise fails on these rigs, so the procedural auto-motion can drive the arms.
  for (const side of ['L', 'R'] as const) {
    const sided = names.filter((n) => sideOf(n) === side);
    // Exact joint names win: these rigs also carry garment bones ("L_Collar_A_01", "L_CollarFront",
    // "L_ShoulderPad") and prop bones ("L_GlassLeg") that a contains-match would pick over the real
    // "L_Clavicle" / "L_Knee" — a clothing "collar" is only a fallback when no Clavicle bone exists.
    const core = (n: string) => n.toLowerCase().replace(/^[lr][\s\-_.:]|[\s\-_.:][lr]$/, '');
    const exact = (k: string) => sided.find((n) => core(n) === k);
    const clav = exact('clavicle') ?? sided.find((n) => normalizeBoneName(n).includes('clavicle'))
      ?? sided.find((n) => normalizeBoneName(n).includes('collar'));
    const shoulder = exact('shoulder') ?? sided.find((n) => { const z = normalizeBoneName(n); return z.includes('shoulder') && !z.includes('pad'); });
    // legs, same joint-named convention: Hip → Knee → Foot (Hip = thigh, Knee = calf)
    const hip = exact('hip'), knee = exact('knee');
    if (hip && knee) {
      const th: HumanoidBone = side === 'L' ? 'thighL' : 'thighR';
      const ca: HumanoidBone = side === 'L' ? 'calfL' : 'calfR';
      bones[th] = hip; conf[th] = Math.max(conf[th] ?? 0, 0.9);
      bones[ca] = knee; conf[ca] = Math.max(conf[ca] ?? 0, 0.9);
    }
    if (clav && shoulder && clav !== shoulder) {
      const shk: HumanoidBone = side === 'L' ? 'shoulderL' : 'shoulderR';
      const up: HumanoidBone = side === 'L' ? 'upperArmL' : 'upperArmR';
      bones[shk] = clav; conf[shk] = Math.max(conf[shk] ?? 0, 0.9);
      bones[up] = shoulder; conf[up] = Math.max(conf[up] ?? 0, 0.9);
    }
  }

  const byName = new Map(joints.map((j) => [j.name, j] as const));
  const nameEq = (a: string | undefined, b: string | undefined) => !!a && !!b && a === b;
  const stripSide = (s: string) => s.toLowerCase().replace(/right|left|[_.\- :]/g, '').replace(/(^|[^a-z])[rl]($|[^a-z])/g, '$1$2');

  // Chest anchor from structure: the clavicles hang off the UPPER spine, so the chest is the spine
  // segment they attach to. For a multi-segment spine (e.g. VALORANT's Spine1..Spine4) this places the
  // chest higher — more natural for upper-body aim/twist — than a contains-match that grabs the first
  // "spine2". Applied only with joint structure, walking up from a clavicle to the first spine-ish bone,
  // and only when that bone differs from the lower 'spine' joint and the neck/head.
  if (joints.length) {
    const clavBone = bones.shoulderL ?? bones.shoulderR;
    let cur = clavBone ? byName.get(clavBone)?.parent ?? null : null, guard = 0, chestBone: string | null = null;
    while (cur && guard++ < 32) {
      if (/spine|chest|ribcage|torso/.test(normalizeBoneName(cur))) { chestBone = cur; break; }
      cur = byName.get(cur)?.parent ?? null;
    }
    if (chestBone && chestBone !== bones.spine && chestBone !== bones.neck && chestBone !== bones.head) {
      bones.chest = chestBone; conf.chest = Math.max(conf.chest ?? 0, 0.85);
    }
  }

  // symmetry: both sides present → boost; and a boost if they are true mirror names
  for (const role of HUMANOID_BONES) {
    const m = MIRROR[role];
    if (!m || !bones[role]) continue;
    if (bones[m]) {
      conf[role] = clampConf((conf[role] ?? 0) + 0.08);
      if (stripSide(bones[role]!) === stripSide(bones[m]!)) conf[role] = clampConf((conf[role] ?? 0) + 0.07);
    } else conf[role] = clampConf((conf[role] ?? 0) - 0.08); // a lone side is more suspect
  }

  // chain: verify parent-of relationships when joint structure is known
  const chain: [HumanoidBone, HumanoidBone][] = [
    ['calfL', 'thighL'], ['calfR', 'thighR'], ['foreArmL', 'upperArmL'], ['foreArmR', 'upperArmR'],
    ['footL', 'calfL'], ['footR', 'calfR'], ['handL', 'foreArmL'], ['handR', 'foreArmR'],
  ];
  if (joints.length) for (const [child, parent] of chain) {
    if (!bones[child] || !bones[parent]) continue;
    const j = byName.get(bones[child]!);
    if (!j) continue;
    if (nameEq(j.parent ?? undefined, bones[parent]) || isAncestor(byName, bones[child]!, bones[parent]!)) {
      conf[child] = clampConf((conf[child] ?? 0) + 0.1);
    } else conf[child] = clampConf((conf[child] ?? 0) - 0.15); // matched child isn't under the matched parent
  }

  // height order (Y-up): hips < spine < chest < neck < head
  if (joints.length) {
    const order: HumanoidBone[] = ['hips', 'spine', 'chest', 'neck', 'head'];
    const ys = order.map((r) => (bones[r] ? byName.get(bones[r]!)?.y : undefined));
    for (let i = 1; i < order.length; i++) {
      const a = ys[i - 1], b = ys[i];
      if (a == null || b == null) continue;
      if (b >= a - 1e-4) conf[order[i]!] = clampConf((conf[order[i]!] ?? 0) + 0.05);
      else conf[order[i]!] = clampConf((conf[order[i]!] ?? 0) - 0.2); // out of order → likely a mismatch
    }
  }
  return { bones, conf };
}

const clampConf = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : Math.round(x * 1000) / 1000);
function isAncestor(byName: Map<string, JointInfo>, child: string, ancestor: string): boolean {
  let cur = byName.get(child)?.parent ?? null, guard = 0;
  while (cur && guard++ < 64) { if (cur === ancestor) return true; cur = byName.get(cur)?.parent ?? null; }
  return false;
}

/** Find a single weapon-mount bone for first-person arms (right hand or an explicit weapon bone). */
export function autoWeaponBone(names: readonly string[]): BoneGuess {
  // a rig with a dedicated right "weapon master" bone carries the gun there (it is what the gun's
  // first-person motion animates) — not on a prop socket or the bare hand
  const master = names.find((n) => normalizeBoneName(n) === 'rweaponmaster');
  if (master) return { name: master, confidence: 0.95 };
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
    const score = clipScore(syns, raw);
    if (score > best) { best = score; bestName = raw; }
  }
  return { name: best > 0 ? bestName : null, confidence: best };
}
function clipScore(syns: readonly string[], raw: string): number {
  const n = normClip(raw);
  let score = 0;
  for (const syn of syns) {
    if (n === syn) score = Math.max(score, 1);
    else if (n.startsWith(syn) || n.endsWith(syn)) score = Math.max(score, 0.8);
    else if (n.includes(syn)) score = Math.max(score, 0.6);
  }
  return score;
}

function autoClips<T extends string>(syns: Record<T, readonly string[]>, names: readonly string[]): { clips: Partial<Record<T, string>>; conf: Partial<Record<T, number>> } {
  const clips: Partial<Record<T, string>> = {};
  const conf: Partial<Record<T, number>> = {};
  // Strongest (target, clip) pairs claim first, one clip per target and one target per clip — so a loose
  // contains-match never eats another target's clear clip. Real case: "…BasePistol_S0_Fire" contains the
  // idle synonym "base"; in target order idle took it and the gun had no fire motion. Ties keep the
  // declared target order, then clip order.
  const targets = Object.keys(syns) as T[];
  const pairs: Array<{ ti: number; ni: number; score: number }> = [];
  targets.forEach((t, ti) => names.forEach((n, ni) => { const score = clipScore(syns[t], n); if (score > 0) pairs.push({ ti, ni, score }); }));
  pairs.sort((a, b) => b.score - a.score || a.ti - b.ti || a.ni - b.ni);
  const used = new Set<number>();
  for (const { ti, ni, score } of pairs) {
    const t = targets[ti]!;
    if (clips[t] !== undefined || used.has(ni)) continue;
    clips[t] = names[ni]!; conf[t] = score; used.add(ni);
  }
  // keep the declared target order in the result (callers/tests iterate it)
  const ordered: Partial<Record<T, string>> = {}; const orderedConf: Partial<Record<T, number>> = {};
  for (const t of targets) if (clips[t] !== undefined) { ordered[t] = clips[t]; orderedConf[t] = conf[t]; }
  return { clips: ordered, conf: orderedConf };
}
export const autoCharClips = (names: readonly string[]) => autoClips(CHAR_CLIP_SYNS, names);
export const autoFpClips = (names: readonly string[]) => autoClips(FP_CLIP_SYNS, names);
export const autoWeaponClips = (names: readonly string[]) => autoClips(WEAPON_CLIP_SYNS, names);

// ── kind detection ───────────────────────────────────────────────────────────────────────────

export type ImportKind = 'character' | 'firstPerson' | 'weapon' | 'prop' | 'animation';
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

  // animation-only library file: clips but essentially no mesh (a dumped FP_/GN_ motion file is a
  // skeleton with ~8 placeholder triangles and no mesh names). These carry fire/reload/equip/inspect/
  // idle motion we layer onto a loaded rig, so they are not a model to show on their own.
  if (s.clipNames.length > 0 && boneCount > 0 && (s.meshNames.length === 0 || s.tris <= 8)) {
    reasons.push(`클립 ${s.clipNames.length}개 · 본 ${boneCount}개 · 메시 없음(≈삼각형 ${s.tris}) — 애니메이션 전용`);
    // many bones (full arm/finger rig) → first-person arms motion; few → weapon motion
    reasons.push(boneCount >= 40 ? '본이 많아 1인칭 팔 모션으로 추정' : '본이 적어 총기 모션으로 추정');
    return { kind: 'animation', confidence: 0.8, reasons };
  }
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
  readonly humanoid: Partial<Record<HumanoidBone, string>>;
  readonly humanoidConf: Partial<Record<HumanoidBone, number>>;
  readonly weaponBone?: string;
  readonly clips: Record<string, string>;
  readonly clipConf: Record<string, number>;
  readonly muzzle: [number, number, number];
  /** animation files only: which rig the clips drive. */
  readonly animTarget: 'fp' | 'weapon';
  /** false when no concrete subject (agent/gun/ability) was found — the wizard leaves it 미지정. */
  readonly resolved: boolean;
  readonly warnings: string[];
}

/** Produce the auto-proposal for one file at a chosen (or guessed) kind. The wizard overrides freely. */
export function proposeImport(summary: GltfSummary, forcedKind?: ImportKind, hint?: FileNameHint): ImportProposal {
  const kindGuess = guessKind(summary);
  // the file name's explicit fp/cs/weapon/prop/animation mark beats the shape guess; a forced kind beats both
  const kind = forcedKind ?? hint?.kind ?? kindGuess.kind;
  const warnings: string[] = [];
  const scale = kind === 'character' ? estimateScale(summary.box) : 1;
  const forwardAxis = kind === 'character' ? estimateForwardAxis(summary.box) : '+z';
  let bones: Partial<Record<CharBone, string>> = {}, boneConf: Partial<Record<CharBone, number>> = {};
  let humanoid: Partial<Record<HumanoidBone, string>> = {}, humanoidConf: Partial<Record<HumanoidBone, number>> = {};
  let weaponBone: string | undefined;
  let clips: Record<string, string> = {}, clipConf: Record<string, number> = {};

  if (kind === 'character') {
    const srcNames = summary.boneNames.length ? summary.boneNames : summary.nodeNames;
    const b = autoBones(srcNames);
    bones = b.bones; boneConf = b.conf;
    const h = autoHumanoid(srcNames, summary.joints);
    humanoid = h.bones; humanoidConf = h.conf;
    const c = autoCharClips(summary.clipNames); clips = c.clips as Record<string, string>; clipConf = c.conf as Record<string, number>;
    for (const need of ['handR', 'head'] as CharBone[]) if (!bones[need]) warnings.push(`본 "${need}"를 자동으로 찾지 못했습니다 — 드롭다운에서 지정하세요`);
    // the procedural motion (자동 모션) needs at least the hips + a leg chain + an arm chain
    const legs = (humanoid.thighL && humanoid.calfL) || (humanoid.thighR && humanoid.calfR);
    const arms = (humanoid.upperArmL && humanoid.foreArmL) || (humanoid.upperArmR && humanoid.foreArmR);
    if (!humanoid.hips || !legs || !arms) warnings.push('휴머노이드 본 매핑이 부족해 자동 모션(절차적 걷기·사격 등)이 제한됩니다 — 아래 "자동 모션 본" 표에서 보완하세요');
    else if (!clips.walk && !clips.aim) warnings.push('클립이 없어도 매핑된 휴머노이드 본으로 자동 모션이 적용됩니다(걷기·달리기·조준·사격·사망 등)');
  } else if (kind === 'firstPerson') {
    const wb = autoWeaponBone(summary.boneNames.length ? summary.boneNames : summary.nodeNames);
    weaponBone = wb.name ?? undefined;
    const c = autoFpClips(summary.clipNames); clips = c.clips as Record<string, string>; clipConf = c.conf as Record<string, number>;
    if (!weaponBone) warnings.push('무기를 붙일 본을 찾지 못했습니다 — 루트에 부착됩니다(드롭다운에서 지정 가능)');
    if (!clips.fire && !clips.idle) warnings.push('fire/idle 클립이 없어 애니메이션 없이 정적으로 보입니다');
  } else if (kind === 'weapon') {
    const c = autoWeaponClips(summary.clipNames); clips = c.clips as Record<string, string>; clipConf = c.conf as Record<string, number>;
  } else if (kind === 'animation') {
    const animTarget = animTargetFor(summary, hint);
    const c = animTarget === 'fp' ? autoFpClips(summary.clipNames) : autoWeaponClips(summary.clipNames);
    clips = c.clips as Record<string, string>; clipConf = c.conf as Record<string, number>;
    const mapped = Object.keys(clips).length;
    if (!summary.clipNames.length) warnings.push('클립이 없어 애니메이션 전용 파일로 쓸 수 없습니다');
    else warnings.push(`애니메이션 ${summary.clipNames.length}개 중 ${mapped}개를 ${animTarget === 'fp' ? '1인칭' : '총기'} 동작(사격·재장전·꺼내기·점검·대기)에 매핑 — 들고 있는 무기의 팔/총에 본 이름으로 입혀집니다`);
    if (!(hint?.key)) warnings.push('무기 이름을 못 찾았습니다 — 어떤 무기의 애니메이션인지 드롭다운에서 지정하세요(미지정 시 저장 안 됨)');
  }
  const muzzle = kind === 'weapon' ? estimateMuzzle(summary.box) : [0, 0, 0] as [number, number, number];

  if (summary.boneNames.length === 0 && kind === 'character') warnings.push('스킨(아마튜어)이 없어 보입니다 — 전신 캐릭터는 리그가 필요합니다');

  // resolved = the suggested key names a concrete subject (agent/gun/ability) and not a generic default.
  // Derived from the final key so switching an item's kind recomputes its 미지정 status consistently.
  const suggestedKey = keyForKind(kind, hint);
  const resolved = isSubjectResolved(kind, suggestedKey);

  return {
    kind, kindGuess, summary,
    suggestedKey,
    scale, forwardAxis, originY: estimateOriginY(),
    bones, boneConf, humanoid, humanoidConf, weaponBone, clips, clipConf, muzzle,
    animTarget: kind === 'animation' ? animTargetFor(summary, hint) : 'fp',
    resolved,
    warnings,
  };
}

/** Whether a slot key names a concrete subject for its kind (vs a generic default): an agent/gun/
 *  ability slot the wizard can save, as opposed to a role/class/'default'/'smoke'/'' fallback that
 *  should stay 미지정 until the user confirms it. */
export function isSubjectResolved(kind: ImportKind, key: string): boolean {
  if (!key) return false;
  switch (kind) {
    case 'character': return key !== 'duelist' && key !== 'initiator' && key !== 'controller' && key !== 'sentinel';
    case 'firstPerson': return key !== 'default';
    case 'weapon': return key in WEAPON_IDS; // a specific gun id, not a bare class fallback
    case 'prop': return key === 'spike' || key.includes(':');
    case 'animation': return key in WEAPON_IDS || WEAPON_CLASS_KEYS.has(key);
  }
}

// ── file-name hint: "cypher_fp.glb" → first-person arms for Cypher ───────────────────────────────

/** Agent list entry the hint matches against: the runtime slug and the display name ("KAY/O"). */
export interface HintAgent { readonly slug: string; readonly name: string }
export interface FileNameHint {
  readonly kind?: ImportKind;
  readonly key?: string;
  /** weapon skin name from the file name */
  readonly skin?: string;
  /** animation files only: which rig the clips drive ('fp' = FP_<Gun>, 'weapon' = GN_<Gun>). */
  readonly animTarget?: 'fp' | 'weapon';
  /** true when a concrete subject was identified (agent / gun / ability) — else the wizard leaves the
   *  item "미지정(저장 안 함)" rather than dropping it in a generic default slot. */
  readonly resolved?: boolean;
  readonly reasons: string[];
}

const FP_TOKENS = new Set(['fp', '1p', '1st', 'firstperson', 'arms', 'arm', 'viewmodel', 'vm', 'hands']);
const CS_TOKENS = new Set(['cs', '3p', 'tp', 'thirdperson', 'body', 'char', 'character', 'fullbody', 'full', 'tpose']);
/** Weapon ids (the engine's names) → the class our models stand in for. A skin's file is usually named
 *  after the gun plus the skin ("Reaver_Vandal", "prime-phantom-fp"), so the gun name is what we key on. */
export const WEAPON_IDS: Readonly<Record<string, string>> = {
  classic: 'pistol', ghost: 'pistol', shorty: 'sawnoff', frenzy: 'autopistol', sheriff: 'handcannon',
  stinger: 'smg', spectre: 'smg', bandit: 'smg', bucky: 'pump', judge: 'shotgun', bulldog: 'rifle', vandal: 'rifle',
  phantom: 'carbine', guardian: 'marksman', warden: 'marksman', marshal: 'marksman', outlaw: 'marksman', operator: 'sniper',
  ares: 'lmg', odin: 'lmg',
  // the knife: carried while sprinting between fights (its own model + first-person motion)
  melee: 'melee',
};
/** Internal dev codenames seen on dumped animation/weapon files → our weapon id. `bandit`/`warden` are
 *  retail-equivalent ids (added to WEAPON_IDS above); `ak` is the Vandal's rig/animation codename
 *  (clips are "FP_Core_AK_S0_Fire"). Matched only as a whole token, never as a substring. */
const WEAPON_CODENAME_ALIASES: Readonly<Record<string, string>> = { ak: 'vandal', knife: 'melee' };

/** Find a weapon id in a file/folder's tokens: a WEAPON_IDS key or a known codename (ak→vandal),
 *  matched token-exact (so "ak" never fires inside "break"). Returns the weapon id, or undefined. */
export function weaponIdFromTokens(tokens: readonly string[]): string | undefined {
  for (const t of tokens) {
    if (t in WEAPON_IDS) return t;
    if (t in WEAPON_CODENAME_ALIASES) return WEAPON_CODENAME_ALIASES[t];
  }
  return undefined;
}
const WEAPON_CLASS_KEYS = new Set(Object.values(WEAPON_IDS).filter((c) => c !== 'melee'));
const PROP_RES: ReadonlyArray<readonly [RegExp, string]> = [
  [/spike|bomb/, 'spike'], [/smoke/, 'smoke'], [/wall/, 'wall'], [/molly|molotov|area|fire/, 'area'], [/flash/, 'flash'], [/orb/, 'orb'],
];
const flat = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Resolve a dumped skill-model folder/file name ("owl-drone") to its casting agent + placeholder kind.
 *  Supplied by the wizard (from @pv/game-data); omitted in pure tests that pass their own. */
export type AbilityResolve = (name: string) => { agentSlug: string; kind: string } | null;

/**
 * Read what the user already said in the file name: which agent (slug or display name, as a token or
 * inside a joined name — "cypher_cs", "KAYO-fp", "Sova FirstPerson"), first-person vs full body, a weapon
 * name, an ability-prop word, or a dumped animation/skill file by path. Pure; nothing is fitted, and an
 * empty hint leaves the glTF-based guess.
 */
export function hintFromFileName(fileName: string, agents: readonly HintAgent[], abilityResolve?: AbilityResolve): FileNameHint {
  // a relative path ("agents/yoru/fp.glb", "weapons/vandal/reaver.glb"): the file name decides first;
  // folders fill in only what the name does not say (agent / gun), nearest folder first
  const parts = fileName.split(/[\\/]/).filter(Boolean);
  const lower = parts.map((p) => p.toLowerCase());
  const fileBase = parts[parts.length - 1]!;

  // abilities/<ability>/<file> → ALWAYS a prop (a skill model), keyed "<agent>:<kind>" via the real
  // ability data; an unmatched name stays unresolved (미지정) rather than clobbering a generic slot.
  const abIdx = lower.findIndex((p) => /^abilit(y|ies)$/.test(p));
  if (abIdx >= 0) {
    const abFolder = parts[abIdx + 1] && abIdx + 1 < parts.length - 1 ? parts[abIdx + 1]! : stemOf(fileBase);
    const subj = abilityResolve?.(abFolder) ?? abilityResolve?.(stemOf(fileBase)) ?? null;
    if (subj) return { kind: 'prop', key: `${subj.agentSlug}:${subj.kind}`, resolved: true, reasons: [`abilities/ 경로 "${abFolder}" → ${subj.agentSlug}:${subj.kind}`] };
    return { kind: 'prop', key: undefined, resolved: false, reasons: [`abilities/ 경로 "${abFolder}" — 스킬 데이터와 매칭 안 됨(미지정)`] };
  }

  const own = hintFromName(fileBase, agents);

  // animations/ path (or an FP_/GN_ file name) → an animation-library file. Fill the gun / target from
  // the folder tree when the file name itself did not carry them.
  const animIdx = lower.findIndex((p) => /^anim(ation)?s$/.test(p) || p === 'anims');
  if (own.kind === 'animation' || animIdx >= 0) {
    let target = own.kind === 'animation' ? own.animTarget : undefined;
    let key = own.kind === 'animation' ? own.key : undefined;
    const reasons = own.kind === 'animation' ? [...own.reasons] : ['animations/ 경로 — 애니메이션 전용 파일'];
    for (let i = parts.length - 2; i >= 0 && (!key || !target); i--) {
      const dirTokens = parts[i]!.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      if (!key) { const g = weaponIdFromTokens(dirTokens); if (g) { key = g; reasons.push(`폴더 "${parts[i]}"에서 무기 "${g}"`); } }
      if (!target && dirTokens.some((t) => t === 'fp' || /firstperson|viewmodel|arms/.test(t))) target = 'fp';
      if (!target && dirTokens.some((t) => t === 'gn' || /weapon|gun/.test(t))) target = 'weapon';
    }
    return { kind: 'animation', animTarget: target ?? 'fp', key, resolved: !!key, reasons };
  }

  if (parts.length > 1) {
    // the name already says who/what: a gun, an agent, or an agent-scoped prop (a bare "smoke" does not)
    const ownHasSubject = own.kind === 'weapon' || (own.kind === 'prop' ? !!own.key?.includes(':') : own.key !== undefined && own.key !== 'default');
    if (ownHasSubject) return own;
    for (let i = parts.length - 2; i >= 0; i--) {
      const dirHint = hintFromName(parts[i]!, agents);
      if (dirHint.kind === 'weapon') {
        const skin = own.reasons.length || stemTokens(parts[parts.length - 1]!).length ? stemTokens(parts[parts.length - 1]!).filter((t) => !FP_TOKENS.has(t) && !CS_TOKENS.has(t) && !/^(v\d+|lod\d*|\d+|skin|weapon|wpn|gun|model)$/.test(t)).join(' ') || undefined : undefined;
        return { kind: 'weapon', key: dirHint.key, skin, resolved: true, reasons: [`폴더 "${parts[i]}"에서 무기 "${dirHint.key}"`, ...(skin ? [`스킨 "${skin}"`] : [])] };
      }
      if (dirHint.key && dirHint.key !== 'default' && !dirHint.key.includes(':')) {
        const agent = dirHint.key;
        const reasons = [`폴더 "${parts[i]}"에서 요원 "${agent}"`, ...own.reasons];
        if (own.kind === 'firstPerson') return { kind: 'firstPerson', key: agent, resolved: true, reasons };
        if (own.kind === 'prop' && own.key && own.key !== 'spike') return { kind: 'prop', key: `${agent}:${own.key}`, resolved: true, reasons };
        return { kind: own.kind, key: agent, resolved: true, reasons };
      }
    }
    return own;
  }
  return own;
}

const stemTokens = (name: string): string[] => name.replace(/\.[^.]+$/, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
/** The file name without its directory or extension ("a/b/owl-drone.glb" → "owl-drone"). */
const stemOf = (name: string): string => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');

function hintFromName(fileName: string, agents: readonly HintAgent[]): FileNameHint {
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').toLowerCase();
  const tokens = base.split(/[^a-z0-9]+/).filter(Boolean);
  const joined = tokens.join('');
  const reasons: string[] = [];
  // Animation-only file: a dumped "FP_<Gun>…" (first-person arms motion) or "GN_<Gun>…" (weapon motion)
  // clip library. A lone "fp.glb" is generic arms (not animation), so an FP_ prefix only counts as an
  // animation when it also carries a gun name; a GN_ prefix is always a weapon-motion file.
  const gunInName = weaponIdFromTokens(tokens);
  if (tokens[0] === 'gn') {
    reasons.push(`파일명 "GN_" 접두사 — 총기 애니메이션${gunInName ? ` · 무기 "${gunInName}"` : ' · 무기 미상(미지정)'}`);
    return { kind: 'animation', animTarget: 'weapon', key: gunInName, resolved: !!gunInName, reasons };
  }
  if (tokens[0] === 'fp' && gunInName) {
    reasons.push(`파일명 "FP_" 접두사 — 1인칭 팔 애니메이션 · 무기 "${gunInName}"`);
    return { kind: 'animation', animTarget: 'fp', key: gunInName, resolved: true, reasons };
  }
  // A gun name wins over everything else: skin names are free text ("Sovereign", "Neo Frontier") and may
  // look like an agent, and a skin's "_fp" means the first-person weapon, not an agent's arms.
  const weaponId = Object.keys(WEAPON_IDS).find((w) => tokens.includes(w)) ?? Object.keys(WEAPON_IDS).find((w) => joined.includes(w));
  if (weaponId) {
    const skinTokens = tokens.filter((t) => !t.includes(weaponId) && !FP_TOKENS.has(t) && !CS_TOKENS.has(t) && !/^(v\d+|lod\d*|\d+|skin|weapon|wpn|gun|model)$/.test(t));
    const skin = skinTokens.join(' ') || undefined;
    reasons.push(`파일명에서 무기 "${weaponId}"(${WEAPON_IDS[weaponId]})${skin ? ` · 스킨 "${skin}"` : ''}`);
    return { kind: 'weapon', key: weaponId, skin, resolved: true, reasons };
  }
  let agent: string | undefined, best = 0;
  for (const a of agents) {
    for (const k of new Set([flat(a.slug), flat(a.name)])) {
      if (k.length < 3) continue;
      const hit = tokens.includes(k) || (k.length >= 4 && joined.includes(k));
      if (hit && k.length > best) { best = k.length; agent = a.slug; }
    }
  }
  const fp = tokens.some((t) => FP_TOKENS.has(t)) || /firstperson|viewmodel/.test(joined);
  const cs = tokens.some((t) => CS_TOKENS.has(t)) || /thirdperson|fullbody/.test(joined);
  const prop = PROP_RES.find(([re]) => tokens.some((t) => re.test(t)))?.[1];
  if (agent) reasons.push(`파일명에서 요원 "${agent}"`);
  if (fp && !cs) { reasons.push('파일명 표기: 1인칭(fp)'); return { kind: 'firstPerson', key: agent ?? 'default', resolved: !!agent, reasons }; }
  if (cs && !fp) { reasons.push('파일명 표기: 전신(cs)'); return { kind: 'character', key: agent, resolved: !!agent, reasons }; }
  if (prop && agent && prop !== 'spike') { reasons.push(`파일명에서 스킬 "${prop}"`); return { kind: 'prop', key: `${agent}:${prop}`, resolved: true, reasons }; }
  if (prop && !agent) { reasons.push(`파일명에서 스킬 "${prop}"`); return { kind: 'prop', key: prop, resolved: true, reasons }; }
  return { key: agent, resolved: !!agent, reasons };
}

/** Slot key for `kind` from a file-name hint, when the hint fits that kind; else the kind default. */
export function keyForKind(kind: ImportKind, hint: FileNameHint | undefined): string {
  if (kind === 'animation') return hint?.kind === 'animation' ? (hint.key ?? '') : '';
  if (hint?.key) {
    const isAgentKey = !hint.key.includes(':') && !(hint.key in WEAPON_IDS) && !WEAPON_CLASS_KEYS.has(hint.key) && !PROP_RES.some(([, k]) => k === hint.key);
    if ((kind === 'character' || kind === 'firstPerson') && isAgentKey && hint.key !== 'default') return hint.key;
    if (kind === hint.kind) return hint.key;
  }
  return defaultKeyFor(kind);
}

/** Material names declared by a glTF (what sidecar textures are bound to). */
export function materialNamesOf(json: unknown): string[] {
  const mats = (json as { materials?: unknown })?.materials;
  return Array.isArray(mats) ? mats.map((m, i) => (typeof (m as { name?: unknown })?.name === 'string' ? (m as { name: string }).name : `material_${i}`)) : [];
}

function defaultKeyFor(kind: ImportKind): string {
  switch (kind) {
    case 'character': return 'duelist';
    case 'firstPerson': return 'default';
    case 'weapon': return 'rifle';
    case 'prop': return 'smoke';
    case 'animation': return '';
  }
}

/** Which rig an animation file's clips drive, for a proposal: the hint's target, else from the bone
 *  count (a full arm/finger rig → first-person arms; a short gun rig → weapon). */
export function animTargetFor(summary: GltfSummary, hint?: FileNameHint): 'fp' | 'weapon' {
  if (hint?.animTarget) return hint.animTarget;
  return summary.boneNames.length >= 40 ? 'fp' : 'weapon';
}

// ── pack.json slot builders + merge ───────────────────────────────────────────────────────────

/** The editable state the wizard holds per import item, from which a slot is built. */
export interface ImportEntry {
  readonly kind: ImportKind;
  /** slot key: agent id / role (character), agent id / 'default' (fp), weapon id / class, ability key (prop). */
  readonly key: string;
  /** path the file was saved at, relative to the pack folder. */
  readonly file: string;
  /** sidecar textures bound by material name (pack-materials.ts), when the model came with them. */
  readonly materials?: MaterialTable;
  readonly scale: number;
  readonly forwardAxis: Axis;
  readonly originY: number;
  readonly bones: Partial<Record<CharBone, string>>;
  readonly humanoid?: Partial<Record<HumanoidBone, string>>;
  readonly weaponBone?: string;
  readonly camOffset?: [number, number, number];
  readonly fov?: number;
  readonly clips: Record<string, string>;
  readonly muzzle?: [number, number, number];
  /** animation entries only: which rig library the file joins ('fp' = FP arms, 'weapon' = gun). */
  readonly animTarget?: 'fp' | 'weapon';
  /** sidecar fixups (attached parts, hidden helper materials) */
  readonly fixups?: SlotFixups;
  /** first-person entries: how each weapon is held (sidecar) */
  readonly held?: HeldTable;
  /** weapon entries: real action lengths (sidecar) */
  readonly timing?: WeaponTiming;
}

type Section = 'characters' | 'firstPerson' | 'weapons' | 'props';
/** Model kinds map to a pack section; 'animation' is routed into the top-level `animations` library. */
const SECTION_OF: Partial<Record<ImportKind, Section>> = { character: 'characters', firstPerson: 'firstPerson', weapon: 'weapons', prop: 'props' };

const pick = <T extends string>(obj: Record<string, string>, allowed: readonly T[]): Partial<Record<T, string>> => {
  const out: Partial<Record<T, string>> = {};
  for (const k of allowed) if (obj[k]) out[k] = obj[k]!;
  return out;
};

/** Build the single pack.json slot object for one entry (validatePack-compatible). */
export function buildSlot(e: ImportEntry): Record<string, unknown> {
  const m = e.materials && Object.keys(e.materials).length ? { materials: e.materials } : {};
  const f = e.fixups && (e.fixups.attach?.length || e.fixups.hideMaterials?.length) ? { fixups: e.fixups } : {};
  return { ...buildSlotCore(e), ...m, ...f };
}

function buildSlotCore(e: ImportEntry): Record<string, unknown> {
  if (e.kind === 'character') {
    const humanoid = e.humanoid ? Object.fromEntries(Object.entries(e.humanoid).filter(([, v]) => v)) : {};
    return {
      file: e.file, scale: e.scale, forwardAxis: e.forwardAxis, originY: e.originY,
      bones: Object.fromEntries(Object.entries(e.bones).filter(([, v]) => v)),
      ...(Object.keys(humanoid).length ? { humanoid } : {}),
      clips: pick(e.clips, CHAR_CLIPS),
    };
  }
  if (e.kind === 'firstPerson') {
    return {
      file: e.file, camOffset: e.camOffset ?? [0, -0.1, -0.3], fov: e.fov ?? 70,
      ...(e.weaponBone ? { weaponBone: e.weaponBone } : {}),
      ...(e.held && Object.keys(e.held).length ? { held: e.held } : {}),
      clips: pick(e.clips, FP_CLIPS),
    };
  }
  if (e.kind === 'weapon') {
    return {
      file: e.file,
      ...(e.muzzle ? { muzzle: { pos: e.muzzle } } : {}),
      ...(e.timing ? { timing: e.timing } : {}),
      clips: pick(e.clips, WEAPON_CLIPS),
    };
  }
  return { file: e.file, scale: e.scale, originY: e.originY };
}

/** Merge entries into a base pack.json object (add or replace slots), ready for validatePack + write.
 *  An entry with an empty key is "미지정" (the user has not confirmed its subject) and is skipped, so a
 *  stray model never clobbers a generic default slot. Animation entries are written into the top-level
 *  `animations` library ({ fp | weapon } → weapon key → file) rather than a model section. */
export function buildPackJson(base: unknown, entries: readonly ImportEntry[], meta?: { name?: string; author?: string }): Record<string, unknown> {
  const out: Record<string, unknown> = base && typeof base === 'object' && !Array.isArray(base) ? JSON.parse(JSON.stringify(base)) : {};
  out.name = meta?.name ?? (typeof out.name === 'string' ? out.name : '내 모델 팩');
  if (meta?.author ?? out.author) out.author = meta?.author ?? out.author;
  out.version = 1;
  for (const section of ['characters', 'firstPerson', 'weapons', 'props'] as Section[]) {
    if (!out[section] || typeof out[section] !== 'object') out[section] = {};
  }
  for (const e of entries) {
    if (!e.key) continue; // 미지정(저장 안 함)
    if (e.kind === 'animation') {
      const anims = (out.animations && typeof out.animations === 'object' && !Array.isArray(out.animations) ? out.animations : (out.animations = {})) as Record<string, unknown>;
      const target = e.animTarget ?? 'fp';
      const map = (anims[target] && typeof anims[target] === 'object' ? anims[target] : (anims[target] = {})) as Record<string, unknown>;
      map[e.key] = e.file;
      continue;
    }
    const section = SECTION_OF[e.kind];
    if (section) (out[section] as Record<string, unknown>)[e.key] = buildSlot(e);
  }
  return out;
}

export { PROP_SLOT_KEYS };
