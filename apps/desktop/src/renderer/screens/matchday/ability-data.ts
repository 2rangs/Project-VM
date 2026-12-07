// Precise ability identification + per-agent visual style, from the committed @pv/game-data bundle.
//
// The engine names an ability by its game-data id, "<agent-slug>:<slot>" (e.g. "omen:Ability2",
// "kay-o:Grenade") — see packages/ability-engine/src/types.ts and round-simulator `abilityUsed`.
// The old keyword heuristic (abilityKindOf in models.ts) matched words like "smoke"/"wall" in that
// id, but a real id carries NO such word, so it classed almost everything as "orb". Here we resolve
// the id against the real effect table: effectTypes / blocksVision give the kind, and params give the
// radius (metres) and duration (ms) so the renderer never hard-codes a value the data already has.
//
// This module is PURE (no three.js, no DOM, no JSON import): it takes the effect rows as input and is
// unit-tested directly. The app builds the index from the bundled JSON in ./ability-data-bundle.ts.

import type { AbilityKind } from './models.ts';

// ── game-data row shapes (the subset we read; see packages/game-data/src/types.ts AbilityEffect) ──

export interface AbilityParams {
  readonly radiusMeters?: number | null;
  readonly durationMs?: number | null;
  readonly blocksVision?: boolean | null;
}
export interface AbilityEffectRow {
  readonly abilityId: string;
  readonly agentName?: string;
  readonly slot?: string;
  readonly name?: string;
  readonly effectTypes?: readonly string[];
  readonly params?: AbilityParams | null;
}

/** Everything the renderer needs to draw one ability use, resolved from the engine id. */
export interface AbilityInfo {
  readonly abilityId: string;
  readonly agentSlug: string;
  readonly slot: string;
  readonly name: string;
  readonly kind: AbilityKind;
  readonly effectTypes: readonly string[];
  readonly blocksVision: boolean;
  /** Effect radius in metres (game-data), or null when the data has none. */
  readonly radiusM: number | null;
  /** Effect duration in ms (game-data), or null when the data has none. */
  readonly durationMs: number | null;
}

// ── slug / id normalisation (mirrors @pv/game-data normalizeAgentSlug so both branches agree) ──

const AGENT_SLUG_ALIASES: Readonly<Record<string, string>> = { kayo: 'kay-o', 'kay/o': 'kay-o', 'kay-o': 'kay-o' };

/** Canonical agent slug: lower-case, keep letters/digits/slash/hyphen, apply the KAY/O alias. */
export function normAgentSlug(slug: string): string {
  const lower = (slug ?? '').trim().toLowerCase().replace(/[^a-z0-9/-]/g, '');
  return AGENT_SLUG_ALIASES[lower] ?? lower;
}

/** Split an engine ability id "<slug>:<slot>" into its (normalised) agent slug and slot. */
export function parseAbilityId(abilityId: string): { slug: string; slot: string } {
  const id = (abilityId ?? '').trim();
  const i = id.lastIndexOf(':');
  if (i < 0) return { slug: normAgentSlug(id), slot: '' };
  return { slug: normAgentSlug(id.slice(0, i)), slot: id.slice(i + 1) };
}

// ── kind classification ───────────────────────────────────────────────────────────────────────

/**
 * Which placeholder kind an ability is, from its game-data effectTypes (the authoritative signal),
 * falling back to the ability name only where the data is incomplete (e.g. Cypher's Cyber Cage ships
 * empty effectTypes but is a vision cage). Precedence smoke > wall > area(molly) > flash > orb.
 */
export function classifyKind(effectTypes: readonly string[] | undefined, name: string | undefined, blocksVision: boolean | null | undefined): AbilityKind {
  const t = new Set((effectTypes ?? []).map((s) => s.toLowerCase()));
  if (t.has('smoke') || blocksVision === true) return 'smoke';
  if (t.has('wall')) return 'wall';
  if (t.has('molly')) return 'area';
  if (t.has('flash')) return 'flash';
  // Name fallback ONLY when the data gives NO classifying effect type at all (e.g. Cypher's Cyber Cage
  // ships empty effectTypes but is a vision cage). An ability that HAS other effect types (movement,
  // recon, slow, heal, …) is a device/utility → 'orb'; we must not let its name (e.g. Omen's "Shrouded
  // Step") override that, so the name is only consulted for a truly empty effect list.
  if (t.size === 0) {
    const n = (name ?? '').toLowerCase();
    if (/cage|cove|cloud|smoke|screen|dome|nebula|ruse/.test(n)) return 'smoke';
    if (/wall|barrier|divide|curtain|tide/.test(n)) return 'wall';
    if (/molly|incend|snake|fire|burn|hot.?hand|blaze|mosh/.test(n)) return 'area';
    if (/flash|blind|dazzle|curveball|paranoia|flashpoint/.test(n)) return 'flash';
  }
  return 'orb';
}

function toInfo(e: AbilityEffectRow): AbilityInfo {
  const { slug, slot } = parseAbilityId(e.abilityId);
  const p = e.params ?? {};
  const radiusM = typeof p.radiusMeters === 'number' && Number.isFinite(p.radiusMeters) ? p.radiusMeters : null;
  const durationMs = typeof p.durationMs === 'number' && Number.isFinite(p.durationMs) ? p.durationMs : null;
  const blocksVision = p.blocksVision === true;
  return {
    abilityId: e.abilityId, agentSlug: slug, slot: e.slot ?? slot, name: e.name ?? '',
    kind: classifyKind(e.effectTypes, e.name, blocksVision),
    effectTypes: e.effectTypes ?? [], blocksVision, radiusM, durationMs,
  };
}

/** An index for O(1) lookup of an engine ability id → AbilityInfo. Keyed by the normalised id. */
export type AbilityIndex = ReadonlyMap<string, AbilityInfo>;

/** Build the lookup index from the game-data effect rows. */
export function buildAbilityIndex(effects: readonly AbilityEffectRow[]): AbilityIndex {
  const m = new Map<string, AbilityInfo>();
  for (const e of effects) {
    if (!e?.abilityId) continue;
    const info = toInfo(e);
    m.set(`${info.agentSlug}:${info.slot}`, info);
    m.set(e.abilityId.trim().toLowerCase(), info); // raw-id fallback (e.g. "kayo:Grenade")
  }
  return m;
}

// ── ability-name → (agent, kind) index (for the model-import wizard's ability folders) ───────────
// A dumped skill model lives in a folder named after the ability ("owl-drone", "toxic-screen"), not an
// engine id. The wizard resolves that name to the casting agent's slug + our placeholder kind so the
// model fills "<agent>:<kind>" instead of clobbering a generic prop slot. Pure; the bundle builds it.

/** One resolved ability subject for a folder/file name: the casting agent and the placeholder kind. */
export interface AbilitySubject { readonly agentSlug: string; readonly kind: AbilityKind; readonly name: string }
export type AbilityNameIndex = ReadonlyMap<string, AbilitySubject>;

/** Collapse an ability name to a comparison key: lower-case alphanumerics only ("Owl Drone"→"owldrone",
 *  "Toxic Screen"→"toxicscreen", "owl-drone"→"owldrone"). */
export function normAbilityName(name: string): string {
  return (name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Build a name → {agentSlug, kind} index from the effect rows, for resolving ability model folders. */
export function buildAbilityNameIndex(effects: readonly AbilityEffectRow[]): AbilityNameIndex {
  const m = new Map<string, AbilitySubject>();
  for (const e of effects) {
    if (!e?.name) continue;
    const info = toInfo(e);
    const key = normAbilityName(info.name);
    if (key && !m.has(key)) m.set(key, { agentSlug: info.agentSlug, kind: info.kind, name: info.name });
  }
  return m;
}

/** Resolve a folder/file name (e.g. "owl-drone", "owl_drone_v2") against the ability-name index: exact
 *  normalised match first, then the longest indexed name the token blob contains. Null when unknown. */
export function lookupAbilityByName(index: AbilityNameIndex, rawName: string | null | undefined): AbilitySubject | null {
  const key = normAbilityName(rawName ?? '');
  if (!key) return null;
  const exact = index.get(key);
  if (exact) return exact;
  let best: AbilitySubject | null = null, bestLen = 0;
  for (const [name, subj] of index) {
    if (name.length >= 4 && name.length > bestLen && key.includes(name)) { best = subj; bestLen = name.length; }
  }
  return best;
}

/** Resolve an engine ability id against the index, or null when it is unknown. */
export function lookupAbility(index: AbilityIndex, abilityId: string | null | undefined): AbilityInfo | null {
  if (!abilityId) return null;
  const { slug, slot } = parseAbilityId(abilityId);
  return index.get(`${slug}:${slot}`) ?? index.get(abilityId.trim().toLowerCase()) ?? null;
}

// ── per-agent visual style ──────────────────────────────────────────────────────────────────────
// Our own procedural look per agent (no game texture/effect is reproduced): a base tint, a brighter
// rim/edge tint, and a texture family the 2D tokens and 3D volumes read. Agents not listed fall back
// to the per-kind default, so every ability still renders.

export type AbilityTexture = 'plain' | 'nebula' | 'toxic' | 'water' | 'fire' | 'wind' | 'cage' | 'ice' | 'shadow';

export interface AbilityStyle {
  /** Base fill colour. */
  readonly color: number;
  /** Brighter rim / edge colour. */
  readonly edge: number;
  /** Texture family (drives the 2D border pattern and the 3D surface feel). */
  readonly texture: AbilityTexture;
  /** Base fill opacity (0..1). */
  readonly opacity: number;
}

interface Theme { readonly color: number; readonly edge: number; readonly texture: AbilityTexture }

/** Agent theme colours — e.g. Omen's dark violet shadow, Viper's toxic green, Jett's white wind. */
export const AGENT_THEME: Readonly<Record<string, Theme>> = {
  omen: { color: 0x4a2d6b, edge: 0x8a5cc4, texture: 'shadow' },
  brimstone: { color: 0xe0863a, edge: 0xffd08a, texture: 'plain' },
  astra: { color: 0x7d4fc4, edge: 0xc9a6ff, texture: 'nebula' },
  viper: { color: 0x37a24c, edge: 0x7cff8a, texture: 'toxic' },
  harbor: { color: 0x2f8fd0, edge: 0x9fd8ff, texture: 'water' },
  clove: { color: 0xd25fa6, edge: 0xffb0e8, texture: 'plain' },
  jett: { color: 0xd7e3ef, edge: 0xffffff, texture: 'wind' },
  'kay-o': { color: 0x8f9eb0, edge: 0xd6e4ff, texture: 'plain' },
  cypher: { color: 0x37c4c4, edge: 0x9af4f4, texture: 'cage' },
  sage: { color: 0x5fcfe0, edge: 0xbff0f8, texture: 'ice' },
  phoenix: { color: 0xff5a2e, edge: 0xffb060, texture: 'fire' },
  deadlock: { color: 0x6fe0d0, edge: 0xb6fff2, texture: 'ice' },
  killjoy: { color: 0x2fd0b0, edge: 0x9affe6, texture: 'plain' },
  // the rest of the roster, so any comp's utility reads as its agent (per-map comps field them all)
  sova: { color: 0x3f8fe0, edge: 0xa8d4ff, texture: 'plain' },
  breach: { color: 0xe07a2a, edge: 0xffc27a, texture: 'fire' },
  skye: { color: 0x5fbf5a, edge: 0xc4f2a8, texture: 'plain' },
  fade: { color: 0x3b3550, edge: 0x9a86d0, texture: 'shadow' },
  gekko: { color: 0x9be04a, edge: 0xe2ffb0, texture: 'toxic' },
  tejo: { color: 0xd9a441, edge: 0xffe2a0, texture: 'plain' },
  chamber: { color: 0xc9a85a, edge: 0xfff0c0, texture: 'plain' },
  vyse: { color: 0x9aa3b8, edge: 0xe6ecff, texture: 'cage' },
  veto: { color: 0x7f8fa8, edge: 0xd2dcf0, texture: 'plain' },
  raze: { color: 0xff8a2a, edge: 0xffd080, texture: 'fire' },
  reyna: { color: 0xa23cc8, edge: 0xe6a0ff, texture: 'shadow' },
  yoru: { color: 0x3a56d8, edge: 0x9fb4ff, texture: 'nebula' },
  neon: { color: 0x3fb6ff, edge: 0xb8ecff, texture: 'plain' },
  iso: { color: 0x8a5cff, edge: 0xd2c0ff, texture: 'nebula' },
  waylay: { color: 0xf2e6a0, edge: 0xffffff, texture: 'wind' },
  hush: { color: 0x6c6f8a, edge: 0xc8cae0, texture: 'shadow' },
  miks: { color: 0x3fd0a8, edge: 0xb0ffe8, texture: 'water' },
};

const KIND_DEFAULT: Readonly<Record<AbilityKind, Theme>> = {
  smoke: { color: 0xb8c4d0, edge: 0xe4ecf4, texture: 'plain' },
  wall: { color: 0x6aa0ff, edge: 0xbcd4ff, texture: 'plain' },
  area: { color: 0xff7a2e, edge: 0xffb060, texture: 'fire' },
  flash: { color: 0xffffff, edge: 0xffffff, texture: 'plain' },
  orb: { color: 0x9fb0c0, edge: 0xdfe8f0, texture: 'plain' },
};

const KIND_OPACITY: Readonly<Record<AbilityKind, number>> = { smoke: 0.82, wall: 0.4, area: 0.45, flash: 0.95, orb: 0.95 };

/**
 * The style for an agent's ability of a given kind. The agent theme sets the colour family (so Omen's
 * smoke, wall and molly all read as Omen); a flash is forced near-white (it is a light burst) but keeps
 * the agent's rim tint. Unknown agents fall back to the per-kind default.
 */
export function styleFor(agentSlug: string | null | undefined, kind: AbilityKind): AbilityStyle {
  const theme = AGENT_THEME[normAgentSlug(agentSlug ?? '')] ?? KIND_DEFAULT[kind];
  const opacity = KIND_OPACITY[kind];
  if (kind === 'flash') return { color: 0xffffff, edge: theme.edge, texture: theme.texture, opacity };
  return { color: theme.color, edge: theme.edge, texture: theme.texture, opacity };
}

/** Agent slugs we ship a bespoke theme for (for tests / the credits screen). */
export function themedAgents(): string[] { return Object.keys(AGENT_THEME); }
