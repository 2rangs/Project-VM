// Highlight playback plan (관전 상세도) — which parts of a round are actually played, so a viewer
// can trade detail for speed and a weak machine renders far fewer frames (COMPARABLES §D: FM-style
// "key highlights only"). Nothing here touches the simulation; it only chooses time windows of an
// already-recorded round to play, and the gaps between windows are skipped by the playback clock.
//
// Levels (least → most detail):
//   instant   play nothing — jump straight to the round result (= OOTP "text result").
//   rounds    FM's "key highlights": the map's KEY ROUNDS only (keyRoundReasons: pistols, the half,
//             map/match point and overtime, eco breaks, clutches, 4K+, comebacks, streak breaks),
//             each with the 'key' moments; every other round is a short result card.
//   key       every round, only the decisive moments: first contact, plant, defuse, the round-deciding kills.
//   extended  every recorded event (all kills, plant, defuse), still skipping dead travel time.
//   full      the whole round, continuously, from the buy phase (the original behaviour).
//
// Pure module: runs under `node --test`.
import { roundMarks } from './monitor.ts';
import { swingMoments, teamWinProb } from './winprob.ts';
import type { RoundTimeline } from './timeline.ts';

export type HighlightLevel = 'instant' | 'rounds' | 'key' | 'extended' | 'full';
export const HIGHLIGHT_LEVELS: readonly HighlightLevel[] = ['instant', 'rounds', 'key', 'extended', 'full'];
export function isHighlightLevel(v: unknown): v is HighlightLevel {
  return typeof v === 'string' && (HIGHLIGHT_LEVELS as readonly string[]).includes(v);
}

/** A span of the round the playhead actually plays through; gaps between windows are skipped. */
export interface PlayWindow { readonly startMs: number; readonly endMs: number }

// Lead-in before / tail after each shown moment. 'key' and 'extended' use the SAME window width so
// that the key moments are a strict subset of the extended ones (fewer clips = less rendered, the
// low-spec win); the levels differ only in WHICH moments are shown.
const LEAD_MS = 2200;
const TAIL_MS = 1500;
/** Windows closer than this after merging are joined (so two near events read as one clip). */
const JOIN_GAP_MS = 500;
/** The round result is always worth a short tail so the outcome lands. */
const RESULT_TAIL_MS = 1600;

/** Merge overlapping / near-adjacent windows and clamp to [lo, hi]; drops empties. */
export function mergeWindows(raw: readonly PlayWindow[], lo: number, hi: number): PlayWindow[] {
  const spans = raw
    .map((w) => ({ startMs: Math.max(lo, Math.min(w.startMs, hi)), endMs: Math.max(lo, Math.min(w.endMs, hi)) }))
    .filter((w) => w.endMs > w.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  const out: PlayWindow[] = [];
  for (const w of spans) {
    const last = out[out.length - 1];
    if (last && w.startMs - last.endMs <= JOIN_GAP_MS) out[out.length - 1] = { startMs: last.startMs, endMs: Math.max(last.endMs, w.endMs) };
    else out.push(w);
  }
  return out;
}

/** How many of the biggest win-probability swings the 'key' level shows. */
const KEY_SWINGS = 6;

/**
 * The moments (round-relative-free, match-ms) the 'key' level shows: the biggest WIN-PROBABILITY
 * swings of the round (the moments that actually turned it), plus the objective beats (plant,
 * defuse) and the opening and closing duels for context. Swing selection is what makes 'key' smart —
 * a trade that changed nothing is skipped, the kill that flipped the round is kept. All times are
 * existing round marks (kills/plant/defuse), so these stay a subset of the 'extended' windows.
 */
function keyTimes(round: RoundTimeline): number[] {
  const marks = roundMarks(round);
  const kills = marks.filter((m) => m.kind === 'kill');
  const times = new Set<number>();
  if (kills[0]) times.add(kills[0].tMs);                                // opening duel
  if (kills[kills.length - 1]) times.add(kills[kills.length - 1].tMs);  // the finish
  const plant = marks.find((m) => m.kind === 'plant'); if (plant) times.add(plant.tMs);
  const defuse = marks.find((m) => m.kind === 'defuse'); if (defuse) times.add(defuse.tMs);
  // The win-probability swings (symmetric in magnitude, so either team's view works); 'end' swings
  // are dropped because the result window already covers the finish.
  for (const s of swingMoments(round, round.attacker, KEY_SWINGS)) if (s.kind !== 'end') times.add(s.tMs);
  return [...times].sort((a, b) => a - b);
}

/**
 * The windows to play for a round at a given detail level, merged and clamped to the round.
 * `instant` returns [] (play nothing); `full` returns the whole round.
 */
export function roundPlayWindows(round: RoundTimeline, level: HighlightLevel): PlayWindow[] {
  const lo = round.buyStartMs;
  const hi = round.endMs;
  if (level === 'full') return [{ startMs: lo, endMs: hi }];
  if (level === 'instant') return [];
  const chosenTimes = level === 'key'
    ? keyTimes(round)
    : roundMarks(round).filter((m) => m.kind !== 'end').map((m) => m.tMs);
  const raw: PlayWindow[] = chosenTimes.map((tMs) => ({ startMs: tMs - LEAD_MS, endMs: tMs + TAIL_MS }));
  // Always end on the result so the round outcome is seen.
  raw.push({ startMs: hi - RESULT_TAIL_MS, endMs: hi });
  const windows = mergeWindows(raw, lo, hi);
  // A round with no recorded marks (e.g. no tracks) still shows its result.
  return windows.length > 0 ? windows : [{ startMs: Math.max(lo, hi - RESULT_TAIL_MS), endMs: hi }];
}

// ── key rounds (the 'rounds' level) ─────────────────────────────────────────────────────────

/** Why a round is worth watching. */
export type KeyRoundReason = 'pistol' | 'half' | 'mapPoint' | 'overtime' | 'ecoBreak' | 'clutch' | 'multiKill' | 'comeback' | 'streakBreak';

/** Regulation is first to 13: a team on 12 is on map point; round 12 closes the first half. */
const HALF_ROUND = 12;
const MAP_POINT = 12;
/** An eco break: the round winner's loadout was at most this share of the loser's. */
const ECO_BREAK_SHARE = 0.6;
/** A comeback: the round winner's win probability fell to this or lower during the round. */
const COMEBACK_PROB = 0.2;
/** A streak the round's winner ended (rounds in a row for the other team). */
const STREAK_BREAK = 4;
/** One player's kills in a round that make it a highlight. */
const MULTI_KILL = 4;
/** A non-key round under the 'rounds' level: just the result card (ms of match time). */
export const RESULT_CARD_MS = 1500;

const other = (t: 'A' | 'B'): 'A' | 'B' => (t === 'A' ? 'B' : 'A');

function loadout(round: RoundTimeline, team: 'A' | 'B'): number | null {
  const b = round.summary?.buys?.[team];
  if (!b) return null;
  if (typeof b.loadoutValue === 'number') return b.loadoutValue;
  return b.players?.length ? b.players.reduce((s, p) => s + (p.loadoutValue ?? 0), 0) : null;
}

/**
 * Why round `i` of a map is a key round (empty: it is not). Reads only the recorded round and the
 * rounds before it (score, streak), so it is stable as the live session appends rounds.
 */
export function keyRoundReasons(rounds: readonly RoundTimeline[], i: number): KeyRoundReason[] {
  const r = rounds[i];
  const sum = r?.summary;
  if (!r || !sum) return [];
  const out: KeyRoundReason[] = [];
  const winner = sum.winner;
  const loser = other(winner);
  if (sum.phase === 'pistol' || r.roundNum === 1 || r.roundNum === HALF_ROUND + 1) out.push('pistol');
  if (r.roundNum === HALF_ROUND) out.push('half');
  if (sum.phase === 'overtime' || r.roundNum > 2 * HALF_ROUND) out.push('overtime');
  const before = i > 0 ? rounds[i - 1]?.summary?.score ?? { A: 0, B: 0 } : { A: 0, B: 0 };
  if (sum.phase !== 'overtime' && Math.max(before.A, before.B) >= MAP_POINT) out.push('mapPoint');
  const wl = loadout(r, winner); const ll = loadout(r, loser);
  if (wl != null && ll != null && ll > 0 && wl <= ECO_BREAK_SHARE * ll) out.push('ecoBreak');
  // Clutch: the winning side was down to one player against two or more.
  const alive = { A: 5, B: 5 };
  let clutch = false;
  for (const k of [...r.kills].sort((a, b) => a.tMs - b.tMs)) {
    alive[k.victimTeam] -= 1;
    if (alive[winner] === 1 && alive[loser] >= 2) clutch = true;
  }
  if (clutch) out.push('clutch');
  const byKiller = new Map<string, number>();
  for (const k of r.kills) if (k.killerId && k.killerTeam !== k.victimTeam) byKiller.set(k.killerId, (byKiller.get(k.killerId) ?? 0) + 1);
  if ([...byKiller.values()].some((n) => n >= MULTI_KILL)) out.push('multiKill');
  // Comeback: the winner's live win probability fell low at some event of the round.
  if (r.endReason != null) {
    const low = roundMarks(r).filter((m) => m.kind !== 'end').some((m) => teamWinProb(r, m.tMs + 350, winner) <= COMEBACK_PROB);
    if (low) out.push('comeback');
  }
  let streak = 0;
  for (let j = i - 1; j >= 0 && rounds[j]?.summary?.winner === loser; j--) streak += 1;
  if (streak >= STREAK_BREAK) out.push('streakBreak');
  return out;
}

/** Round `i` is shown in full under the 'rounds' level. */
export const isKeyRound = (rounds: readonly RoundTimeline[], i: number): boolean => keyRoundReasons(rounds, i).length > 0;

/**
 * The windows for round `i` of a map at a level, with the map's rounds as context (the 'rounds'
 * level needs the score and streak before the round). Other levels are roundPlayWindows.
 */
export function planWindows(rounds: readonly RoundTimeline[], i: number, level: HighlightLevel): PlayWindow[] {
  const r = rounds[i]!;
  if (level !== 'rounds') return roundPlayWindows(r, level);
  if (isKeyRound(rounds, i)) return roundPlayWindows(r, 'key');
  return [{ startMs: Math.max(r.buyStartMs, r.endMs - RESULT_CARD_MS), endMs: r.endMs }];
}

/**
 * Pause after a round before auto-advance moves on (ms, wall clock): long enough to read a key
 * round's result, short after a result card so a run of plain rounds flows.
 */
export const AUTO_ADVANCE_MS = { key: 1800, card: 500 } as const;
export function autoAdvanceDelay(rounds: readonly RoundTimeline[], i: number, level: HighlightLevel): number {
  return level === 'rounds' && !isKeyRound(rounds, i) ? AUTO_ADVANCE_MS.card : AUTO_ADVANCE_MS.key;
}

/** The window containing t (inclusive of start, exclusive of end), or null when t is in a gap. */
export function windowAt(windows: readonly PlayWindow[], t: number): PlayWindow | null {
  for (const w of windows) if (t >= w.startMs && t < w.endMs) return w;
  return null;
}

/** The start of the first window strictly after t, or null when none remains. */
export function nextWindowStart(windows: readonly PlayWindow[], t: number): number | null {
  for (const w of windows) if (w.startMs > t) return w.startMs;
  return null;
}

/**
 * Advance the playhead by `step` ms honouring a highlight plan: play inside a window, skip the
 * gap to the next window, and finish at `endMs` once the windows are exhausted. With an empty
 * plan (`instant`) it finishes immediately. Pure, so the playback clock and tests share it.
 */
export function advanceHighlighted(
  windows: readonly PlayWindow[], cur: number, step: number, endMs: number,
): { readonly t: number; readonly done: boolean } {
  if (windows.length === 0) return { t: endMs, done: true };
  const target = cur + step;
  if (target >= endMs) return { t: endMs, done: true };
  if (windowAt(windows, target)) return { t: target, done: false };
  const ns = nextWindowStart(windows, target);
  if (ns == null) return { t: endMs, done: true };
  return { t: ns, done: false };
}
