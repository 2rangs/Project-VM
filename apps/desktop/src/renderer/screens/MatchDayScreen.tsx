// Match Day — the match view. Reuses the shared ReplayViewer for the 2D minimap.
// Two modes:
//  - One-shot: run a whole map through @pv/match-runner in one subprocess call.
//  - Interactive: drive a stateful @pv/match-runner MatchSession round by round,
//    calling tactical timeouts (2 per team) and issuing coach orders between rounds;
//    the AI opponent calls its own timeouts. Both show the fog-of-war view, the
//    match scoreboard and real economy / ultimate panels; the post-match Review tab
//    adds the timeout log.
import { useEffect, useMemo, useState } from 'react';
import type { Replay } from '@pv/replay-engine';
import type { ScreenCtx } from '../App.tsx';
import { bridge, runtime } from '../platform.ts';
import type { MatchOptions, MatchSummary, TeamOrder } from '../../shared/ipc.ts';
import { teams } from '../data.ts';
import { ReviewPanel } from './ReviewPanel.tsx';
import { rosterHandles } from '../matchday/roster.ts';
import { useMatchSession } from '../useMatchSession.ts';
import { useT, strategyLabel } from '../i18n/index.tsx';
import { LiveMatch } from './matchday/LiveMatch.tsx';
import { MatchHub } from './matchday/MatchHub.tsx';
import { Icon } from './matchday/Icons.tsx';
import { LoadingScreen } from '../loading/Loading.tsx';
import { MatchLoadScreen } from '../loading/MatchLoadScreen.tsx';
import { preloadMatchAssets } from './matchday/assets.ts';
import { MAP_IDS, mapDisplayName, toMapId, type MapId } from '../../shared/maps.ts';
import { useGraphics } from '../settings/graphics.tsx';
import { engineFlagPrefs, engineFlags } from '../engine-flags.ts';
import { compAgents, flatAgent } from '../matchday/comps.ts';
import { loadPrefs, savePrefs } from '../matchday/prefs.ts';
import { saveRecentComps } from '../matchday/recent-comps.ts';
import { CompPicker } from '../ui/CompPicker.tsx';
import { AGENT_KITS } from '../matchday/agent-kits.ts';
import { AgentPortrait, RoleIcon } from '../game-assets/GameArt.tsx';
// [manager] in-match management, half-time talk, pre-match report + plan, post-match summary
import { ManagerPanel } from './matchday/ManagerPanel.tsx';
import { PrematchPanel } from './matchday/PrematchPanel.tsx';
import { PostMatchSummary } from './matchday/PostMatchSummary.tsx';
import { EMPTY_PLAN, alertKey, ourAlerts, planForEngine, talkPending } from '../matchday/manager.ts';
import type { MatchPlan, OpponentReportView } from '../../shared/manager.ts';
// [insight] stats tab, assistant, round review "why", post-match report
import { InsightPanel, type InsightActions } from './matchday/InsightPanel.tsx';
import { MatchReport } from './matchday/MatchReport.tsx';
import { RoundWhy } from './matchday/RoundWhy.tsx';
import type { InsightInput, SuggestedAction } from '../matchday/insight.ts';
import { buildTimeline } from '../matchday/timeline.ts';
import { preparedMapGeometry } from './matchday/map-geometry.ts';

/**
 * [series] Optional: this Match Day plays the NEXT MAP of a live series (teams, map and seed come
 * from the series; our team is always shown as team A). Nothing else about the screen changes.
 */
export interface MatchDaySeriesGame {
  teamA: string; teamB: string;
  /** The map this series game is played on (veto result); drives the geometry, minimap and splash. */
  map: string;
  /** Banner text: which map of the series this is. */
  label: string;
  /** Extra line under the banner (e.g. the geometry note). */
  note?: string;
  returnLabel: string;
  onReturn: () => void;
  /** [career] A career fixture: sandbox controls (seed, options, experimental flags) are hidden. */
  career?: boolean;
  /** [tactics] Which of the manager's plans this map is played with. */
  plan?: 'map' | 'all' | 'none';
  /** [tactics] Both fives' handles in engine slot order (names instead of slot ids). */
  names?: { A: string[]; B: string[] };
}

export function MatchDayScreen({ ctx, series }: { ctx: ScreenCtx; series?: MatchDaySeriesGame }) {
  const t = useT();
  const { config: gfx } = useGraphics();
  const [mode, setMode] = useState<'oneshot' | 'interactive'>('oneshot');
  const [running, setRunning] = useState(false);
  const [pct, setPct] = useState(0);
  const [log, setLog] = useState<string[]>([]);
  // Loading screen state for a one-shot run: latest round/score from the runner, and a failure message.
  const [simStep, setSimStep] = useState<{ round: number; a: number; b: number } | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  // 'assets' = the simulation / session is ready and the live view's assets (3D map, minimap) are being finished
  const [loadPhase, setLoadPhase] = useState<'work' | 'assets' | null>(null);
  const [sessPreparing, setSessPreparing] = useState(false);
  const [dismissedSessError, setDismissedSessError] = useState<string | null>(null);
  const [match, setMatch] = useState<MatchSummary | null>(null);
  const [source, setSource] = useState<string>('');
  const allTeams = useMemo(() => teams().sort((a, b) => a.name.localeCompare(b.name)), []);
  const [teamA, setTeamA] = useState(series?.teamA ?? 'NRG');
  const [teamB, setTeamB] = useState(series?.teamB ?? 'Team Heretics');
  const [seed, setSeed] = useState(42);
  // Quick match picks its own map; a series game plays the veto-chosen map (fixed).
  const [quickMap, setQuickMap] = useState<MapId>('ascent');
  const mapId: MapId = series ? (toMapId(series.map) ?? 'ascent') : quickMap;
  // Full-window live view (matchday/LiveMatch). Opens when a match starts; closing it returns
  // to the shell (MatchHub) without stopping the session.
  const [immersive, setImmersive] = useState(false);
  const [tab, setTab] = useState<'match' | 'review'>('match');
  // Auto-advance between rounds is a saved viewing preference (on by default, FM style); a manager
  // alert or the timeout window still stops it.
  const [autoPlay, setAutoPlayState] = useState(() => loadPrefs().auto);
  const setAutoPlay = (v: boolean) => setAutoPlayState(v);
  const chooseAutoPlay = (v: boolean) => { setAutoPlayState(v); savePrefs({ ...loadPrefs(), auto: v }); };
  const [ordersOpen, setOrdersOpen] = useState(false);
  // Pre-match options (a team's / organiser's choice). Engine physics tunables are not exposed.
  const [optsOpen, setOptsOpen] = useState(false);
  // [manager] pre-match report + plan, and the in-match drawer
  const [prepOpen, setPrepOpen] = useState(false);
  const [plan, setPlan] = useState<MatchPlan>(EMPTY_PLAN);
  const [report, setReport] = useState<OpponentReportView | null>(null);
  const [mgrOpen, setMgrOpen] = useState(false);
  const [pausedFor, setPausedFor] = useState('');
  const [opponentMemory, setOpponentMemory] = useState(true);
  const [mgrExperimental, setMgrExperimental] = useState(false); // [manager] flags, default off
  const [minThrow, setMinThrow] = useState<{ A: number; B: number }>({ A: 0, B: 0 });
  const sess = useMatchSession();
  // [insight] the assistant's order preset for the next timeout, and a replay instant to open the live view at
  const [ordersPreset, setOrdersPreset] = useState<TeamOrder | null>(null);
  const [seekTo, setSeekTo] = useState<{ tMs: number } | null>(null);
  // [comps] Quick-match sandbox only (not a series map, whose comps the series host owns): our chosen
  // comp (null = the engine's own pick) and the comps shown on the loading screen before the sim has
  // picked. The opponent's comp is the AI coach's pick (opponentComp), computed on the desktop from the
  // team's taste the same way the engine would, and passed to the engine as its existing `comps.B`
  // argument (engine default path unchanged; byte-identical to the engine picking it itself).
  const sandbox = !series;
  const compSelectOn = engineFlagPrefs().compSelection;
  const [myComp, setMyComp] = useState<string[] | null>(null);
  const [opponentComp, setOpponentComp] = useState<string[] | null>(null);
  const [loadComps, setLoadComps] = useState<{ A: string[] | null; B: string[] | null } | null>(null);
  const [compOpen, setCompOpen] = useState(false);

  const interactive = mode === 'interactive';
  const matchForView = interactive ? sess.match : match;
  const replay = ctx.replay;
  const refOf = (name: string) => { const x = allTeams.find((y) => y.name === name); return { id: x?.teamId ?? name, name }; };
  const lastRound = matchForView?.rounds[matchForView.rounds.length - 1];
  const hasPerception = !!(replay?.perception && replay.perception.length > 0);
  const povName = (i: number) => matchForView?.teams[i === 0 ? 'A' : 'B']?.name ?? t(i === 0 ? 'md.povName.our' : 'md.povName.opp');
  // [series] teams / seed are fixed by the series, and a map is played once.
  const busyControls = running || sess.busy || (!!series && (match !== null || (sess.state?.finished ?? false)));
  const lockSetup = !!series;
  const optsChanged = !opponentMemory || minThrow.A > 0 || minThrow.B > 0 || mgrExperimental;
  // Only non-default choices are sent, so a default match is the engine's own default config.
  const matchOptions = (): MatchOptions | undefined => {
    const teams: Record<string, number> = {};
    if (minThrow.A > 0) teams[refOf(teamA).id] = minThrow.A;
    if (minThrow.B > 0) teams[refOf(teamB).id] = minThrow.B;
    // engine flags behind this machine's developer toggles (renderer/engine-flags.ts — the same flags the
    // series and the career send): per-map comp choice ON, abilities (+ mechanics) off, the IGL utility
    // call and the drawn weapon ON. Only non-default values are sent.
    // [comps] the manager's / AI coach's comps for this sandbox match: our pick when the user chose one,
    // and the opponent's AI pick (desktop-selected, passed as the engine's own `comps` argument). Only in
    // the quick-match sandbox with comp selection on; a series map's comps come from the series host.
    const comps = sandbox && compSelectOn
      ? { ...(myComp ? { A: myComp } : {}), ...(opponentComp ? { B: opponentComp } : {}) }
      : {};
    const o: MatchOptions = {
      ...(opponentMemory ? {} : { opponentMemory: false }),
      ...(mgrExperimental ? { moodEffects: true, aiManager: true, timeoutsPerHalf: 1 } : {}),
      ...(Object.keys(teams).length > 0 ? { minThrowRates: { teams } } : {}),
      ...engineFlags(),
      ...(Object.keys(comps).length > 0 ? { comps } : {}),
    };
    return Object.keys(o).length > 0 ? o : undefined;
  };
  const setThrow = (slot: 'A' | 'B', raw: string) => {
    const v = Number(raw);
    setMinThrow((m) => ({ ...m, [slot]: Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0 }));
  };

  // [comps] A team's comp the engine would field here (match-runner teamCompOptions): the raw match seed
  // and the team's slot, exactly as the one-shot / interactive engine run derives it (no seedKey). So the
  // opponent pick equals the engine's own, and the loading screen shows the real five.
  const predictComp = async (team: { id: string }, salt: 'A' | 'B'): Promise<string[] | null> => {
    try { return (await bridge.compOptions({ teamId: team.id, map: mapId, seed, salt })).pick; } catch { return null; }
  };

  // The opponent's AI-coach comp for the sandbox (desktop layer): recomputed whenever the match-up, map
  // or seed changes. Our own pick is reset when the team or map changes (it may not be fieldable there).
  useEffect(() => {
    if (runtime !== 'electron' || !sandbox || !compSelectOn) { setOpponentComp(null); return; }
    let alive = true;
    void predictComp(refOf(teamB), 'B').then((c) => { if (alive) setOpponentComp(c); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sandbox, compSelectOn, teamB, mapId, seed]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setMyComp(null); }, [teamA, mapId]);

  // In interactive mode, mirror the session's live replay into shared ctx (Dev etc.).
  useEffect(() => { if (interactive && sess.replay) ctx.setReplay(sess.replay); }, [interactive, sess.replay, ctx]);
  // (Auto-play now lives in LiveMatch: it advances once the round has been watched.)
  // [manager] Something needs a call (0-4 run, broken economy, a player tilting, half-time):
  // stop auto-play and open the manager drawer — once per round's set of alerts.
  const alerts = ourAlerts(sess.state);
  const alertsKey = alertKey(alerts);
  useEffect(() => {
    if (!alertsKey || alertsKey === pausedFor) return;
    setPausedFor(alertsKey);
    setAutoPlay(false);
    setMgrOpen(true);
  }, [alertsKey, pausedFor]);

  /** The model pack's bodies / arms / skill props for the agents this map actually fields (both comps);
   *  the base preload covered the fixed comp. Bounded wait: the cams load the rest lazily. */
  function preloadCompModels(comps: { A: string[]; B: string[] } | undefined): Promise<void> {
    if (!comps || !gfx.cams3d) return Promise.resolve();
    const job = import('./matchday/pack-preload.ts').then((m) => m.preloadPackForMatch(gfx.quality, compAgents(comps))).catch(() => undefined);
    return Promise.race([job, new Promise<void>((res) => setTimeout(res, 15000))]);
  }

  async function runMatch() {
    setRunning(true); setPct(0); setLog([]); setMatch(null); setSimStep(null); setRunError(null); setLoadPhase('work');
    // [comps] the five each team will field, shown on the loading screen while the sim runs. Our pick (or
    // the engine's own, predicted), and the opponent's AI-coach pick — the same the engine would field.
    if (sandbox && compSelectOn && runtime === 'electron') {
      void Promise.all([myComp ?? predictComp(refOf(teamA), 'A'), opponentComp ?? predictComp(refOf(teamB), 'B')])
        .then(([a, b]) => setLoadComps({ A: a, B: b }));
    } else setLoadComps(null);
    // the live view's assets (3D map for the team cams, minimap) load alongside the simulation
    const assets = preloadMatchAssets(mapId, 20000, gfx.cams3d, gfx.quality);
    try {
      const res = await bridge.runSimulation(
        { mapId, seed, rounds: 13, teamA: refOf(teamA), teamB: refOf(teamB), options: matchOptions(), ...(series ? { seriesGame: true } : {}) },
        (p) => {
          setPct(p.pct);
          if (p.round != null && p.score) setSimStep({ round: p.round, a: p.score.A, b: p.score.B });
          if (p.message) setLog((l) => [...l.slice(-3), p.message!]);
        },
      );
      setLoadPhase('assets');
      await Promise.all([assets, preloadCompModels(res.match?.comps)]);
      if (res.match?.comps) saveRecentComps(compAgents(res.match.comps)); // [comps] ★ targets in the import wizard
      ctx.setReplay(res.replay as Replay);
      setMatch(res.match ?? null);
      setSource(res.source);
      setTab('match'); setImmersive(true);
    } catch (e) { setRunError((e as Error).message); setLog((l) => [...l, `⚠ ${(e as Error).message}`]); } finally { setRunning(false); setLoadPhase(null); }
  }

  async function startInteractive() {
    setTab('match'); setAutoPlay(loadPrefs().auto); setOrdersOpen(false); setSource('match-runner'); setImmersive(true);
    setSessPreparing(true); setLoadPhase('work');
    // [comps] show the five each team will field while the session starts (same as the one-shot path)
    if (sandbox && compSelectOn && runtime === 'electron') {
      void Promise.all([myComp ?? predictComp(refOf(teamA), 'A'), opponentComp ?? predictComp(refOf(teamB), 'B')])
        .then(([a, b]) => setLoadComps({ A: a, B: b }));
    } else setLoadComps(null);
    const assets = preloadMatchAssets(mapId, 20000, gfx.cams3d, gfx.quality);
    try {
      const enginePlan = series ? undefined : planForEngine(plan); // [manager] a series map uses the series' own setup
      const scouting = !series && plan.useScouting && report && report.them.id === refOf(teamB).id ? { logs: report.logs } : undefined;
      const s0 = await sess.start({ mapId, seed, teamA: refOf(teamA), teamB: refOf(teamB), aiTeams: ['B'], options: matchOptions(), ...(series ? { seriesGame: true } : {}), ...(enginePlan ? { plan: enginePlan } : {}), ...(scouting ? { scouting } : {}) });
      if (s0?.comps) saveRecentComps(compAgents(s0.comps)); // [comps] ★ targets in the import wizard
      setLoadPhase('assets');
      await Promise.all([assets, preloadCompModels(s0?.comps)]);
    } finally { setSessPreparing(false); setLoadPhase(null); }
  }
  async function callTimeout() { await sess.callTimeout('A'); setOrdersOpen(true); }
  async function confirmOrders(order: TeamOrder) { await sess.setOrders('A', order); setOrdersOpen(false); setOrdersPreset(null); }
  // [insight] the assistant's suggestion → the existing lever: a manager shout / strategy, else a timeout with the order preset
  function insightAction(a: SuggestedAction) {
    const st0 = sess.state;
    if (a.kind === 'shout' && st0?.manager) { void sess.setShouts('A', a.shouts); return; }
    if (a.kind === 'strategy' && st0?.manager) { void sess.setStrategy('A', { ...(a.attack ? { attack: a.attack } : {}), ...(a.defense ? { defense: a.defense } : {}), rounds: a.rounds }); return; }
    const order: TeamOrder = a.kind === 'timeout' ? a.order : a.kind === 'strategy' ? { strategy: a.attack ?? a.defense } : {};
    setOrdersPreset(order);
    void callTimeout();
  }

  const engineLabel = source === 'match-runner' ? t('md.engine.matchRunner')
    : source ? t('md.engine.fallback', { src: source }) : (runtime === 'electron' ? t('md.engine.default') : t('md.engine.stub'));
  const st = sess.state;
  const insightActions: InsightActions | null = interactive && st ? {
    onAction: insightAction,
    busy: sess.busy,
    can: {
      strategy: !!st.manager && !st.finished,
      shout: !!st.manager && !st.finished,
      timeout: !st.finished && st.timeoutsRemaining.A > 0 && !st.timeoutActive.A && (st.manager ? st.manager.timeoutsLeftThisHalf.A > 0 : true),
    },
  } : null;
  // [insight] post-match: the match timeline (map geometry for the kill zones) and the handles
  const reviewNames = { A: series?.names?.A ?? rosterHandles(matchForView?.teams.A.id), B: series?.names?.B ?? rosterHandles(matchForView?.teams.B.id) };
  const reviewInput: InsightInput | null = useMemo(() => {
    if (tab !== 'review' || !matchForView || !replay) return null;
    return { match: matchForView, rounds: buildTimeline(replay, matchForView, preparedMapGeometry(mapId).nav).rounds, replay, our: 'A' };
  }, [tab, matchForView, replay, mapId]);
  const openAt = (tMs: number) => { setSeekTo({ tMs }); setTab('match'); setImmersive(true); };

  // Live view: full-window, replaces the shell while a match is being played or watched.
  const liveAvailable = interactive ? sess.active : !!replay && source !== '';
  if (immersive && tab === 'match' && liveAvailable && !sessPreparing) {
    return (
      <>
      {/* [series] the live view replaces the setup screen, so the way back to the series lives here too */}
      {series && (
        <div className="ser-mdbanner ser-live" data-testid="series-md-banner-live"
          style={{ position: 'fixed', bottom: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 50 }}>
          <b>{series.label}</b>
          <button className="md-run" onClick={series.onReturn} disabled={running || sess.busy} data-testid="series-return">{series.returnLabel}</button>
        </div>
      )}
      <LiveMatch
        mapId={mapId}
        replay={interactive ? sess.replay : replay}
        match={matchForView}
        teams={matchForView?.teams ?? { A: refOf(teamA), B: refOf(teamB) }}
        {...(series?.names ? { names: series.names } : {})}
        sourceLabel={engineLabel}
        session={interactive && st ? {
          state: st, busy: sess.busy, error: sess.error, feed: sess.feed, timeoutLog: sess.timeoutLog, ordersOpen,
          onNext: () => { void sess.playNext(); },
          onTimeout: () => { setOrdersPreset(null); void callTimeout(); },
          onConfirmOrders: (o) => { void confirmOrders(o); },
          onCancelOrders: () => { setOrdersOpen(false); setOrdersPreset(null); },
          ordersPreset,
        } : null}
        insightActions={insightActions}
        seekTo={seekTo}
        autoPlay={autoPlay} onAutoPlay={chooseAutoPlay}
        onExit={() => { setImmersive(false); setSeekTo(null); }}
        onReview={matchForView ? () => { setImmersive(false); setTab('review'); } : null}
        managerOverlay={interactive && st?.manager ? (
          <ManagerPanel
            state={st} busy={sess.busy} open={mgrOpen || talkPending(st.manager)} onOpen={setMgrOpen} alerts={alerts} reactions={sess.talkReactions}
            onShouts={(s) => { void sess.setShouts('A', s); }}
            onStrategy={(s) => { void sess.setStrategy('A', s); }}
            onTimeout={() => { setMgrOpen(false); void callTimeout(); }}
            onTalk={(k) => { void sess.teamTalk('A', k); }}
          />
        ) : undefined}
      />
      </>
    );
  }

  // Loading / failure surfaces: shown only while the work is pending or until the error is dismissed.
  const sessStarting = interactive && (sessPreparing || (sess.busy && !sess.active));
  const sessStartError = interactive && !sess.active && sess.error && sess.error !== dismissedSessError ? sess.error : null;
  const versus = `${teamA} vs ${teamB}`;
  // The line-ups on the loading screen: the session's real comps once it has started, else the comps we
  // computed for this run (our pick / the engine's predicted pick, and the opponent's AI-coach pick). If
  // nothing is known yet: no agents when comp selection is on (the engine has not picked), the fixed comp
  // when it is off.
  const loadComp = (team: 'A' | 'B'): readonly string[] | null | undefined =>
    (interactive ? sess.state?.comps?.[team] : undefined) ?? loadComps?.[team] ?? (compSelectOn ? null : undefined);

  return (
    <div className="matchday">
      {running && (
        <MatchLoadScreen map={mapDisplayName(mapId)} mode={t('load.sim.title')} ally={{ ...refOf(teamA), side: 'attack', comp: loadComp('A') }} enemy={{ ...refOf(teamB), side: 'defense', comp: loadComp('B') }}
          progress={loadPhase === 'assets' ? 1 : simStep ? pct : null}
          steps={loadPhase === 'assets' ? t('load.assets.preparing') : simStep ? t('load.sim.steps', { n: simStep.round, a: simStep.a, b: simStep.b }) : t('load.sim.starting')} />
      )}
      {!running && runError && (
        <LoadingScreen cover="window" title={t('load.sim.failed')} error={runError} onRetry={() => { void runMatch(); }} onDismiss={() => setRunError(null)} />
      )}
      {sessStarting && (
        <MatchLoadScreen map={mapDisplayName(mapId)} mode={t('load.session.title')} ally={{ ...refOf(teamA), side: 'attack', comp: loadComp('A') }} enemy={{ ...refOf(teamB), side: 'defense', comp: loadComp('B') }}
          progress={null} steps={loadPhase === 'assets' ? t('load.assets.preparing') : t('load.session.steps')} />
      )}
      {!sessStarting && sessStartError && (
        <LoadingScreen cover="window" title={t('load.session.failed')} error={sessStartError} onRetry={() => { void startInteractive(); }} onDismiss={() => setDismissedSessError(sessStartError)} />
      )}
      <div className="md-main">
        {series && (
          <div className="ser-mdbanner" data-testid="series-md-banner">
            <b>{series.label}</b>
            {series.note && <span className="muted small"><Icon name="info" size={11} /> {series.note}</span>}
            {series.plan && <span className="md-planbadge small" data-testid="md-plan">{t(`ser.plan.${series.plan}`, { map: series.map })}</span>}
            <button className="md-run" onClick={series.onReturn} disabled={running || sess.busy} data-testid="series-return">{series.returnLabel}</button>
          </div>
        )}
        <div className="md-teamsel">
          <select value={teamA} onChange={(e) => setTeamA(e.target.value)} disabled={busyControls || sess.active || lockSetup} data-testid="team-a">
            {allTeams.map((x) => <option key={x.teamId} value={x.name}>{x.name}</option>)}
          </select>
          <span className="vs">vs</span>
          <select value={teamB} onChange={(e) => setTeamB(e.target.value)} disabled={busyControls || sess.active || lockSetup} data-testid="team-b">
            {allTeams.map((x) => <option key={x.teamId} value={x.name}>{x.name}</option>)}
          </select>
          <label className="md-map">{t('md.map')}
            <select value={mapId} onChange={(e) => setQuickMap(e.target.value as MapId)} disabled={busyControls || sess.active || lockSetup} data-testid="map-select">
              {MAP_IDS.map((id) => <option key={id} value={id}>{mapDisplayName(id)}</option>)}
            </select>
          </label>
          {!series?.career && <label className="md-seed">{t('md.seed')} <input type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value))} disabled={busyControls || sess.active || lockSetup} /></label>}
          {!series?.career && <button className={`md-optsbtn ${optsOpen ? 'on' : ''}`} onClick={() => setOptsOpen((v) => !v)} data-testid="match-options-toggle" aria-expanded={optsOpen}>
            <Icon name="debug" size={13} /> {t('md.opts.toggle')}{optsChanged && <span className="md-optsdot" data-testid="match-options-changed" title={t('md.opts.changed')}>●</span>}
          </button>}
          {sandbox && compSelectOn && <button className={`md-optsbtn ${compOpen ? 'on' : ''}`} onClick={() => setCompOpen((v) => !v)} data-testid="match-comp-toggle" aria-expanded={compOpen}>
            {t('md.comp.toggle')}{myComp && <span className="md-optsdot" data-testid="match-comp-set" title={t('md.comp.ours')}>●</span>}
          </button>}
          <div className="md-modetoggle" data-testid="md-mode">
            <button className={!interactive ? 'on' : ''} onClick={() => setMode('oneshot')} disabled={sess.active} data-testid="mode-oneshot">{t('md.mode.oneshot')}</button>
            <button className={interactive ? 'on' : ''} onClick={() => setMode('interactive')} disabled={running} data-testid="mode-interactive">{t('md.mode.interactive')}</button>
          </div>
          {!interactive ? (
            <button className="md-run" onClick={runMatch} disabled={busyControls} data-testid="run-match">
              {running ? t('md.simulating', { pct: Math.round(pct * 100) }) : t('md.run')}
            </button>
          ) : !sess.active ? (
            <button className="md-run" onClick={startInteractive} disabled={busyControls} data-testid="start-interactive">{t('md.sess.start')}</button>
          ) : (
            <button className="ord-cancel" onClick={() => { setAutoPlay(false); void sess.stop(); }} data-testid="session-stop">{t('md.sess.stop')}</button>
          )}
        </div>

        {/* pre-match options: opponent memory + per-team minimum throw rate */}
        {optsOpen && !series?.career && (
          <div className="md-opts" data-testid="match-options">
            <label className="md-opt">
              <input type="checkbox" checked={opponentMemory} onChange={(e) => setOpponentMemory(e.target.checked)} disabled={busyControls || sess.active} data-testid="opt-memory" />
              <b>{t('md.opts.memory')}</b>
              <span className="muted small">{t('md.opts.memory.hint')}</span>
            </label>
            <div className="md-opt">
              <b>{t('md.opts.throw')}</b>
              {(['A', 'B'] as const).map((s) => (
                <label key={s} className="md-optnum">{s === 'A' ? teamA : teamB}
                  <input type="number" min={0} max={1} step={0.005} value={minThrow[s]} onChange={(e) => setThrow(s, e.target.value)} disabled={busyControls || sess.active} data-testid={`opt-throw-${s}`} />
                </label>
              ))}
              <span className="muted small">{t('md.opts.throw.hint')}</span>
            </div>
            <label className="md-opt">
              <input type="checkbox" checked={mgrExperimental} onChange={(e) => setMgrExperimental(e.target.checked)} disabled={busyControls || sess.active} data-testid="opt-manager-experimental" />
              <b>{t('md.opts.mgr')}</b>
              <span className="muted small">{t('md.opts.mgr.hint')}</span>
            </label>
            <div className="md-optfoot">
              <button className="ord-cancel" onClick={() => { setOpponentMemory(true); setMinThrow({ A: 0, B: 0 }); setMgrExperimental(false); }} disabled={!optsChanged || busyControls || sess.active} data-testid="opt-reset">{t('md.opts.reset')}</button>
              {sess.active && <span className="muted small">{t('md.opts.locked')}</span>}
            </div>
          </div>
        )}

        {/* [comps] quick-match comp picker: our five (or the engine's), and the opponent coach AI's five */}
        {compOpen && sandbox && compSelectOn && (
          <div className="md-opts md-comp" data-testid="match-comp">
            <div className="md-comp-ours">
              <div className="attr-grouplabel">{t('md.comp.ours')} · {teamA}</div>
              <CompPicker compact testId="md-comp-picker" disabled={busyControls || sess.active}
                request={{ teamId: refOf(teamA).id, map: mapId, seed, salt: 'A' }}
                seats={rosterHandles(refOf(teamA).id)} value={myComp} onChange={(a) => setMyComp(a)} />
            </div>
            <div className="md-comp-opp" data-testid="md-comp-opp">
              <div className="attr-grouplabel">{t('md.comp.opp')} · {teamB} <span className="cp-aitag">{t('md.comp.oppCoach')}</span></div>
              {opponentComp ? (
                <span className="cp-five">{opponentComp.map((a, i) => (
                  <span key={i} className={`cp-agent r-${(AGENT_KITS[flatAgent(a)]?.role ?? '').toLowerCase()}`} title={AGENT_KITS[flatAgent(a)]?.name ?? a} data-agent={flatAgent(a)}>
                    <span className="cp-face"><AgentPortrait slug={a} size={40} />{AGENT_KITS[flatAgent(a)] && <RoleIcon role={AGENT_KITS[flatAgent(a)]!.role} size={12} className="cp-role" />}</span>
                    <span className="cp-aname">{AGENT_KITS[flatAgent(a)]?.name ?? a}</span>
                  </span>
                ))}</span>
              ) : <p className="muted small">{t('md.comp.oppLoading')}</p>}
            </div>
            <p className="muted small cp-foot">{t('md.comp.hint')}</p>
          </div>
        )}

        {/* [manager] pre-match opponent report + match plan (interactive matches outside a series) */}
        {interactive && !series && (
          <div className="md-prep">
            <button className={`md-optsbtn ${prepOpen ? 'on' : ''}`} onClick={() => setPrepOpen((v) => !v)} aria-expanded={prepOpen} data-testid="prematch-toggle">
              {t('pre.toggle')}{planForEngine(plan) && <span className="md-optsdot" title={t('md.opts.changed')}>●</span>}
            </button>
            {prepOpen && (
              <PrematchPanel us={refOf(teamA)} them={refOf(teamB)} seed={seed} disabled={busyControls || sess.active}
                plan={plan} onPlan={setPlan} report={report} onReport={setReport} />
            )}
          </div>
        )}

        {matchForView && (
          <div className="md-tabs" data-testid="md-tabs">
            <button className={tab === 'match' ? 'on' : ''} onClick={() => setTab('match')} data-testid="tab-match">{t('md.tab.match')}</button>
            <button className={tab === 'review' ? 'on' : ''} onClick={() => setTab('review')} data-testid="tab-review">{t('md.tab.review')}</button>
          </div>
        )}

        {tab === 'review' && matchForView ? (
          <>
            {interactive && sess.managerResult && <PostMatchSummary result={sess.managerResult} teams={matchForView.teams} />}
            <ReviewPanel match={matchForView} replay={replay} timeoutLog={interactive ? sess.timeoutLog : []} names={reviewNames.A}
              top={reviewInput ? (
                <>
                  <MatchReport input={reviewInput} names={reviewNames} teams={matchForView.teams} onSeek={liveAvailable ? (tMs) => openAt(tMs) : null} />
                  <section className="rev-card" data-testid="rev-insight">
                    <div className="attr-grouplabel">{t('ins.sheet.title')}</div>
                    <InsightPanel input={reviewInput} names={reviewNames} teams={matchForView.teams} mapId={mapId} testId="rev-insight-panel" />
                  </section>
                </>
              ) : null}
              roundExtra={reviewInput ? (n) => { const r = reviewInput.rounds.find((x) => x.roundNum === n); return r ? <RoundWhy round={r} input={reviewInput} names={reviewNames} teams={matchForView.teams} /> : null; } : undefined} />
          </>
        ) : (
          <MatchHub
            match={matchForView} session={interactive ? st : null} engineLabel={engineLabel}
            log={log} error={sess.error} canOpen={liveAvailable} onOpen={() => { setTab('match'); setImmersive(true); }}
          />
        )}
      </div>

      {tab !== 'review' && (
      <aside className="md-side">
        <section className="md-card" data-testid="economy-panel">
          <h3>{t('md.econ.title')} {lastRound ? <span className="pill">R{lastRound.roundNumber}</span> : <span className="pill synth">—</span>}</h3>
          {lastRound ? (['A', 'B'] as const).map((s) => (
            <div key={s} className="econ-team">
              <b>{matchForView!.teams[s].name}</b>
              <span className="econ-credits">{lastRound.economy[s].credits}c</span>
              <span className={`buy-badge buy-${lastRound.buys[s].tier}`}>{t(`buy.${lastRound.buys[s].tier}`)}</span>
            </div>
          )) : <div className="row small muted">{t('md.econ.run')}</div>}
          {lastRound && <div className="save-alert">{t('md.econ.buys', { a: matchForView!.teams.A.name, aw: lastRound.buys.A.weapon, b: matchForView!.teams.B.name, bw: lastRound.buys.B.weapon })} <span className="muted small">{t('md.econ.engine')}</span></div>}
        </section>

        <section className="md-card" data-testid="ult-panel">
          <h3>{t('md.ult.title')} {lastRound ? <span className="pill">R{lastRound.roundNumber}</span> : <span className="pill synth">—</span>}</h3>
          {lastRound ? (['A', 'B'] as const).map((s) => (
            <div key={s} className="ult-team">
              <b>{matchForView!.teams[s].name}</b>
              <span className="ult-pts">{t('md.ult.pts', { n: lastRound.economy[s].ultPoints })}</span>
            </div>
          )) : <div className="row small muted">{t('md.ult.run')}</div>}
        </section>

        {/* coach note: OUR call in the last round of THIS match (RoundRecord.decisions); hidden before a round is played */}
        {lastRound?.decisions?.plans?.A && (
          <section className="md-card coachnote" data-testid="coach-note">
            <h3>{t('md.coach.title')} <span className="pill">R{lastRound.roundNumber}</span></h3>
            <p className="note">
              {t('md.coach.call', { side: t(lastRound.attacker === 'A' ? 'tac.attack' : 'tac.defense'), action: strategyLabel(t, lastRound.decisions.plans.A.opening) })}
              {lastRound.decisions.plans.A.revisions.length > 0 && <> {t('md.coach.revised', { n: lastRound.decisions.plans.A.revisions.length, to: strategyLabel(t, lastRound.decisions.plans.A.strategy) })}</>}
              {' '}<b className={lastRound.winner === 'A' ? 'form-up' : 'form-down'}>{t(lastRound.winner === 'A' ? 'rev.win' : 'rev.loss')}</b>
            </p>
          </section>
        )}
      </aside>
      )}
    </div>
  );
}
