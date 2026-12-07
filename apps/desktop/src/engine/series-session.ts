// Stateful series: wraps @pv/match-runner's createSeriesSession (veto → maps) behind the command
// set the desktop drives a best-of-N series with: the veto one step at a time, then each map either
// in one go (playGame) or round by round (startGame + the match-session commands).
//
// Everything is reported from OUR seat: series team "A" (the user's team) is slot A of every
// game summary, whichever engine slot it occupies (the engine's slot A is the team that starts
// on attack). The host translates in both directions.
//
// Commands ({cmd, ...} → reply body):
//   view | chooseVeto(choice) | aiStep            → {view, action?}
//   playGame                                       → {match: RawMatch, view}
//   startGame | state | callTimeout(team) | setOrders(team, order) | playNextRound | result
//   closeGame (play the open map out)              → {view}
// `handle` returns the reply body and throws on a bad command; the transport (the bundled engine
// host, or scripts/series-session.mts over stdin/stdout) adds {id, ok}. Creating the host prepares
// the scouting film (a few simulated games), so it takes a moment.
import { combatOf, compactBuy, compactEconomy, engagementOf, sightOf } from './compact-round.ts';
import { listSimulatableTeams, getMapComps } from '../../../../packages/game-data/src/index.ts';
import {
  createSeriesSession, runMatch, teamGameLog, validateComp, DEFAULT_MAP_POOL, SIMULATED_GEOMETRY,
  type MatchSession, type SeriesGameContext, type SeriesGameResult, type SeriesSession, type TeamGameLog,
} from '../../../../packages/match-runner/src/index.ts';
import type { StrategyOrder, TeamOrder } from '../../../../packages/match-runner/src/orders.ts';
// [manager] every map is played with the manager layer; the session commands gain shouts / strategy / talk
import type { ManagedSession, MatchPlan, Shouts, TeamTalk } from '../../../../packages/match-runner/src/index.ts';
import { managerResultView, managerView, type SeatMap } from './manager-view.ts';
import type { RosterPlayer } from '../../../../packages/match-runner/src/teams.ts';
import { getTeamMapRecords } from '../../../../packages/game-data/src/index.ts';
import { withPractice } from '../../../../packages/career/src/club/training.ts';
import { killLines } from './kill-lines.ts';
import type { CommandHost } from './match-session.ts';

type Team = 'A' | 'B';
export interface SeriesCfg {
  teamA: { id: string; name: string }; teamB: { id: string; name: string };
  format?: 'bo1' | 'bo3' | 'bo5'; seed?: number; analyst?: number; scouting?: boolean;
  /** Recent games simulated per team as its scoutable film (no real per-round history exists). */
  filmGames?: number;
  /** [career] Today's five per team (career world); every map and the film use them. */
  rosters?: { A?: RosterPlayer[]; B?: RosterPlayer[] };
  /** [career] Training map practice per team → added to its map records (mastery continuity). */
  practice?: { A?: Record<string, Record<string, number>>; B?: Record<string, Record<string, number>> };
  /** Engine flags for every map (abilities and their mechanics, per-map comp choice, the IGL's utility
   *  call, the drawn weapon); omitted = the engine's own defaults (byte-identical). */
  options?: { enableAbilities?: boolean; compSelection?: boolean; abilityMechanics?: boolean; iglUtility?: boolean; drawnWeapon?: boolean };
  /** The manager's comp per map, per team (map → five agent slugs, lineup order). */
  comps?: { A?: Record<string, string[]>; B?: Record<string, string[]> };
  /** [tactics] Our team's game plan per map ("*" = every other map); applied to every map. */
  plans?: Record<string, unknown>;
}

export function createSeriesHost(cfg: SeriesCfg): CommandHost {
  const seed = cfg.seed ?? 1;
  const pool = DEFAULT_MAP_POOL;
  const other = (t: Team): Team => (t === 'A' ? 'B' : 'A');

  // --- scoutable film: each team's last few games against other teams (simulated, deterministic) ---
  function film(team: { id: string; name: string }, salt: number, roster?: RosterPlayer[]): TeamGameLog[] {
    const n = Math.max(0, Math.min(6, cfg.filmGames ?? Number(process.env.PV_SERIES_FILM ?? 2)));
    const others = listSimulatableTeams().filter((t) => t.teamId !== cfg.teamA.id && t.teamId !== cfg.teamB.id);
    const logs: TeamGameLog[] = [];
    for (let k = 0; k < n && others.length > 0; k++) {
      const opp = others[(salt * 7 + k * 3 + seed) % others.length]!;
      const r = runMatch({ teamA: team, teamB: { id: opp.teamId, name: opp.name ?? opp.teamId }, map: pool[(k + salt) % pool.length]!, seed: seed * 31 + salt * 1000 + k, ...(roster ? { rosters: { A: roster } } : {}) });
      logs.push(teamGameLog(r, 'A'));
    }
    return logs;
  }
  /** [career] A team's map records with its training map practice added (mastery continuity C). */
  function practiceRecords(teamId: string, practice?: Record<string, Record<string, number>>) {
    return practice && Object.keys(practice).length ? { mapRecords: withPractice(getTeamMapRecords(teamId), practice) as ReturnType<typeof getTeamMapRecords> } : {};
  }
  // The managers' comps per map (validated; an invalid five is dropped → the engine's own choice). The
  // series reads them when each map starts, so `setComp` can still change a map not yet played.
  const managerComps = (byMap?: Record<string, string[]>): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const [map, agents] of Object.entries(byMap ?? {})) { try { out[map] = validateComp(agents); } catch { /* not fieldable: leave the map to the engine */ } }
    return out;
  };
  const comps: Record<Team, Record<string, string[]>> = { A: managerComps(cfg.comps?.A), B: managerComps(cfg.comps?.B) };
  const opt = cfg.options ?? {};
  const series: SeriesSession = createSeriesSession(
    {
      teamA: { ...cfg.teamA, scouting: cfg.scouting ?? true, staff: { analyst: cfg.analyst ?? 0.5 }, history: film(cfg.teamA, 1, cfg.rosters?.A), ...(cfg.rosters?.A ? { roster: cfg.rosters.A } : {}), ...practiceRecords(cfg.teamA.id, cfg.practice?.A), comps: comps.A },
      teamB: { ...cfg.teamB, history: film(cfg.teamB, 2, cfg.rosters?.B), ...(cfg.rosters?.B ? { roster: cfg.rosters.B } : {}), ...practiceRecords(cfg.teamB.id, cfg.practice?.B), comps: comps.B },
      format: cfg.format ?? 'bo3',
      seed,
      ownGeometry: true, // each game on its own map geometry (Ascent unchanged; dataset-less pool maps fall back)
      match: {
        recordPerception: true, recordTracks: true, boxScore: true, traceEngagements: true,
        // engine flags: only non-defaults are set (abilities + landing spots for the cams, comp choice,
        // ability mechanics need abilities; the IGL utility call and the drawn weapon are engine-default ON)
        ...(opt.enableAbilities ? { enableAbilities: true, abilityLanding: true } : {}),
        ...(opt.enableAbilities && opt.abilityMechanics ? { abilityMechanics: true } : {}),
        ...(opt.compSelection ? { compSelection: true } : {}),
        ...(opt.iglUtility === false ? { iglUtility: false } : {}),
        ...(opt.drawnWeapon === false ? { drawnWeapon: false } : {}),
      }, // positions + navigation trace for the live view; boxScore → per-player VLR-style line (passive, outcome byte-identical)
    },
    { aiTeams: ["B"], managed: true, ...(cfg.plans && Object.keys(cfg.plans).length ? { plansByMap: { A: cfg.plans as Record<string, MatchPlan> } } : {}) }, // [manager] [tactics] our per-map game plan
  );
  const prep = series.preparation();

  // --- the open map (round-by-round) ---
  let open: { context: SeriesGameContext; session: MatchSession; managed: ManagedSession | null } | null = null;
  /** [manager] Our seat ⇄ the engine slot we occupy on this map. */
  const seats = (ctx: SeriesGameContext): SeatMap => ({ seatOf: (s) => (ctx.slots.A === s ? 'A' : 'B'), slotOf: (seat) => ctx.slots[seat] });
  let closed: { context: SeriesGameContext; state: unknown; result: unknown } | null = null;
  /** Maps finished so far, in order. */
  const gamesSoFar: SeriesGameResult[] = [];

  const uiOf = (ctx: SeriesGameContext, slot: 'A' | 'B'): Team => (ctx.slots.A === slot ? 'A' : 'B');
  const byUi = <T,>(ctx: SeriesGameContext, rec: Readonly<Record<'A' | 'B', T>>): Record<Team, T> => ({ A: rec[ctx.slots.A], B: rec[ctx.slots.B] });

  function compactRound(ctx: SeriesGameContext, r: ReturnType<MatchSession['playNextRound']>) {
    const eco = byUi(ctx, r.economy);
    const buys = byUi(ctx, r.buys);
    return {
      roundNumber: r.roundNumber, phase: r.phase, attacker: uiOf(ctx, r.attacker),
      winner: uiOf(ctx, r.winner), winnerSide: r.winnerSide, reason: r.reason, planted: r.planted,
      score: byUi(ctx, r.score), kills: byUi(ctx, r.kills),
      economy: { A: compactEconomy(eco.A), B: compactEconomy(eco.B) },
      buys: { A: compactBuy(buys.A), B: compactBuy(buys.B) },
      replayEvents: r.replay.events,
      perception: r.replay.meta.perception ?? null,
      // per-tick sight decided by the sim (engine-truth), when the engine records it
      sight: sightOf(r),
      engagement: engagementOf(r),
      // [insight] per-player gunfire tally (ADR / ACS / econ rating in the match stats tab)
      combat: combatOf(r),
      decisions: r.decisions ? { plans: byUi(ctx, r.decisions.plans), opponentReadBefore: byUi(ctx, r.decisions.opponentReadBefore), observed: r.decisions.observed } : null,
      nav: r.navTrace ?? null,
    };
  }
  function uiState(ctx: SeriesGameContext, s: ReturnType<MatchSession['state']>, managed: ManagedSession | null = null) {
    return {
      roundNumber: s.roundNumber, score: byUi(ctx, s.score), attacker: uiOf(ctx, s.attacker), economy: byUi(ctx, s.economy), comps: byUi(ctx, s.comps),
      timeoutsRemaining: byUi(ctx, s.timeoutsRemaining), timeoutActive: byUi(ctx, s.timeoutActive), finished: s.finished,
      ...(managed ? { manager: managerView(managed.state().manager, seats(ctx)) } : {}),
    };
  }
  function uiResult(ctx: SeriesGameContext, r: ReturnType<MatchSession['result']>, managed: ManagedSession | null = null) {
    return {
      winner: uiOf(ctx, r.winner), score: byUi(ctx, r.score), wentToOvertime: r.wentToOvertime, timeoutLog: r.timeoutLog.map((e) => ({ ...e, team: uiOf(ctx, e.team) })),
      ...(managed ? { manager: managerResultView(managed.result(), seats(ctx)) } : {}),
    };
  }
  /** A whole game as the RawMatch run-match.mts prints (our team = A). */
  function rawMatch(g: SeriesGameResult) {
    return {
      teams: { A: cfg.teamA, B: cfg.teamB }, map: g.map, seed: g.match.config.seed,
      winner: g.winner, score: g.score, wentToOvertime: g.match.wentToOvertime, options: {},
      // the five agents each team fielded (our team = A)
      comps: byUi(g, { A: [...g.match.comps.A.agents], B: [...g.match.comps.B.agents] }),
      rounds: g.match.rounds.map((r) => compactRound(g, r)),
    };
  }
  /** If the open map has just ended, record it in the series and keep its last state for the UI. */
  function settle(): void {
    if (!open || !open.session.isFinished()) return;
    const { context, session, managed } = open;
    closed = { context, state: uiState(context, session.state(), managed), result: uiResult(context, session.result(), managed) };
    gamesSoFar.push(series.finishGame());
    open = null;
  }

  function view() {
    const st = series.state();
    const report = prep.scouting.A;
    const pending = series.pendingVeto();
    const maps = prep.pool.map((map) => {
      const m = (t: Team) => {
        const x = prep.mastery[t][map]!;
        return {
          value: x.value, uncertainty: x.uncertainty,
          history: { value: x.history.value, uncertainty: x.history.uncertainty, games: x.history.games, wins: x.history.wins, resultsKnown: x.history.resultsKnown },
          continuity: { value: x.continuity.value, uncertainty: x.continuity.uncertainty, measured: x.continuity.measured },
          compFit: { value: x.compFit.value, uncertainty: x.compFit.uncertainty, basis: x.compFit.basis, bestComp: x.compFit.bestComp ? [...x.compFit.bestComp] : null },
        };
      };
      const sm = report?.maps.find((x) => x.map === map);
      const mass = (p: Partial<Record<'A' | 'B', number>> | undefined) => (p?.A ?? 0) + (p?.B ?? 0);
      return {
        map,
        mastery: { A: m('A'), B: m('B') },
        winBelief: prep.beliefs.A.winProbability[map] ?? 0.5,
        atkRoundWR: getMapComps(map)?.atkRoundWR ?? null,
        scouting: sm ? {
          estimatedMastery: sm.estimatedMastery, verdict: sm.verdict,
          attack: { shareA: sm.attackSite.share.A, rounds: sm.attackSite.rounds },
          defense: { shareA: sm.defenseSite.share.A, rounds: sm.defenseSite.rounds },
          priorMass: { attack: mass(sm.prior?.attackSite), defense: mass(sm.prior?.defenseSite) },
        } : null,
      };
    });
    const result = series.isFinished() ? series.result() : null;
    const games = gamesSoFar.map((g) => ({
      gameNumber: g.gameNumber, map: g.map, pickedBy: g.pickedBy, startingSides: g.startingSides,
      winner: g.winner, score: g.score, overtime: g.match.wentToOvertime,
      comps: byUi(g, { A: [...g.match.comps.A.agents], B: [...g.match.comps.B.agents] }),
      ...(cfg.rosters?.A && cfg.rosters?.B ? { players: killLines(g, cfg.rosters.A.map((p) => p.playerId), cfg.rosters.B.map((p) => p.playerId)) } : {}),
      // Full post-match box score, keyed by real player id (the engine already handles the side swap).
      ...(g.match.boxScore ? { box: g.match.boxScore.players } : {}),
    }));
    const next = st.phase === 'playing' ? st.maps[st.gamesPlayed] : undefined;
    return {
      phase: st.phase,
      teams: { A: cfg.teamA, B: cfg.teamB },
      format: { id: prep.format.id, games: prep.format.games, steps: prep.format.steps.map((s) => ({ kind: s.kind, team: s.kind === 'decider' ? null : s.team })) },
      pool: [...prep.pool],
      reference: prep.reference,
      geometry: SIMULATED_GEOMETRY,
      score: st.score,
      winsNeeded: st.winsNeeded,
      maps,
      veto: {
        actions: st.vetoActions.map((a) => ({ step: a.step, kind: a.kind, team: a.team, map: a.map, ...(a.side ? { side: a.side } : {}), by: a.by })),
        maps: st.maps, banned: st.banned, remaining: st.remaining,
        pending: pending ? { step: pending.step, kind: pending.kind, team: pending.team, options: [...pending.options], ...(pending.map ? { map: pending.map } : {}), ai: pending.ai, recommendation: { choice: pending.recommendation.choice, values: pending.recommendation.values } } : null,
      },
      games,
      nextGame: next ? { ...next, gameNumber: st.gamesPlayed + 1 } : null,
      gameInProgress: st.gameInProgress,
      scouting: {
        enabled: report !== null,
        analyst: cfg.analyst ?? 0.5,
        gamesReviewed: report?.quality.gamesReviewed ?? 0,
        gamesAvailable: report?.quality.gamesAvailable ?? 0,
        uptake: report?.quality.uptake ?? 0,
        players: (report?.players ?? []).map((p) => ({ handle: p.handle, role: p.role, rating: p.rating, threat: p.threat, tag: p.tag })),
      },
      winner: result?.winner ?? null,
      // our comps per map (manager's picks, validated); maps without one are the engine's choice
      comps: { A: { ...comps.A } },
    };
  }

  return {
    handle(raw) {
      const msg = raw as { cmd?: string; map?: string; agents?: string[] | null; team?: Team; order?: TeamOrder; choice?: string; shouts?: Partial<Shouts>; strategy?: { attack?: StrategyOrder; defense?: StrategyOrder; rounds?: number } | null; talk?: TeamTalk };
      switch (msg.cmd) {
        case 'view': return { view: view() };
        case 'setComp': { // our comp for a map not played yet (null clears it → the engine's choice)
          const map = msg.map ?? '';
          if (!map) throw new Error('setComp needs a map');
          if (gamesSoFar.some((g) => g.map.toLowerCase() === map.toLowerCase()) || open?.context.map.toLowerCase() === map.toLowerCase()) throw new Error(`${map} is already being played`);
          for (const k of Object.keys(comps.A)) if (k.toLowerCase() === map.toLowerCase()) delete comps.A[k];
          if (msg.agents) comps.A[map] = validateComp(msg.agents);
          return { view: view() };
        }
        case 'chooseVeto': { const a = series.chooseVeto(msg.choice ?? ''); return { action: a, view: view() }; }
        case 'aiStep': {
          if (!series.pendingVeto()?.ai) throw new Error('it is not the AI team\'s veto step');
          const a = series.autoVeto(); return { action: a, view: view() };
        }
        case 'playGame': {
          if (open) throw new Error('a map is already in progress');
          const g = series.playNextGame();
          gamesSoFar.push(g);
          return { match: rawMatch(g), view: view() };
        }
        case 'startGame': {
          if (open) throw new Error('a map is already in progress');
          const g = series.startGame();
          open = g; closed = null;
          return { state: uiState(g.context, g.session.state(), g.managed) };
        }
        case 'state': {
          if (open) return { state: uiState(open.context, open.session.state(), open.managed) };
          else if (closed) return { state: closed.state };
          else throw new Error('no map in progress');
        }
        case 'callTimeout': case 'setOrders': {
          if (!open) throw new Error('no map in progress');
          const slot = open.context.slots[msg.team ?? 'A'];
          if (msg.cmd === 'callTimeout') open.session.callTimeout(slot); else open.session.setOrders(slot, msg.order ?? {});
          return { state: uiState(open.context, open.session.state(), open.managed) };
        }
        case 'setShouts': case 'setStrategy': case 'teamTalk': { // [manager]
          if (!open?.managed) throw new Error('no managed map in progress');
          const slot = open.context.slots[msg.team ?? 'A'];
          let talk: unknown;
          if (msg.cmd === 'setShouts') open.managed.setShouts(slot, msg.shouts ?? {});
          else if (msg.cmd === 'setStrategy') open.managed.setStrategy(slot, msg.strategy ?? null);
          else talk = open.managed.teamTalk(slot, msg.talk!);
          return { ...(talk ? { talk } : {}), state: uiState(open.context, open.session.state(), open.managed) };
        }
        case 'playNextRound': {
          if (!open) throw new Error('no map in progress');
          const ctx = open.context;
          const round = compactRound(ctx, open.session.playNextRound());
          const state = uiState(ctx, open.session.state(), open.managed);
          settle();
          return { round, state };
        }
        case 'result': {
          if (open) return { result: uiResult(open.context, open.session.result(), open.managed) };
          else if (closed) return { result: closed.result };
          else throw new Error('no map in progress');
        }
        case 'closeGame': {
          if (open) {
            while (!open.session.isFinished()) open.session.playNextRound();
            settle();
          }
          return { view: view() };
        }
        default: throw new Error(`unknown cmd ${msg.cmd}`);
      }
    },
  };
}
