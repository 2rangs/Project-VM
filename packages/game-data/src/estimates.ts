// Estimated attributes — the Football Manager rule that every player has a full attribute set.
//
// The VCT box-score dataset rates ten attributes; twelve more (positioning, utility usage, map
// awareness, …) have no direct measurement, and clutch is a flat 0.6 placeholder for everyone. FM
// does not leave holes: researchers estimate every attribute, and what the manager does not know is
// hidden behind scouting knowledge, not by giving everyone the same number. This module does the
// estimating, so the engine reads a real spread and the UI can show the value as a scouting range.
//
// For a missing attribute k of player p (docs/STAT_OUTCOME_MATRIX.md §estimated attributes):
//
//   raw_k(p)  = Σ_j w_kj · z_j(p) + r_k(role)        z_j = (observed_j − 0.6) / 0.144 (dataset scale)
//   s_k(p)    = (raw_k − mean raw_k) / sd raw_k      over the rated population (standardised signal)
//   est_k(p)  = √ρ · s_k(p) + √(1−ρ) · n_k(p)        n ~ N(0,1), fixed per (player, attribute)
//   value     = clamp(0.6 + σ_est · est_k(p), 0.15, 0.97)
//
//   ρ = 0.5 (half of what the attribute is shows up in the box score / role, half is the player's
//   own), σ_est = 0.10 (narrower than measured attributes' 0.144: an estimate regresses to the mean).
//   Mean stays 0.6, so team averages — and the validated engine gates — barely move; the spread is
//   what is new. uncertainty = σ_est·√(1−ρ)·2 ≈ 0.14 (vs ≈ 0.12 median for measured ones).
//
// The individual term n is a hash of (player id, attribute): the same player always gets the same
// estimate, no RNG stream is touched. Set PV_ATTR_ESTIMATES=0 to load the raw dataset (A/B gates).

export const ESTIMATE_MEAN = 0.6;
export const ESTIMATE_SD = 0.1;
export const ESTIMATE_SIGNAL_SHARE = 0.5;
const DATA_SD = 0.144; // the dataset's rank-normal scale for measured attributes
const ROLES = ["duelist", "initiator", "controller", "sentinel"] as const;
type Role = (typeof ROLES)[number];

interface Recipe {
  /** Observed attributes and their weights (z-score units). */
  readonly from: Readonly<Record<string, number>>;
  /** Role prior (z-score units), what the role's job asks of the player. */
  readonly role: Readonly<Partial<Record<Role, number>>>;
  /** Plain-language basis, shown with the estimate. */
  readonly basis: string;
}

/** What each missing attribute is estimated from. weaponPreference is a choice, not a rating: left out. */
export const ESTIMATE_RECIPES: Readonly<Record<string, Recipe>> = {
  movement: { from: { entryAggression: 0.3, aim: 0.3, reaction: 0.2 }, role: { duelist: 0.3 }, basis: "entry aggression, aim, reaction; duelist role" },
  weaponControl: { from: { tracking: 0.4, aim: 0.3, firstBulletAccuracy: 0.2 }, role: {}, basis: "tracking, aim, first-bullet accuracy" },
  positioning: { from: { consistency: 0.3, impact: 0.3, entryAggression: -0.2 }, role: { sentinel: 0.2 }, basis: "consistency, impact, restraint; sentinel role" },
  utilityUsage: { from: { impact: 0.25, trading: 0.15 }, role: { initiator: 0.35, controller: 0.35, duelist: -0.3 }, basis: "impact, trading; utility roles" },
  mapAwareness: { from: { impact: 0.4, trading: 0.3 }, role: {}, basis: "impact, trading" },
  rotations: { from: { trading: 0.35, impact: 0.25 }, role: { sentinel: 0.3, controller: 0.3, duelist: -0.2 }, basis: "trading, impact; anchor roles" },
  communication: { from: { trading: 0.45, consistency: 0.2 }, role: { initiator: 0.2, controller: 0.2 }, basis: "trading (a trade is a teammate acting on your call), consistency" },
  teamworkDiscipline: { from: { consistency: 0.4, trading: 0.3 }, role: { duelist: -0.2 }, basis: "consistency, trading" },
  lurking: { from: { entryAggression: -0.35, impact: 0.2 }, role: { sentinel: 0.4, controller: 0.2, duelist: -0.4 }, basis: "restraint, impact; sentinel role" },
  anchoring: { from: { consistency: 0.3, entryAggression: -0.3 }, role: { sentinel: 0.5, duelist: -0.4 }, basis: "consistency, restraint; sentinel role" },
  agentMastery: { from: { impact: 0.3, __experience: 0.4 }, role: {}, basis: "impact, maps played" },
  clutch: { from: { impact: 0.35, consistency: 0.25, aim: 0.15 }, role: {}, basis: "impact, consistency, aim" },
};

interface AttrSlot { value?: unknown; uncertainty?: unknown; nMaps?: unknown }
export interface EstimatedAttr { value: number; uncertainty: number; estimated: true; basis: string; /** What the dataset had before estimating (null = unmeasured) — what the engine reads with engine estimates off. */ raw?: number | null }
type PlayerLike = { readonly playerId: string; readonly role: string | null; readonly attributes: unknown; readonly hasRatings: boolean };

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const slotOf = (attrs: unknown, k: string): AttrSlot | undefined => (attrs as Record<string, AttrSlot | undefined> | null)?.[k];

/** A slot that needs an estimate: missing, null-valued, or a flat placeholder (uncertainty ≥ 0.5). */
function missing(attrs: unknown, k: string): boolean {
  const s = slotOf(attrs, k);
  const v = num(s?.value);
  if (v === null) return true;
  return (num(s?.uncertainty) ?? 0) >= 0.5;
}

/** Standard normal from a 32-bit FNV-1a hash of (id, key) — deterministic, no RNG stream. */
function hashNormal(id: string, key: string): number {
  const draw = (salt: string): number => {
    let h = 0x811c9dc5;
    for (const ch of `${id}|${key}|${salt}`) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
    return (h + 0.5) / 4294967296;
  };
  const u1 = draw("a"), u2 = draw("b");
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function experienceZ(attrs: unknown): number {
  let n = 0;
  for (const k of ["aim", "impact", "trading"]) n = Math.max(n, num(slotOf(attrs, k)?.nMaps) ?? 0);
  // log maps played around a typical pro's ~60 maps; 1 z per ×e
  return n > 0 ? Math.max(-2, Math.min(2, Math.log(n / 60))) : -1;
}

function rawSignal(p: PlayerLike, r: Recipe): number {
  let s = 0;
  for (const [j, w] of Object.entries(r.from)) {
    if (j === "__experience") { s += w * experienceZ(p.attributes); continue; }
    if (missing(p.attributes, j)) continue; // an unmeasured input adds nothing (z = 0)
    s += w * ((num(slotOf(p.attributes, j)?.value)! - ESTIMATE_MEAN) / DATA_SD);
  }
  return s + ((ROLES as readonly string[]).includes(p.role ?? "") ? r.role[p.role as Role] ?? 0 : 0);
}

/** Population statistics of each recipe's raw signal (rated players), for standardising. */
export interface EstimateScale { readonly mean: Record<string, number>; readonly sd: Record<string, number> }

export function estimateScale(population: readonly PlayerLike[]): EstimateScale {
  const rated = population.filter((p) => p.hasRatings);
  const mean: Record<string, number> = {}, sd: Record<string, number> = {};
  for (const [k, r] of Object.entries(ESTIMATE_RECIPES)) {
    const xs = rated.map((p) => rawSignal(p, r));
    const m = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
    const v = xs.length > 1 ? xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1) : 1;
    mean[k] = m; sd[k] = Math.sqrt(v) || 1;
  }
  return { mean, sd };
}

/** The estimated value of one missing attribute for one player. */
export function estimateAttribute(p: PlayerLike, key: string, scale: EstimateScale): EstimatedAttr | null {
  const r = ESTIMATE_RECIPES[key];
  if (!r) return null;
  const s = (rawSignal(p, r) - (scale.mean[key] ?? 0)) / (scale.sd[key] ?? 1);
  const est = Math.sqrt(ESTIMATE_SIGNAL_SHARE) * s + Math.sqrt(1 - ESTIMATE_SIGNAL_SHARE) * hashNormal(p.playerId, key);
  const value = Math.min(0.97, Math.max(0.15, ESTIMATE_MEAN + ESTIMATE_SD * est));
  return { value: Math.round(value * 10000) / 10000, uncertainty: Math.round(2 * ESTIMATE_SD * Math.sqrt(1 - ESTIMATE_SIGNAL_SHARE) * 10000) / 10000, estimated: true, basis: r.basis };
}

/**
 * A copy of `p` with every missing attribute estimated (rated players only — an unrated player
 * stays on league defaults until the career gives it attributes). Measured attributes are untouched.
 */
export function withEstimates<P extends PlayerLike>(p: P, scale: EstimateScale): P {
  if (!p.hasRatings || !p.attributes) return p;
  const attrs: Record<string, unknown> = { ...(p.attributes as Record<string, unknown>) };
  let changed = false;
  for (const key of Object.keys(ESTIMATE_RECIPES)) {
    if (!missing(p.attributes, key)) continue;
    const e = estimateAttribute(p, key, scale);
    if (e) { attrs[key] = { ...e, raw: num(slotOf(p.attributes, key)?.value) }; changed = true; }
  }
  return changed ? { ...p, attributes: attrs } : p;
}

/** Off only when PV_ATTR_ESTIMATES=0 (A/B against the raw dataset). */
export function estimatesEnabled(): boolean {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.PV_ATTR_ESTIMATES !== "0";
}

/**
 * Whether the match engine reads estimated values (ON by default since the PV9 ESTIMATES re-gate). With
 * it off the engine reads each estimated slot's `raw` value (what the dataset had: null or the old flat
 * placeholder), so sims are byte-identical to the raw dataset while the UI/career still show the full
 * estimated attribute set.
 * Default ON: on top of the compSelection-ON default (itself on the flow-recalibration + attrHooks base),
 * reading the estimated attribute spread passes the two main segments 15/15 (seeds 1–160, 161–320) and the
 * unseen segment 481–640 15/15 (= the new default's own count), and pulls attack win and elim toward VCT
 * (481–640 attack 0.531 → 0.502 / VCT 0.509, elim 0.715 → 0.711 / VCT 0.714) without worsening either —
 * docs/handoff/vct-flow.md §4.8. The earlier blocker (ON moved defuse share 0.196 → 0.208 / 0.200 on the
 * pre-recalibration base) is gone: the flow recalibration opened the elim headroom that blocked the opt-in four.
 * Turn off with PV_ENGINE_ESTIMATES=0 or setEngineEstimates(false) (the raw-dataset A/B path, byte-identical
 * to the pre-promotion default).
 */
let engineEstimatesOverride: boolean | null = null;
export function setEngineEstimates(on: boolean | null): void { engineEstimatesOverride = on; }
export function engineEstimatesEnabled(): boolean {
  if (engineEstimatesOverride !== null) return engineEstimatesOverride;
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.PV_ENGINE_ESTIMATES !== "0";
}
/** The value the engine should read from an attribute slot (honours the engine-estimates flag). */
export function engineAttrValue(slot: unknown): number | null {
  const s = slot as { value?: unknown; estimated?: unknown; raw?: unknown } | undefined;
  if (s?.estimated === true && !engineEstimatesEnabled()) return num(s.raw);
  return num(s?.value);
}
