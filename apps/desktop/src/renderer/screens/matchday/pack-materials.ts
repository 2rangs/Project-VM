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

  // Fallback / complement: a texture never referenced in the JSON is matched to a glTF material by name
  // ("T_Body_D.png" → material "M_Body"), when there are material names to match against.
  const used = new Set(Object.values(table).flatMap((r) => Object.values(r)));
  for (const p of texturePaths) {
    if (used.has(p)) continue;
    const core = coreMaterialName(stem(p).replace(/^(t|tex|tx)[_\-\s]+/i, '').replace(/[_\-\s]+[a-z]{1,4}$/i, ''));
    const mat = materialNames.find((m) => core.length >= 3 && coreMaterialName(m) === core)
      ?? materialNames.find((m) => { const c = coreMaterialName(m); return c.length >= 3 && core.length >= 3 && (core.includes(c) || c.includes(core)); });
    if (mat) put(mat, roleOf(stem(p)) ?? 'map', p);
  }
  // one material, no names matched → everything goes on it
  if (Object.keys(table).length === 0 && materialNames.length === 1) {
    for (const p of texturePaths) put(materialNames[0]!, roleOf(stem(p)) ?? 'map', p);
  }
  return table;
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
