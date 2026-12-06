/**
 * IGL utility — the opening call as a reasoned choice (FM_GRADE_PLAN ENG-5, docs/DECISION_MODEL.md §IGL utility).
 *
 * The legacy call (igl.ts selectStrategy) is a fixed weighted draw, and eco / force rounds always
 * play `default`. Here every candidate strategy gets a utility
 *
 *     U(s) = ln π(s)                                   manager playbook prior (the team's habits)
 *          + ρ · [ W · (P(s) − P̄)                       belief-based expected win, relative to the mean candidate
 *                 − A · lean_own(s)                     own predictability (what we have called lately)
 *                 − R · risk(s) ]                       outcome spread under the belief + gear at stake
 *          + K_m · d · (f(s) − f̄)                       map mastery × strategy familiarity
 *          + ln boost(s)                                utility-intel hint (when that flag is on)
 *
 * and the call is drawn from softmax(U / T). ρ is the IGL's read (how much the call moves with
 * evidence), T the temperature:
 *
 *     ρ = clamp(0.40·dm + 0.30·cq + 0.15·aw + 0.15·tac, 0, 1)
 *     T = T₀ · (1.5 − ρ)
 *
 * dm = the IGL's decisionMaking, cq = callQuality, aw = map awareness, tac = the manager's tactical.
 * A weak IGL (ρ → 0) plays its habits: U ≈ ln π and T ≈ 1.5 T₀, so the call is the playbook mix.
 * A sharp one reads the belief, avoids repeating itself and commits harder (lower T).
 *
 * P(s) — the expected win — is Lanchester's square law at the point of contact (the same law the
 * save / retake calls use, policy.ts lanchesterWinChance):
 *
 *     P = e·Nₐ² / (e·Nₐ² + κ·N_d²)
 *     N_d = 5 · (s_X + r · (1 − s_X))      defenders the hit meets on site X: those set there + rotators in time
 *     e   = g · (1 + CLOSE_BONUS · (1 − g) · closeness(s))   own equipment g, close fights level cheap guns
 *
 * with the belief over where the defence sits (s_X) or where the attack comes (a_X) taken from the
 * cross-round opponent read (opponent-model.ts) and this round's evidence (enemySiteBias), and the
 * opponent's STYLE (rush vs slow attacks, stacked / forward defences) learned only from what this
 * team's players saw in earlier rounds (RoundScout below — never the true world state).
 *
 * Pure and deterministic: one RNG draw for the softmax sample.
 */
import type { PolicyView, RandomSource, SpatialQuery, TeamStrategy, Vector3 } from "@pv/shared-types";
import { Tendency, type OpponentRead, type TendencyEstimate } from "./opponent-model.js";

// ── inputs ───────────────────────────────────────────────────────────────────────────────────

/** Per-team pre-match inputs to the IGL's choice (MatchConfig.teamInputs; all optional). */
export interface StrategyInputs {
  /** Manager tactical attribute 0..1 (match-runner ManagerProfile.tactical). Default 0.6. */
  readonly managerTactical?: number;
  /**
   * The manager's playbook: preference weight 0..10 per strategy and side (UX-4 game-plan editor).
   * 5 = neutral (the engine's default habit), 0 = never call it, 10 = twice the habit.
   */
  readonly playbook?: {
    readonly attack?: Readonly<Partial<Record<TeamStrategy, number>>>;
    readonly defense?: Readonly<Partial<Record<TeamStrategy, number>>>;
  };
  /** Map mastery M 0..1 (docs/STAT_OUTCOME_MATRIX.md §5.1). Default = league median (no effect). */
  readonly mapMastery?: number;
}

/** Pre-match tunables of the choice (MatchConfig.tuning → PolicyTuning). */
export interface IglTuning {
  /** W: utility per unit of expected win probability. */
  readonly iglWinWeight: number;
  /** T₀: base softmax temperature. */
  readonly iglTemperature: number;
  /** R: utility per unit of risk. */
  readonly iglRiskWeight: number;
  /** A: utility per unit of own predictability (lean of our own recent calls). */
  readonly iglPredictWeight: number;
  /** K_m: utility per unit of (mastery − median) × (familiarity − mean familiarity). */
  readonly iglMasteryWeight: number;
}

export const DEFAULT_IGL_TUNING: IglTuning = {
  iglWinWeight: 6,
  iglTemperature: 1,
  iglRiskWeight: 1,
  iglPredictWeight: 1,
  iglMasteryWeight: 2,
};

/** League-median map mastery (docs/STAT_OUTCOME_MATRIX.md §5.1, M₀). */
export const MASTERY_MEDIAN = 0.612;
const AVERAGE_TACTICAL = 0.6;

// ── named constants of the win model ─────────────────────────────────────────────────────────

/** κ: a held site's edge in the square law (the holder pre-aims; post-plant edge is 1 by default). */
export const SITE_HOLD_EDGE = 1.3;
/** r: share of the off-site defenders who rotate in time for a committed hit. */
export const ROTATE_IN_TIME_EXECUTE = 0.4;
/** r for a slow (default) hit: it comes late, so more of the defence is there in time. */
export const ROTATE_IN_TIME_SLOW = 0.5;
/** r after a fake: as for an execute — the show pulls defenders (FAKE_PULL), the rest rotate as usual. */
export const ROTATE_IN_TIME_FAKE = 0.4;
/** δ: share of the real site's defenders a convincing show pulls away (scaled by their stack habit). */
export const FAKE_PULL = 0.15;
/** Defenders a slow play picks off before the hit, per unit of the defence's forward-aggression rate. */
export const PICK_EDGE = 0.8;
/** Close-quarters bonus: how much a close fight levels a cheap gun against a rifle. */
export const CLOSE_BONUS = 1.5;
/** DEFENCE forward push (aggroPush): expected-win change per unit of the attack's (slow − 0.5) rate. */
export const AGGRO_EDGE = 0.12;
/** Share of the defence a stack puts on its site. */
export const STACK_SHARE = 0.7;
/** How much this round's site evidence (enemySiteBias units) tilts the site belief (log-odds per unit). */
export const EVIDENCE_TILT = 1;
/** Gear-at-stake weight inside risk: (1 − P) · commitment · gear. */
export const GEAR_RISK = 0.5;

/** Equipment strength g of a buy call (a full rifle buy = 1). The opponent's buy is not known: full assumed. */
const BUY_STRENGTH: Readonly<Record<string, number>> = { full: 1, bonus: 1, half: 0.7, force: 0.6, eco: 0.3, pistol: 1 };

/** How close-range a plan's fights are (0 long lanes .. 1 everyone on top of each other). */
const CLOSENESS: Readonly<Partial<Record<TeamStrategy, number>>> = {
  aExecute: 1, bExecute: 1, cExecute: 1, fakeAtoB: 0.6, fakeBtoA: 0.6, midControl: 0.4, default: 0.2,
  stackA: 1, stackB: 1, stackC: 1, defaultHold: 0.5, aggroPush: 0.8,
};
/** How committed a plan is (share of the gear at stake if it fails: a slow play can still save). */
const COMMITMENT: Readonly<Partial<Record<TeamStrategy, number>>> = {
  aExecute: 1, bExecute: 1, cExecute: 1, fakeAtoB: 1, fakeBtoA: 1, midControl: 0.8, default: 0.5,
  stackA: 0.8, stackB: 0.8, stackC: 0.8, defaultHold: 0.6, aggroPush: 0.9,
};

/**
 * The engine's habits — the default playbook prior π per situation. These are the legacy call's
 * weights with no evidence (igl.ts), so a habit-only IGL plays the old mix; on eco / force the old
 * "always default" becomes a strong lean toward the pick play with the stack-rush still possible.
 */
export const DEFAULT_PLAYBOOK: Readonly<Record<"attackBuy" | "attackEco" | "defenseBuy" | "defenseEco", Readonly<Partial<Record<TeamStrategy, number>>>>> = {
  attackBuy: { aExecute: 1, bExecute: 1, cExecute: 1, midControl: 0.8, fakeAtoB: 0.3, fakeBtoA: 0.3 },
  attackEco: { default: 2, aExecute: 0.5, bExecute: 0.5, cExecute: 0.5 },
  defenseBuy: { defaultHold: 2, aggroPush: 1, stackA: 0.4, stackB: 0.4, stackC: 0.4 },
  defenseEco: { defaultHold: 2, aggroPush: 0.4, stackA: 0.4, stackB: 0.4, stackC: 0.4 },
};

// ── opponent style, learned from what the team saw ───────────────────────────────────────────

export type SiteL = "A" | "B" | "C";

/**
 * What a team's players saw of the opponent in one round (pooled team observation — the same
 * fogged picture the decisions use). Filled decision by decision (observeScout), folded into the
 * team's style memory when the next round on this side starts.
 */
export interface RoundScout {
  readonly side: "attack" | "defense";
  readonly startClockMs: number;
  /** Enemy id → the region (site letter or "other") and round time (ms elapsed) they were FIRST seen. */
  readonly firstSeen: Map<string, { readonly region: SiteL | "other"; readonly elapsedMs: number }>;
  /** Distinct enemies seen per site region before the plant. */
  readonly onSite: Record<SiteL, Set<string>>;
  /** Earliest round time (ms elapsed) at which two or more distinct enemies were seen on one site region. */
  massShownMs: number | null;
  lastElapsedMs: number;
}

export function newScout(side: "attack" | "defense", startClockMs: number): RoundScout {
  return { side, startClockMs, firstSeen: new Map(), onSite: { A: new Set(), B: new Set(), C: new Set() }, massShownMs: null, lastElapsedMs: 0 };
}

const v2 = (v: Vector3) => ({ x: v.x, y: v.y });

function regionOf(spatial: SpatialQuery, p: Vector3): SiteL | "other" {
  const z = spatial.nearestZone(v2(p));
  const site = spatial.getZoneMeta(z)?.site;
  if (site === "A" || site === "B" || site === "C") return site;
  const s = String(z);
  return s.startsWith("a-") ? "A" : s.startsWith("b-") ? "B" : s.startsWith("c-") ? "C" : "other";
}

/** Fold one decision's observation into the round's scouting record (own view only). */
export function observeScout(scout: RoundScout, view: PolicyView, spatial: SpatialQuery): void {
  const elapsed = Math.max(0, scout.startClockMs - view.timeRemainingMs);
  scout.lastElapsedMs = Math.max(scout.lastElapsedMs, elapsed);
  const prePlant = view.spike.phase !== "planted";
  for (const e of view.observation.visibleEnemies) {
    if (!e.currentlyVisible) continue;
    const id = String(e.playerId);
    const region = regionOf(spatial, e.lastSeenPosition);
    if (!scout.firstSeen.has(id)) scout.firstSeen.set(id, { region, elapsedMs: elapsed });
    if (prePlant && region !== "other") {
      scout.onSite[region].add(id);
      if (scout.massShownMs === null && scout.onSite[region].size >= 2) scout.massShownMs = elapsed;
    }
  }
}

/** A hit shown on a site this early is a rush (round time, ms). */
export const RUSH_WINDOW_MS = 30_000;
/** Forward defenders met this early count as a forward (aggressive) defence. */
export const AGGRO_WINDOW_MS = 30_000;
/** Distinct defenders seen on one site that make a stack. */
export const STACK_SEEN = 3;
/** Distinct defenders first seen off the sites (mid, the attackers' half) early that make an aggressive defence. */
export const AGGRO_SEEN = 2;

/** A team's memory of the opponent's style and of its own calls, across the match. */
export class StyleMemory {
  /** Their attack (learned while we defend): rush vs slow. */
  readonly attackPace = new Tendency<"rush" | "slow">(["rush", "slow"], 1, 0.85);
  /** Their defence (learned while we attack): stacked vs spread, forward vs passive. */
  readonly defenseSetup = new Tendency<"stack" | "spread">(["stack", "spread"], 1, 0.85);
  readonly defenseAggro = new Tendency<"aggro" | "passive">(["aggro", "passive"], 1, 0.85);
  /** Our own opening calls per situation (what an opponent could read off us). */
  private readonly own = new Map<string, Tendency<string>>();

  /** Fold a finished round's scouting in. A round with nothing observable teaches nothing. */
  fold(s: RoundScout): void {
    if (s.side === "defense") {
      // we defended → we saw their attack
      if (s.massShownMs !== null) this.attackPace.observe(s.massShownMs <= RUSH_WINDOW_MS ? "rush" : "slow");
      else if (s.lastElapsedMs > RUSH_WINDOW_MS) this.attackPace.observe("slow", 0.5);
    } else {
      const maxOn = Math.max(s.onSite.A.size, s.onSite.B.size, s.onSite.C.size);
      if (maxOn > 0) this.defenseSetup.observe(maxOn >= STACK_SEEN ? "stack" : "spread");
      const forward = [...s.firstSeen.values()].filter((f) => f.region === "other" && f.elapsedMs <= AGGRO_WINDOW_MS).length;
      if (s.firstSeen.size > 0) this.defenseAggro.observe(forward >= AGGRO_SEEN ? "aggro" : "passive");
    }
  }

  recordCall(situation: string, keys: readonly string[], call: string): void {
    let t = this.own.get(situation);
    if (!t) { t = new Tendency<string>(keys, 1, 0.85); this.own.set(situation, t); }
    if (keys.includes(call)) t.observe(call);
  }

  ownCalls(situation: string): TendencyEstimate<string> | null {
    return this.own.get(situation)?.estimate() ?? null;
  }
}

// ── the choice ───────────────────────────────────────────────────────────────────────────────

/** The IGL whose read drives the choice. */
export interface IglRead {
  readonly playerId: string | null;
  readonly decisionMaking: number;
  readonly callQuality: number;
  readonly awareness: number;
}

export interface StrategyCandidate {
  readonly strategy: TeamStrategy;
  readonly utility: number;
  readonly probability: number;
  /** The terms of U (already weighted), for the review UI. */
  readonly terms: { readonly prior: number; readonly win: number; readonly predictability: number; readonly risk: number; readonly mastery: number; readonly hint: number };
  /** Expected win P(s) under the belief (before weighting). */
  readonly expectedWin: number;
}

/** The IGL's opening call with its reasons — exposed on the plan summary (RoundRecord.decisions.plans). */
export interface StrategyChoice {
  readonly chosen: TeamStrategy;
  readonly situation: string;
  readonly igl: string | null;
  /** ρ: how much the call moved with evidence. */
  readonly read: number;
  readonly temperature: number;
  /** Every candidate, most probable first. */
  readonly candidates: readonly StrategyCandidate[];
  /** One line: why this call. */
  readonly reason: string;
  /** What the belief said: defence share per site (attack) or attack chance per site (defence), and the style read. */
  readonly belief: { readonly sites: Readonly<Partial<Record<SiteL, number>>>; readonly style: Readonly<Record<string, number>> };
}

export interface ChoiceContext {
  readonly view: PolicyView;
  readonly sites: readonly SiteL[];
  /** enemySiteBias of this decision (this round's evidence). */
  readonly bias: Readonly<Partial<Record<SiteL, number>>>;
  readonly read?: OpponentRead;
  readonly memory: StyleMemory;
  readonly igl: IglRead;
  readonly inputs: StrategyInputs;
  readonly tuning: IglTuning;
  readonly eco: boolean;
  readonly partial: boolean;
  /** Mid call weight on this map (mid-control.ts), when mid control is on. */
  readonly midWeight?: number;
  /** Utility-intel multiplicative boosts (ln added to U). */
  readonly boosts?: Partial<Record<TeamStrategy, number>>;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lanchester = (e: number, na: number, nd: number, kappa = SITE_HOLD_EDGE) => {
  const a = e * na * na;
  const d = kappa * nd * nd;
  return a + d === 0 ? 0.5 : a / (a + d);
};

/** ρ — the IGL's read. */
export function iglReadWeight(igl: IglRead, managerTactical = AVERAGE_TACTICAL): number {
  return clamp(0.4 * igl.decisionMaking + 0.3 * igl.callQuality + 0.15 * igl.awareness + 0.15 * managerTactical, 0, 1);
}

/** Normalised site shares from a two-site (A/B) tendency, C given the uniform share. */
function siteBelief(sites: readonly SiteL[], est: TendencyEstimate<"A" | "B"> | undefined, bias: Readonly<Partial<Record<SiteL, number>>>): Record<SiteL, number> {
  const n = sites.length;
  const base: Record<SiteL, number> = { A: 0, B: 0, C: 0 };
  const ab = sites.filter((s) => s !== "C").length;
  const abMass = ab / n;
  for (const s of sites) {
    if (s === "C") base.C = 1 / n;
    else base[s] = abMass * (est ? est.probability[s] : 0.5);
  }
  let total = 0;
  for (const s of sites) { base[s] *= Math.exp(EVIDENCE_TILT * (bias[s] ?? 0)); total += base[s]; }
  for (const s of sites) base[s] = total > 0 ? base[s] / total : 1 / n;
  return base;
}

const SITE_OF: Readonly<Partial<Record<TeamStrategy, SiteL>>> = { aExecute: "A", bExecute: "B", cExecute: "C", stackA: "A", stackB: "B", stackC: "C" };

function ownStrength(view: PolicyView, eco: boolean, partial: boolean): number {
  const call = view.economy.buyCall;
  if (call && BUY_STRENGTH[call] !== undefined) return BUY_STRENGTH[call]!;
  return eco ? BUY_STRENGTH.eco! : partial ? BUY_STRENGTH.force! : 1;
}

/** Choose the opening call by utility. Returns the call and its reasons. */
export function chooseStrategyByUtility(ctx: ChoiceContext, rng: RandomSource): StrategyChoice {
  const { view, sites, read, memory, tuning } = ctx;
  const attack = view.side === "attack";
  const situation = `${attack ? "attack" : "defense"}${ctx.eco || ctx.partial ? "Eco" : "Buy"}` as keyof typeof DEFAULT_PLAYBOOK;
  const rho = iglReadWeight(ctx.igl, ctx.inputs.managerTactical ?? AVERAGE_TACTICAL);
  const T = Math.max(0.05, tuning.iglTemperature * (1.5 - rho));
  const g = ownStrength(view, ctx.eco, ctx.partial);
  const hasC = sites.includes("C");

  // Candidates and their habit prior π (× the manager's playbook weight / 5).
  const habit = DEFAULT_PLAYBOOK[situation];
  const book = attack ? ctx.inputs.playbook?.attack : ctx.inputs.playbook?.defense;
  const keys = (Object.keys(habit) as TeamStrategy[]).filter((s) => SITE_OF[s] !== "C" || hasC);
  const prior = new Map<TeamStrategy, number>();
  for (const s of keys) {
    const base = s === "midControl" && ctx.midWeight !== undefined ? ctx.midWeight : habit[s]!;
    const w = book?.[s];
    prior.set(s, base * (w === undefined ? 1 : clamp(w, 0, 10) / 5));
  }
  const usable = keys.filter((s) => prior.get(s)! > 0);
  const cands = usable.length > 0 ? usable : keys;

  // Style read (posterior means; 0.5 with no data).
  const pace = memory.attackPace.estimate();
  const setup = memory.defenseSetup.estimate();
  const aggro = memory.defenseAggro.estimate();
  const slowRate = pace.probability.slow;
  const stackRate = setup.probability.stack;
  const aggroRate = aggro.probability.aggro;

  // Own predictability per candidate (lean of our own recent calls in this situation).
  const own = memory.ownCalls(situation);
  const k = cands.length;
  const lean = (s: TeamStrategy): number => {
    if (!own || k < 2) return 0;
    const p = own.probability[s] ?? 0;
    return own.confidence * (p - 1 / k) * (k / (k - 1));
  };

  // Belief over sites.
  const P = new Map<TeamStrategy, number>();
  const risk = new Map<TeamStrategy, number>();
  let beliefSites: Partial<Record<SiteL, number>>;
  if (attack) {
    // s_X: where the defence sits (their met defenders, this round's evidence).
    const share = siteBelief(sites, read?.defenseSite, ctx.bias);
    const conf = read?.defenseSite.confidence ?? 0;
    beliefSites = share;
    const flat: Record<SiteL, number> = { A: 0, B: 0, C: 0 };
    for (const s of sites) flat[s] = 1 / sites.length;
    const picks = PICK_EDGE * aggroRate; // a forward defence walks into a slow play's set angles
    const fakePred = Math.max(0, lean("fakeAtoB")) + Math.max(0, lean("fakeBtoA"));
    const pull = FAKE_PULL * (0.5 + stackRate) * Math.max(0, 1 - 2 * fakePred);
    const qi = rho; // how often the slow play finds the thinner site
    const winUnder = (s: TeamStrategy, sh: Record<SiteL, number>): number => {
      const e = g * (1 + CLOSE_BONUS * (1 - g) * (CLOSENESS[s] ?? 0.5));
      const nd = (x: SiteL, r: number, extra = 0) => Math.max(0.5, 5 * (sh[x] + r * (1 - sh[x])) - extra);
      const mean = (f: (x: SiteL) => number) => sites.reduce((acc, x) => acc + f(x), 0) / sites.length;
      const thinnest = [...sites].sort((p, q) => sh[p] - sh[q])[0]!;
      switch (s) {
        case "aExecute": case "bExecute": case "cExecute": return lanchester(e, 5, nd(SITE_OF[s]!, ROTATE_IN_TIME_EXECUTE));
        case "fakeAtoB": case "fakeBtoA": {
          const y: SiteL = s === "fakeAtoB" ? "B" : "A";
          const ndY = Math.max(0.5, 5 * (sh[y] * (1 - pull) + ROTATE_IN_TIME_FAKE * (1 - sh[y])));
          return lanchester(e, 4.7, ndY);
        }
        case "midControl": {
          const q = Math.min(1, qi + 0.3);
          return q * lanchester(e, 4.8, nd(thinnest, ROTATE_IN_TIME_SLOW, picks)) + (1 - q) * mean((x) => lanchester(e, 4.8, nd(x, ROTATE_IN_TIME_SLOW, picks)));
        }
        default: // slow pick play
          return qi * lanchester(e, 5, nd(thinnest, ROTATE_IN_TIME_SLOW, picks)) + (1 - qi) * mean((x) => lanchester(e, 5, nd(x, ROTATE_IN_TIME_SLOW, picks)));
      }
    };
    for (const s of cands) {
      const pb = winUnder(s, share);
      const pf = winUnder(s, flat);
      const p = conf * pb + (1 - conf) * pf;
      P.set(s, p);
      const spread = Math.sqrt(conf * (pb - p) ** 2 + (1 - conf) * (pf - p) ** 2);
      risk.set(s, spread + GEAR_RISK * (1 - p) * (COMMITMENT[s] ?? 1) * (ctx.partial ? 1 : 0));
    }
  } else {
    // a_X: where their attack comes (their plants / first contacts, this round's evidence).
    const comes = siteBelief(sites, read?.attackSite, ctx.bias);
    beliefSites = comes;
    const eAtt = 1 / Math.max(0.2, g); // the attack's equipment relative to ours (theirs assumed a full buy)
    for (const s of cands) {
      const stackSite = SITE_OF[s];
      const sh: Record<SiteL, number> = { A: 0, B: 0, C: 0 };
      for (const x of sites) sh[x] = stackSite ? (x === stackSite ? STACK_SHARE : (1 - STACK_SHARE) / (sites.length - 1)) : 1 / sites.length;
      // close fights level our cheap guns against their rifles (an eco defence)
      const levelled = eAtt / (1 + CLOSE_BONUS * (1 - g) * (CLOSENESS[s] ?? 0.5));
      const pAt = (x: SiteL) => 1 - lanchester(levelled, 5, Math.max(0.5, 5 * (sh[x] + ROTATE_IN_TIME_EXECUTE * (1 - sh[x]))));
      let p = sites.reduce((acc, x) => acc + comes[x] * pAt(x), 0);
      if (s === "aggroPush") p += AGGRO_EDGE * (slowRate - 0.5) * 2;
      p = clamp(p, 0, 1);
      P.set(s, p);
      const spread = Math.sqrt(sites.reduce((acc, x) => acc + comes[x] * (pAt(x) - p) ** 2, 0));
      risk.set(s, spread);
    }
  }

  // Assemble U.
  const meanP = cands.reduce((a, s) => a + P.get(s)!, 0) / cands.length;
  const famMax = Math.max(...cands.map((s) => prior.get(s)!));
  const fam = (s: TeamStrategy) => (famMax > 0 ? prior.get(s)! / famMax : 0);
  const famMean = cands.reduce((a, s) => a + fam(s), 0) / cands.length;
  const d = clamp((ctx.inputs.mapMastery ?? MASTERY_MEDIAN) - MASTERY_MEDIAN, -0.5, 0.5);
  const rows = cands.map((s) => {
    const terms = {
      prior: Math.log(Math.max(1e-6, prior.get(s)!)),
      win: rho * tuning.iglWinWeight * (P.get(s)! - meanP),
      predictability: -rho * tuning.iglPredictWeight * lean(s),
      risk: -rho * tuning.iglRiskWeight * risk.get(s)!,
      mastery: tuning.iglMasteryWeight * d * (fam(s) - famMean),
      hint: Math.log(Math.max(1e-6, ctx.boosts?.[s] ?? 1)),
    };
    const utility = terms.prior + terms.win + terms.predictability + terms.risk + terms.mastery + terms.hint;
    return { strategy: s, utility, terms, expectedWin: P.get(s)! };
  });
  const uMax = Math.max(...rows.map((r) => r.utility));
  const ws = rows.map((r) => Math.exp((r.utility - uMax) / T));
  const wSum = ws.reduce((a, b) => a + b, 0);
  const candidates: StrategyCandidate[] = rows.map((r, i) => ({ ...r, probability: ws[i]! / wSum }));

  // Sample (one draw), in candidate order so the draw is stable.
  let u = rng.nextFloat();
  let chosen = candidates[candidates.length - 1]!.strategy;
  for (const c of candidates) {
    u -= c.probability;
    if (u <= 0) { chosen = c.strategy; break; }
  }
  memory.recordCall(situation, cands, chosen);

  const sorted = [...candidates].sort((p, q) => q.probability - p.probability || (p.strategy < q.strategy ? -1 : 1));
  const style: Record<string, number> = attack
    ? { stackRate: round3(stackRate), aggroRate: round3(aggroRate) }
    : { slowRate: round3(slowRate), fakeRate: round3(read?.fakeRate?.rate ?? 0.2) };
  const pick = candidates.find((c) => c.strategy === chosen)!;
  const top = sorted.filter((c) => c.strategy !== chosen).slice(0, 2).map((c) => `${c.strategy} ${(c.probability * 100).toFixed(0)}%`).join(", ");
  const why = (sorted[0]!.strategy === chosen ? "" : "mixing it up (not the top call) — ") + dominantReason(pick, sorted);
  const reason = `${chosen} (${(pick.probability * 100).toFixed(0)}%, P(win) ${pick.expectedWin.toFixed(2)}): ${why}${top ? ` — alternatives ${top}` : ""}`;
  return {
    chosen, situation, igl: ctx.igl.playerId, read: round3(rho), temperature: round3(T),
    candidates: sorted.map((c) => ({ ...c, utility: round3(c.utility), probability: round3(c.probability), expectedWin: round3(c.expectedWin), terms: roundTerms(c.terms) })),
    reason, belief: { sites: roundRec(beliefSites, sites), style },
  };
}

function dominantReason(pick: StrategyCandidate, sorted: readonly StrategyCandidate[]): string {
  const t = pick.terms;
  const named: Array<[string, number]> = [
    ["the playbook habit", t.prior - sorted.reduce((a, c) => a + c.terms.prior, 0) / sorted.length],
    ["the read says it wins more", t.win],
    ["we have not shown it lately", t.predictability],
    ["it is the safer call", t.risk],
    ["the team knows it on this map", t.mastery],
    ["the utility read points here", t.hint],
  ];
  const best = named.sort((p, q) => q[1] - p[1])[0]!;
  return best[1] > 0.05 ? best[0] : "a mixed call (no term decisive)";
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;
function roundTerms(t: StrategyCandidate["terms"]): StrategyCandidate["terms"] {
  return { prior: round3(t.prior), win: round3(t.win), predictability: round3(t.predictability), risk: round3(t.risk), mastery: round3(t.mastery), hint: round3(t.hint) };
}
function roundRec(r: Partial<Record<SiteL, number>>, sites: readonly SiteL[]): Partial<Record<SiteL, number>> {
  const out: Partial<Record<SiteL, number>> = {};
  for (const s of sites) out[s] = round3(r[s] ?? 0);
  return out;
}
