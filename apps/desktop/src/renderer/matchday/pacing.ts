// How long watching takes, from the code's constants (docs/research/FM_GRADE_PLAN.md §3, LOOP-1/7).
// A wall-clock estimate of a map and a Bo3 at a viewing preference, shown before a map ("about N
// min") and used for the pacing table in docs/handoff/career-loop.md. Pure: runs under node --test.
//
//   map  = rounds · ( playedMs(level) / tempo + between(level, auto) ) + mapOverheadMs
//   Bo3  = prepMs + mapsPerBo3 · map + (mapsPerBo3 − 1) · betweenMapsMs + afterMs
//
// playedMs: mean match-ms the highlight plan plays per round (highlights.ts planWindows), measured on
// engine maps (see MEASURED below). between: auto-advance pauses (highlights.ts AUTO_ADVANCE_MS) or,
// without auto-advance, a click (the viewer reads the result card and presses Next).
import { AUTO_ADVANCE_MS, type HighlightLevel } from './highlights.ts';
import type { MatchPrefs } from './prefs.ts';

export const PACING = {
  /**
   * Measured on three engine maps (scripts/run-match.mts, Ascent, seeds 11–13: 24, 24 and 17
   * rounds) with highlights.ts planWindows: rounds per map, the share of key rounds (52%) and the
   * mean match-ms each level plays per round.
   */
  roundsPerMap: 22,
  keyRoundShare: 0.52,
  playedMs: { instant: 0, rounds: 6_000, key: 9_400, extended: 10_000, full: 91_700 } as Record<HighlightLevel, number>,
  /** The interactive session simulates the next round on demand (engine host, per round; assumed). */
  roundSimMs: 1_500,
  /** Without auto-advance: reading the round result / economy and clicking Next (assumed). */
  clickMs: 8_000,
  /** Opening a map (load screen, assets) and its result card (assumed). */
  mapOverheadMs: 45_000,
  /** Lineup pick, pre-match plan and the veto (AI steps revealed one by one) before the first map (assumed). */
  prepMs: 240_000,
  /** Map result and the series screen between maps (assumed). */
  betweenMapsMs: 45_000,
  /** Series summary and recording the result (assumed). */
  afterMs: 60_000,
  /** Maps in a Bo3 on average (2–0 / 2–1 mix). */
  mapsPerBo3: 2.4,
} as const;

type Pref = Pick<MatchPrefs, 'detail' | 'tempo' | 'auto'>;

/** Wall-clock pause after a round (ms): auto-advance pause for a key round or a result card, or a click. */
function betweenMs(p: Pref): number {
  if (!p.auto) return PACING.clickMs + PACING.roundSimMs;
  const pause = p.detail === 'rounds'
    ? PACING.keyRoundShare * AUTO_ADVANCE_MS.key + (1 - PACING.keyRoundShare) * AUTO_ADVANCE_MS.card
    : AUTO_ADVANCE_MS.key;
  return pause + PACING.roundSimMs;
}

/** Minutes to watch one map at a preference. */
export function mapWatchMinutes(p: Pref): number {
  const perRound = PACING.playedMs[p.detail] / p.tempo + betweenMs(p);
  return (PACING.roundsPerMap * perRound + PACING.mapOverheadMs) / 60_000;
}

/** Minutes for a whole Bo3 match day (prep, maps, between maps, the result). */
export function bo3Minutes(p: Pref): number {
  return (PACING.prepMs + PACING.afterMs + (PACING.mapsPerBo3 - 1) * PACING.betweenMapsMs) / 60_000 + PACING.mapsPerBo3 * mapWatchMinutes(p);
}
