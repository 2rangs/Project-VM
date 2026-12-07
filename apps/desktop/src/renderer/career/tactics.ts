// The manager's tactics (FM's tactics screen): one game plan per map, kept in the career save
// (`career.ext.fmTactics`) and sent with every series of the manager's team
// (SeriesStartRequest.plans → match-runner series plansByMap → each map's managed session).
//
// Every field reaches the engine through an EXISTING lever (match-runner prep.ts / managed-session.ts):
//   strategy book (opening-call weights per side) → the round's opening call on gun rounds
//   site preference (lean A/B, strength)        → standing opponent-model prior (GamePlan)
//   tempo / risk / defence shape                → standing shouts
//   pistol calls / after a lost pistol           → orders on rounds 1, 13 / 2, 14
//   eco policy                                    → the economy call on rounds we cannot full-buy
//   entry / lurker                                → role pins (TeamOrder.roles) on attack
// A map without its own plan uses the "*" (all maps) plan; nothing set = the IGL's own play.
// Pure (no React) so node:test can load it.
import type { AttackStrategy, DefenseStrategy, MatchPlan } from '../../shared/manager.ts';
import type { CareerState } from './world.ts';

/** Mirrors match-runner veto.ts DEFAULT_MAP_POOL ("rotation-13.04"), the pool every series vetoes from. */
export const TACTICS_MAP_POOL = ['Abyss', 'Ascent', 'Haven', 'Lotus', 'Split', 'Summit', 'Sunset'] as const;
export const ALL_MAPS = '*';

export const BOOK_ATTACK: readonly AttackStrategy[] = ['aExecute', 'bExecute', 'midControl', 'split', 'default'];
export const BOOK_DEFENSE: readonly DefenseStrategy[] = ['defaultHold', 'stackA', 'stackB', 'aggroPush'];

export interface CareerTactics { plans: Record<string, MatchPlan> }
const EXT_KEY = 'fmTactics';

export function tacticsOf(c: CareerState): CareerTactics {
  const x = c.ext[EXT_KEY] as CareerTactics | undefined;
  return x && typeof x === 'object' && x.plans ? x : { plans: {} };
}

/** The plan a map is played with: its own, else the all-maps plan, else empty (IGL). */
export function planForMap(c: CareerState, map: string): { plan: MatchPlan; source: 'map' | 'all' | 'none' } {
  const plans = tacticsOf(c).plans;
  const own = Object.entries(plans).find(([k]) => k !== ALL_MAPS && k.toLowerCase() === map.toLowerCase())?.[1];
  if (own) return { plan: own, source: 'map' };
  if (plans[ALL_MAPS]) return { plan: plans[ALL_MAPS], source: 'all' };
  return { plan: {}, source: 'none' };
}

/** Mutates the career (the session store notifies + saves). An empty plan removes the map's entry. */
export function setMapPlanMut(c: CareerState, map: string, plan: MatchPlan | null): void {
  const t = tacticsOf(c);
  const plans = { ...t.plans };
  if (!plan || !Object.keys(cleanPlan(plan, null)).length) delete plans[map];
  else plans[map] = plan;
  c.ext[EXT_KEY] = { plans };
}

const sumBook = (b: Partial<Record<string, number>> | undefined): number => Object.values(b ?? {}).reduce<number>((s, v) => s + Math.max(0, v ?? 0), 0);

/**
 * Only what differs from the IGL's own play, with role pins dropped for players who are not in
 * `squad` (sold / released). `squad` null = keep every pin.
 */
export function cleanPlan(p: MatchPlan, squad: readonly string[] | null): MatchPlan {
  const book = p.strategyBook;
  const atk = book?.attack && sumBook(book.attack) > 0 ? book.attack : undefined;
  const def = book?.defense && sumBook(book.defense) > 0 ? book.defense : undefined;
  const ok = (id: string | undefined) => !!id && (!squad || squad.includes(id));
  const roles = p.roles && (ok(p.roles.entry) || ok(p.roles.lurker))
    ? { ...(ok(p.roles.entry) ? { entry: p.roles.entry } : {}), ...(ok(p.roles.lurker) ? { lurker: p.roles.lurker } : {}) }
    : undefined;
  const out: MatchPlan = {
    ...(p.attackLean && p.attackLean.strength > 0 ? { attackLean: p.attackLean } : {}),
    ...(p.defenseLean && p.defenseLean.strength > 0 ? { defenseLean: p.defenseLean } : {}),
    ...(p.tempo && p.tempo !== 'normal' ? { tempo: p.tempo } : {}),
    ...(p.risk && p.risk !== 'normal' ? { risk: p.risk } : {}),
    ...(p.defense && p.defense !== 'normal' ? { defense: p.defense } : {}),
    ...(p.pistol && (p.pistol.attack || p.pistol.defense) ? { pistol: { ...(p.pistol.attack ? { attack: p.pistol.attack } : {}), ...(p.pistol.defense ? { defense: p.pistol.defense } : {}) } } : {}),
    ...(p.afterPistolLoss ? { afterPistolLoss: p.afterPistolLoss } : {}),
    ...(p.ecoPolicy ? { ecoPolicy: p.ecoPolicy } : {}),
    ...(atk || def ? { strategyBook: { ...(atk ? { attack: atk } : {}), ...(def ? { defense: def } : {}) } } : {}),
    ...(roles ? { roles } : {}),
  };
  return out;
}

/** What the series is sent: each map's engine plan ("*" for the rest), only non-empty ones. */
export function seriesPlans(c: CareerState): Record<string, MatchPlan> {
  const team = c.world.teams[c.userTeamId];
  const squad = team ? [...team.roster, ...team.academy] : null;
  const out: Record<string, MatchPlan> = {};
  for (const [map, plan] of Object.entries(tacticsOf(c).plans)) {
    const clean = cleanPlan(plan, squad);
    if (Object.keys(clean).length) out[map] = clean;
  }
  return out;
}

/** Share (0..1) of each call in a book side; empty when the side is left to the IGL. */
export function bookShares<K extends string>(side: Partial<Record<K, number>> | undefined): Partial<Record<K, number>> {
  const total = sumBook(side);
  if (total <= 0) return {};
  return Object.fromEntries(Object.entries(side ?? {}).map(([k, v]) => [k, Math.max(0, (v as number) ?? 0) / total])) as Partial<Record<K, number>>;
}

/** Number of plan levers in use (for the map tabs' badges). */
export function leverCount(p: MatchPlan): number {
  return Object.keys(cleanPlan(p, null)).length;
}
