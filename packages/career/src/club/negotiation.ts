// Multi-round transfer and contract negotiation (FM-style), for the manager's club.
//
// A negotiation runs in two stages: CLUB talks (the fee, with the selling club) for transfers and
// loans, then PERSONAL TERMS with the player and his agent (wage, length, signing-on fee, release
// clause, squad-status promise, bonuses). Each side answers every proposal with accept / counter /
// reject, and each side has PATIENCE that every round and every lowball spends — at 0 it walks out.
//
// Selling club (round r = 0, 1, … of the buyer's club-stage proposals):
//   asking A  = askingPrice (value · starter/short premiums) · untouchable · deadline-day factor
//               untouchable: the club's best player, to a club of no higher reputation → × untouchableMult
//               deadline day (≤ deadlineDays left in a closing window): starter × deadlineStarter, bench × deadlineBench
//   reserve R = A · (starter ? reserveStarter : reserveBench)
//   price_r   = R + (A − R) · max(0, 1 − r / concedeRounds)          (the seller comes down round by round)
//   bid value = fee + sellOn · sellOnExpectation · value; ≥ buyout → must accept; ≥ price_r → accept
//   < counterShare · A → lowball: reject, patience − patienceLowball;  else counter at price_r
//   (asking a sell-on share for a young prospect when the bid has none), patience − patienceRound
//
// Player / agent (personality: club/personality.ts):
//   U'     = playerUtility (club/transfers.ts) + loyalty term + promise term
//            loyalty: renewal + wLoyalStay · l;  leaving his club − wLoyalLeave · l
//            promise: wRole · max(0, v(role) − R_expected) · credibility  (renewal: wPromise)
//            credibility = 1 − credLoss · broken / (kept + broken + 2)   (the manager's record)
//   margin = requiredMargin (agent hardness) + greedMargin · (g − 0.5)
//   U' ≥ margin → accept.  Else the agent counters with a PACKAGE: his preferred length, a starter
//   promise (ambitious and plausibly a starter), a release clause (ambition ≥ clauseAmbition), a
//   signing-on fee (greed ≥ bonusGreed), and the wage that brings U' to margin + anchor,
//   anchor = anchorGreed · g · max(0, 1 − r / concedeRounds) (he asks high early, less later).
//   A counter wage over insultRaise × the offer is an insult: reject, patience − patienceInsult.
//   Patience starts at 0.8 + 0.4 · (1 − g) (+ 0.3 · l in a renewal) and every counter costs
//   patienceRound (doubled when the buyer moved less than a quarter of the way to the last counter).
import type { World, WorldPlayer } from "../model.ts";
import { SEASON_MODEL } from "../season.ts";
import { estimateForTeam } from "../knowledge.ts";
import { clamp } from "../rng.ts";
import { windowStatus, addDays, isDeadlineDay } from "./calendar.ts";
import { CLUB_MODEL, DEPTH_MODEL } from "./constants.ts";
import { depthOf, type NegRound, type NegTerms, type NegVerdict, type Negotiation } from "./depth-types.ts";
import { expectedRole, playerValue, rankIfJoined, reputations, roundTo, valueFrom } from "./market.ts";
import { money, pushMessage } from "./messages.ts";
import { effectiveWage } from "./people.ts";
import { contractPersonality } from "./personality.ts";
import {
  answerIncomingMut, askingPrice, completeOfferMut, newOffer, offerBlocker, playerUtility, preferredYears, trimOffers,
  type OfferError,
} from "./transfers.ts";
import type { OfferKind, OfferTerms, PlayerUtility, PromiseRole, SquadRole, Text, TransferOffer } from "./types.ts";

export const NEG_MODEL = {
  /** Rounds over which the seller and the agent concede to their reserve (and the agent's anchor fades). */
  concedeRounds: 4,
  // --- selling club ---
  reserveStarter: 1.0,
  reserveBench: 0.85,
  /** The club's best player, to a club of no higher reputation. */
  untouchableMult: 1.5,
  deadlineStarter: 1.15,
  deadlineBench: 0.85,
  patienceLowball: 0.45,
  patienceRound: 0.15,
  youngSellOnAge: 21,
  youngSellOnAsk: 0.15,
  // --- player / agent ---
  greedMargin: 0.1,
  anchorGreed: 0.12,
  bonusGreed: 0.6,
  signingShare: 0.25,
  clauseAmbition: 0.75,
  clauseAsk: 0.8,
  wantStarterAmbition: 0.55,
  wLoyalStay: 0.12,
  wLoyalLeave: 0.1,
  wPromise: 0.35,
  credLoss: 0.8,
  insultRaise: 2.0,
  patienceInsult: 0.5,
  patiencePlayerRound: 0.2,
  /** Role values on the expected-role scale (club/market.ts expectedRole). */
  roleValue: { star: 1.15, starter: 1, rotation: 0.35, prospect: 0.15 } as Record<PromiseRole, number>,
  // --- AI bids for the manager's players ---
  /** An AI buyer goes up to its value · (1 + aiBidMarkup + aiStretch (+ deadline)) when the manager asks for more. */
  aiStretch: 0.25,
  aiDeadlineStretch: 0.15,
  aiMaxRounds: 3,
} as const;

const N = NEG_MODEL;
const M = CLUB_MODEL;
const T = (ko: string, en: string): Text => ({ ko, en });
const label = (p: WorldPlayer | undefined, id: string): string => p?.handle ?? id;

/** The manager's credibility in promises (1 with a clean record). */
export function credibility(w: World): number {
  const r = w.club?.depth?.promiseRecord ?? { kept: 0, broken: 0 };
  return clamp(1 - N.credLoss * r.broken / (r.kept + r.broken + 2), 0.2, 1);
}

const roleOfContract = (squadRole: SquadRole | undefined): number =>
  squadRole === "starter" ? 1 : squadRole === "academy" ? M.roleAcademy : M.roleRotation;

export interface NegUtility extends PlayerUtility {
  readonly loyalty: number;
  readonly promise: number;
  /** The margin this player (agent and greed) needs. */
  readonly need: number;
}

/** The player's utility of a negotiation's terms, with the personality and promise terms. */
export function negotiationUtility(w: World, p: WorldPlayer, kind: OfferKind, buyerTeamId: string, terms: NegTerms): NegUtility {
  const base = playerUtility(w, p, kind, buyerTeamId, toOfferTerms(terms));
  const pers = contractPersonality(w, p);
  let loyalty = 0;
  if (kind === "renewal") loyalty = N.wLoyalStay * pers.loyalty;
  else if (p.teamId && p.teamId !== buyerTeamId && p.status !== "free") loyalty = -N.wLoyalLeave * pers.loyalty;
  let promise = 0;
  if (terms.role) {
    const v = N.roleValue[terms.role];
    if (kind === "renewal") promise = N.wPromise * Math.max(0, v - roleOfContract(w.club?.contracts[p.playerId]?.squadRole)) * credibility(w);
    else if (kind !== "loan") promise = M.wRole * Math.max(0, v - expectedRole(w, buyerTeamId, p)) * credibility(w);
  }
  const need = kind === "loan" ? 0 : (base.margin ?? M.acceptMargin) + N.greedMargin * (pers.greed - 0.5);
  return { ...base, total: base.total + loyalty + promise, loyalty, promise, need };
}

export function toOfferTerms(t: NegTerms): OfferTerms {
  const { role: _role, ...rest } = t;
  return rest;
}

// --- the selling club's answer --------------------------------------------------------------------

export interface SideAnswer { verdict: NegVerdict; counter?: NegTerms; reason: Text; patienceCost: number }

/** The selling club's asking price in these talks (untouchable, deadline day). */
export function talksAsking(w: World, p: WorldPlayer, buyerTeamId: string, date: string): { asking: number; reserve: number; starter: boolean } {
  const seller = p.teamId!;
  const t = w.teams[seller]!;
  const idx = t.roster.indexOf(p.playerId);
  const starter = idx >= 0 && idx < SEASON_MODEL.starters;
  let asking = askingPrice(w, p);
  const rep = reputations(w);
  const best = [...t.roster].sort((a, b) => (w.players[b]?.ca ?? 0) - (w.players[a]?.ca ?? 0) || a.localeCompare(b))[0];
  if (best === p.playerId && (rep[seller] ?? 0.5) >= (rep[buyerTeamId] ?? 0.5)) asking *= N.untouchableMult;
  if (isDeadlineDay(date)) asking *= starter ? N.deadlineStarter : N.deadlineBench;
  asking = roundTo(asking, M.feeStep);
  return { asking, reserve: roundTo(asking * (starter ? N.reserveStarter : N.reserveBench), M.feeStep), starter };
}

export function sellerAnswer(w: World, neg: Negotiation, terms: NegTerms, round: number, date: string): SideAnswer {
  const p = w.players[neg.playerId]!;
  const seller = p.teamId!;
  if (neg.kind === "loan") {
    const t = w.teams[seller]!;
    const idx = t.roster.indexOf(p.playerId);
    if (idx >= 0 && idx < SEASON_MODEL.starters) return { verdict: "walkout", reason: T("주전 선수는 임대하지 않습니다.", "We do not loan out a starter."), patienceCost: 1 };
    const share = terms.wageShare ?? 0;
    if (share < M.loanMinWageShare) return { verdict: "counter", counter: { ...terms, wageShare: M.loanMinWageShare }, reason: T(`연봉의 ${Math.round(M.loanMinWageShare * 100)}% 이상을 부담해야 합니다.`, `You must pay at least ${Math.round(M.loanMinWageShare * 100)}% of the wage.`), patienceCost: N.patienceRound };
    return { verdict: "accept", reason: T("임대에 동의합니다.", "The loan is agreed."), patienceCost: 0 };
  }
  const { asking, reserve } = talksAsking(w, p, neg.buyerTeamId, date);
  const value = playerValue(w, p, seller);
  const sellOn = Math.min(DEPTH_MODEL.maxSellOn, Math.max(0, terms.sellOn ?? 0));
  const bid = terms.fee + sellOn * DEPTH_MODEL.sellOnExpectation * value;
  const contract = w.club!.contracts[p.playerId];
  if (contract?.buyout != null && terms.fee >= contract.buyout) return { verdict: "accept", reason: T("바이아웃 금액을 충족해 거절할 수 없습니다.", "The bid meets the release clause."), patienceCost: 0 };
  const price = roundTo(reserve + (asking - reserve) * Math.max(0, 1 - round / N.concedeRounds), M.feeStep);
  if (bid >= price) return { verdict: "accept", reason: T("구단이 제시액을 받아들였습니다.", "The club accepted the bid."), patienceCost: 0 };
  if (bid < M.counterShare * asking) {
    return { verdict: "reject", reason: T(`터무니없는 제안입니다. 구단 평가액은 ${money(asking)}입니다.`, `An insulting bid. The club values him at ${money(asking)}.`), patienceCost: N.patienceLowball };
  }
  const counter: NegTerms = { ...terms };
  if (p.age <= N.youngSellOnAge && !terms.sellOn) {
    counter.sellOn = N.youngSellOnAsk;
    counter.fee = Math.max(terms.fee, roundTo(price - N.youngSellOnAsk * DEPTH_MODEL.sellOnExpectation * value, M.feeStep));
  } else counter.fee = Math.max(terms.fee, roundTo(price - sellOn * DEPTH_MODEL.sellOnExpectation * value, M.feeStep));
  return { verdict: "counter", counter, reason: T(`구단은 ${money(counter.fee)}${counter.sellOn ? ` + 재판매 ${Math.round(counter.sellOn * 100)}%` : ""}를 원합니다.`, `The club wants ${money(counter.fee)}${counter.sellOn ? ` + ${Math.round(counter.sellOn * 100)}% sell-on` : ""}.`), patienceCost: N.patienceRound };
}

// --- the player's (agent's) answer ----------------------------------------------------------------

function defaultClause(w: World, p: WorldPlayer, buyer: string, years: number): number {
  const est = estimateForTeam(w, buyer, p);
  return M.buyoutValueMult * valueFrom(w, est.ca, est.pa, p.age, years - 1);
}

export function playerSideAnswer(w: World, neg: Negotiation, terms: NegTerms, round: number): SideAnswer & { utility: NegUtility } {
  const p = w.players[neg.playerId]!;
  const u = negotiationUtility(w, p, neg.kind, neg.buyerTeamId, terms);
  const pers = contractPersonality(w, p);
  if (neg.kind === "loan") {
    return u.total >= 0
      ? { verdict: "accept", utility: u, reason: T("선수가 임대에 동의했습니다.", "The player agreed to the loan."), patienceCost: 0 }
      : { verdict: "walkout", utility: u, reason: T("선수가 그곳에서 더 많이 뛸 수 있다고 보지 않습니다.", "The player does not see more playing time there."), patienceCost: 1 };
  }
  if (neg.kind === "renewal" && (u.morale ?? 0) + (u.playTime ?? 0) + u.ambition + u.loyalty + u.promise < -DEPTH_MODEL.refuseBelow) {
    return { verdict: "walkout", utility: u, reason: T("선수가 재계약을 원하지 않습니다 (사기·출전 시간·야망).", "The player does not want to stay (morale, playing time, ambition)."), patienceCost: 1 };
  }
  if (u.total >= u.need) return { verdict: "accept", utility: u, reason: T("선수가 조건에 동의했습니다.", "The player agreed to the terms."), patienceCost: 0 };
  // The agent's package.
  const c: NegTerms = { ...terms };
  const pref = Math.round(preferredYears(p.age));
  if (Math.abs(c.years - pref) >= 1) c.years = pref;
  if (!c.role && pers.ambition >= N.wantStarterAmbition) {
    const plausible = neg.kind === "renewal" ? (w.teams[neg.buyerTeamId]?.roster.indexOf(p.playerId) ?? 9) < 6 : rankIfJoined(w, neg.buyerTeamId, p) < 6;
    const now = neg.kind === "renewal" ? roleOfContract(w.club?.contracts[p.playerId]?.squadRole) : expectedRole(w, neg.buyerTeamId, p);
    if (plausible && now < 1) c.role = "starter";
  }
  if (c.releaseClause === undefined && pers.ambition >= N.clauseAmbition) c.releaseClause = roundTo(N.clauseAsk * defaultClause(w, p, neg.buyerTeamId, c.years), M.feeStep);
  const anchor = N.anchorGreed * pers.greed * Math.max(0, 1 - round / N.concedeRounds);
  const target = u.need + anchor;
  const greedy = pers.greed >= N.bonusGreed && !c.signingBonus;
  for (let i = 0; i < 8; i++) {
    if (greedy) c.signingBonus = roundTo(N.signingShare * c.wage, M.wageStep);
    const uc = negotiationUtility(w, p, neg.kind, neg.buyerTeamId, c);
    if (uc.total >= target - 1e-9) break;
    const eff = effectiveWage(w, neg.buyerTeamId, toOfferTerms(c));
    const effNeeded = eff * Math.exp((target - uc.total) / M.wWage);
    c.wage = Math.ceil((c.wage + (effNeeded - eff) / (greedy ? 1 + DEPTH_MODEL.bonusValue * N.signingShare / Math.max(1, c.years) : 1)) / M.wageStep) * M.wageStep;
  }
  if (c.wage > N.insultRaise * Math.max(1, terms.wage)) {
    return { verdict: "reject", utility: u, reason: T(`에이전트가 제안을 모욕으로 받아들였습니다. 연봉 ${money(c.wage)} 수준을 기대합니다.`, `The agent finds the offer insulting; he expects around ${money(c.wage)} a year.`), patienceCost: N.patienceInsult };
  }
  const asks: string[] = [];
  if (c.role && c.role !== terms.role) asks.push("role");
  if (c.releaseClause !== terms.releaseClause) asks.push("clause");
  if (c.signingBonus !== terms.signingBonus) asks.push("bonus");
  if (c.years !== terms.years) asks.push("years");
  const extraKo = asks.length ? ` (${asks.map((a) => ({ role: "주전 보장", clause: "바이아웃 조항", bonus: "계약금", years: `${c.years}년 계약` })[a]).join(", ")})` : "";
  const extraEn = asks.length ? ` (${asks.map((a) => ({ role: "a starter promise", clause: "a release clause", bonus: "a signing-on fee", years: `${c.years} years` })[a]).join(", ")})` : "";
  return { verdict: "counter", counter: c, utility: u, reason: T(`에이전트 요구: 연봉 ${money(c.wage)}${extraKo}`, `The agent asks for ${money(c.wage)} a year${extraEn}.`), patienceCost: N.patiencePlayerRound };
}

// --- running a negotiation ------------------------------------------------------------------------

export interface NegotiationRequest {
  readonly playerId: string;
  readonly buyerTeamId: string;
  readonly kind: OfferKind;
  readonly terms: NegTerms;
}

export type NegotiationError = OfferError | "notOpen" | "noCounter";

export function openNegotiations(w: World): Negotiation[] {
  return (w.club?.depth?.negotiations ?? []).filter((n) => n.status === "open");
}

export function negotiationFor(w: World, playerId: string, buyerTeamId: string): Negotiation | null {
  const all = (w.club?.depth?.negotiations ?? []).filter((n) => n.playerId === playerId && n.buyerTeamId === buyerTeamId);
  return all.at(-1) ?? null;
}

const KEEP = 40;

/** Start talks with a first proposal. Mutates `w`. */
export function openNegotiationMut(w: World, req: NegotiationRequest, date: string): Negotiation | NegotiationError {
  const club = w.club!;
  const block = offerBlocker(w, { playerId: req.playerId, toTeamId: req.buyerTeamId, kind: req.kind, terms: toOfferTerms(req.terms) }, date);
  if (block) return block;
  const d = depthOf(club);
  if (d.negotiations.some((n) => n.status === "open" && n.playerId === req.playerId && n.buyerTeamId === req.buyerTeamId)) return "pendingExists";
  const p = w.players[req.playerId]!;
  const pers = contractPersonality(w, p);
  const neg: Negotiation = {
    id: `ng-${d.nextId++}`, kind: req.kind, playerId: req.playerId, buyerTeamId: req.buyerTeamId,
    sellerTeamId: req.kind === "free" ? null : req.kind === "renewal" ? req.buyerTeamId : p.teamId,
    stage: req.kind === "transfer" || req.kind === "loan" ? "club" : "player",
    status: "open", rounds: [],
    patience: { club: 1, player: Math.round(clamp(0.8 + 0.4 * (1 - pers.greed) + (req.kind === "renewal" ? 0.3 * pers.loyalty : 0), 0.4, 1.5) * 1000) / 1000 },
    created: date, updated: date,
  };
  d.negotiations.push(neg);
  const closed = d.negotiations.filter((n) => n.status !== "open");
  if (closed.length > KEEP) d.negotiations = d.negotiations.filter((n) => n.status === "open" || closed.slice(-KEEP).includes(n));
  proposeMut(w, neg.id, req.terms, date);
  return neg;
}

function stageRounds(neg: Negotiation, stage: "club" | "player"): number {
  return neg.rounds.filter((r) => r.by === "buyer" && r.stage === stage).length;
}

/** The buyer's (manager's) next proposal. Mutates `w`; returns the negotiation or why it could not be made. */
export function proposeMut(w: World, negId: string, proposal: NegTerms, date: string): Negotiation | NegotiationError {
  const club = w.club!;
  const neg = depthOf(club).negotiations.find((n) => n.id === negId);
  if (!neg || neg.status !== "open") return "notOpen";
  const p = w.players[neg.playerId];
  if (!p) { neg.status = "collapsed"; return "unknown"; }
  if ((neg.kind === "transfer" || neg.kind === "loan") && !windowStatus(date).open) { neg.status = "collapsed"; neg.reason = T("이적 시장이 닫혔습니다.", "The window closed."); return "windowClosed"; }
  if (neg.kind === "transfer" && neg.sellerTeamId && p.teamId !== neg.sellerTeamId) { neg.status = "collapsed"; neg.reason = T("선수가 이미 다른 팀으로 갔습니다.", "The player has moved elsewhere."); return "unknown"; }
  const terms: NegTerms = { ...proposal };
  if (neg.stage === "player" && neg.agreedFee !== undefined) { terms.fee = neg.agreedFee; if (neg.agreedSellOn !== undefined) terms.sellOn = neg.agreedSellOn; }
  if (neg.kind === "renewal" || neg.kind === "free" || neg.kind === "loan") terms.fee = 0;
  if (terms.fee > club.finances[neg.buyerTeamId]!.transferBudget && neg.stage === "club") return "overBudget";
  const prevCounter = neg.counter;
  neg.updated = date;
  delete neg.counter;
  if (neg.stage === "club") {
    const r = stageRounds(neg, "club");
    neg.rounds.push(round("buyer", "club", date, terms));
    const a = sellerAnswer(w, neg, terms, r, date);
    neg.patience.club = Math.round((neg.patience.club - a.patienceCost) * 1000) / 1000;
    neg.reason = a.reason;
    neg.rounds.push(round("seller", "club", date, a.counter ?? terms, a.verdict, a.reason));
    if (a.verdict === "accept") {
      neg.stage = "player";
      neg.agreedFee = terms.fee;
      if (terms.sellOn !== undefined) neg.agreedSellOn = terms.sellOn;
      return playerRound(w, neg, terms, date, undefined);
    }
    if (a.verdict === "walkout" || neg.patience.club <= 0) { collapse(neg, a.verdict === "walkout" ? a.reason : T("구단이 협상을 중단했습니다.", "The club has broken off talks.")); return neg; }
    if (a.verdict === "counter") neg.counter = a.counter;
    return neg;
  }
  return playerRound(w, neg, terms, date, prevCounter);
}

function playerRound(w: World, neg: Negotiation, terms: NegTerms, date: string, prevCounter: NegTerms | undefined): Negotiation {
  const r = stageRounds(neg, "player");
  const p = w.players[neg.playerId]!;
  const lastBuyer = [...neg.rounds].reverse().find((x) => x.by === "buyer" && x.stage === "player");
  neg.rounds.push(round("buyer", "player", date, terms));
  const a = playerSideAnswer(w, neg, terms, r);
  let cost = a.patienceCost;
  // Barely moving after a counter costs double.
  if (a.verdict === "counter" && prevCounter && lastBuyer) {
    const gap = prevCounter.wage - lastBuyer.terms.wage;
    if (gap > 0 && terms.wage - lastBuyer.terms.wage < 0.25 * gap) cost *= 2;
  }
  neg.patience.player = Math.round((neg.patience.player - cost) * 1000) / 1000;
  neg.reason = a.reason;
  neg.rounds.push(round("player", "player", date, a.counter ?? terms, a.verdict, a.reason));
  if (a.verdict === "accept") { finalize(w, neg, terms, date); return neg; }
  if (a.verdict === "walkout" || neg.patience.player <= 0) {
    collapse(neg, a.verdict === "walkout" ? a.reason : T(`${label(p, neg.playerId)}의 에이전트가 협상을 끝냈습니다.`, `${label(p, neg.playerId)}'s agent has ended the talks.`));
    return neg;
  }
  if (a.verdict === "counter") neg.counter = a.counter;
  return neg;
}

function round(by: NegRound["by"], stage: NegRound["stage"], date: string, terms: NegTerms, verdict?: NegVerdict, note?: Text): NegRound {
  return { by, stage, date, terms: { ...terms }, ...(verdict ? { verdict } : {}), ...(note ? { note } : {}) };
}

function collapse(neg: Negotiation, why: Text): void {
  neg.status = "collapsed";
  neg.reason = why;
  delete neg.counter;
}

/** Accept the other side's standing counter as it is. */
export function acceptCounterMut(w: World, negId: string, date: string): Negotiation | NegotiationError {
  const neg = w.club?.depth?.negotiations.find((n) => n.id === negId);
  if (!neg || neg.status !== "open") return "notOpen";
  if (!neg.counter) return "noCounter";
  return proposeMut(w, negId, neg.counter, date);
}

export function walkAwayMut(w: World, negId: string, date: string): Negotiation | NegotiationError {
  const neg = w.club?.depth?.negotiations.find((n) => n.id === negId);
  if (!neg || neg.status !== "open") return "notOpen";
  neg.status = "withdrawn";
  neg.updated = date;
  delete neg.counter;
  neg.reason = T("협상에서 물러났습니다.", "You walked away.");
  return neg;
}

const PROMISED_SQUAD_ROLE: Record<PromiseRole, SquadRole> = { star: "starter", starter: "starter", rotation: "rotation", prospect: "rotation" };

/** Both sides agreed: sign through the club layer (fees, contract, squad move), then the promise. */
function finalize(w: World, neg: Negotiation, terms: NegTerms, date: string): void {
  const club = w.club!;
  const o: TransferOffer = newOffer(club, { playerId: neg.playerId, toTeamId: neg.buyerTeamId, kind: neg.kind, terms: toOfferTerms(terms) }, neg.kind === "free" || neg.kind === "renewal" ? (neg.kind === "renewal" ? neg.buyerTeamId : null) : neg.sellerTeamId, date);
  club.offers.push(o);
  completeOfferMut(w, o, date);
  trimOffers(club);
  neg.status = "completed";
  neg.offerId = o.id;
  delete neg.counter;
  const c = club.contracts[neg.playerId];
  if (c && terms.role && neg.kind !== "loan") {
    c.promise = { role: terms.role, made: date, season: w.season, status: "open" };
    c.squadRole = PROMISED_SQUAD_ROLE[terms.role];
  }
  if (neg.kind === "renewal") {
    const p = w.players[neg.playerId];
    pushMessage(club, date, { kind: "contract", route: "transfers", playerId: neg.playerId, title: T(`${label(p, neg.playerId)} 재계약`, `${label(p, neg.playerId)} renewed`), body: T(`연봉 ${money(terms.wage)}, ${terms.years}시즌 계약에 합의했습니다.`, `Agreed ${money(terms.wage)} a year for ${terms.years} season(s).`) });
  }
}

/** The manager's suggested opening terms (a touch under what the scouts think the market pays). */
export function openingTerms(w: World, playerId: string, buyerTeamId: string, kind: OfferKind, base: OfferTerms): NegTerms {
  if (kind === "transfer") return { ...base, fee: roundTo(base.fee * 0.85, M.feeStep), wage: roundTo(base.wage * 0.9, M.wageStep) };
  if (kind === "free" || kind === "renewal") return { ...base, wage: roundTo(base.wage * 0.9, M.wageStep) };
  return { ...base };
}

// --- AI bids for the manager's players: the manager names a price -------------------------------

export type IncomingCounterResult = "accepted" | "raised" | "withdrawn" | "invalid";

/** The most an AI buyer will pay for a player in these talks. */
export function aiCeiling(w: World, o: TransferOffer, date: string): number {
  const p = w.players[o.playerId]!;
  const listed = w.club?.depth?.listed.includes(o.playerId) ? 0.9 : 1;
  const stretch = 1 + M.aiBidMarkup + N.aiStretch + (isDeadlineDay(date) ? N.aiDeadlineStretch : 0);
  return Math.max(o.terms.fee, roundTo(playerValue(w, p, o.toTeamId) * stretch * listed, M.feeStep));
}

/**
 * The manager answers an AI bid with the fee he wants. At or under the buyer's ceiling it is agreed
 * (the player then decides); otherwise the buyer meets him halfway up to its ceiling, at most
 * aiMaxRounds times, then walks away. Mutates `w`.
 */
export function counterIncomingMut(w: World, offerId: string, ask: number, date: string): IncomingCounterResult {
  const club = w.club!;
  const o = club.offers.find((x) => x.id === offerId);
  if (!o || o.status !== "pending" || o.fromTeamId !== club.userTeamId) return "invalid";
  const p = w.players[o.playerId];
  const buyer = w.teams[o.toTeamId]?.name ?? o.toTeamId;
  const ceiling = aiCeiling(w, o, date);
  o.rounds = (o.rounds ?? 0) + 1;
  o.asked = ask;
  o.updated = date;
  if (ask <= ceiling) {
    o.terms = { ...o.terms, fee: Math.max(o.terms.fee, roundTo(ask, M.feeStep)) };
    answerIncomingMut(w, offerId, true, date);
    return "accepted";
  }
  const next = roundTo(Math.min(ceiling, o.terms.fee + 0.5 * (ask - o.terms.fee)), M.feeStep);
  if (o.rounds >= N.aiMaxRounds || next <= o.terms.fee) {
    o.status = "withdrawn"; o.stage = "done";
    o.reason = T(`${buyer}이(가) 협상에서 물러났습니다.`, `${buyer} walked away.`);
    pushMessage(club, date, { kind: "transfer", route: "transfers", playerId: o.playerId, title: T(`${buyer}, ${label(p, o.playerId)} 영입 포기`, `${buyer} pull out of the ${label(p, o.playerId)} deal`), body: T(`요구액 ${money(ask)}이 너무 높다며 협상을 끝냈습니다.`, `They found ${money(ask)} too much and ended talks.`) });
    return "withdrawn";
  }
  o.terms = { ...o.terms, fee: next };
  o.expires = addDays(date, M.offerExpiryDays);
  o.reason = T(`${buyer}이(가) 제시액을 ${money(next)}로 올렸습니다.`, `${buyer} raised the bid to ${money(next)}.`);
  pushMessage(club, date, { kind: "transfer", route: "transfers", playerId: o.playerId, title: T(`${buyer}, ${label(p, o.playerId)} 제안 상향`, `${buyer} improve their bid for ${label(p, o.playerId)}`), body: T(`새 제시액 ${money(next)}. 이적 화면에서 답하세요.`, `New bid: ${money(next)}. Answer in Transfers.`) });
  return "raised";
}

