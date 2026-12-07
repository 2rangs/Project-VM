// The agents each team fields on a map. The engine reports them (match-runner MatchResult.comps /
// session state `comps` before round 1 — docs/handoff/agent-comps.md): seat i of a team's comp is
// engine slot i+1 of that team (atk{i+1} or def{i+1}, whichever side it plays). Replays recorded
// before the engine reported comps have none — then both teams fall back to the fixed comp the
// engine fielded for everyone (match-runner ASCENT_COMP). Pure (no JSON) so node:test loads it.

export type CompTeam = 'A' | 'B';

/** The fixed comp (match-runner ASCENT_COMP): every team before per-map comps existed. */
export const FIXED_COMP = ['omen', 'sova', 'kayo', 'killjoy', 'jett'] as const;

/** Both teams' five agents (game-data slugs, lineup order). */
export interface MatchComps { readonly A: readonly string[]; readonly B: readonly string[] }

/** Lower-case letters only ("kay-o" → "kayo"), the key every agent table here uses. */
export const flatAgent = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A team's comp (five slugs), else the fixed comp. */
export function compOf(comps: Partial<MatchComps> | null | undefined, team: CompTeam): readonly string[] {
  const c = comps?.[team];
  return c && c.length >= 5 ? c : FIXED_COMP;
}

/** Normalise an engine/series comps record to both teams (missing team → the fixed comp); null stays null. */
export function matchComps(comps: Partial<MatchComps> | null | undefined): MatchComps | null {
  if (!comps || (!comps.A?.length && !comps.B?.length)) return null;
  return { A: compOf(comps, 'A'), B: compOf(comps, 'B') };
}

/** Every distinct agent in play (both teams, flattened slugs), for preloading models / icons. */
export function compAgents(comps: Partial<MatchComps> | null | undefined): string[] {
  return [...new Set([...compOf(comps, 'A'), ...compOf(comps, 'B')].map(flatAgent))];
}

/** Agent slug for engine slot 1..5 of a comp, or null outside it. */
export function agentAt(comp: readonly string[], slot: number): string | null {
  return comp[slot - 1] ?? null;
}

/** Whether two comps field the same five agents in the same seats. */
export function sameComp(a: readonly string[] | null | undefined, b: readonly string[] | null | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return a.every((x, i) => flatAgent(x) === flatAgent(b[i]!));
}
