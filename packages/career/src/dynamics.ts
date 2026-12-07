// Squad dynamics (FM's "Dynamics" screen) for the manager's club: hierarchy, cliques, cohesion,
// happiness, contract promises (squad status), unhappy-player requests and selection morale.
// Everything moves the club layer's TRACKED morale (club.morale via adjustMoraleMut) — the same
// store the renewals, the UI and the flagged match roster read. Nothing here touches the engine;
// CLUB_FLAGS.moraleInMatch (default OFF) still decides whether morale reaches a match.
//
//   language       native language from the country's name culture (regions.ts cultureOf)
//   influence      0.45 · leadership(age) + 0.3 · v(CA) + 0.25 · experience,  experience = min(1, careerMaps / 300)
//   hierarchy      the most influential is the team leader (influence ≥ leaderMin), the next two
//                  "influential", the rest of the five "core", everyone else "fringe"
//   cliques        groups of ≥ 2 sharing a native language (a squad with one language is one clique)
//   cohesion       0.4 · chemistry (media) + 0.35 · language share (starter pairs sharing a language)
//                  + 0.25 · settled share (players who did not join this season)
//   contagion      weekly: a clique's most influential player pulls its members by
//                  contagion · (m_leader − 0.5); the team leader pulls the whole squad by leaderPull · (m − 0.5)
//   promises       a contract's squad-status promise is judged monthly once the club has played
//                  promiseMinMaps this season: share < threshold(role) → a warning, then broken
//                  (morale − brokenHit, his clique − cliqueHit, the manager's record); at season end
//                  an open promise is kept (share ≥ threshold) or broken
//   requests       unhappy (morale < unhappyBelow) for requestWeeks weeks in a row → he asks for
//                  playing time (benched) or a transfer; the manager promises / lists / dismisses
//   selection      after a series: dropped from the last five while in form (form ≥ formGood) → − droppedInForm,
//                  dropped otherwise − dropped; every selected player + formMorale · (form − 0.5) · 2
import { contractPersonality } from "./club/personality.ts";
import { adjustMoraleMut, moraleOf, playShare, playTimeGap } from "./club/people.ts";
import { abilityScale, marketWage } from "./club/market.ts";
import { depthOf, type PlayerRequest } from "./club/depth-types.ts";
import type { ClubState, PromiseRole } from "./club/types.ts";
import { leadership } from "./development.ts";
import type { World, WorldPlayer } from "./model.ts";
import { cultureOf } from "./regions.ts";
import { clamp } from "./rng.ts";

export const DYNAMICS_MODEL = {
  leaderMin: 0.45,
  contagion: 0.03,
  leaderPull: 0.015,
  unhappyBelow: 0.32,
  requestWeeks: 4,
  promiseMinMaps: 10,
  promiseThreshold: { star: 0.7, starter: 0.6, rotation: 0.2, prospect: 0.05 } as Record<PromiseRole, number>,
  warnHit: 0.04,
  brokenHit: 0.15,
  keptLift: 0.05,
  cliqueHit: 0.03,
  formGood: 0.55,
  droppedInForm: 0.04,
  dropped: 0.015,
  formMorale: 0.02,
  answer: {
    promiseLift: 0.06,
    listLift: 0.03,
    dismissHit: 0.05,
    refuseHit: 0.08,
    cliqueDismiss: 0.02,
  },
} as const;

const D = DYNAMICS_MODEL;

const LANGUAGE: Record<string, string> = {
  korean: "ko", japanese: "ja", chinese: "zh", thai: "th", filipino: "fil", indonesian: "id", vietnamese: "vi",
  portuguese: "pt", spanish: "es", english: "en", turkish: "tr", slavic: "ru", central: "en", nordic: "en", romance: "fr", arabic: "ar",
};

/** A player's native language (from the country's name culture). */
export function languageOf(country: string | null | undefined): string {
  return LANGUAGE[cultureOf(country)] ?? "en";
}

const members = (w: World, teamId: string): WorldPlayer[] =>
  (w.teams[teamId]?.roster ?? []).map((id) => w.players[id]).filter((p): p is WorldPlayer => !!p);

export function influenceOf(w: World, p: WorldPlayer): number {
  const exp = Math.min(1, p.careerMaps / 300);
  return Math.round((0.45 * leadership(w, p) + 0.3 * abilityScale(w, p.ca ?? 0.6) + 0.25 * exp) * 1000) / 1000;
}

export type Tier = "leader" | "influential" | "core" | "fringe";
export interface HierarchyEntry { readonly playerId: string; readonly tier: Tier; readonly influence: number }

export function squadHierarchy(w: World, teamId: string): HierarchyEntry[] {
  const t = w.teams[teamId];
  if (!t) return [];
  const starters = new Set(t.roster.slice(0, 5));
  const ranked = members(w, teamId).map((p) => ({ p, inf: influenceOf(w, p) })).sort((a, b) => b.inf - a.inf || a.p.playerId.localeCompare(b.p.playerId));
  return ranked.map(({ p, inf }, i) => ({
    playerId: p.playerId, influence: inf,
    tier: i === 0 && inf >= D.leaderMin ? "leader" : i <= 2 ? "influential" : starters.has(p.playerId) ? "core" : "fringe",
  }));
}

export interface Clique { readonly language: string; readonly members: string[]; readonly leaderId: string }

export function squadCliques(w: World, teamId: string): Clique[] {
  const by = new Map<string, WorldPlayer[]>();
  for (const p of members(w, teamId)) {
    const l = languageOf(p.country);
    by.set(l, [...(by.get(l) ?? []), p]);
  }
  return [...by.entries()].filter(([, ps]) => ps.length >= 2 || by.size === 1)
    .map(([language, ps]) => {
      const sorted = [...ps].sort((a, b) => influenceOf(w, b) - influenceOf(w, a) || a.playerId.localeCompare(b.playerId));
      return { language, members: sorted.map((p) => p.playerId), leaderId: sorted[0]!.playerId };
    })
    .sort((a, b) => b.members.length - a.members.length || a.language.localeCompare(b.language));
}

export interface Cohesion { readonly cohesion: number; readonly languageShare: number; readonly settledShare: number; readonly chemistry: number }

export function squadCohesion(w: World, teamId: string, chemistry = 0.5): Cohesion {
  const t = w.teams[teamId];
  const five = (t?.roster ?? []).slice(0, 5).map((id) => w.players[id]).filter((p): p is WorldPlayer => !!p);
  let pairs = 0;
  let same = 0;
  for (let i = 0; i < five.length; i++) for (let j = i + 1; j < five.length; j++) { pairs += 1; if (languageOf(five[i]!.country) === languageOf(five[j]!.country)) same += 1; }
  const languageShare = pairs ? same / pairs : 1;
  const all = members(w, teamId);
  // Settled: did not join this season (a signing or an academy promotion this season is still settling in).
  const joined = new Set((w.club?.transfers ?? []).filter((r) => r.toTeamId === teamId && r.kind !== "renewal" && r.season === w.season).map((r) => r.playerId));
  const settled = all.filter((p) => !joined.has(p.playerId)).length;
  const settledShare = all.length ? settled / all.length : 0;
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  return { cohesion: r3(0.4 * chemistry + 0.35 * languageShare + 0.25 * settledShare), languageShare: r3(languageShare), settledShare: r3(settledShare), chemistry: r3(chemistry) };
}

export type Mood = "happy" | "content" | "unhappy" | "angry";
export type Grievance = "playingTime" | "pay" | "brokenPromise" | "transferRequest" | "results";

export interface Happiness { readonly morale: number; readonly mood: Mood; readonly reasons: Grievance[] }

export function happinessOf(w: World, playerId: string): Happiness {
  const club = w.club;
  const p = w.players[playerId];
  const m = moraleOf(club, playerId);
  const reasons: Grievance[] = [];
  if (club && p?.teamId) {
    const c = club.contracts[playerId];
    if (playTimeGap(club, c, playerId, p.teamId) < -0.2) reasons.push("playingTime");
    const market = marketWage(w, p, w.teams[p.teamId]!.region);
    if (c && market > 0 && c.salary < 0.75 * market) reasons.push("pay");
    if (c?.promise?.status === "broken") reasons.push("brokenPromise");
    if (club.depth?.requests.some((r) => r.playerId === playerId && r.kind === "transfer" && (r.status === "open" || r.status === "listed" || r.status === "dismissed"))) reasons.push("transferRequest");
    const recent = club.recent?.[p.teamId] ?? [];
    if (recent.length >= 3 && recent.reduce((s, v) => s + v, 0) / recent.length < 0.3) reasons.push("results");
  }
  const mood: Mood = m >= 0.62 ? "happy" : m >= 0.42 ? "content" : m >= 0.25 ? "unhappy" : "angry";
  return { morale: m, mood, reasons };
}

// --- weekly step ----------------------------------------------------------------------------------

/** Clique contagion and the team leader's pull (manager's squad). */
export function contagionWeekMut(w: World, teamId: string): void {
  const club = w.club;
  if (!club) return;
  const delta = new Map<string, number>();
  for (const c of squadCliques(w, teamId)) {
    if (c.members.length < 2) continue;
    const pull = D.contagion * (moraleOf(club, c.leaderId) - 0.5);
    for (const id of c.members) if (id !== c.leaderId) delta.set(id, (delta.get(id) ?? 0) + pull);
  }
  const leader = squadHierarchy(w, teamId).find((h) => h.tier === "leader");
  if (leader) {
    const pull = D.leaderPull * (moraleOf(club, leader.playerId) - 0.5);
    for (const p of members(w, teamId)) if (p.playerId !== leader.playerId) delta.set(p.playerId, (delta.get(p.playerId) ?? 0) + pull);
  }
  for (const [id, d] of [...delta.entries()].sort(([a], [b]) => a.localeCompare(b))) if (Math.abs(d) > 1e-6) adjustMoraleMut(club, id, Math.round(d * 10000) / 10000);
}

/** Hit (or lift) a player's clique-mates. */
export function cliqueMut(w: World, teamId: string, playerId: string, delta: number): void {
  const club = w.club!;
  const c = squadCliques(w, teamId).find((x) => x.members.includes(playerId));
  if (!c) return;
  for (const id of c.members) if (id !== playerId) adjustMoraleMut(club, id, delta);
}

/** Players unhappy long enough to ask for something (the request kinds to post). */
export function unhappyWeekMut(w: World, teamId: string, date: string): PlayerRequest[] {
  const club = w.club!;
  const d = depthOf(club);
  const out: PlayerRequest[] = [];
  for (const p of members(w, teamId)) {
    const m = moraleOf(club, p.playerId);
    d.unhappyWeeks[p.playerId] = m < D.unhappyBelow ? (d.unhappyWeeks[p.playerId] ?? 0) + 1 : 0;
    if (d.unhappyWeeks[p.playerId]! < D.requestWeeks) continue;
    if (d.requests.some((r) => r.playerId === p.playerId && (r.status === "open" || r.status === "listed"))) continue;
    const benched = playTimeGap(club, club.contracts[p.playerId], p.playerId, teamId) < -0.15;
    const before = d.requests.some((r) => r.playerId === p.playerId && (r.status === "dismissed" || r.status === "promised"));
    const kind: PlayerRequest["kind"] = benched && !before ? "playingTime" : "transfer";
    const r: PlayerRequest = { id: `rq-${d.nextId++}`, playerId: p.playerId, kind, date, status: "open" };
    d.requests.push(r);
    d.unhappyWeeks[p.playerId] = 0;
    out.push(r);
  }
  if (d.requests.length > 40) d.requests = d.requests.filter((r) => r.status === "open" || r.status === "listed").concat(d.requests.filter((r) => !(r.status === "open" || r.status === "listed")).slice(-30));
  return out;
}

// --- promises ---------------------------------------------------------------------------------------

export interface PromiseEvent { readonly playerId: string; readonly role: PromiseRole; readonly outcome: "warning" | "broken" | "kept"; readonly share: number }

/** Judge open contract promises (monthly; `final` at season end). Mutates `w`. */
export function judgePromisesMut(w: World, teamId: string, final: boolean): PromiseEvent[] {
  const club = w.club!;
  const teamMaps = club.playTime?.teams[teamId] ?? 0;
  if (!final && teamMaps < D.promiseMinMaps) return [];
  const d = depthOf(club);
  const out: PromiseEvent[] = [];
  for (const id of [...(w.teams[teamId]?.roster ?? []), ...(w.teams[teamId]?.academy ?? [])].sort()) {
    const c = club.contracts[id];
    const pr = c?.promise;
    if (!pr || pr.status !== "open") continue;
    if (pr.season === w.season && c!.signedOn > club.date) continue;
    const share = playShare(club, id, teamId) ?? 0;
    const need = D.promiseThreshold[pr.role];
    if (share >= need) {
      if (final) { pr.status = "kept"; d.promiseRecord.kept += 1; adjustMoraleMut(club, id, D.keptLift); out.push({ playerId: id, role: pr.role, outcome: "kept", share }); }
      continue;
    }
    if (!final && (pr.warnings ?? 0) === 0) {
      pr.warnings = 1;
      adjustMoraleMut(club, id, -D.warnHit);
      out.push({ playerId: id, role: pr.role, outcome: "warning", share });
      continue;
    }
    pr.status = "broken";
    d.promiseRecord.broken += 1;
    adjustMoraleMut(club, id, -D.brokenHit);
    cliqueMut(w, teamId, id, -D.cliqueHit);
    if (!d.requests.some((r) => r.playerId === id && r.status === "open")) d.requests.push({ id: `rq-${d.nextId++}`, playerId: id, kind: "brokenPromise", date: club.date, status: "open" });
    out.push({ playerId: id, role: pr.role, outcome: "broken", share });
  }
  return out;
}

// --- the manager's answers to requests ---------------------------------------------------------------

export type PlayerRequestAnswer = "promise" | "list" | "dismiss" | "refuse";

/** Answer a player's request. Mutates `w`. Returns false if the request is not open. */
export function answerRequestMut(w: World, requestId: string, answer: PlayerRequestAnswer, date: string): boolean {
  const club = w.club;
  if (!club?.userTeamId) return false;
  const d = depthOf(club);
  const r = d.requests.find((x) => x.id === requestId);
  if (!r || r.status !== "open") return false;
  const p = w.players[r.playerId];
  if (!p || p.teamId !== club.userTeamId) { r.status = "resolved"; return true; }
  const A = D.answer;
  if (answer === "promise") {
    const c = club.contracts[r.playerId];
    if (c && c.kind === "player") {
      const role: PromiseRole = r.kind === "playingTime" || c.squadRole === "starter" ? "starter" : "rotation";
      c.promise = { role, made: date, season: w.season, status: "open" };
    }
    adjustMoraleMut(club, r.playerId, A.promiseLift * credibilityOf(club));
    r.status = "promised";
  } else if (answer === "list") {
    setListedMut(w, r.playerId, true);
    adjustMoraleMut(club, r.playerId, A.listLift);
    r.status = "listed";
  } else if (answer === "dismiss") {
    adjustMoraleMut(club, r.playerId, -A.dismissHit);
    cliqueMut(w, club.userTeamId, r.playerId, -A.cliqueDismiss);
    r.status = "dismissed";
  } else {
    adjustMoraleMut(club, r.playerId, -A.refuseHit);
    cliqueMut(w, club.userTeamId, r.playerId, -A.cliqueDismiss);
    r.status = "dismissed";
  }
  return true;
}

function credibilityOf(club: ClubState): number {
  const r = club.depth?.promiseRecord ?? { kept: 0, broken: 0 };
  return clamp(1 - 0.8 * r.broken / (r.kept + r.broken + 2), 0.2, 1);
}

/** Put a player on (or take him off) the transfer list. */
export function setListedMut(w: World, playerId: string, on: boolean): void {
  const club = w.club;
  if (!club) return;
  const d = depthOf(club);
  d.listed = on ? [...new Set([...d.listed, playerId])].sort() : d.listed.filter((id) => id !== playerId);
}

/** Drop transfer-list entries and requests for players no longer at the club. */
export function tidyDepthMut(w: World): void {
  const club = w.club;
  const uid = club?.userTeamId;
  if (!club?.depth || !uid) return;
  const here = (id: string) => w.players[id]?.teamId === uid;
  club.depth.listed = club.depth.listed.filter(here);
  for (const r of club.depth.requests) if ((r.status === "open" || r.status === "listed") && !here(r.playerId)) r.status = "resolved";
}

// --- selection ---------------------------------------------------------------------------------------

/** After the manager's series: morale from being picked or dropped, and from form. */
export function selectionMoraleMut(w: World, teamId: string, lineup: readonly string[], form: (id: string) => number | undefined): string[] {
  const club = w.club!;
  const d = depthOf(club);
  const droppedInForm: string[] = [];
  for (const id of d.lastLineup) {
    if (lineup.includes(id) || w.players[id]?.teamId !== teamId) continue;
    const f = form(id) ?? 0.5;
    const temper = 1 - 0.5 * personalityTemper(w, id);
    if (f >= D.formGood) { adjustMoraleMut(club, id, -D.droppedInForm * temper); droppedInForm.push(id); }
    else adjustMoraleMut(club, id, -D.dropped * temper);
  }
  for (const id of lineup) {
    const f = form(id);
    if (f !== undefined) adjustMoraleMut(club, id, Math.round(D.formMorale * (f - 0.5) * 2 * 10000) / 10000);
  }
  d.lastLineup = [...lineup];
  return droppedInForm;
}

function personalityTemper(w: World, id: string): number {
  // Loyal players take being dropped better (contract personality).
  const p = w.players[id];
  return p ? contractPersonality(w, p).loyalty : 0.5;
}
