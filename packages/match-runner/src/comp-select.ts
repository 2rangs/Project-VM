/**
 * Per-map agent composition choice (MatchConfig.compSelection; docs/STAT_OUTCOME_MATRIX.md "CC").
 *
 * FM-style: before a map the team (coach + IGL) picks its five agents from
 *   - the map's PROVEN comps (game-data map-comps.json `topComps`: real international team-maps), and
 *   - comps BUILT from its own players' pools on the map's most played role templates
 *     (`roleTemplates`, e.g. 1 controller / 1 duelist / 2 initiators / 1 sentinel),
 * and assigns each agent to the player who plays it best. Every candidate is scored
 *
 *     U(c) = w_fit · fit(c) + w_meta · meta(c) + w_proven · proven(c) + w_wr · (wr̃(c) − 0.5) + σ · ε(team, map, c)
 *
 *   ε         the team's own taste for the comp: a Gumbel(0, 1) draw fixed per (team, map, comp) —
 *             its habits, practice and identity, the same every match (σ = compTasteSpread 0.12)
 *
 *   fit(c)    mean player→agent mastery of the best one-to-one assignment (player-humanity
 *             deriveAgentMastery: pool membership × role congruence × experience), 0..1
 *   meta(c)   mean of the agents' pick rates on this map (map-comps `pickRate`), 0..1
 *   proven(c) ln(1 + maps(c)) / ln(1 + maps of the map's most played comp) — 0 for a built comp
 *   wr̃(c)     shrunk win rate (wins + κ/2) / (maps + κ), κ = 20 (the mastery model's) — 0.5 for built
 *
 * and chosen by softmax(U / T), with the IGL's temperature
 *
 *     T = T₀ · (1.4 − decisionMaking̅)        (decisionMaking̅ = the five's mean, 0..1)
 *
 * — a sharp IGL mostly plays the best comp, a weak one drifts to habits. The draw is one uniform
 * from the match seed (deriveSeed(seed, "comp-A"|"comp-B")), so the choice is deterministic per seed.
 * A map without comp statistics (Icebox, Breeze, …) uses the league-wide agent pick rates and the
 * standard 1/1/2/1 template. Pure: committed data in, agents out; no engine state.
 */
import { getAgent, getMapComps, listMapsWithComps, normalizeAgentSlug, type MapCompData } from "@pv/game-data";
import { utilityKitCost, ultimatePointsRequired } from "@pv/game-rules";
import { deriveSeed, mulberry32 } from "@pv/round-simulator";
import { rosterAgentMastery, rosterProfiles, type RosterPlayer } from "./teams.js";

/** Tunables of the comp choice (MatchTuning keys `comp*`; defaults below are design values). */
export interface CompChoiceTuning {
  /** Weight of player→agent mastery fit. Default 1. */
  readonly compFitWeight?: number;
  /** Weight of the agents' map pick rates. Default 0.3. */
  readonly compMetaWeight?: number;
  /** Weight of a comp having been played (log maps). Default 0.15. */
  readonly compProvenWeight?: number;
  /** Weight of the comp's shrunk win rate above 0.5. Default 0.5. */
  readonly compWinRateWeight?: number;
  /** Base softmax temperature T₀ (utility units). Default 0.05; 0 = always the best comp. */
  readonly compTemperature?: number;
  /**
   * Scale σ of the team's own, persistent taste for each comp (utility units; needs the request's
   * teamId). Default COMP_CHOICE_DEFAULTS.compTasteSpread; 0 = every team ranks comps alike.
   */
  readonly compTasteSpread?: number;
}

export const COMP_CHOICE_DEFAULTS = {
  compFitWeight: 1,
  compMetaWeight: 0.3,
  compProvenWeight: 0.15,
  compWinRateWeight: 0.5,
  compTemperature: 0.05,
  /**
   * σ of the team taste term (recal2 2026-12-07): fitted so the share of the most chosen comp per map,
   * over all 46 simulatable teams, sits near the real international team-map share (map-comps.json
   * topComps[0].maps / teamMaps: Ascent 0.28, Lotus 0.25, Bind 0.13, Split 0.10, Haven 0.06) —
   * tools/data-validator/scripts/comp-diversity.mts. Before it (σ = 0) every team ranked the comps
   * by the same meta + proven terms and NRG and Heretics fielded the same five on Lotus and Split.
   */
  compTasteSpread: 0.12,
  /** Pseudo-maps pulling a comp's win rate toward 0.5 (same κ as MASTERY_MODEL.compPseudoMaps). */
  pseudoMaps: 20,
  /** How many of the map's role templates seed a pool-built candidate. */
  templates: 2,
} as const;

/** The standard template when a map has no comp statistics. */
const STANDARD_TEMPLATE: Readonly<Record<string, number>> = { controller: 1, duelist: 1, initiator: 2, sentinel: 1 };
const ROLES = ["controller", "duelist", "initiator", "sentinel"] as const;

export interface CompCandidate {
  /** Agents in roster-seat order (seat i plays agents[i]). */
  readonly agents: readonly string[];
  readonly kind: "proven" | "built";
  readonly utility: number;
  readonly probability: number;
  readonly fit: number;
  readonly meta: number;
  readonly proven: number;
  readonly winRate: number;
}

export interface CompChoice {
  /** The five agents in roster-seat order. */
  readonly agents: readonly string[];
  /** manager: MatchConfig.comps; selected: this choice; default: the fixed ASCENT_COMP. */
  readonly source: "manager" | "selected" | "default";
  /** The scored candidates, best utility first (selected source only). */
  readonly candidates?: readonly CompCandidate[];
  /** The IGL temperature used (selected source only). */
  readonly temperature?: number;
}

export interface CompChoiceRequest {
  readonly map: string;
  /** Per roster seat: mastery of an agent (teams.ts rosterAgentMastery). */
  readonly mastery: ReadonlyArray<(agent: string) => number>;
  /** Mean decisionMaking of the five (0..1), the IGL temperature input. */
  readonly decisionMaking: number;
  readonly seed: number;
  /** Salt of the draw (the team slot), so the two teams draw independently. */
  readonly salt: string;
  /** The team (game-data id): keys its persistent comp taste (compTasteSpread). Absent → no taste term. */
  readonly teamId?: string;
  readonly tuning?: CompChoiceTuning;
}

/** Whether the engine can field an agent: game-data agent + utility kit price + ultimate cost. */
export function fieldableAgent(agent: string): boolean {
  const a = normalizeAgentSlug(agent);
  return getAgent(a) !== undefined && utilityKitCost(a) !== undefined && ultimatePointsRequired(a) !== undefined;
}

let leaguePicks: Map<string, { pick: number; role: string }> | null = null;
/** League-wide agent pick rate (mean over the maps with comp data), for maps without their own. */
function leaguePickRates(): Map<string, { pick: number; role: string }> {
  if (leaguePicks) return leaguePicks;
  const maps = listMapsWithComps().map((m) => getMapComps(m)).filter((c): c is MapCompData => !!c);
  const sum = new Map<string, { pick: number; role: string }>();
  for (const c of maps) for (const p of c.pickRate) {
    const a = normalizeAgentSlug(p.agent);
    const prev = sum.get(a);
    sum.set(a, { pick: (prev?.pick ?? 0) + p.pickRate / maps.length, role: p.role.toLowerCase() });
  }
  leaguePicks = sum;
  return sum;
}

/** Agent → { pick rate, role } on the map (map data, else the league means). */
function agentPicks(comps: MapCompData | undefined): Map<string, { pick: number; role: string }> {
  if (!comps) return leaguePickRates();
  return new Map(comps.pickRate.map((p) => [normalizeAgentSlug(p.agent), { pick: p.pickRate, role: p.role.toLowerCase() }]));
}

/** All permutations of [0..n) (n = 5 → 120). */
const PERMS: readonly (readonly number[])[] = (() => {
  const out: number[][] = [];
  const walk = (cur: number[], left: number[]): void => {
    if (left.length === 0) { out.push(cur); return; }
    left.forEach((x, i) => walk([...cur, x], [...left.slice(0, i), ...left.slice(i + 1)]));
  };
  walk([], [0, 1, 2, 3, 4]);
  return out;
})();

/**
 * Best one-to-one assignment of the five seats to the five agents: returns the agents in seat
 * order and the mean mastery. Ties keep the first permutation in lexicographic order (deterministic).
 */
export function assignSeats(agents: readonly string[], mastery: CompChoiceRequest["mastery"]): { agents: string[]; fit: number } {
  const m = mastery.map((f) => agents.map((a) => f(a)));
  let best = { sum: -Infinity, perm: PERMS[0]! };
  for (const perm of PERMS) {
    let sum = 0;
    for (let seat = 0; seat < 5; seat++) sum += m[seat]?.[perm[seat]!] ?? 0;
    if (sum > best.sum + 1e-12) best = { sum, perm };
  }
  return { agents: best.perm.map((k) => agents[k]!), fit: best.sum / 5 };
}

/**
 * A comp built from the players' own agents on one role template: over every way to seat the
 * template's roles (≤120), each seat takes its best agent of that role by mastery + λ·pick rate
 * (no agent twice), and the seating with the highest total wins.
 */
function buildFromPools(template: Readonly<Record<string, number>>, picks: Map<string, { pick: number; role: string }>, mastery: CompChoiceRequest["mastery"], lambda: number): string[] | null {
  const roles: string[] = [];
  for (const r of ROLES) for (let k = 0; k < (template[r] ?? template[r[0]!.toUpperCase() + r.slice(1)] ?? 0); k++) roles.push(r);
  if (roles.length !== 5) return null;
  const byRole = new Map<string, string[]>();
  for (const [a, p] of picks) if (fieldableAgent(a)) byRole.set(p.role, [...(byRole.get(p.role) ?? []), a]);
  let best: { score: number; agents: string[] } | null = null;
  const seen = new Set<string>();
  for (const perm of PERMS) {
    const seatRoles = perm.map((k) => roles[k]!);
    const key = seatRoles.join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    const used = new Set<string>();
    const agents: string[] = [];
    let score = 0;
    for (let seat = 0; seat < 5; seat++) {
      const pool = byRole.get(seatRoles[seat]!) ?? [];
      let pick: { a: string; s: number } | null = null;
      for (const a of pool) {
        if (used.has(a)) continue;
        const s = (mastery[seat]?.(a) ?? 0) + lambda * (picks.get(a)?.pick ?? 0);
        if (!pick || s > pick.s + 1e-12) pick = { a, s };
      }
      if (!pick) { score = -Infinity; break; }
      used.add(pick.a);
      agents.push(pick.a);
      score += pick.s;
    }
    if (score > (best?.score ?? -Infinity)) best = { score, agents };
  }
  return best?.agents ?? null;
}

/** Score every candidate comp for a team on a map (best utility first) and the IGL temperature. */
export function scoreComps(req: Omit<CompChoiceRequest, "seed" | "salt">): { candidates: CompCandidate[]; temperature: number } {
  // Unset tuning keys (undefined, as match.ts passes MatchConfig.tuning through) keep the default —
  // spreading them as-is overwrote the weights with undefined → NaN utilities → every team fell back
  // to the last candidate (chamber/neon/omen/sage/sova on Ascent). Found by abilities2, 2026-12-07.
  const t = { ...COMP_CHOICE_DEFAULTS, ...Object.fromEntries(Object.entries(req.tuning ?? {}).filter(([, v]) => v !== undefined)) } as typeof COMP_CHOICE_DEFAULTS;
  const comps = getMapComps(req.map);
  const picks = agentPicks(comps);
  const k = COMP_CHOICE_DEFAULTS.pseudoMaps;
  const proven = (comps?.topComps ?? []).filter((c) => c.comp.length === 5 && c.comp.every(fieldableAgent));
  const maxMaps = Math.max(1, ...proven.map((c) => c.maps));
  const raw: Array<Omit<CompCandidate, "probability" | "utility">> = [];
  const seenSets = new Set<string>();
  const metaOf = (agents: readonly string[]) => agents.reduce((s, a) => s + (picks.get(normalizeAgentSlug(a))?.pick ?? 0), 0) / 5;
  for (const c of proven) {
    const agents = c.comp.map(normalizeAgentSlug);
    const set = [...agents].sort().join(",");
    if (seenSets.has(set)) continue;
    seenSets.add(set);
    const seated = assignSeats(agents, req.mastery);
    raw.push({ agents: seated.agents, kind: "proven", fit: seated.fit, meta: metaOf(agents), proven: Math.log1p(c.maps) / Math.log1p(maxMaps), winRate: (c.mapWinRate * c.maps + k / 2) / (c.maps + k) });
  }
  const templates = comps?.roleTemplates.length ? comps.roleTemplates.slice(0, COMP_CHOICE_DEFAULTS.templates).map((r) => r.template) : [STANDARD_TEMPLATE];
  for (const tpl of templates) {
    const lower = Object.fromEntries(Object.entries(tpl).map(([r, n]) => [r.toLowerCase(), n]));
    const built = buildFromPools(lower, picks, req.mastery, t.compMetaWeight);
    if (!built) continue;
    const set = [...built].sort().join(",");
    if (seenSets.has(set)) continue;
    seenSets.add(set);
    const seated = assignSeats(built, req.mastery);
    raw.push({ agents: seated.agents, kind: "built", fit: seated.fit, meta: metaOf(built), proven: 0, winRate: 0.5 });
  }
  const dm = Math.min(1, Math.max(0, req.decisionMaking));
  const temperature = t.compTemperature * (1.4 - dm);
  // Team taste: a fixed Gumbel draw per (team, map, comp) — the team's habits and identity (what it
  // has practised, its style), the same every match, so a team keeps its signature comp and two teams
  // differ. Random-utility (McFadden) form: U' = U + σ·ε, ε ~ Gumbel(0, 1).
  const sigma = req.teamId !== undefined ? t.compTasteSpread : 0;
  const taste = (agents: readonly string[]): number => {
    if (sigma <= 0) return 0;
    const u = mulberry32(deriveSeed(0, `taste|${req.teamId}|${req.map.toLowerCase()}|${[...agents].sort().join(",")}`))();
    return sigma * -Math.log(-Math.log(Math.min(1 - 1e-12, Math.max(1e-12, u))));
  };
  const scored = raw.map((c) => ({ ...c, utility: t.compFitWeight * c.fit + t.compMetaWeight * c.meta + t.compProvenWeight * c.proven + t.compWinRateWeight * (c.winRate - 0.5) + taste(c.agents) }));
  scored.sort((a, b) => b.utility - a.utility);
  const top = scored[0]?.utility ?? 0;
  const w = scored.map((c) => (temperature > 0 ? Math.exp((c.utility - top) / temperature) : c.utility === top ? 1 : 0));
  const z = w.reduce((s, x) => s + x, 0) || 1;
  return { candidates: scored.map((c, i) => ({ ...c, probability: w[i]! / z })), temperature };
}

/** Choose a team's comp for the map (deterministic per seed + salt); null when nothing is fieldable. */
export function chooseComp(req: CompChoiceRequest): CompChoice | null {
  const { candidates, temperature } = scoreComps(req);
  if (candidates.length === 0) return null;
  const u = mulberry32(deriveSeed(req.seed, `comp-${req.salt}`))();
  let acc = 0;
  let chosen = candidates[candidates.length - 1]!;
  for (const c of candidates) {
    acc += c.probability;
    if (u < acc) { chosen = c; break; }
  }
  return { agents: chosen.agents, source: "selected", candidates, temperature };
}

/** Validate a manager's comp: five distinct fieldable agents (normalized slugs), else throw. */
export function validateComp(agents: readonly string[]): string[] {
  const out = agents.map(normalizeAgentSlug);
  if (out.length !== 5) throw new Error(`comp must have 5 agents (got ${out.length})`);
  if (new Set(out).size !== 5) throw new Error(`comp has a duplicate agent: ${out.join(", ")}`);
  for (const a of out) if (!fieldableAgent(a)) throw new Error(`comp agent "${a}" is not fieldable (no game-data agent / kit price / ultimate cost)`);
  return out;
}

/**
 * Which seat carries the spike with abilities on (0-based). The carrier must plant, so it should not
 * be the one the execute needs for utility: the sentinel (its utility is set before the round and
 * guards the plant), else a seat whose role is doubled in the comp (the redundant one; last such
 * seat), else the last seat. The fixed ASCENT_COMP (Killjoy at seat 4) → index 3 = "atk4", as before.
 */
export function spikeCarrierSeat(agents: readonly string[]): number {
  const roles = agents.map((a) => getAgent(normalizeAgentSlug(a))?.role?.toLowerCase() ?? null);
  const sentinel = roles.indexOf("sentinel");
  if (sentinel >= 0) return sentinel;
  for (let i = roles.length - 1; i >= 0; i--) if (roles[i] && roles.filter((r) => r === roles[i]).length > 1) return i;
  return Math.max(0, agents.length - 1);
}

/**
 * A team's comp options for a map, as the pre-match screen shows them: the same scoring and draw the
 * engine runs with compSelection (so `agents` is what the AI would field with this seed and salt).
 * A human manager picks any candidate (or any five fieldable agents) and passes it as
 * MatchConfig.comps for the team's slot.
 */
export function teamCompOptions(req: { readonly teamId: string; readonly map: string; readonly roster?: readonly RosterPlayer[]; readonly seed: number; readonly salt: string; readonly tuning?: CompChoiceTuning }): CompChoice | null {
  const profiles = rosterProfiles(req.teamId, 5, req.roster);
  return chooseComp({
    map: req.map,
    mastery: rosterAgentMastery(req.teamId, 5, req.roster),
    decisionMaking: profiles.reduce((s, p) => s + p.decisionMaking, 0) / Math.max(1, profiles.length),
    seed: req.seed,
    salt: req.salt,
    teamId: req.teamId,
    ...(req.tuning ? { tuning: req.tuning } : {}),
  });
}

