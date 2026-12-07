// Career depth for the desktop (no React): negotiations, AI-bid haggling, the transfer list,
// squad dynamics and youth as pure World → World actions and view rows. The logic lives in
// @pv/career (club/negotiation.ts, dynamics.ts, youth.ts); this file only clones and shapes.
import {
  acceptCounterMut, answerRequestMut, contractPersonality, counterIncomingMut, credibility, familiarity, happinessOf, intakeRows, languageOf,
  moraleOf, negotiationFor, openNegotiationMut, openingTerms, proposeMut, setListedMut, squadCliques, squadCohesion, squadHierarchy,
  suggestedTerms, toScale200, tryoutMut, walkAwayMut, isDeadlineDay, viewPlayer, mediaOf,
  type CareerState, type Grievance, type Mood, type NegTerms, type Negotiation, type NegotiationError, type OfferKind,
  type PlayerRequestAnswer, type PlayerRequest, type Tier, type TryoutError, type World, type WorldPlayer, type IncomingCounterResult,
} from './world.ts';

const clone = <V,>(v: V): V => JSON.parse(JSON.stringify(v)) as V;
const uidOf = (w: World): string | null => w.club?.userTeamId ?? null;
const today = (w: World): string => w.club?.date ?? `${w.season}-01-05`;

// --- negotiations -------------------------------------------------------------------------------------

export interface NegResult { world: World; neg: Negotiation | null; error: NegotiationError | null }

export function startTalks(w: World, playerId: string, kind: OfferKind, terms: NegTerms): NegResult {
  const uid = uidOf(w);
  if (!uid) return { world: w, neg: null, error: 'unknown' };
  const x = clone(w);
  const r = openNegotiationMut(x, { playerId, buyerTeamId: uid, kind, terms }, today(x));
  return typeof r === 'string' ? { world: w, neg: null, error: r } : { world: x, neg: r, error: null };
}

export function propose(w: World, negId: string, terms: NegTerms): NegResult {
  const x = clone(w);
  const r = proposeMut(x, negId, terms, today(x));
  return typeof r === 'string' ? { world: w, neg: null, error: r } : { world: x, neg: r, error: null };
}

export function acceptCounter(w: World, negId: string): NegResult {
  const x = clone(w);
  const r = acceptCounterMut(x, negId, today(x));
  return typeof r === 'string' ? { world: w, neg: null, error: r } : { world: x, neg: r, error: null };
}

export function walkAway(w: World, negId: string): World {
  const x = clone(w);
  walkAwayMut(x, negId, today(x));
  return x;
}

/** The latest talks with this player (any status). */
export function talksFor(w: World, playerId: string): Negotiation | null {
  const uid = uidOf(w);
  return uid ? negotiationFor(w, playerId, uid) : null;
}

/** Opening terms the form starts from (a touch under the scouts' market estimate). */
export function openingFor(w: World, playerId: string, kind: OfferKind): NegTerms {
  const uid = uidOf(w)!;
  return openingTerms(w, playerId, uid, kind, suggestedTerms(w, playerId, uid, kind));
}

export interface PersonalityView { ambition: number; loyalty: number; greed: number; estimated: boolean; basis: string }

/** Contract personality on a 1–20 scale (own players exactly; others are what the scouts and the agent let on, the same values flagged when estimated). */
export function personalityView(w: World, p: WorldPlayer): PersonalityView {
  const c = contractPersonality(w, p);
  const to20 = (v: number) => Math.max(1, Math.min(20, Math.round(1 + v * 19)));
  return { ambition: to20(c.ambition), loyalty: to20(c.loyalty), greed: to20(c.greed), estimated: c.estimated, basis: c.basis };
}

export { credibility, isDeadlineDay };

// --- AI bids for our players ----------------------------------------------------------------------------

export function counterBid(w: World, offerId: string, ask: number): { world: World; result: IncomingCounterResult } {
  const x = clone(w);
  const result = counterIncomingMut(x, offerId, ask, today(x));
  return { world: result === 'invalid' ? w : x, result };
}

export function toggleListed(w: World, playerId: string): World {
  const x = clone(w);
  setListedMut(x, playerId, !isListed(w, playerId));
  return x;
}

export const isListed = (w: World, playerId: string): boolean => !!w.club?.depth?.listed.includes(playerId);

// --- dynamics ---------------------------------------------------------------------------------------------

export interface DynamicsRow {
  player: WorldPlayer;
  tier: Tier;
  influence: number;
  language: string;
  morale: number;
  mood: Mood;
  reasons: Grievance[];
  promise: { role: string; status: string } | null;
  listed: boolean;
}

export interface DynamicsView {
  rows: DynamicsRow[];
  cliques: Array<{ language: string; members: WorldPlayer[]; leader: WorldPlayer }>;
  cohesion: { cohesion: number; languageShare: number; settledShare: number; chemistry: number };
  requests: Array<PlayerRequest & { handle: string }>;
  credibility: number;
  record: { kept: number; broken: number };
}

export function dynamicsView(career: CareerState): DynamicsView | null {
  const w = career.world;
  const uid = uidOf(w);
  if (!uid || !w.club) return null;
  const listed = new Set(w.club.depth?.listed ?? []);
  const rows = squadHierarchy(w, uid).map((h) => {
    const p = w.players[h.playerId]!;
    const hp = happinessOf(w, h.playerId);
    const pr = w.club!.contracts[h.playerId]?.promise;
    return {
      player: p, tier: h.tier, influence: h.influence, language: languageOf(p.country), morale: moraleOf(w.club, h.playerId),
      mood: hp.mood, reasons: hp.reasons, promise: pr ? { role: pr.role, status: pr.status } : null, listed: listed.has(h.playerId),
    };
  });
  const cliques = squadCliques(w, uid).map((c) => ({ language: c.language, members: c.members.map((id) => w.players[id]!).filter(Boolean), leader: w.players[c.leaderId]! }));
  const chem = mediaOf(career).chemistry;
  const requests = (w.club.depth?.requests ?? []).filter((r) => r.status === 'open' || r.status === 'listed' || r.status === 'promised')
    .map((r) => ({ ...r, handle: w.players[r.playerId]?.handle ?? r.playerId })).reverse();
  return { rows, cliques, cohesion: squadCohesion(w, uid, chem), requests, credibility: credibility(w), record: w.club.depth?.promiseRecord ?? { kept: 0, broken: 0 } };
}

export function answerRequest(w: World, requestId: string, answer: PlayerRequestAnswer): World {
  const x = clone(w);
  answerRequestMut(x, requestId, answer, today(x));
  return x;
}

// --- youth --------------------------------------------------------------------------------------------------

export interface ProspectView { player: WorldPlayer; ca: [number, number]; pa: [number, number]; knowledge: number; available: boolean }

const range200 = (r: { lo: number; hi: number }): [number, number] => [toScale200(r.lo)!, toScale200(r.hi)!];

export function intakeView(w: World): { season: number | null; until: string | null; rows: ProspectView[] } {
  const intake = w.club?.depth?.intake ?? null;
  return {
    season: intake?.season ?? null, until: intake?.until ?? null,
    rows: intakeRows(w).map((r) => ({ player: r.player, ca: range200(r.ca), pa: range200(r.pa), knowledge: Math.round(r.knowledge * 100), available: r.available })),
  };
}

/** Free agents worth a tryout: the region's unsigned young players (the world's if the region is thin), widest potential first. */
export function tryoutCandidates(w: World, limit = 12): ProspectView[] {
  const uid = uidOf(w);
  if (!uid) return [];
  const region = w.teams[uid]?.region;
  const d = today(w);
  const young = Object.values(w.players).filter((p) => p.status === 'free' && p.ca !== null && p.age <= 23);
  const home = young.filter((p) => p.region === region);
  // a thin region: the rest of the world's young free agents
  return (home.length >= 3 ? home : young)
    .map((p) => { const v = viewPlayer(w, p, d); return { player: p, ca: range200(v.ca), pa: range200(v.pa), knowledge: Math.round(v.knowledge * 100), available: true }; })
    .sort((a, b) => b.pa[1] - a.pa[1] || a.player.playerId.localeCompare(b.player.playerId))
    .slice(0, limit);
}

export function tryouts(w: World): Array<{ player: WorldPlayer; until: string }> {
  return (w.club?.depth?.tryouts ?? []).map((t) => ({ player: w.players[t.playerId]!, until: t.until })).filter((x) => !!x.player);
}

export function startTryout(w: World, playerId: string): { world: World; error: TryoutError | null } {
  const x = clone(w);
  const r = tryoutMut(x, playerId, today(x));
  return typeof r === 'string' ? { world: w, error: r } : { world: x, error: null };
}

export interface AcademyRow { player: WorldPlayer; pa: [number, number]; familiarity: number; mentor: string | null }

export function academyRows(w: World): AcademyRow[] {
  const uid = uidOf(w);
  if (!uid) return [];
  const t = w.teams[uid]!;
  const ids = [...t.academy, ...t.roster.filter((id) => (w.players[id]?.age ?? 99) <= 21)];
  const d = today(w);
  return ids.map((id) => w.players[id]!).filter(Boolean).map((p) => ({
    player: p, pa: range200(viewPlayer(w, p, d).pa), familiarity: Math.round(familiarity(w, p.playerId, d) * 100),
    mentor: w.development?.mentors[p.playerId] ?? null,
  }));
}
