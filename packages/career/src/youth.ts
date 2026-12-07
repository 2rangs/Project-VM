// Youth for the manager's club: the season's YOUTH INTAKE (FM's intake day) and TRYOUTS.
//
//   intake    at the start of each season (and of the career) the manager's scouts present the
//             best intakeSize unsigned prospects (age ≤ academyMaxAge) of the club's region, by
//             the club's PA estimate; their potential is shown as a RANGE (knowledge.ts viewPlayer).
//             They stay on offer intakeDays; the manager invites them (academy.ts inviteToAcademyMut).
//   tryout    a free agent comes in for tryoutDays: the scouts' knowledge of him jumps
//             (κ += tryoutGain · (1 − κ)), so his ranges narrow before a decision. Costs tryoutCost;
//             at most maxTryouts at a time.
// Mentoring (development.ts), individual training focus (club/training.ts) and loans (academy.ts)
// already exist; own players' ranges narrow with familiarity (knowledge.ts).
import { addDays } from "./career/calendar.ts";
import { book } from "./club/finance.ts";
import { depthOf, type Tryout, type YouthIntake } from "./club/depth-types.ts";
import { learnMut, viewPlayer } from "./knowledge.ts";
import type { World, WorldPlayer } from "./model.ts";
import { SEASON_MODEL } from "./season.ts";

export const YOUTH_MODEL = {
  intakeSize: 5,
  intakeDays: 60,
  tryoutDays: 14,
  tryoutGain: 0.6,
  tryoutCost: 5_000,
  maxTryouts: 2,
} as const;

const Y = YOUTH_MODEL;

/** Build the season's youth intake for the manager's club (stores it; returns it). */
export function youthIntakeMut(w: World, date: string): YouthIntake | null {
  const club = w.club;
  const uid = club?.userTeamId;
  if (!club || !uid || !w.teams[uid]) return null;
  const region = w.teams[uid]!.region;
  const young = Object.values(w.players).filter((p) => p.status === "free" && !p.teamId && p.ca !== null && p.age <= SEASON_MODEL.academyMaxAge);
  // The region's own prospects; a thin region is topped up from the rest of the world.
  const home = young.filter((p) => p.region === region);
  const pool = home.length >= Y.intakeSize ? home : young;
  const ranked = pool.map((p) => ({ p, pa: viewPlayer(w, p, date).pa.est })).sort((a, b) => b.pa - a.pa || a.p.playerId.localeCompare(b.p.playerId));
  const intake: YouthIntake = { season: w.season, date, prospects: ranked.slice(0, Y.intakeSize).map((x) => x.p.playerId), until: addDays(date, Y.intakeDays) };
  depthOf(club).intake = intake;
  return intake;
}

export interface ProspectRow {
  readonly player: WorldPlayer;
  readonly ca: { est: number; lo: number; hi: number };
  readonly pa: { est: number; lo: number; hi: number };
  readonly knowledge: number;
  readonly available: boolean;
}

/** The current intake as the manager's scouts see it (potential as a range). */
export function intakeRows(w: World, date?: string): ProspectRow[] {
  const intake = w.club?.depth?.intake;
  if (!intake) return [];
  const today = date ?? w.club!.date;
  return intake.prospects.map((id) => w.players[id]).filter((p): p is WorldPlayer => !!p).map((p) => {
    const v = viewPlayer(w, p, today);
    return { player: p, ca: v.ca, pa: v.pa, knowledge: v.knowledge, available: p.status === "free" && today <= intake.until };
  });
}

export type TryoutError = "noClub" | "notFree" | "already" | "full";

/** Invite a free agent for a tryout. Mutates `w`. */
export function tryoutMut(w: World, playerId: string, date: string): Tryout | TryoutError {
  const club = w.club;
  const uid = club?.userTeamId;
  if (!club || !uid) return "noClub";
  const p = w.players[playerId];
  if (!p || p.status !== "free" || p.teamId) return "notFree";
  const d = depthOf(club);
  d.tryouts = d.tryouts.filter((t) => t.until >= date && w.players[t.playerId]?.status === "free");
  if (d.tryouts.some((t) => t.playerId === playerId)) return "already";
  if (d.tryouts.length >= Y.maxTryouts) return "full";
  const t: Tryout = { playerId, from: date, until: addDays(date, Y.tryoutDays) };
  d.tryouts.push(t);
  learnMut(w, p, Y.tryoutGain, date);
  book(club, uid, date, "operations", -Y.tryoutCost, `${p.handle ?? playerId} tryout`);
  return t;
}

/** Tryouts that ended by `date` (removed from the list). */
export function endTryoutsMut(w: World, date: string): Tryout[] {
  const d = w.club?.depth;
  if (!d) return [];
  const done = d.tryouts.filter((t) => t.until <= date);
  d.tryouts = d.tryouts.filter((t) => t.until > date);
  return done;
}
