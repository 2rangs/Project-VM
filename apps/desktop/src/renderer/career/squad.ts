// "My squad" and the FM-style player profile (UX-5): the manager's own players (+ academy) with the
// numbers a manager decides on, and every attribute on the 1–20 scale. Pure (no React).
//
// Attribute values. Own players are known exactly where the data MEASURES the attribute; the
// attributes the data cannot measure (positioning, utility usage, …) are ESTIMATES (game-data
// estimates.ts: half box-score/role signal, half the player's own) and are shown as a scouting
// range value ± uncertainty, flagged "estimated". Other clubs' players go through the manager's
// scouting knowledge (knowledge.ts viewPlayer ranges), estimated or not.
//
// Role fit (display only — the engine does not read it): the mean 1–20 of the attributes a role's
// job leans on (ROLE_FIT_KEYS), as 0–5 stars: stars = clamp((mean20 − 6) / 2.4, 0, 5), so a
// league-average player (≈ 12/20) is 2.5 stars and 18/20 is 5.
import { estimateAttribute, estimateScale, type EstimateScale } from '../../../../../packages/game-data/src/estimates.ts';
import {
  fatigueOf, moraleOf, readiness, sharpnessOf, toScale200, viewPlayer, familiarity, FAMILIARITY_NARROW,
  type CareerState, type Contract, type World, type WorldPlayer,
} from './world.ts';

export const to20 = (v: number): number => Math.max(1, Math.min(20, Math.round(1 + v * 19)));

/** Profile groups (FM: technical / mental / teamwork). entryAggression is a tendency, shown under mental. */
export const PROFILE_GROUPS: Readonly<Record<'technical' | 'mental' | 'teamwork', readonly string[]>> = {
  technical: ['aim', 'crosshairPlacement', 'firstBulletAccuracy', 'reaction', 'tracking', 'movement', 'weaponControl'],
  mental: ['impact', 'clutch', 'consistency', 'mapAwareness', 'positioning', 'entryAggression', 'lurking', 'anchoring'],
  teamwork: ['trading', 'communication', 'teamworkDiscipline', 'utilityUsage', 'rotations', 'agentMastery'],
};

export const ROLE_FIT_KEYS: Readonly<Record<string, readonly string[]>> = {
  duelist: ['aim', 'reaction', 'movement', 'entryAggression', 'firstBulletAccuracy'],
  initiator: ['utilityUsage', 'trading', 'communication', 'impact', 'mapAwareness'],
  controller: ['utilityUsage', 'mapAwareness', 'communication', 'positioning', 'rotations'],
  sentinel: ['anchoring', 'positioning', 'lurking', 'consistency', 'rotations'],
};
export const FIT_ROLES = ['duelist', 'initiator', 'controller', 'sentinel'] as const;

export interface AttrView {
  key: string;
  /** 1–20 best value, and the range the club can vouch for (lo = hi when known exactly). */
  v: number; lo: number; hi: number;
  estimated: boolean;
  /** What an estimate is built from (estimates.ts basis), when estimated. */
  basis?: string;
}

const scaleCache = new WeakMap<object, EstimateScale>();
function scaleOf(w: World): EstimateScale {
  let s = scaleCache.get(w.players);
  if (!s) {
    s = estimateScale(Object.values(w.players).map((p) => ({ playerId: p.playerId, role: p.role, attributes: p.attributes, hasRatings: p.hasRatings })));
    scaleCache.set(w.players, s);
  }
  return s;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** One attribute as the manager sees it (see the header). */
export function attrView(w: World, p: WorldPlayer, key: string, own: boolean, date?: string): AttrView | null {
  const slot = (p.attributes ?? {})[key] as { value?: unknown; uncertainty?: unknown; estimated?: boolean; basis?: string } | undefined;
  let value = num(slot?.value);
  let unc = num(slot?.uncertainty) ?? 0;
  let estimated = !!slot?.estimated;
  let basis = slot?.basis;
  if (value === null || (unc >= 0.5)) {
    const e = estimateAttribute({ playerId: p.playerId, role: p.role, attributes: p.attributes, hasRatings: p.hasRatings }, key, scaleOf(w));
    if (!e) return null;
    value = e.value; unc = e.uncertainty; estimated = true; basis = e.basis;
  }
  if (own || !w.scouting) {
    if (!estimated) { const v = to20(value); return { key, v, lo: v, hi: v, estimated }; }
    // [career-depth] the staff learn an own player's unmeasured attributes with time at the club:
    // the estimate's band narrows with familiarity (knowledge.ts), toward the value the engine reads.
    const half = (unc / 2) * (own && w.club ? 1 - FAMILIARITY_NARROW * familiarity(w, p.playerId, date) : 1);
    return { key, v: to20(value), lo: to20(value - half), hi: to20(value + half), estimated, ...(basis ? { basis } : {}) };
  }
  const r = viewPlayer(w, p, date).attributes[key];
  if (r) return { key, v: to20(r.est), lo: to20(Math.min(r.lo, value - (estimated ? unc / 2 : 0))), hi: to20(Math.max(r.hi, value + (estimated ? unc / 2 : 0))), estimated, ...(basis ? { basis } : {}) };
  // not covered by the knowledge model: the estimate's own band, widened to the whole scale's third
  return { key, v: to20(value), lo: to20(value - 0.17), hi: to20(value + 0.17), estimated: true, ...(basis ? { basis } : {}) };
}

export function profileGroups(w: World, p: WorldPlayer, own: boolean, date?: string): Record<string, AttrView[]> {
  const out: Record<string, AttrView[]> = {};
  for (const [g, keys] of Object.entries(PROFILE_GROUPS)) out[g] = keys.map((k) => attrView(w, p, k, own, date)).filter((x): x is AttrView => !!x);
  return out;
}

/** Role fit, 0–5 stars, per role (display only). */
export function roleFits(w: World, p: WorldPlayer, own = true): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of FIT_ROLES) {
    const vs = ROLE_FIT_KEYS[r]!.map((k) => attrView(w, p, k, own)).filter((x): x is AttrView => !!x).map((a) => a.v);
    const mean = vs.length ? vs.reduce((s, v) => s + v, 0) / vs.length : 10;
    out[r] = Math.max(0, Math.min(5, (mean - 6) / 2.4));
  }
  return out;
}

export function contractOf(w: World, playerId: string): Contract | null {
  return w.club?.contracts[playerId] ?? null;
}

export interface MySquadRow {
  player: WorldPlayer;
  playerId: string;
  handle: string;
  role: string;
  academy: boolean;
  inLineup: boolean;
  age: number;
  ca: number;
  /** Fit (stars) in the player's own role. */
  fit: number;
  bestRole: string;
  /** 1 − fatigue: how fresh the player is (0..1). */
  condition: number;
  sharpness: number;
  morale: number;
  readiness: number;
  /** Season form 0..1 (0.5 = par), null before a map is played. */
  form: number | null;
  maps: number;
  kills: number;
  deaths: number;
  contractEnd: number | null;
  wage: number | null;
}

/** The manager's squad (roster, then academy), starting five first. */
export function mySquad(c: CareerState): MySquadRow[] {
  const w = c.world;
  const team = w.teams[c.userTeamId];
  if (!team) return [];
  const lineup = new Set(c.lineup ?? team.roster.slice(0, 5));
  const ids = [...team.roster, ...team.academy];
  return ids.map((id) => w.players[id]).filter((p): p is WorldPlayer => !!p).map((p) => {
    const fits = roleFits(w, p);
    const best = Object.entries(fits).sort((a, b) => b[1] - a[1])[0]!;
    const s = c.stats[p.playerId];
    const k = contractOf(w, p.playerId);
    return {
      player: p, playerId: p.playerId, handle: p.handle ?? p.playerId, role: p.role ?? '—',
      academy: team.academy.includes(p.playerId), inLineup: lineup.has(p.playerId), age: p.age,
      ca: toScale200(p.ca) ?? 0,
      fit: p.role ? fits[p.role] ?? best[1] : best[1], bestRole: best[0],
      condition: 1 - Math.min(1, fatigueOf(w, p.playerId)), sharpness: sharpnessOf(c, p.playerId),
      morale: moraleOf(w.club, p.playerId), readiness: readiness(c, p.playerId),
      form: s && s.maps > 0 ? s.form : null, maps: s?.maps ?? 0, kills: s?.kills ?? 0, deaths: s?.deaths ?? 0,
      contractEnd: k?.endSeason ?? null, wage: k?.salary ?? null,
    };
  }).sort((a, b) => Number(b.inLineup) - Number(a.inLineup) || Number(a.academy) - Number(b.academy) || b.ca - a.ca);
}

/** Development points for the graph: each ended season's CA, then today's (1–200). */
export function devPoints(c: CareerState, p: WorldPlayer): Array<{ season: number; ca: number; now: boolean }> {
  const pts = (p.history ?? []).map((h) => ({ season: h.season, ca: toScale200(h.ca) ?? 0, now: false }));
  const now = toScale200(p.ca);
  if (now !== null && !pts.some((x) => x.season === c.world.season)) pts.push({ season: c.world.season, ca: now, now: true });
  return pts;
}
