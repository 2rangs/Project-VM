// Pluggable model registry: a manifest (written by scripts/fetch-models.mjs) can point the team
// cams at external glTF assets for agents, weapon classes and props. When no manifest is present, or
// an entry is missing or malformed, the renderer falls back to the original procedural models in
// ./models.ts — so the app always runs, with or without downloaded assets.
//
// IMPORTANT (licensing): this registry never ships or references any copyrighted game asset. Every
// external entry MUST carry a licence (CC0 / CC-BY / … ) recorded by the fetch script; an entry with
// no licence is dropped here at load time. The binaries live in assets/models/ (gitignored); only the
// manifest schema and these resolvers are committed. See docs/handoff/models-asset-pipeline.md.
//
// This module is PURE (no three.js, no DOM): it parses and validates a manifest and decides which
// source a given agent / weapon / prop should use at a given graphics quality. The actual glTF load
// and skeleton retarget live in ./models-external.ts; the procedural build lives in ./models.ts.

import { WEAPON_CLASSES, type WeaponClass, type AbilityKind, type ProceduralDetail } from './models.ts';
export type { ProceduralDetail };

// ── graphics quality ────────────────────────────────────────────────────────────────────────

/** Graphics quality tier (matches the app's auto-detected low/medium/high; see docs/handoff/lowspec.md).
 *  - low:    3D is off entirely (the cams show 2D only). The registry is never consulted.
 *  - medium: low-poly LOD and small textures — a downloaded model's `lods` entry, else procedural 'medium'.
 *  - high:   full detail — a downloaded model's base file, else procedural 'high'. */
export type GraphicsQuality = 'low' | 'medium' | 'high';
export const GRAPHICS_QUALITIES: readonly GraphicsQuality[] = ['low', 'medium', 'high'];

/** Procedural level of detail, chosen from the quality when no external model is used.
 *  (The type is owned by models.ts and re-exported above.) */
export function proceduralDetailFor(q: GraphicsQuality): ProceduralDetail {
  return q === 'high' ? 'high' : 'medium';
}

// ── manifest schema (what scripts/fetch-models.mjs writes to assets/models/manifest.json) ─────

/** SPDX-style licence identifiers the pipeline accepts. Anything else is rejected at fetch time and
 *  (defensively) dropped at load time: the demo only carries assets we have the right to use. */
export const ALLOWED_LICENCES: readonly string[] = [
  'CC0-1.0', 'CC-BY-4.0', 'CC-BY-3.0', 'CC-BY-SA-4.0', 'CC-BY-SA-3.0', 'MIT', 'Apache-2.0',
];
export function isAllowedLicence(id: unknown): id is string {
  return typeof id === 'string' && ALLOWED_LICENCES.includes(id);
}

/** Provenance recorded for every external asset (for docs/LICENSE_AUDIT.md and the in-app credits). */
export interface AssetLicence {
  readonly licence: string;        // SPDX id, must be in ALLOWED_LICENCES
  readonly source: string;         // URL the asset was downloaded from
  readonly author?: string;        // creator, for CC-BY attribution
  readonly attribution?: string;   // the exact attribution line to show, when the licence requires it
  readonly title?: string;         // asset title
}

/** Bone-name map from our 13-bone rig (keys are BONE names in ./models.ts) to the external skeleton's
 *  bone names, plus coarse orientation hints. Used by ./models-external.ts to retarget AnimState. */
export interface RetargetConfig {
  /** our-bone-name -> external-bone-name (e.g. { hips: 'mixamorig:Hips', head: 'mixamorig:Head', … }). */
  readonly bones: Readonly<Record<string, string>>;
  /** Uniform scale applied to the loaded model to reach our ~1.8 m operator height. Default 1. */
  readonly scale?: number;
  /** Degrees to rotate the model about +Y so it faces +X (our forward). Default 0. */
  readonly yawDeg?: number;
  /** Named glTF animation clips to use for our states, when the model ships clips instead of a bone rig. */
  readonly clips?: Readonly<Partial<Record<AnimClipName, string>>>;
}
/** The clip names we can drive from an external glTF (a subset of AnimStateName; see models.ts). */
export type AnimClipName = 'idle' | 'walk' | 'run' | 'crouch' | 'aim' | 'shoot' | 'reload' | 'plant' | 'defuse' | 'death';

/** One external model entry. `file` is relative to assets/models/. `lods[0]` is the medium-quality file. */
export interface ModelEntry {
  readonly file: string;
  readonly licence: AssetLicence;
  /** 'humanoid' retargets via `retarget`; 'static' is placed as-is (weapons, props); 'none' disables. */
  readonly skeleton?: 'humanoid' | 'static' | 'none';
  readonly retarget?: RetargetConfig;
  /** Lower-detail files for medium quality (smaller textures / decimated mesh). lods[0] = medium. */
  readonly lods?: readonly string[];
  /** Approximate triangle count of the base file (for the perf budget / sanity checks). */
  readonly tris?: number;
}

export interface ModelManifest {
  readonly version: number;
  readonly generatedAt?: string;
  /** Agent id (game-data) -> external humanoid model. */
  readonly agents?: Readonly<Record<string, ModelEntry>>;
  /** Weapon class -> external static model. */
  readonly weapons?: Readonly<Partial<Record<WeaponClass, ModelEntry>>>;
  /** Prop key ('spike' or an AbilityKind) -> external static model. */
  readonly props?: Readonly<Partial<Record<string, ModelEntry>>>;
}

export const MANIFEST_VERSION = 1;
/** Prop keys the registry understands (spike + the five ability kinds). */
export const PROP_KEYS: readonly string[] = ['spike', 'smoke', 'wall', 'area', 'flash', 'orb'];

// ── validation / normalisation ────────────────────────────────────────────────────────────────
// Parsing is total and defensive: any malformed field drops just that entry (never throws), so a
// corrupt or partial manifest can only ever reduce us to the procedural fallback, never crash.

function str(v: unknown): string | undefined { return typeof v === 'string' && v.length > 0 ? v : undefined; }
function num(v: unknown): number | undefined { return typeof v === 'number' && Number.isFinite(v) ? v : undefined; }

function parseLicence(v: unknown): AssetLicence | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!isAllowedLicence(o.licence)) return null;
  const source = str(o.source);
  if (!source) return null;
  return {
    licence: o.licence, source,
    author: str(o.author), attribution: str(o.attribution), title: str(o.title),
  };
}

function parseRetarget(v: unknown): RetargetConfig | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const bones: Record<string, string> = {};
  if (o.bones && typeof o.bones === 'object') {
    for (const [k, val] of Object.entries(o.bones as Record<string, unknown>)) { const s = str(val); if (s) bones[k] = s; }
  }
  const clips: Partial<Record<AnimClipName, string>> = {};
  if (o.clips && typeof o.clips === 'object') {
    for (const [k, val] of Object.entries(o.clips as Record<string, unknown>)) { const s = str(val); if (s) clips[k as AnimClipName] = s; }
  }
  return { bones, scale: num(o.scale), yawDeg: num(o.yawDeg), clips: Object.keys(clips).length ? clips : undefined };
}

function parseEntry(v: unknown): ModelEntry | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const file = str(o.file);
  if (!file) return null;
  const licence = parseLicence(o.licence);
  if (!licence) return null; // no licence → never used
  const lods = Array.isArray(o.lods) ? o.lods.map(str).filter((s): s is string => !!s) : undefined;
  const sk = o.skeleton;
  const skeleton = sk === 'humanoid' || sk === 'static' || sk === 'none' ? sk : undefined;
  return { file, licence, skeleton, retarget: parseRetarget(o.retarget), lods: lods?.length ? lods : undefined, tris: num(o.tris) };
}

function parseRecord(v: unknown, keyOk: (k: string) => boolean): Record<string, ModelEntry> {
  const out: Record<string, ModelEntry> = {};
  if (v && typeof v === 'object') {
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (!keyOk(k)) continue;
      const e = parseEntry(val);
      if (e) out[k] = e;
    }
  }
  return out;
}

/** Parse an unknown value (e.g. JSON.parse of manifest.json) into a ModelRegistry. Never throws. */
export function parseManifest(v: unknown): ModelManifest {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    version: num(o.version) ?? MANIFEST_VERSION,
    generatedAt: str(o.generatedAt),
    agents: parseRecord(o.agents, () => true),
    weapons: parseRecord(o.weapons, (k) => (WEAPON_CLASSES as readonly string[]).includes(k)) as Record<WeaponClass, ModelEntry>,
    props: parseRecord(o.props, (k) => PROP_KEYS.includes(k)),
  };
}

// ── registry / resolver ────────────────────────────────────────────────────────────────────────

/** What a resolver returns for one slot: either an external file to load, or the procedural fallback. */
export type ResolvedModel =
  | { readonly kind: 'external'; readonly entry: ModelEntry; readonly file: string }
  | { readonly kind: 'procedural'; readonly detail: ProceduralDetail };

export class ModelRegistry {
  private readonly m: ModelManifest;
  private constructor(m: ModelManifest) { this.m = m; }

  static empty(): ModelRegistry { return new ModelRegistry({ version: MANIFEST_VERSION }); }
  static from(v: unknown): ModelRegistry { return new ModelRegistry(parseManifest(v)); }

  get manifest(): ModelManifest { return this.m; }
  get hasAny(): boolean {
    return !!(Object.keys(this.m.agents ?? {}).length || Object.keys(this.m.weapons ?? {}).length || Object.keys(this.m.props ?? {}).length);
  }

  /** Every licence the loaded manifest relies on (for the credits screen and the audit doc). */
  licences(): AssetLicence[] {
    const seen = new Set<string>(); const out: AssetLicence[] = [];
    const add = (e?: ModelEntry) => { if (!e) return; const k = `${e.licence.licence}|${e.licence.source}`; if (!seen.has(k)) { seen.add(k); out.push(e.licence); } };
    for (const e of Object.values(this.m.agents ?? {})) add(e);
    for (const e of Object.values(this.m.weapons ?? {})) add(e);
    for (const e of Object.values(this.m.props ?? {})) add(e);
    return out;
  }

  /** Pick the file for an entry at a quality: medium prefers lods[0], high uses the base file. */
  private fileFor(e: ModelEntry, q: GraphicsQuality): string {
    if (q === 'medium' && e.lods && e.lods.length) return e.lods[0]!;
    return e.file;
  }

  /** Resolve the model for an agent id. `q` is never 'low' here (3D is off at low). */
  agent(agentId: string, q: GraphicsQuality): ResolvedModel {
    const e = this.m.agents?.[agentId];
    if (e && q !== 'low') return { kind: 'external', entry: e, file: this.fileFor(e, q) };
    return { kind: 'procedural', detail: proceduralDetailFor(q) };
  }
  weapon(cls: WeaponClass, q: GraphicsQuality): ResolvedModel {
    const e = this.m.weapons?.[cls];
    if (e && q !== 'low') return { kind: 'external', entry: e, file: this.fileFor(e, q) };
    return { kind: 'procedural', detail: proceduralDetailFor(q) };
  }
  prop(key: 'spike' | AbilityKind, q: GraphicsQuality): ResolvedModel {
    const e = this.m.props?.[key];
    if (e && q !== 'low') return { kind: 'external', entry: e, file: this.fileFor(e, q) };
    return { kind: 'procedural', detail: proceduralDetailFor(q) };
  }
}
