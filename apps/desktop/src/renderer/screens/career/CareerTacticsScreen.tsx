// Career tactics (FM's tactics screen): the manager's game plan per map, saved in the career and
// played by the engine on every map of every series of the manager's team (career/tactics.ts →
// SeriesStartRequest.plans → match-runner plansByMap). Each control says, in one line, which engine
// lever it moves. The next opponent's report (simulated film read through the scouting model) can
// seed the site preferences.
import { useState } from 'react';
import type { AttackStrategy, DefenseStrategy, MatchPlan, OpponentReportView } from '../../../shared/manager.ts';
import { useT, type TFn } from '../../i18n/index.tsx';
import { setMapComp, setMapPlan, useCareer } from '../../career/session.ts';
import { lineupFor, matchRoster, nextUserFixture, seriesRequest } from '../../career/world.ts';
import { CompPicker } from '../../ui/CompPicker.tsx';
import { opponentOf, teamName } from '../../career/view.ts';
import { ALL_MAPS, BOOK_ATTACK, BOOK_DEFENSE, TACTICS_MAP_POOL, bookShares, leverCount, mapCompOf, planForMap, seriesComps, tacticsOf } from '../../career/tactics.ts';
import { bridge, runtime } from '../../platform.ts';
import { reportHeadlines } from '../../matchday/manager.ts';
import { RoleChip, VlHead, VlPanel, VlTabs } from '../../ui/vl.tsx';
import './tactics.css';

type Side = 'attack' | 'defense';

function EngineNote({ k, t }: { k: string; t: TFn }) {
  return <div className="tx-engine" title={t('tx.engine.title')}>{t(`tx.engine.${k}`)}</div>;
}

function Book<K extends string>({ side, keys, weights, onChange, t }: { side: Side; keys: readonly K[]; weights: Partial<Record<K, number>> | undefined; onChange: (w: Partial<Record<K, number>>) => void; t: TFn }) {
  const shares = bookShares(weights);
  const igl = Object.keys(shares).length === 0;
  return (
    <div className="tx-book" data-testid={`tx-book-${side}`}>
      {keys.map((k) => {
        const v = weights?.[k] ?? 0;
        const share = shares[k] ?? 0;
        return (
          <div key={k} className={`tx-call ${v > 0 ? 'on' : ''}`}>
            <span className="tx-call-name">{t(`ostrat.${k}`)}</span>
            <input type="range" min={0} max={10} step={1} value={v} onChange={(e) => onChange({ ...(weights ?? {}), [k]: Number(e.target.value) })}
              aria-label={t(`ostrat.${k}`)} data-testid={`tx-w-${k}`} />
            <span className="tx-call-share"><span style={{ width: `${Math.round(share * 100)}%` }} /></span>
            <span className="vl-num tx-call-pct">{igl ? '—' : `${Math.round(share * 100)}%`}</span>
          </div>
        );
      })}
      <div className="tx-bookfoot">
        {igl ? <span className="tx-igl" data-testid={`tx-igl-${side}`}>{t('tx.book.igl')}</span> : <button className="ord-cancel" onClick={() => onChange({})} data-testid={`tx-clear-${side}`}>{t('tx.book.clear')}</button>}
      </div>
    </div>
  );
}

export function CareerTacticsScreen() {
  const t = useT();
  const cs = useCareer();
  const c = cs.career!;
  const [map, setMap] = useState<string>(ALL_MAPS);
  const [report, setReport] = useState<OpponentReportView | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const plans = tacticsOf(c).plans;
  const { plan: effective, source } = map === ALL_MAPS ? { plan: plans[ALL_MAPS] ?? {}, source: plans[ALL_MAPS] ? 'map' as const : 'none' as const } : planForMap(c, map);
  const own = map === ALL_MAPS ? plans[ALL_MAPS] : plans[map];
  const plan: MatchPlan = own ?? effective;
  const set = (patch: Partial<MatchPlan>) => setMapPlan(map, { ...plan, ...patch });
  const team = c.world.teams[c.userTeamId]!;
  const squad = [...team.roster, ...team.academy].map((id) => c.world.players[id]!).filter(Boolean);
  const next = nextUserFixture(c);
  const opp = next ? opponentOf(c, next) : null;
  // [comps] today's five in lineup order (seat i = lineup player i) and the engine's view of them
  const lineup = lineupFor(c, c.userTeamId);
  const seats = lineup.map((id) => c.world.players[id]?.handle ?? id);
  const compSeed = next ? seriesRequest(c, next).seed : c.seed;
  const compsSet = Object.keys(seriesComps(c)).length;

  async function buildReport() {
    if (!opp) return;
    setBusy(true); setErr(null);
    try {
      setReport(await bridge.prematchReport({ us: { id: c.userTeamId, name: teamName(c, c.userTeamId) }, them: { id: opp, name: teamName(c, opp) }, map: map === ALL_MAPS ? 'Ascent' : map, seed: next ? Number(next.id.replace(/\D/g, '').slice(-6) || 7) : 7, analyst: 0.6 }));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  const lean = (key: 'attackLean' | 'defenseLean') => {
    const v = plan[key];
    return (
      <div className="tx-row">
        <select value={v?.site ?? ''} onChange={(e) => set({ [key]: e.target.value ? { site: e.target.value as 'A' | 'B', strength: v?.strength || 5 } : null })} data-testid={`tx-${key}-site`}>
          <option value="">{t('tx.lean.none')}</option><option value="A">A</option><option value="B">B</option>
        </select>
        {v && <input type="range" min={1} max={10} value={v.strength} onChange={(e) => set({ [key]: { site: v.site, strength: Number(e.target.value) } })} data-testid={`tx-${key}-strength`} aria-label={t('pre.plan.strength')} />}
        {v && <span className="vl-num">{v.strength}</span>}
      </div>
    );
  };
  const pick = <T extends string>(value: T | undefined, options: readonly T[], label: (o: T) => string, onPick: (v: T | undefined) => void, testId: string, none = t('tx.igl')) => (
    <select value={value ?? ''} onChange={(e) => onPick((e.target.value || undefined) as T | undefined)} data-testid={testId}>
      <option value="">{none}</option>
      {options.map((o) => <option key={o} value={o}>{label(o)}</option>)}
    </select>
  );

  const tabs = [{ id: ALL_MAPS, label: t('tx.map.all'), dot: !!plans[ALL_MAPS] }, ...TACTICS_MAP_POOL.map((m) => ({ id: m as string, label: m, dot: !!plans[m] || !!mapCompOf(c, m) }))];

  return (
    <div className="pad tx" data-testid="career-tactics">
      <VlHead kicker={t('tx.kicker')} title={t('tx.title')}
        sub={next && opp ? t('tx.sub.next', { team: teamName(c, opp), date: next.date }) : t('tx.sub.none')}>
        <span className="tx-count vl-label" data-testid="tx-maps-set">{t('tx.mapsSet', { n: Object.keys(plans).length })}</span>
        <span className="tx-count vl-label" data-testid="tx-comps-set">{t('tx.comp.set', { n: compsSet })}</span>
      </VlHead>
      <VlTabs tabs={tabs} value={map} onChange={(m) => { setMap(m); setReport(null); }} testId="tx-map" />
      <div className="tx-status small" data-testid="tx-source">
        {map === ALL_MAPS ? t('tx.source.allHint')
          : source === 'map' ? t('tx.source.map', { map })
            : source === 'all' ? t('tx.source.all', { map }) : t('tx.source.none', { map })}
        {map !== ALL_MAPS && !own && <button className="ord-cancel" onClick={() => setMapPlan(map, { ...effective })} data-testid="tx-customize">{t('tx.customize')}</button>}
        {own && <button className="ord-cancel" onClick={() => setMapPlan(map, null)} data-testid="tx-reset">{map === ALL_MAPS ? t('tx.resetAll') : t('tx.reset')}</button>}
        <span className="muted">{t('tx.levers', { n: leverCount(plan) })}</span>
      </div>

      <div className="tx-grid">
        <VlPanel title={t('tx.comp')} note={map === ALL_MAPS ? undefined : `${t('tx.comp.note')} · ${map}`} bracket className="tx-span" testId="tx-panel-comp">
          {map === ALL_MAPS ? <p className="muted small" data-testid="tx-comp-allhint">{t('tx.comp.allHint')}</p> : (
            <CompPicker key={map} testId="tx-comp"
              request={{ teamId: c.userTeamId, map, roster: matchRoster(c, lineup), seed: compSeed, salt: 'A' }}
              seats={seats} value={mapCompOf(c, map)} onChange={(agents) => setMapComp(map, agents)} />
          )}
          <EngineNote k="comp" t={t} />
        </VlPanel>
        <VlPanel title={t('tx.book.attack')} note={t('tx.book.note')} bracket testId="tx-panel-attack">
          <Book side="attack" keys={BOOK_ATTACK} weights={plan.strategyBook?.attack} t={t}
            onChange={(w) => set({ strategyBook: { ...plan.strategyBook, attack: w as Partial<Record<AttackStrategy, number>> } })} />
          <EngineNote k="book" t={t} />
        </VlPanel>
        <VlPanel title={t('tx.book.defense')} note={t('tx.book.note')} bracket testId="tx-panel-defense">
          <Book side="defense" keys={BOOK_DEFENSE} weights={plan.strategyBook?.defense} t={t}
            onChange={(w) => set({ strategyBook: { ...plan.strategyBook, defense: w as Partial<Record<DefenseStrategy, number>> } })} />
          <EngineNote k="book" t={t} />
        </VlPanel>

        <VlPanel title={t('tx.sites')} testId="tx-panel-sites">
          <label className="tx-field"><span className="vl-label">{t('pre.plan.attackLean')}</span>{lean('attackLean')}</label>
          <label className="tx-field"><span className="vl-label">{t('pre.plan.defenseLean')}</span>{lean('defenseLean')}</label>
          <EngineNote k="lean" t={t} />
        </VlPanel>

        <VlPanel title={t('tx.eco')} testId="tx-panel-eco">
          <label className="tx-field"><span className="vl-label">{t('pre.plan.pistolAttack')}</span>
            {pick(plan.pistol?.attack, ['aExecute', 'bExecute', 'default'] as const, (o) => t(`ostrat.${o}`), (v) => set({ pistol: { ...plan.pistol, attack: v } }), 'tx-pistol-attack')}</label>
          <label className="tx-field"><span className="vl-label">{t('pre.plan.pistolDefense')}</span>
            {pick(plan.pistol?.defense, ['defaultHold', 'stackA', 'stackB'] as const, (o) => t(`ostrat.${o}`), (v) => set({ pistol: { ...plan.pistol, defense: v } }), 'tx-pistol-defense')}</label>
          <label className="tx-field"><span className="vl-label">{t('pre.plan.afterPistolLoss')}</span>
            {pick(plan.afterPistolLoss, ['save', 'force'] as const, (o) => t(`oecon.${o}`), (v) => set({ afterPistolLoss: v }), 'tx-after-pistol')}</label>
          <label className="tx-field"><span className="vl-label">{t('tx.ecoPolicy')}</span>
            {pick(plan.ecoPolicy, ['save', 'force'] as const, (o) => t(`tx.ecoPolicy.${o}`), (v) => set({ ecoPolicy: v }), 'tx-eco-policy', t('tx.ecoPolicy.auto'))}</label>
          <EngineNote k="eco" t={t} />
        </VlPanel>

        <VlPanel title={t('tx.roles')} testId="tx-panel-roles">
          {(['entry', 'lurker'] as const).map((r) => (
            <label key={r} className="tx-field"><span className="vl-label">{t(`tx.role.${r}`)}</span>
              <select value={plan.roles?.[r] ?? ''} onChange={(e) => set({ roles: { ...plan.roles, [r]: e.target.value || undefined } })} data-testid={`tx-role-${r}`}>
                <option value="">{t('tx.igl')}</option>
                {squad.map((p) => <option key={p.playerId} value={p.playerId}>{p.handle ?? p.playerId} · {p.role ?? '—'}</option>)}
              </select>
            </label>
          ))}
          <div className="tx-rolelist">
            {squad.filter((p) => plan.roles?.entry === p.playerId || plan.roles?.lurker === p.playerId).map((p) => (
              <span key={p.playerId} className="tx-pin"><b>{p.handle}</b><RoleChip role={p.role} /><span className="vl-label">{t(plan.roles?.entry === p.playerId ? 'tx.role.entry' : 'tx.role.lurker')}</span></span>
            ))}
          </div>
          <EngineNote k="roles" t={t} />
        </VlPanel>

        <VlPanel title={t('tx.style')} testId="tx-panel-style">
          <label className="tx-field"><span className="vl-label">{t('mgr.shout.tempo')}</span>
            {pick(plan.tempo === 'normal' ? undefined : plan.tempo, ['slow', 'fast'] as const, (o) => t(`mgr.tempo.${o}`), (v) => set({ tempo: v ?? 'normal' }), 'tx-tempo', t('mgr.tempo.normal'))}</label>
          <label className="tx-field"><span className="vl-label">{t('mgr.shout.risk')}</span>
            {pick(plan.risk === 'normal' ? undefined : plan.risk, ['less', 'more'] as const, (o) => t(`mgr.risk.${o}`), (v) => set({ risk: v ?? 'normal' }), 'tx-risk', t('mgr.risk.normal'))}</label>
          <label className="tx-field"><span className="vl-label">{t('mgr.shout.defense')}</span>
            {pick(plan.defense === 'normal' ? undefined : plan.defense, ['spread', 'stack'] as const, (o) => t(`mgr.defense.${o}`), (v) => set({ defense: v ?? 'normal' }), 'tx-defense', t('mgr.defense.normal'))}</label>
          <EngineNote k="style" t={t} />
        </VlPanel>

        <VlPanel title={opp ? t('tx.report', { team: teamName(c, opp) }) : t('tx.report.none')} className="tx-span" testId="tx-panel-report">
          {!opp ? <p className="muted small">{t('tx.sub.none')}</p> : runtime !== 'electron' ? <p className="muted small">{t('ser.needElectron')}</p> : (
            <>
              <div className="tx-row">
                <button className="md-run" onClick={() => void buildReport()} disabled={busy} data-testid="tx-report-build">{busy ? t('pre.report.building') : report ? t('pre.report.rebuild') : t('pre.report.build')}</button>
                <span className="muted small">{t('tx.report.map', { map: map === ALL_MAPS ? 'Ascent' : map })}</span>
                {report && <button className="ord-cancel" data-testid="tx-report-apply" onClick={() => set({
                  ...(report.suggestedPlan.attackLean ? { attackLean: report.suggestedPlan.attackLean } : {}),
                  ...(report.suggestedPlan.defenseLean ? { defenseLean: report.suggestedPlan.defenseLean } : {}),
                  ...(report.suggestedPlan.afterPistolLoss ? { afterPistolLoss: report.suggestedPlan.afterPistolLoss } : {}),
                })}>{t('pre.plan.useSuggested')}</button>}
              </div>
              {err && <div className="err small">{err}</div>}
              {report && (
                <ul className="tx-headlines" data-testid="tx-report">
                  {reportHeadlines(report).map((l, i) => <li key={i} className={l.thin ? 'thin' : ''}>{t(l.key, l.vars)}{l.thin && <span className="pre-thin"> {t('pre.thin')}</span>}</li>)}
                </ul>
              )}
              {!report && !busy && <p className="muted small">{t('pre.report.empty')}</p>}
            </>
          )}
        </VlPanel>
      </div>
    </div>
  );
}
