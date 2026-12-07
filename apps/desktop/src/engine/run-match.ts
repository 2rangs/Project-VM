// One whole map in one call: @pv/match-runner's runMatch, projected to the compact, JSON-safe
// RawMatch the desktop merges onto one timeline (src/shared/match-merge.ts). Shared by the bundled
// engine host (src/engine/host.ts) and the tsx reference script (scripts/run-match.mts), so both
// paths produce the same bytes for the same config.
import { runMatch } from '../../../../packages/match-runner/src/index.ts';
import { combatOf, compactBuy, compactEconomy, engagementOf, sightOf } from './compact-round.ts';
import { geometryForMap } from '../shared/maps.ts';

export interface RunMatchCfg {
  teamA?: { id: string; name: string }; teamB?: { id: string; name: string }; map?: string; seed?: number; recordPerception?: boolean;
  /** Pre-match options chosen in the Match Day setup (see src/shared/ipc.ts MatchOptions). */
  options?: { opponentMemory?: boolean; minThrowRates?: { teams?: Record<string, number>; players?: Record<string, number> }; enableAbilities?: boolean; compSelection?: boolean; comps?: { A?: string[]; B?: string[] }; drawnWeapon?: boolean; abilityMechanics?: boolean; iglUtility?: boolean };
}
export interface RoundProgress { round: number; score: { A: number; B: number } }

export function runMatchCompact(cfg: RunMatchCfg, onRound?: (p: RoundProgress) => void) {
  // recordPerception drives the fog-of-war / belief track (off by default in the match-runner).
  // recordTracks: every player's position on every tick (the live match screen draws them) and the
  // navigation trace (what each player planned to walk, and why — the navigation debug view).
  const map = cfg.map ?? 'ascent';
  // Non-Ascent pool maps are simulated on their own geometry; Ascent keeps the default path
  // (geometry undefined), which is byte-identical. See shared/maps.ts geometryForMap.
  const geometry = geometryForMap(map);
  const res = runMatch({
    teamA: cfg.teamA ?? { id: 'A', name: 'Team A' },
    teamB: cfg.teamB ?? { id: 'B', name: 'Team B' },
    map,
    ...(geometry ? { geometry } : {}),
    seed: cfg.seed ?? 1,
    recordPerception: cfg.recordPerception ?? true,
    recordTracks: true,
    // [insight] passive records for the match stats tab / round review (outcome byte-identical)
    traceEngagements: true,
    boxScore: true,
    ...(cfg.options?.opponentMemory !== undefined ? { opponentMemory: cfg.options.opponentMemory } : {}),
    ...(cfg.options?.minThrowRates ? { minThrowRates: cfg.options.minThrowRates } : {}),
    // opt-in only: default (undefined) leaves the match-runner's own default (off) so default
    // matches stay byte-identical. Set from the Match Day "simulate abilities" demo toggle.
    // with abilities on, also record where each one landed (output only) so the cams and the tactical
    // map draw the smoke / wall / molly where it sits rather than on the caster
    ...(cfg.options?.enableAbilities ? { enableAbilities: true, abilityLanding: true } : {}),
    ...(cfg.options?.compSelection ? { compSelection: true } : {}),
    ...(cfg.options?.comps ? { comps: cfg.options.comps } : {}),
    ...(cfg.options?.drawnWeapon === false ? { drawnWeapon: false } : {}),
    ...(cfg.options?.enableAbilities && cfg.options?.abilityMechanics ? { abilityMechanics: true } : {}),
    ...(cfg.options?.iglUtility === false ? { iglUtility: false } : {}),
  }, {
    // one progress report per round; the caller turns it into the loading screen's counter
    onRound: (r, score) => { onRound?.({ round: r.roundNumber, score: { A: score.A, B: score.B } }); },
  });

  // Compact, serializable projection: strip the round replay to just its events
  // (the caller merges them onto one match timeline).
  return {
    teams: { A: res.config.teamA, B: res.config.teamB },
    map: res.config.map,
    seed: res.config.seed,
    winner: res.winner,
    score: res.score,
    wentToOvertime: res.wentToOvertime,
    // the five agents each team fielded, lineup order (seat i = engine slot i+1)
    comps: { A: res.comps.A.agents, B: res.comps.B.agents },
    options: cfg.options ?? {},
    rounds: res.rounds.map((r) => ({
      roundNumber: r.roundNumber,
      phase: r.phase,
      attacker: r.attacker,
      winner: r.winner,
      winnerSide: r.winnerSide,
      reason: r.reason,
      planted: r.planted,
      score: r.score,
      kills: r.kills,
      economy: { A: compactEconomy(r.economy.A), B: compactEconomy(r.economy.B) },
      buys: { A: compactBuy(r.buys.A), B: compactBuy(r.buys.B) },
      replayEvents: r.replay.events,
      // Per-team PerceptionTrack[] for this round (side-keyed, round-relative tMs);
      // the caller remaps side→real-team and offsets tMs onto the match timeline.
      perception: r.replay.meta.perception ?? null,
      // per-tick sight decided by the sim (engine-truth), when the engine records it
      sight: sightOf(r),
      engagement: engagementOf(r),
      // [insight] per-player gunfire tally (ADR / ACS / econ rating in the match stats tab)
      combat: combatOf(r),
      // Why each team played the round the way it did (plans, pre-round opponent reads,
      // what the round let them observe). Plain JSON; null on engines that predate it.
      decisions: r.decisions ?? null,
      // What the navigation layer planned for each player (round-relative ms); null without tracks.
      nav: r.navTrace ?? null,
    })),
  };
}
