/**
 * IGL — team strategy selection, role assignment, and mid-round re-decision
 * (README §24.1, Handoff §16). Pure and deterministic given the view, profiles and RNG.
 *
 * Reads only the team-observable view (own players + observation/belief); never enemy
 * ground truth. Strategy depends on economy (eco vs full → different plans), spike state,
 * and where the team BELIEVES enemies are (not where they truly are).
 */
import type {
  PlayerId,
  PlayerProfile,
  PolicyView,
  RandomSource,
  RoleAssignment,
  SpatialQuery,
  TeamStrategy,
  Vector3,
  ZoneId,
} from "@pv/shared-types";
import { NEUTRAL_PROFILE } from "@pv/shared-types";
import { tendencyLean, type OpponentRead } from "./opponent-model.js";

/** Team bank at/under this is treated as an eco (no full buy). Provisional. */
export const ECO_BANK_THRESHOLD = 2000;

export function profileFor(
  playerId: PlayerId,
  profiles?: ReadonlyMap<string, PlayerProfile>,
): PlayerProfile {
  return profiles?.get(String(playerId)) ?? { playerId, ...NEUTRAL_PROFILE };
}

/** Pistol rounds (first round of each half): both sides are equally poor — not an eco. */
export function isPistolRound(view: PolicyView): boolean {
  return view.roundNumber === 1 || view.roundNumber === 13;
}

export function isEco(view: PolicyView): boolean {
  if (isPistolRound(view)) return false;
  // The match runner's per-player economy says what the team actually bought; without it, a bank
  // threshold stands in.
  if (view.economy.buyCall !== undefined) return view.economy.buyCall === "eco";
  return view.economy.credits <= ECO_BANK_THRESHOLD;
}

/**
 * A partial buy (the per-player economy's force / half call): some rifles, some SMGs or pistols.
 * Such a team cannot win a long post-plant against a full-buy retake, so on attack it plays for
 * picks (the slow default) and hits only when a player up or late, instead of executing at once.
 */
export function isPartialBuy(view: PolicyView): boolean {
  if (isPistolRound(view)) return false;
  return view.economy.buyCall === "force" || view.economy.buyCall === "half";
}

const v2 = (v: Vector3) => ({ x: v.x, y: v.y });

/** ATTACK: site-read lead (in seen-enemy units) that justifies swinging off a stacked site mid-round. */
const ROTATE_EVIDENCE = 2;
/** A heard cue fades to nothing over this long. */
const SOUND_EVIDENCE_WINDOW_MS = 8000;
/** A fully confident heard cue is worth this fraction of an enemy actually seen on the site. */
const SOUND_EVIDENCE_WEIGHT = 0.6;
/** Ceiling on what sound alone can add to a site read (several zones of noise ≈ a seen push). */
const SOUND_EVIDENCE_CAP = 1.2;
/** How far a fully confident opponent tendency can tilt an opening call (multiplier on its weight). */
const TENDENCY_WEIGHT = 3;

/** A site letter this module reasons about. */
export type SiteLetter = "A" | "B" | "C";
/** Enemy presence read per site. `C` is present only once something was observed on a C side. */
export interface SiteBias { A: number; B: number; C?: number }

/** Which site's side (A/B/C) a zone belongs to, by id prefix; mid/other → null. */
function siteOfZone(zone: ZoneId): SiteLetter | null {
  const s = String(zone);
  if (s.startsWith("a-")) return "A";
  if (s.startsWith("b-")) return "B";
  if (s.startsWith("c-")) return "C";
  return null;
}

const EXECUTE_OF: Readonly<Record<SiteLetter, TeamStrategy>> = { A: "aExecute", B: "bExecute", C: "cExecute" };
const STACK_OF: Readonly<Record<SiteLetter, TeamStrategy>> = { A: "stackA", B: "stackB", C: "stackC" };
const SITE_OF_EXECUTE: Readonly<Partial<Record<TeamStrategy, SiteLetter>>> = { aExecute: "A", bExecute: "B", cExecute: "C" };

/** Believed/observed enemy bias toward each site, from observation + belief zones. */
export function enemySiteBias(view: PolicyView, spatial: SpatialQuery): SiteBias {
  const bias: SiteBias = { A: 0, B: 0 };
  const add = (site: SiteLetter, w: number): void => { bias[site] = (bias[site] ?? 0) + w; };
  for (const e of view.observation.visibleEnemies) {
    const site = siteOfZone(spatial.nearestZone(v2(e.lastSeenPosition)));
    if (site) add(site, 1);
  }
  for (const b of view.belief.enemyPositionBeliefs) {
    for (const h of b.hypotheses) {
      const site = siteOfZone(spatial.nearestZone(v2(h.position)));
      if (site) add(site, h.weight * 0.5);
    }
  }
  // Heard / inferred contact (footsteps, gunfire, tracers): unseen enemies still leave evidence.
  // Per ZONE the firmest cue counts once (several sounds from one spot are not several enemies);
  // noise from several zones of a site adds up — a team massing on a site is louder than one
  // lurker — up to SOUND_EVIDENCE_CAP. Each cue is weighted by confidence and fades over
  // SOUND_EVIDENCE_WINDOW_MS; a single cue is never worth a sighting.
  const heard = { A: new Map<string, number>(), B: new Map<string, number>(), C: new Map<string, number>() };
  for (const s of view.observation.audibleEvents) {
    const zone = spatial.nearestZone(v2(s.approxPosition));
    const site = siteOfZone(zone);
    if (!site) continue;
    const age = Math.max(0, view.observation.timestampMs - s.heardAtMs);
    const w = s.confidence * Math.max(0, 1 - age / SOUND_EVIDENCE_WINDOW_MS);
    heard[site].set(String(zone), Math.max(heard[site].get(String(zone)) ?? 0, w));
  }
  const total = (m: Map<string, number>) => Math.min(SOUND_EVIDENCE_CAP, [...m.values()].reduce((s, w) => s + w, 0) * SOUND_EVIDENCE_WEIGHT);
  bias.A += total(heard.A);
  bias.B += total(heard.B);
  if (heard.C.size > 0) add("C", total(heard.C));
  return bias;
}

/**
 * A nudge to the opening call and the mid-round swing from the utility-intel hypothesis
 * (policy.ts builds it; see strategyHintFromHypothesis). Everything is OPTIONAL and multiplicative,
 * so with no hint the call is byte-identical to the pooled engine.
 */
export interface StrategyHint {
  /** Multiplicative boosts to specific strategies' pick weights (≥1 boosts). */
  readonly boosts: Partial<Record<TeamStrategy, number>>;
  /** The site the read calls thin (swing/execute target) and the one it calls stacked. */
  readonly thinSite?: SiteLetter;
  readonly stackedSite?: SiteLetter;
  /** Evidence (seen-enemy units) the read is worth toward a mid-round swing; lowers the threshold. */
  readonly swingBias?: number;
  readonly confidence: number;
}

/** Apply a hint's multiplicative boosts to weightedPick entries (identity map with no hint). */
function boosted<T extends TeamStrategy>(entries: ReadonlyArray<readonly [T, number]>, hint?: StrategyHint): ReadonlyArray<readonly [T, number]> {
  if (!hint) return entries;
  return entries.map(([s, w]) => [s, w * (hint.boosts[s] ?? 1)] as const);
}

function weightedPick<T>(rng: RandomSource, entries: ReadonlyArray<readonly [T, number]>): T {
  const total = entries.reduce((s, [, w]) => s + Math.max(0, w), 0);
  if (total <= 0) return entries[0]![0];
  let r = rng.nextFloat() * total;
  for (const [value, w] of entries) {
    r -= Math.max(0, w);
    if (r <= 0) return value;
  }
  return entries[entries.length - 1]![0];
}

/**
 * Choose the round's opening strategy. Eco and full buys yield clearly different plans. `read` is
 * what the team has learned about the opponent in earlier rounds (opponent-model.ts): a tendency
 * tilts the weights in proportion to its confidence and never removes an option, so the call stays
 * a sample — a small sample barely moves it, and a team is never fully predictable itself.
 */
export function selectStrategy(
  view: PolicyView, spatial: SpatialQuery, rng: RandomSource, read?: OpponentRead, sites: readonly string[] = ["A", "B"],
  /** Weight of the mid-control call (mid-control.ts midCallWeight: what mid is worth on this map). */
  midWeight = 0.8,
  /**
   * ATTACK map site preference (compTactics): a multiplicative factor per site letter, already
   * normalised so the mean over the map's sites is ≈1 (the caller passes the cited per-map
   * plant-site prior). Undefined → every site 1 (the default, byte-identical path). It tilts which
   * site a full buy executes/fakes onto so the plant-site distribution matches real pro play per
   * map (e.g. Ascent A-favoured, Breeze A-heavy); it never removes a site, so the call stays a
   * sample and the in-round enemy read and opponent tendency still dominate.
   */
  siteWeight?: Readonly<Partial<Record<SiteLetter, number>>>,
  /**
   * ATTACK comp utility budget → plan weights (compTactics): multiplicative factors for the
   * `midControl` and `fake` options, ≈1 for a league-average utility budget (match-runner
   * comp-tactics.ts attackPlanWeights). A smoke/info-rich comp mids and splits more; a flash/info-rich
   * comp fakes more; a utility-poor comp does neither and so executes directly more often. Undefined →
   * both 1 (the default, byte-identical path). It never silences an option, so the call stays a sample.
   */
  utilityWeight?: { readonly mid: number; readonly fake: number },
  /** Utility-intel hint (default off → unchanged). Nudges a full-buy attack toward the read's call. */
  hint?: StrategyHint,
): TeamStrategy {
  const planted = view.spike.phase === "planted";
  const bias = enemySiteBias(view, spatial);
  // A third site: the same reasoning over three. (A two-site map takes the code below unchanged.)
  const hasC = sites.includes("C");
  const of = (k: SiteLetter): number => bias[k] ?? 0;
  const sw = (k: SiteLetter): number => siteWeight?.[k] ?? 1;
  const uMid = utilityWeight?.mid ?? 1;
  const uFake = utilityWeight?.fake ?? 1;
  const letters: readonly SiteLetter[] = ["A", "B", "C"];

  if (view.side === "defense") {
    if (planted) return "retake";
    if (isEco(view)) return "defaultHold";
    if (hasC) {
      // Lean toward the site the enemy is showing, if one stands out from the other two.
      const ranked = [...letters].sort((p, q) => of(q) - of(p));
      if (of(ranked[0]!) > of(ranked[1]!) + 0.5) return STACK_OF[ranked[0]!];
    } else {
      // Lean toward the site the enemy is showing; otherwise hold or push.
      if (bias.A > bias.B + 0.5) return "stackA";
      if (bias.B > bias.A + 0.5) return "stackB";
    }
    // No read this round yet: fall back on where they have attacked before.
    const leanA = read ? tendencyLean(read.attackSite, "A") : 0;
    return weightedPick(rng, [
      ["defaultHold", 2],
      ["aggroPush", 1],
      ["stackA", TENDENCY_WEIGHT * Math.max(0, leanA)],
      ["stackB", TENDENCY_WEIGHT * Math.max(0, -leanA)],
    ] as const);
  }

  // Attack
  if (isEco(view)) return "default"; // conservative: gather info, play for picks
  if (isPartialBuy(view)) return "default"; // a force: play for picks, hit a player up or late
  // Full buy: commit. Prefer the LESS defended site; fake the more defended one. What we see this
  // round counts first; where their defenders have tended to be is the prior behind it.
  const defA = read ? tendencyLean(read.defenseSite, "A") : 0; // > 0: they favour defending A
  const aWeight = (1 + Math.max(0, bias.B - bias.A)) * (1 + TENDENCY_WEIGHT * Math.max(0, -defA));
  const bWeight = (1 + Math.max(0, bias.A - bias.B)) * (1 + TENDENCY_WEIGHT * Math.max(0, defA));
  if (hasC) {
    // Three sites: each is weighted by how much thinner it looks than the most defended of the
    // other two. The cross-round read still only knows A and B, so C carries no tendency factor.
    const thin = (k: SiteLetter): number => 1 + Math.max(0, Math.max(...letters.filter((o) => o !== k).map(of)) - of(k));
    return weightedPick(rng, boosted([
      ["aExecute", thin("A") * (1 + TENDENCY_WEIGHT * Math.max(0, -defA)) * sw("A")],
      ["bExecute", thin("B") * (1 + TENDENCY_WEIGHT * Math.max(0, defA)) * sw("B")],
      ["midControl", midWeight * uMid],
      ["fakeAtoB", (bias.A > bias.B ? 0.9 : 0.3) * (1 + TENDENCY_WEIGHT * Math.max(0, defA)) * sw("B") * uFake],
      ["fakeBtoA", (bias.B > bias.A ? 0.9 : 0.3) * (1 + TENDENCY_WEIGHT * Math.max(0, -defA)) * sw("A") * uFake],
      ["cExecute", thin("C") * sw("C")],
    ] as const, hint));
  }
  return weightedPick(rng, boosted([
    ["aExecute", aWeight * sw("A")],
    ["bExecute", bWeight * sw("B")],
    ["midControl", 0.8 * uMid],
    // A fake that shows A and hits B plants on B, so it carries B's site preference, and vice-versa.
    ["fakeAtoB", (bias.A > bias.B ? 0.9 : 0.3) * (1 + TENDENCY_WEIGHT * Math.max(0, defA)) * sw("B") * uFake],
    ["fakeBtoA", (bias.B > bias.A ? 0.9 : 0.3) * (1 + TENDENCY_WEIGHT * Math.max(0, -defA)) * sw("A") * uFake],
  ] as const, hint));
}

export interface Reconsideration {
  readonly strategy: TeamStrategy;
  readonly changed: boolean;
  readonly reason: string;
}

/**
 * Re-decide mid-round when new information arrives (README §24.1 call changes): defenders
 * call the retake when the spike goes down (their pre-plant rotation is belief-driven, see
 * hit-belief.ts); attackers swing away from a stacked site.
 */
export function reconsider(
  view: PolicyView,
  spatial: SpatialQuery,
  prev: TeamStrategy,
  rng: RandomSource,
  sites: readonly string[] = ["A", "B"],
  /** Utility-intel hint (default off → unchanged): lowers the swing threshold toward the thin site. */
  hint?: StrategyHint,
): Reconsideration {
  const planted = view.spike.phase === "planted";
  const bias = enemySiteBias(view, spatial);
  const lean = bias.A - bias.B;
  // How decisive the read must be to change the call: two enemies' worth of evidence on one
  // side (two seen, or one seen plus noise). One sighting is a lurker or a fake until proven.
  // A utility-intel read that already points off the stacked site lowers that bar by its worth.
  const strong = Math.max(1, ROTATE_EVIDENCE - (hint?.swingBias ?? 0));

  if (view.side === "defense") {
    if (planted && prev !== "retake") {
      return { strategy: "retake", changed: true, reason: "spike planted — retake call" };
    }
    // Where the hit is coming, and how many to send, is not a threshold on a site count any more:
    // the policy keeps a Bayesian belief over hit / fake / nothing (hit-belief.ts) and rotates in
    // proportion to it (TeamDecisionPolicy.commitDefenseRotation), recording each change on the plan.
    return { strategy: prev, changed: false, reason: "no decisive new info" };
  }

  // Attack: swing off a site that is now heavily defended (per belief/observation).
  if (sites.includes("C")) {
    // Three sites: off the stacked one, onto whichever of the other two looks thinner.
    const named = SITE_OF_EXECUTE[prev];
    if (named) {
      const of = (k: SiteLetter): number => bias[k] ?? 0;
      const other = (["A", "B", "C"] as const).filter((k) => k !== named).sort((p, q) => of(p) - of(q))[0]!;
      if (of(named) - of(other) >= strong) return { strategy: EXECUTE_OF[other], changed: true, reason: `${named} is stacked — swing to ${other}` };
    }
    return { strategy: prev, changed: false, reason: "committing to plan" };
  }
  if (prev === "aExecute" && lean >= strong) {
    return { strategy: "bExecute", changed: true, reason: "A is stacked — swing to B" };
  }
  if (prev === "bExecute" && -lean >= strong) {
    return { strategy: "aExecute", changed: true, reason: "B is stacked — swing to A" };
  }
  return { strategy: prev, changed: false, reason: "committing to plan" };
}

/** Default lurking weight in the lurker designation (aggression units per lurking point). */
export const LURK_SELECT_WEIGHT = 1.5;

/**
 * Deterministically assign roles to alive teammates (README §23 role understanding).
 *
 * The lurker is DESIGNATED once: the least aggressive player of the whole roster (alive or not).
 * It is not "whoever is last among the living" — otherwise each time the lurker died the next
 * most passive player would peel off the team in turn, and a five-man attack would trickle away
 * one lurker at a time. A dead lurker is not replaced, and a team that is down to three does not
 * keep one (the designated player rejoins as support).
 *
 * With `lurking` ratings on the profiles (attrHooks) the designation reads them: the lurker is the
 * lowest of  aggression − lurkSelectWeight · (lurking − 0.6)  — a born lurker is picked over a merely
 * passive player. Without them (the default) it is the least aggressive, as before.
 */
export function assignRoles(
  view: PolicyView,
  strategy: TeamStrategy,
  profiles: ReadonlyMap<string, PlayerProfile> | undefined,
  _rng: RandomSource,
  lurkSelectWeight = LURK_SELECT_WEIGHT,
): RoleAssignment[] {
  const byAggression = (a: { id: PlayerId; profile: PlayerProfile }, b: { id: PlayerId; profile: PlayerProfile }) =>
    b.profile.aggression - a.profile.aggression || (a.id < b.id ? -1 : 1);
  const roster = view.teammates.map((p) => ({ id: p.id, alive: p.alive, profile: profileFor(p.id, profiles) })).sort(byAggression);
  const alive = roster.filter((p) => p.alive);
  let designatedLurker = roster.length > 0 ? roster[roster.length - 1]!.id : null;
  if (roster.some((p) => p.profile.lurking !== undefined)) {
    const lurkScore = (p: (typeof roster)[number]) => p.profile.aggression - lurkSelectWeight * ((p.profile.lurking ?? 0.6) - 0.6);
    designatedLurker = roster.reduce((best, p) => (lurkScore(p) < lurkScore(best) ? p : best), roster[roster.length - 1]!).id;
  }

  const roles: RoleAssignment[] = [];
  const attack = view.side === "attack";
  alive.forEach(({ id }, i) => {
    let role: RoleAssignment["role"];
    if (attack) {
      if (i === 0) role = "entry";
      else if (id === designatedLurker && (strategy.startsWith("lurk") || alive.length >= 4)) role = "lurker";
      else if (i === 1 || i === alive.length - 1) role = "support";
      else role = "rotator";
    } else {
      if (i === 0 && strategy === "aggroPush") role = "entry";
      else if (i <= 1) role = "anchor";
      else role = "rotator";
    }
    roles.push({ playerId: id, role });
  });
  return roles;
}
