// The weekly cycle between matches and the off-season chapter (FM's rhythm, docs/research/FM_GRADE_PLAN.md §3 LOOP-2/3).
//
// Continue used to jump from match day to match day. This module adds the touch points FM puts in
// between, each of them an inbox item tagged with a STOP KIND, and lets the manager say per kind
// what the staff should do with it (FM's "staff responsibilities"):
//
//   stop      Continue stops on the day it arrives (the manager reads it, then Continues again)
//   notify    it lands in the inbox unread, Continue runs on
//   delegate  the assistant handles it: read on arrival, and where there is a decision the staff
//             takes it (press: the measured answer; bids for our players: rejected; expiring
//             contracts: starters renewed; tired squad: a rest week; short squad: free agents)
//
// Touch points (posted on ARRIVAL at a day, after the date moved; career.ts endDay → loopOnArrive):
//   opponent    analyst's report on the next opponent, 2 days before our match (once per fixture)
//   training    Tuesday (after Monday's training tick, with the scouts' weekly reports): the head
//               coach's week (focus, fatigue, sharpness, who needs rest)
//   scouting    the scouts' weekly reports (knowledge-hook) — tagged, not posted here
//   contracts   30 days before the season ends: one renewal decision per expiring player
//   transfers   window open / closed, deadline D-3 and deadline day; the off-season weekly market digest (Tuesdays)
//   board       board messages (budgets, warnings) — tagged in club/messages.ts
//   media       press conferences (media-hook) — they carry options, so "stop" is their nature
//   offseason   the off-season chapter: overview, preseason scrims, roster lock
//
// The off-season chapter (between the season's last day and our first match of the next season):
//   day 1         overview: what the window, the bootcamp and the roster lock dates are
//   Tuesdays      the director's market digest (window days left, budget, open offers, squad size)
//   kickoff −24/−17/−10   preseason scrims: quick-estimate Bo3s against league teams (sharpness only;
//                 they are not fixtures, nothing is recorded in standings or stats)
//   kickoff −7    roster lock: a squad under five stops Continue (career.ts "roster" stop); the manager
//                 signs players, or asks the director to (`fillRosterMut`) — pressing Continue again on
//                 the stop is that request, so a career can never be stuck on it
//
// All randomness is seeded (career seed + date + label); nothing here plays a real fixture, so match
// results are untouched. Settings and bookkeeping live in `state.ext.loop` (plain JSON, saved).
import { addDays, daysBetween, weekday, type IsoDate } from "./calendar.ts";
import { postInbox, type InboxDraft, type InboxItem } from "./inbox.ts";
import { SCHEDULE_MODEL, teamStrength } from "./schedule.ts";
import { applyMatchLoad, fatigueOf, readiness, sharpnessOf } from "./readiness.ts";
import { quickSeries } from "./quick-sim.ts";
import type { CareerState, Fixture, SeriesRequest } from "./types.ts";
import { lineupFor } from "./career.ts";
import { deriveSeed } from "../rng.ts";
import { CLUB_MODEL } from "../club/constants.ts";
import { windowStatus } from "../club/calendar.ts";
import { defaultPlan } from "../club/training.ts";
import { money } from "../club/messages.ts";
import { submitOfferMut, suggestedTerms } from "../club/transfers.ts";
import { estimateForTeam } from "../knowledge.ts";
import { toScale200 } from "../scouting.ts";
import { startingFive, teamStaffInputs } from "../world.ts";

export type StopKind = "opponent" | "training" | "scouting" | "contracts" | "transfers" | "board" | "media" | "offseason";
export type StopPolicy = "stop" | "notify" | "delegate";
export const STOP_KINDS: readonly StopKind[] = ["opponent", "training", "scouting", "contracts", "transfers", "board", "media", "offseason"];
export const STOP_POLICIES: readonly StopPolicy[] = ["stop", "notify", "delegate"];

/**
 * Defaults: about two stops between two weekend matches (Tuesday's training + scouting reports,
 * the opponent report two days out), plus the decisions FM always asks for.
 */
export const DEFAULT_STOP_POLICIES: Readonly<Record<StopKind, StopPolicy>> = {
  opponent: "stop", training: "stop", scouting: "stop", contracts: "stop",
  transfers: "stop", board: "stop", media: "stop", offseason: "stop",
};

export const LOOP_MODEL = {
  /** The analyst's opponent report arrives this many days before our match (or the first day inside it). */
  opponentReportDays: 2,
  /** Renewal round: this many days before the season's last day. */
  renewalDays: 30,
  /** Transfer deadline warning: days before the window closes. */
  deadlineWarnDays: 3,
  /** Preseason scrims: days before our first match of the season. */
  scrimDaysBefore: [24, 17, 10] as readonly number[],
  /** Roster lock: days before our first match of the season. */
  rosterLockDays: 7,
  /** Training delegated: the head coach rests the squad when the starters' mean fatigue reaches this. */
  restFatigue: CLUB_MODEL.fatigueFree + 0.15,
} as const;

export interface LoopState {
  policies: Record<StopKind, StopPolicy>;
  /** Fixture ids the opponent report was sent for. */
  reported: string[];
  /** Season whose off-season overview / renewal round / roster lock was posted. */
  chapter?: number;
  renewals?: number;
  locked?: number;
  /** Season for which the director already tried to fill a short squad (Continue then goes on). */
  lockWaived?: number;
  /** Inbox length already triaged (delegation applied); items after it are new. */
  mark?: number;
  /** Season whose roster-lock stop was shown: the next Continue lets the director fill the squad. */
  rosterAsked?: number;
}

/** The loop's saved state (created with the defaults on first use; missing kinds get the default). */
export function loopOf(state: CareerState): LoopState {
  const cur = state.ext.loop as LoopState | undefined;
  if (!cur) {
    const fresh: LoopState = { policies: { ...DEFAULT_STOP_POLICIES }, reported: [] };
    state.ext.loop = fresh;
    return fresh;
  }
  for (const k of STOP_KINDS) if (!cur.policies[k]) cur.policies[k] = DEFAULT_STOP_POLICIES[k];
  cur.reported ??= [];
  return cur;
}

export function stopPolicy(state: CareerState, kind: StopKind): StopPolicy {
  return loopOf(state).policies[kind];
}

export function setStopPolicy(state: CareerState, kind: StopKind, policy: StopPolicy): void {
  if (!STOP_KINDS.includes(kind) || !STOP_POLICIES.includes(policy)) throw new Error(`bad stop setting ${kind}=${policy}`);
  loopOf(state).policies[kind] = policy;
}

/** Which stop kind an inbox item belongs to (null: plain news, never stops Continue by itself). */
export function stopKindOf(item: InboxItem): StopKind | null {
  if (item.pause) return item.pause;
  if (item.key.startsWith("scouting.")) return "scouting";
  if (item.key.startsWith("media.press.")) return "media";
  if (item.key === "staff.formReport") return "training";
  if (item.source === "club" && item.category === "board") return "board";
  return null;
}

// --- dates of the off-season chapter -------------------------------------------------------------------

const isUser = (state: CareerState, f: Fixture): boolean => f.home === state.userTeamId || f.away === state.userTeamId;

/** Our fixtures this season (own league + international events) — cheap enough to run every day. */
function userFixtures(state: CareerState): Fixture[] {
  const out: Fixture[] = [];
  for (const f of state.season.fixtures) if (isUser(state, f)) out.push(f);
  for (const e of state.circuit.events) for (const f of e.fixtures) if (isUser(state, f)) out.push(f);
  return out;
}

/** Our next unplayed fixture with both teams known, on or after `from`. */
export function nextOwnFixture(state: CareerState, from: IsoDate = state.date): Fixture | null {
  let best: Fixture | null = null;
  for (const f of userFixtures(state)) {
    if (f.result || f.date < from || !f.home || !f.away) continue;
    if (!best || f.date < best.date || (f.date === best.date && f.id < best.id)) best = f;
  }
  return best;
}

export interface OffseasonPlan {
  readonly season: number;
  /** Our first match of the season. */
  readonly kickoff: IsoDate;
  readonly scrims: readonly IsoDate[];
  readonly rosterLock: IsoDate;
  /** The transfer window that is open now (or opens next): its last day. */
  readonly windowCloses: IsoDate;
  readonly windowOpen: boolean;
}

/**
 * The off-season chapter's calendar, or null once our season has started (our first match is
 * played or today is past it). A brand-new career sits in its first preseason too (most dates are
 * already behind it).
 */
export function offseasonPlan(state: CareerState): OffseasonPlan | null {
  const mine = userFixtures(state);
  if (mine.some((f) => f.result)) return null;
  const kickoff = mine.map((f) => f.date).sort()[0];
  if (!kickoff || state.date > kickoff) return null;
  const win = windowStatus(state.date);
  return {
    season: state.season.season, kickoff,
    scrims: LOOP_MODEL.scrimDaysBefore.map((d) => addDays(kickoff, -d)),
    rosterLock: addDays(kickoff, -LOOP_MODEL.rosterLockDays),
    windowCloses: win.to, windowOpen: win.open,
  };
}

/** Squad short of the five a team needs to be entered (VCT roster lock). */
export function squadShort(state: CareerState): boolean {
  return (state.world.teams[state.userTeamId]?.roster.length ?? 0) < SCHEDULE_MODEL.minRoster;
}

/** Continue is blocked: roster lock passed, squad under five, and the director has not tried yet. */
export function rosterBlocked(state: CareerState): boolean {
  const plan = offseasonPlan(state);
  if (!plan || state.date < plan.rosterLock || !squadShort(state)) return false;
  return loopOf(state).lockWaived !== state.season.season;
}

/**
 * The director fills a short squad with the best free agents of the region who will sign
 * (suggested terms). Returns the handles signed. After one attempt the lock no longer blocks
 * Continue (the matches then borrow academy players, lineupFor).
 */
export function fillRosterMut(state: CareerState): string[] {
  const w = state.world;
  const team = w.teams[state.userTeamId];
  const signed: string[] = [];
  if (!team || !w.club) return signed;
  const est = (id: string) => { const p = w.players[id]!; return estimateForTeam(w, state.userTeamId, p).ca ?? 0; };
  const free = Object.values(w.players)
    .filter((p) => p.status === "free" && p.region === state.region && p.hasRatings)
    .map((p) => p.playerId)
    .sort((a, b) => est(b) - est(a) || a.localeCompare(b));
  for (const id of free) {
    if (team.roster.length >= SCHEDULE_MODEL.minRoster) break;
    const r = submitOfferMut(w, { playerId: id, toTeamId: state.userTeamId, kind: "free", terms: suggestedTerms(w, id, state.userTeamId, "free") }, state.date);
    if (typeof r !== "string" && r.status === "completed") signed.push(w.players[id]?.handle ?? id);
  }
  loopOf(state).lockWaived = state.season.season;
  return signed;
}

// --- posting ---------------------------------------------------------------------------------------------

const T = (ko: string, en: string) => ({ ko, en });
type Bi = { ko: string; en: string };

function post(state: CareerState, kind: StopKind, d: { key: string; from: string; category: InboxDraft["category"]; title: Bi; body: Bi; ref?: InboxDraft["ref"]; options?: InboxDraft["options"]; params?: InboxDraft["params"] }): InboxItem {
  return postInbox(state, {
    category: d.category, key: d.key, from: d.from, pause: kind,
    ...(d.params ? { params: d.params } : {}),
    text: { en: { title: d.title.en, body: d.body.en }, ko: { title: d.title.ko, body: d.body.ko } },
    ...(d.ref ? { ref: d.ref } : {}),
    ...(d.options ? { options: d.options } : {}),
  }, "loop");
}

const name = (state: CareerState, id: string | null | undefined): string => (id ? state.world.teams[id]?.name ?? id : "?");
const handle = (state: CareerState, id: string): string => state.world.players[id]?.handle ?? id;
const pct = (v: number) => Math.round(v * 100);

function opponentReport(state: CareerState, f: Fixture): void {
  const opp = f.home === state.userTeamId ? f.away! : f.home!;
  const played = userFixturesOf(state, opp).filter((x) => x.result).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 5);
  const form = played.map((x) => (x.result!.winner === opp ? "W" : "L")).join("") || "—";
  const ranked = [...state.season.teams].sort((a, b) => teamStrength(state.world, b) - teamStrength(state.world, a) || a.localeCompare(b));
  const rank = ranked.indexOf(opp) + 1;
  const star = startingFive(state.world, opp).map((p) => ({ p, ca: estimateForTeam(state.world, state.userTeamId, p).ca ?? 0 })).sort((a, b) => b.ca - a.ca)[0];
  const ours = startingFive(state.world, state.userTeamId);
  const ready = ours.length ? ours.reduce((s, p) => s + readiness(state, p.playerId), 0) / ours.length : 1;
  const gap = teamStrength(state.world, state.userTeamId) - teamStrength(state.world, opp);
  const verdict = gap >= 0.03 ? T("우리가 우세합니다.", "We are favourites.") : gap <= -0.03 ? T("상대가 우세합니다. 준비가 필요합니다.", "They are favourites; prepare well.") : T("팽팽한 경기가 예상됩니다.", "Expect a close series.");
  const starTxt = star ? `${star.p.handle ?? star.p.playerId} (CA ${toScale200(star.ca) ?? "?"})` : "—";
  const rankTxt = rank > 0 ? `${rank}/${ranked.length}` : "—";
  post(state, "opponent", {
    key: "loop.opponent", from: "analyst", category: "fixture",
    title: T(`상대 분석: ${name(state, opp)} (${f.date})`, `Opponent report: ${name(state, opp)} (${f.date})`),
    body: T(
      `최근 전적 ${form} · 전력 순위 ${rankTxt} · 핵심 선수 ${starTxt}. ${verdict.ko} 우리 주전 평균 컨디션 ${pct(ready)}%.`,
      `Recent form ${form} · strength rank ${rankTxt} · key player ${starTxt}. ${verdict.en} Our starters' mean readiness ${pct(ready)}%.`,
    ),
    ref: { fixtureId: f.id, teamId: opp },
  });
}

function userFixturesOf(state: CareerState, teamId: string): Fixture[] {
  const out: Fixture[] = [];
  const of = (f: Fixture) => { if (f.home === teamId || f.away === teamId) out.push(f); };
  for (const f of state.season.fixtures) of(f);
  for (const e of state.circuit.events) for (const f of e.fixtures) of(f);
  return out;
}

function trainingReport(state: CareerState): void {
  const w = state.world;
  if (!w.club) return;
  // No plan yet = the default (balanced); the delegated coaches write one when they change it.
  const plan = w.club.training.plans[state.userTeamId] ?? defaultPlan();
  const five = startingFive(w, state.userTeamId);
  if (!five.length) return;
  const fat = five.map((p) => ({ id: p.playerId, f: fatigueOf(w, p.playerId), s: sharpnessOf(state, p.playerId) }));
  const mean = fat.reduce((s, x) => s + x.f, 0) / fat.length;
  const tired = [...fat].sort((a, b) => b.f - a.f || a.id.localeCompare(b.id))[0]!;
  const rusty = [...fat].sort((a, b) => a.s - b.s || a.id.localeCompare(b.id))[0]!;
  let action: Bi | null = null;
  if (stopPolicy(state, "training") === "delegate") {
    // The head coach runs the week: a rest week when the starters are worn out, back to balanced after.
    if (mean >= LOOP_MODEL.restFatigue && plan.teamFocus !== "rest") { w.club.training.plans[state.userTeamId] = plan; plan.teamFocus = "rest"; action = T("코치진이 이번 주를 휴식 주간으로 정했습니다.", "The coaches made this a rest week."); }
    else if (mean < CLUB_MODEL.fatigueFree && plan.teamFocus === "rest") { plan.teamFocus = "balanced"; action = T("코치진이 균형 훈련으로 되돌렸습니다.", "The coaches went back to balanced training."); }
  }
  const advice = mean >= LOOP_MODEL.restFatigue ? T("휴식 주간을 권합니다.", "A rest week is advised.") : T("훈련 강도는 적절합니다.", "The training load is fine.");
  post(state, "training", {
    key: "loop.training", from: "headCoach", category: "training",
    title: T(`주간 훈련 보고 (${state.date})`, `Training week (${state.date})`),
    body: T(
      `팀 훈련: ${plan.teamFocus}${plan.map ? ` (${plan.map})` : ""}. 주전 평균 피로 ${pct(mean)}% — 가장 지친 선수 ${handle(state, tired.id)} ${pct(tired.f)}%, 경기 감각이 가장 떨어진 선수 ${handle(state, rusty.id)} ${pct(rusty.s)}%. ${advice.ko}${action ? ` ${action.ko}` : ""}`,
      `Team focus: ${plan.teamFocus}${plan.map ? ` (${plan.map})` : ""}. Starters' mean fatigue ${pct(mean)}% — most tired ${handle(state, tired.id)} ${pct(tired.f)}%, least sharp ${handle(state, rusty.id)} ${pct(rusty.s)}%. ${advice.en}${action ? ` ${action.en}` : ""}`,
    ),
    ref: { route: "training" },
  });
}

/** One decision per expiring contract (let go first: the no-op answer). Delegated: the director renews the starters. */
function renewalRound(state: CareerState): void {
  const w = state.world;
  const club = w.club;
  if (!club) return;
  const ending = Object.values(club.contracts)
    .filter((c) => c.kind === "player" && c.teamId === state.userTeamId && c.endSeason <= w.season && w.players[c.personId])
    .map((c) => c.personId).sort();
  if (!ending.length) return;
  if (stopPolicy(state, "contracts") === "delegate") {
    const starters = new Set(startingFive(w, state.userTeamId).map((p) => p.playerId));
    const kept: string[] = []; const gone: string[] = [];
    for (const id of ending) {
      if (!starters.has(id)) { gone.push(handle(state, id)); continue; }
      const r = submitOfferMut(w, { playerId: id, toTeamId: state.userTeamId, kind: "renewal", terms: suggestedTerms(w, id, state.userTeamId, "renewal") }, state.date);
      (typeof r !== "string" && r.status === "completed" ? kept : gone).push(handle(state, id));
    }
    post(state, "contracts", {
      key: "loop.renewals", from: "director", category: "transfer",
      title: T("단장: 재계약 정리", "Director: renewals handled"),
      body: T(`재계약: ${kept.join(", ") || "없음"}. 계약 만료로 떠날 선수: ${gone.join(", ") || "없음"}.`, `Renewed: ${kept.join(", ") || "none"}. Leaving when their contracts end: ${gone.join(", ") || "none"}.`),
      ref: { route: "transfers" },
    });
    return;
  }
  for (const id of ending) {
    const p = w.players[id]!;
    const terms = suggestedTerms(w, id, state.userTeamId, "renewal");
    const salary = club.contracts[id]?.salary ?? 0;
    post(state, "contracts", {
      key: "loop.renewal", from: "director", category: "transfer",
      title: T(`재계약 결정: ${handle(state, id)}`, `Renewal decision: ${handle(state, id)}`),
      body: T(
        `${handle(state, id)}(${p.age}세)의 계약이 ${state.season.end}에 끝납니다. 현재 연봉 ${money(salary)}, 제안 조건 ${money(terms.wage)} × ${terms.years}시즌. 재계약을 제안하거나 계약 만료로 내보내세요(이적 화면에서 조건을 바꿔 직접 제안할 수도 있습니다).`,
        `${handle(state, id)} (${p.age}) is out of contract on ${state.season.end}. Current wage ${money(salary)}; suggested terms ${money(terms.wage)} × ${terms.years} season(s). Offer a renewal or let the contract run out (or negotiate your own terms in Transfers).`,
      ),
      ref: { playerId: id, route: "transfers" },
      options: [{ id: "letGo", label: { en: "Let the contract run out", ko: "계약 만료로 내보내기" } }, { id: "renew", label: { en: "Offer the suggested renewal", ko: "제안 조건으로 재계약 제안" } }],
    });
  }
}

/** The manager answered a renewal decision. */
export function answerRenewal(state: CareerState, item: InboxItem, answer: string): void {
  const id = item.ref?.playerId;
  const w = state.world;
  if (answer !== "renew" || !id || !w.club) return;
  const r = submitOfferMut(w, { playerId: id, toTeamId: state.userTeamId, kind: "renewal", terms: suggestedTerms(w, id, state.userTeamId, "renewal") }, state.date);
  const status = typeof r === "string" ? r : r.status;
  const ok = status === "completed";
  postInbox(state, {
    category: "transfer", key: "loop.renewalResult", from: "director",
    text: ok
      ? { en: { title: `${handle(state, id)} renewed` }, ko: { title: `${handle(state, id)} 재계약 완료` } }
      : { en: { title: `${handle(state, id)} did not renew`, body: `Outcome: ${status}. Negotiate in Transfers before the season ends, or let the contract run out.` }, ko: { title: `${handle(state, id)} 재계약 불발`, body: `결과: ${status}. 시즌이 끝나기 전에 이적 화면에서 직접 협상하거나 계약 만료로 내보내세요.` } },
    ref: { playerId: id, route: "transfers" },
  }, "loop");
}

function marketDigest(state: CareerState): void {
  const w = state.world;
  const club = w.club;
  if (!club) return;
  const win = windowStatus(state.date);
  const team = w.teams[state.userTeamId]!;
  const budget = club.finances[state.userTeamId]?.transferBudget ?? 0;
  const open = club.offers.filter((o) => (o.toTeamId === state.userTeamId || o.fromTeamId === state.userTeamId) && (o.status === "pending" || o.status === "countered")).length;
  const free = Object.values(w.players).filter((p) => p.status === "free" && p.region === state.region && p.hasRatings).length;
  const winTxt = win.open ? T(`이적 시장 마감까지 ${win.days}일(${win.to})`, `${win.days} day(s) left in the window (closes ${win.to})`) : T(`이적 시장은 ${win.from}에 열립니다`, `The window opens on ${win.from}`);
  post(state, "transfers", {
    key: "loop.market", from: "director", category: "transfer",
    title: T(`이적 시장 주간 보고 (${state.date})`, `Transfer market week (${state.date})`),
    body: T(
      `${winTxt.ko}. 로스터 ${team.roster.length}명(최소 ${SCHEDULE_MODEL.minRoster}), 이적 예산 ${money(budget)}, 진행 중 협상 ${open}건, 지역 자유계약 선수 ${free}명.`,
      `${winTxt.en}. Roster ${team.roster.length} (minimum ${SCHEDULE_MODEL.minRoster}), transfer budget ${money(budget)}, ${open} open negotiation(s), ${free} free agent(s) in the region.`,
    ),
    ref: { route: "transfers" },
  });
}

function scrim(state: CareerState, n: number): void {
  const teams = state.season.teams.filter((t) => t !== state.userTeamId).sort();
  // Today's five (the manager's pick, topped up from the academy when the roster is short).
  const ours = lineupFor(state, state.userTeamId);
  if (!teams.length || ours.length < SCHEDULE_MODEL.minRoster) return;
  const seed = deriveSeed(state.seed, `scrim:${state.season.season}:${n}`);
  const opp = teams[seed % teams.length]!;
  const side = (id: string, lineup: readonly string[]) => ({ teamId: id, name: name(state, id), lineup, analyst: teamStaffInputs(state.world, id).analyst });
  const theirs = startingFive(state.world, opp).map((p) => p.playerId);
  const req: SeriesRequest = { fixtureId: `scrim-${state.season.season}-${n}`, scope: "league", seed, format: "bo3", home: side(state.userTeamId, ours), away: side(opp, theirs) };
  const out = quickSeries(req, state);
  // Practice reps: sharpness (and a little fatigue) for our five; nothing reaches standings or stats lines' maps.
  for (const id of ours) state.stats[id] ??= { maps: 0, mapsWon: 0, roundsWon: 0, roundsLost: 0, kills: 0, deaths: 0, form: 0.5 };
  applyMatchLoad(state, ours, out.maps.length, true);
  const maps = out.maps.map((m) => `${m.map} ${m.score[0]}–${m.score[1]}`).join(", ");
  const won = out.winner === state.userTeamId;
  post(state, "offseason", {
    key: "loop.scrim", from: "headCoach", category: "training",
    title: T(`프리시즌 스크림 ${n}/${LOOP_MODEL.scrimDaysBefore.length}: ${name(state, opp)} 상대로 ${won ? "승" : "패"} ${out.mapsWon[0]}–${out.mapsWon[1]}`, `Preseason scrim ${n}/${LOOP_MODEL.scrimDaysBefore.length}: ${won ? "won" : "lost"} ${out.mapsWon[0]}–${out.mapsWon[1]} vs ${name(state, opp)}`),
    body: T(`${maps}. 스크림은 순위·기록에 반영되지 않고 주전의 경기 감각만 올립니다.`, `${maps}. Scrims do not count anywhere; they keep the starters sharp.`),
    ref: { teamId: opp },
  });
}

/**
 * Arriving on a new day (career.ts endDay, after the date moved): post the day's touch points.
 * Idempotent per day (bookkeeping in state.ext.loop).
 */
export function loopOnArrive(state: CareerState): void {
  const L = loopOf(state);
  const date = state.date;
  if (!state.world.club?.userTeamId) return;
  const plan = offseasonPlan(state);
  const inOff = !!plan && state.history.length > 0;
  // The weekly reports land on Tuesday: Monday's training tick has run and the scouts' Monday
  // reports arrive the same morning, so the week is one stop.
  const weekly = weekday(date) === 2;

  // The off-season chapter opens the day after the season's last day.
  if (inOff && L.chapter !== state.season.season) {
    L.chapter = state.season.season;
    post(state, "offseason", {
      key: "loop.offseason", from: "board", category: "season",
      title: T(`비시즌: ${state.season.season} 시즌 준비`, `Off-season: preparing for ${state.season.season}`),
      body: T(
        `이적 시장 ${plan!.windowOpen ? `${plan!.windowCloses}까지 열림` : "닫힘"} · 프리시즌 스크림 ${plan!.scrims.join(", ")} · 로스터 확정일 ${plan!.rosterLock}(5명 미만이면 진행 불가) · 첫 경기 ${plan!.kickoff}. 재계약과 영입으로 로스터를 다듬으세요.`,
        `Transfer window ${plan!.windowOpen ? `open until ${plan!.windowCloses}` : "closed"} · preseason scrims ${plan!.scrims.join(", ")} · roster lock ${plan!.rosterLock} (fewer than five blocks Continue) · first match ${plan!.kickoff}. Shape the roster with renewals and signings.`,
      ),
      ref: { route: "transfers" },
    });
  }
  if (weekly && inOff) marketDigest(state);
  else if (weekly && !plan) trainingReport(state);

  // Opponent report: our next match within opponentReportDays (not today: match day speaks for itself).
  const next = nextOwnFixture(state, addDays(date, 1));
  if (next && daysBetween(date, next.date) <= LOOP_MODEL.opponentReportDays && !L.reported.includes(next.id)) {
    L.reported.push(next.id);
    if (L.reported.length > 64) L.reported.splice(0, L.reported.length - 64);
    opponentReport(state, next);
  }

  // Renewal round before the season ends.
  if (date === addDays(state.season.end, -LOOP_MODEL.renewalDays) && L.renewals !== state.season.season) {
    L.renewals = state.season.season;
    renewalRound(state);
  }

  // Transfer deadline: D-3 and deadline day.
  const win = windowStatus(date);
  if (win.open && (win.days === LOOP_MODEL.deadlineWarnDays || win.days === 0)) {
    const last = win.days === 0;
    post(state, "transfers", {
      key: last ? "loop.deadlineDay" : "loop.deadline", from: "director", category: "transfer",
      title: last ? T("이적 시장 마감일", "Transfer deadline day") : T(`이적 시장 마감 D-${win.days}`, `Transfer deadline in ${win.days} days`),
      body: last
        ? T(`오늘(${win.to})이 이적 시장 마지막 날입니다. 남은 협상을 마무리하세요.`, `Today (${win.to}) is the last day of the window. Finish your negotiations.`)
        : T(`이적 시장이 ${win.to}에 닫힙니다. 진행 중인 협상과 영입 목표를 확인하세요.`, `The window closes on ${win.to}. Check your open negotiations and targets.`),
      ref: { route: "transfers" },
    });
  }

  // Preseason bootcamp and the roster lock (off-season only; a new career's first preseason is mostly past).
  if (plan) {
    const k = plan.scrims.indexOf(date);
    if (k >= 0) scrim(state, k + 1);
    if (date === plan.rosterLock && L.locked !== state.season.season) {
      L.locked = state.season.season;
      const n = state.world.teams[state.userTeamId]?.roster.length ?? 0;
      if (squadShort(state) && stopPolicy(state, "transfers") === "delegate") fillRosterMut(state);
      const short = squadShort(state);
      post(state, "offseason", {
        key: "loop.rosterLock", from: "league", category: "competition",
        title: short ? T(`로스터 확정일: 선수 부족 (${n}/${SCHEDULE_MODEL.minRoster})`, `Roster lock: squad short (${n}/${SCHEDULE_MODEL.minRoster})`) : T("로스터 확정", "Roster locked"),
        body: short
          ? T(`리그 등록에 선수 ${SCHEDULE_MODEL.minRoster}명이 필요합니다. 자유계약 선수를 영입하거나 홈 화면에서 단장에게 맡기세요. 그때까지 진행할 수 없습니다.`, `The league needs ${SCHEDULE_MODEL.minRoster} registered players. Sign free agents, or let the director fill the squad from Home. Continue waits until then.`)
          : T(`${state.season.season} 시즌 로스터 ${n}명이 등록되었습니다. 첫 경기는 ${plan.kickoff}입니다.`, `${n} players registered for ${state.season.season}. First match on ${plan.kickoff}.`),
        ref: { route: "transfers" },
      });
    }
  }
}

/**
 * Apply the delegation settings to items that just arrived: delegated kinds are read, and the staff
 * answer what they may (press: the measured line; bids for our players: rejected). Returns the
 * items that should stop Continue (policy "stop", no answer needed — answers stop it anyway).
 */
export function triageArrivals(state: CareerState, items: readonly InboxItem[], answer: (item: InboxItem, option: string) => void): InboxItem[] {
  const stops: InboxItem[] = [];
  for (const m of items) {
    const kind = stopKindOf(m);
    const offer = m.ref?.offerId && m.options?.some((o) => o.id === "reject");
    const k: StopKind | null = kind ?? (offer ? "transfers" : null);
    if (!k) continue;
    const policy = stopPolicy(state, k);
    if (policy === "delegate") {
      if (m.options?.length && m.answer === undefined) {
        if (k === "media") answer(m, m.options[1]?.id ?? m.options[0]!.id);
        else if (offer) answer(m, "reject");
        else if (m.key === "loop.renewal") answer(m, "letGo");
        else continue; // anything else with a question still needs the manager
      }
      m.read = true;
      continue;
    }
    if (policy === "stop" && !m.options?.length && !m.read) stops.push(m);
  }
  return stops;
}
