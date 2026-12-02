// Sidecar materials for imported models. Many export tools write a model as three things side by side:
//   <name>.glb              — geometry, skeleton, material NAMES (no images)
//   <name>.materials.json   — which texture each material uses, in the tool's own schema
//   textures/               — the images
// The import wizard reads all three ONCE and stores a normalised table in the pack slot:
//   materials: { "<material name>": { map: "imported/<name>/textures/a.png", normalMap: "…", … } }
// so the match only loads images by path. Pure (no three.js / DOM): unit-tested under node --test.
//
// The sidecar schema is not fixed — tools differ — so this reads it structurally: every string that
// names one of the dropped texture files is attributed to the nearest enclosing material name, and its
// role (base colour / normal / …) comes from the key it sits under, else from the texture's own name
// suffix (_D, _N, _MRA …). Nothing is tuned per model.

export const TEX_ROLES = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'ormMap'] as const;
export type TexRole = typeof TEX_ROLES[number];
export type MaterialTextures = Partial<Record<TexRole, string>>;
/** material name → its textures (pack-relative paths). */
export type MaterialTable = Record<string, MaterialTextures>;

export const IMAGE_EXT = /\.(png|jpe?g|webp|tga|dds|ktx2)$/i;

const base = (p: string): string => p.replace(/^.*[\\/]/, '');
const stem = (p: string): string => base(p).replace(/\.[^.]+$/, '');
/** Loose key for comparing names across tools: lower-case, letters+digits only. */
export const looseName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Material names often carry an engine prefix or an instance suffix ("MI_Body_Inst", "M_Body.001"). */
export function coreMaterialName(s: string): string {
  return looseName(s.replace(/\.\d+$/, '').replace(/^(mi|mat|m|mtl)[_\-\s]+/i, '').replace(/[_\-\s]+(inst|instance|mat|mtl)$/i, ''));
}

/** Texture role from a key or a texture name. Order matters: packed maps before single channels. */
export function roleOf(text: string): TexRole | null {
  const t = text.toLowerCase();
  const tokens = t.split(/[^a-z0-9]+/).filter(Boolean);
  const last = tokens[tokens.length - 1] ?? '';
  const has = (re: RegExp) => re.test(t);
  if (tokens.some((x) => ['orm', 'mra', 'rma', 'mro', 'packed'].includes(x)) || has(/occlusionroughnessmetal/)) return 'ormMap';
  // MRAE (metal, rough, AO, emissive packed): only the roughness sits where three.js reads it (G)
  if (tokens.includes('mrae')) return 'roughnessMap';
  if (has(/normal|bump/) || ['n', 'nm', 'nrm', 'norm'].includes(last)) return 'normalMap';
  if (has(/rough|gloss/) || ['r', 'rgh'].includes(last)) return 'roughnessMap';
  if (has(/metal/) || ['m', 'mtl'].includes(last)) return 'metalnessMap';
  if (has(/emissi|emit|glow/) || ['e', 'em'].includes(last)) return 'emissiveMap';
  if (has(/occlusion|\bao\b/) || last === 'ao') return 'aoMap';
  if (has(/diffuse|albedo|basecolou?r|base_colou?r|colou?r|tint/) || ['d', 'df', 'diff', 'bc', 'c', 'col', 'alb'].includes(last)) return 'map';
  return null;
}

interface Ctx { material: string | null; keyPath: string[] }

/** Is this object key a material name holder ("Materials": {...} → its children are material names)? */
const MATERIAL_LIST_KEY = /^(materials?|mats|materialslots|materialinstances|slots)$/i;
const NAME_KEYS = ['name', 'materialname', 'material', 'slotname', 'materialslotname'];

/**
 * Build the material → textures table from a sidecar JSON (any shape) and the list of texture files that
 * came with the model (pack-relative paths). A texture is referenced when a string in the JSON ends with
 * its file name or its name without extension (tools often write engine paths like "/Game/…/T_Body_D").
 */
export function buildMaterialTable(sidecar: unknown, texturePaths: readonly string[], materialNames: readonly string[] = []): MaterialTable {
  const byStem = new Map<string, string>();
  for (const p of texturePaths) { byStem.set(looseName(stem(p)), p); byStem.set(looseName(base(p)), p); }
  const resolve = (s: string): string | null => {
    const tail = s.split(/[\\/]/).pop() ?? s;
    const k1 = looseName(tail), k2 = looseName(tail.replace(/\.[^.]+$/, '')), k3 = looseName(tail.split('.')[0] ?? tail);
    return byStem.get(k1) ?? byStem.get(k2) ?? byStem.get(k3) ?? null;
  };
  const table: MaterialTable = {};
  const put = (mat: string, role: TexRole, path: string) => {
    const row = (table[mat] ??= {});
    if (!row[role]) row[role] = path;
  };

  const visit = (v: unknown, ctx: Ctx, depth: number): void => {
    if (depth > 12 || v == null) return;
    if (typeof v === 'string') {
      const path = resolve(v);
      if (!path || !ctx.material) return;
      const key = [...ctx.keyPath].reverse().find((k) => k !== '[]') ?? '';
      const role = roleOf(key) ?? roleOf(stem(path)) ?? 'map';
      put(ctx.material, role, path);
      return;
    }
    // array elements are not keyed: mark the level so a "Materials" parent key is not read as a map of names
    if (Array.isArray(v)) { for (const x of v) visit(x, { ...ctx, keyPath: [...ctx.keyPath, '[]'] }, depth + 1); return; }
    if (typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    // an object that names itself ({ "Name": "M_Body", … }) starts a material context
    let material = ctx.material;
    for (const k of Object.keys(o)) {
      if (NAME_KEYS.includes(k.toLowerCase()) && typeof o[k] === 'string' && !resolve(o[k] as string)) { material = o[k] as string; break; }
    }
    const parentKey = ctx.keyPath[ctx.keyPath.length - 1] ?? '';
    for (const [k, child] of Object.entries(o)) {
      // children of a "Materials" map — or top-level keys that match a glTF material — are material names
      const isMatName = MATERIAL_LIST_KEY.test(parentKey)
        || matchName(k, materialNames) !== null
        || (depth === 0 && materialNames.length === 0 && !MATERIAL_LIST_KEY.test(k));
      const childMat = isMatName && child && typeof child === 'object' ? k : material;
      visit(child, { material: childMat, keyPath: [...ctx.keyPath, k] }, depth + 1);
    }
  };
  visit(sidecar, { material: null, keyPath: [] }, 0);

  // Fallback / complement for textures the JSON did not reference. Export tools often name textures
  // <part>_<role> ("hair_df", "mask_nm") with the unprefixed set ("df", "nm") for the main body:
  //  · a prefixed group goes to the material whose name contains the part ("hair" → "MI_Jett_Hair");
  //  · the unprefixed group goes to every material no group claimed (except eyes/glass/lenses).
  const used = new Set(Object.values(table).flatMap((r) => Object.values(r)));
  const groups = new Map<string, string[]>();
  for (const p of texturePaths) {
    if (used.has(p)) continue;
    const st = stem(p).toLowerCase().replace(/^(t|tex|tx)[_\-\s]+/, '');
    const m = /^(.*?)[_\-\s]*([a-z]{1,5})$/.exec(st);
    const part = m && roleOf(m[2]!) ? m[1]! : st;
    const list = groups.get(part) ?? []; list.push(p); groups.set(part, list);
  }
  const claimed = new Set(Object.keys(table));
  const assign = (mat: string, files: readonly string[]) => { for (const p of files) put(mat, roleOf(stem(p)) ?? 'map', p); claimed.add(mat); };
  for (const [part, files] of groups) {
    if (!part) continue;
    const core = coreMaterialName(part);
    if (core.length < 2) continue;
    const mats = materialNames.filter((m) => coreMaterialName(m) === core || looseName(m).includes(core));
    for (const mat of mats) assign(mat, files);
  }
  const baseFiles = groups.get('') ?? [];
  if (baseFiles.length) {
    const rest = materialNames.filter((m) => !claimed.has(m) && !/eye|glass|lens|visor|teeth|tooth|tongue/i.test(m));
    for (const mat of rest.length ? rest : materialNames.length === 1 ? materialNames : []) assign(mat, baseFiles);
  }
  // a single-material model takes every texture still unplaced
  if (materialNames.length === 1) {
    const placed = new Set(Object.values(table).flatMap((r) => Object.values(r)));
    assign(materialNames[0]!, texturePaths.filter((p) => !placed.has(p)));
  }
  return table;
}

/**
 * Image paths a sidecar references for THIS model's materials, exactly as written (relative to the
 * sidecar's folder, possibly climbing out of it: "../attachments/reddot/reddot_df.png"). Export tools
 * share attachment / eye / companion textures between models that way, so those files are not under the
 * model's own folder and a folder scan misses them. Only entries that name one of `materialNames` are
 * read — a sidecar can also list other models' materials (e.g. every gun an arms rig can hold).
 */
export function sidecarTextureRefs(sidecar: unknown, materialNames: readonly string[]): string[] {
  const out = new Set<string>();
  const collect = (v: unknown, depth: number): void => {
    if (depth > 6 || v == null) return;
    if (typeof v === 'string') { if (IMAGE_EXT.test(v) && /[\\/]/.test(v)) out.add(v.replace(/\\/g, '/')); return; }
    if (Array.isArray(v)) { for (const x of v) collect(x, depth + 1); return; }
    if (typeof v === 'object') for (const x of Object.values(v as Record<string, unknown>)) collect(x, depth + 1);
  };
  const visit = (v: unknown, depth: number): void => {
    if (depth > 12 || v == null || typeof v !== 'object') return;
    if (Array.isArray(v)) { for (const x of v) visit(x, depth + 1); return; }
    const o = v as Record<string, unknown>;
    const nameKey = Object.keys(o).find((k) => NAME_KEYS.includes(k.toLowerCase()) && typeof o[k] === 'string');
    if (nameKey && matchName(o[nameKey] as string, materialNames) !== null) { collect(o, 0); return; }
    for (const [k, child] of Object.entries(o)) {
      if (child && typeof child === 'object' && !Array.isArray(child) && matchName(k, materialNames) !== null) collect(child, 0);
      else visit(child, depth + 1);
    }
  };
  visit(sidecar, 0);
  return [...out];
}

/** Resolve "a/b/../c/./d.png" style segments (no leading-root escape: extra ".." are dropped). */
export function normalizeRelPath(p: string): string {
  const out: string[] = [];
  for (const seg of p.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop(); else out.push(seg);
  }
  return out.join('/');
}

// ── sidecar fixups: parts the tool assembles at view time ─────────────────────────────────────────
// Besides textures, a sidecar can say how loose parts go together: a static mesh that belongs on a bone
// (a magazine, a sight, a face mesh) and materials that are helpers, not surfaces (VFX guides). Without
// them a gun shows its magazine lying at the origin and a prop shows its helper planes.

/** Hang node `object` on bone `bone` (looked up under `target` when given) at a local offset / rotation. */
export interface AttachSpec { readonly object: string; readonly bone: string; readonly target?: string; readonly pos?: readonly [number, number, number]; readonly rotDeg?: readonly [number, number, number] }
export interface SlotFixups { readonly attach?: readonly AttachSpec[]; readonly hideMaterials?: readonly string[] }

const num3 = (v: unknown): [number, number, number] | undefined => {
  if (Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x))) return [v[0], v[1], v[2]];
  if (v && typeof v === 'object') {
    const o = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k.toLowerCase(), x]));
    if ([o.x, o.y, o.z].every((x) => typeof x === 'number' && Number.isFinite(x))) return [o.x as number, o.y as number, o.z as number];
  }
  return undefined;
};
const lowerKeys = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k.toLowerCase(), x])) : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

/** Read the model's OWN (top-level) fixups from a sidecar: `constraints` that put an object on a bone,
 *  and `materials` whose type marks them disabled. Nested lists (another model's parts) are not read. */
export function sidecarFixups(sidecar: unknown): SlotFixups {
  const top = lowerKeys(sidecar);
  const attach: AttachSpec[] = [];
  for (const c of Array.isArray(top.constraints) ? top.constraints : []) {
    const o = lowerKeys(c);
    const object = str(o.sourceobject) ?? str(o.object), bone = str(o.bone);
    if (!object || !bone) continue;
    const pos = num3(o.offset) ?? num3(o.position), rotDeg = num3(o.rotation);
    attach.push({ object, bone, ...(str(o.targetobject) ? { target: str(o.targetobject) } : {}), ...(pos ? { pos } : {}), ...(rotDeg ? { rotDeg } : {}) });
  }
  const hideMaterials: string[] = [];
  for (const m of Array.isArray(top.materials) ? top.materials : []) {
    const o = lowerKeys(m);
    const name = str(o.name), type = str(o.type);
    if (name && type && /^disabled?/i.test(type)) hideMaterials.push(name);
  }
  return { ...(attach.length ? { attach } : {}), ...(hideMaterials.length ? { hideMaterials } : {}) };
}

/** How long a weapon's actions take in play (seconds; shots per second). Dumped motion clips are often
 *  several times longer than the action they show, so playback is fitted to these when known. */
export interface WeaponTiming { readonly equipS?: number; readonly reloadS?: number; readonly fireRate?: number }
const pos = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
/** Read `settings.{EquipLength, ReloadLength, FireRate}` from a weapon sidecar. */
export function sidecarTiming(sidecar: unknown): WeaponTiming | undefined {
  const s = lowerKeys(lowerKeys(sidecar).settings);
  return cleanTiming({ equipS: s.equiplength, reloadS: s.reloadlength, fireRate: s.firerate });
}
export function cleanTiming(v: unknown): WeaponTiming | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Record<string, unknown>;
  const equipS = pos(r.equipS), reloadS = pos(r.reloadS), fireRate = pos(r.fireRate);
  if (equipS == null && reloadS == null && fireRate == null) return undefined;
  return { ...(equipS != null ? { equipS } : {}), ...(reloadS != null ? { reloadS } : {}), ...(fireRate != null ? { fireRate } : {}) };
}
/** Playback speed per motion slot so a clip of `durations[slot]` seconds fits the weapon's real timing:
 *  equip / reload fill their own length; everything else follows the same ratio (a gun's clips share one
 *  export rate). 1 when nothing is known; never slower than authored, never absurdly fast. */
export function clipTimeScales(durations: Readonly<Record<string, number>>, timing: WeaponTiming | undefined): Record<string, number> {
  const fit = (dur: number | undefined, target: number | undefined) => (dur && target ? Math.min(8, Math.max(1, dur / target)) : undefined);
  const equip = fit(durations.equip, timing?.equipS), reload = fit(durations.reload, timing?.reloadS);
  const base = reload ?? equip ?? 1;
  const out: Record<string, number> = {};
  for (const k of Object.keys(durations)) out[k] = k === 'equip' ? equip ?? base : k === 'reload' ? reload ?? base : base;
  return out;
}

/** How a first-person rig holds each weapon: the bone it rides and the rotation (degrees, XYZ) that turns
 *  the weapon's own axes into that bone's. Keyed by weapon id; rigs list this per held item because a
 *  knife and a rifle sit differently on the same bone. */
export interface HeldSpec { readonly bone?: string; readonly rotDeg?: readonly [number, number, number] }
export type HeldTable = Record<string, HeldSpec>;

/** Read `held.items.<weapon id>.{bone, rotation}` from a first-person sidecar. Empty when absent. */
export function sidecarHeld(sidecar: unknown): HeldTable {
  const items = lowerKeys(lowerKeys(lowerKeys(sidecar).held).items);
  const out: HeldTable = {};
  for (const [id, v] of Object.entries(items)) {
    const o = lowerKeys(v);
    const bone = str(o.bone), rotDeg = num3(o.rotation);
    if (bone || rotDeg) out[id] = { ...(bone ? { bone } : {}), ...(rotDeg ? { rotDeg } : {}) };
  }
  return out;
}
export function cleanHeld(v: unknown): HeldTable | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: HeldTable = {};
  for (const [id, x] of Object.entries(v as Record<string, unknown>)) {
    const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    const bone = str(r.bone), rotDeg = num3(r.rotDeg);
    if (bone || rotDeg) out[id.toLowerCase()] = { ...(bone ? { bone } : {}), ...(rotDeg ? { rotDeg } : {}) };
  }
  return Object.keys(out).length ? out : undefined;
}

/** Validate stored fixups (pack.json): keep well-formed entries only. Undefined when nothing remains. */
export function cleanFixups(v: unknown): SlotFixups | undefined {
  const o = lowerKeys(v);
  const attach: AttachSpec[] = [];
  for (const a of Array.isArray(o.attach) ? o.attach : []) {
    const r = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>;
    const object = str(r.object), bone = str(r.bone);
    if (!object || !bone) continue;
    const pos = num3(r.pos), rotDeg = num3(r.rotDeg);
    attach.push({ object, bone, ...(str(r.target) ? { target: str(r.target) } : {}), ...(pos ? { pos } : {}), ...(rotDeg ? { rotDeg } : {}) });
  }
  const hide = (Array.isArray(o.hidematerials) ? o.hidematerials : []).filter((x): x is string => typeof x === 'string' && !!x);
  if (!attach.length && !hide.length) return undefined;
  return { ...(attach.length ? { attach } : {}), ...(hide.length ? { hideMaterials: hide } : {}) };
}

/** Find the sidecar row for a glTF material name: exact, then loose, then core (prefix/suffix-free). */
export function matchName(name: string, candidates: readonly string[]): string | null {
  if (candidates.includes(name)) return name;
  const l = looseName(name);
  const byLoose = candidates.find((c) => looseName(c) === l);
  if (byLoose) return byLoose;
  const c0 = coreMaterialName(name);
  if (c0.length < 2) return null;
  return candidates.find((c) => coreMaterialName(c) === c0) ?? null;
}

/** Validate a stored table (pack.json): keep only string paths under known roles. */
export function cleanMaterialTable(v: unknown): MaterialTable | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: MaterialTable = {};
  for (const [mat, row] of Object.entries(v as Record<string, unknown>)) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const r: MaterialTextures = {};
    for (const role of TEX_ROLES) {
      const p = (row as Record<string, unknown>)[role];
      if (typeof p === 'string' && IMAGE_EXT.test(p) && !p.includes('..')) r[role] = p;
    }
    if (Object.keys(r).length) out[mat] = r;
  }
  return Object.keys(out).length ? out : undefined;
}
