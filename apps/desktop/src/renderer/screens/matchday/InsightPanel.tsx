// Match insight (UX-8 + the assistant): the in-match stats tab — live box score, round-by-round
// economy, side / site win rates, the opening-duel map, the clutch log — and the assistant's
// analysis with a suggested lever per finding. Used as a sheet over the live view and inline in
// the post-match review. Every number comes from ../../matchday/insight.ts (pure, tested); this
// file lays it out in the shared VALORANT tokens and picks strings.
import { useMemo, useState, type ReactNode } from 'react';
import type { TeamOrder } from '../../../shared/ipc.ts';
import { mapTransform } from '../../../shared/maps.ts';
import { useT, type TFn } from '../../i18n/index.tsx';
import {
  assistantInsights, boxScore, clutchLog, economyRounds, openingByZone, openingDuels, ratesOf, sideSite,
  slotOfKey, teamOfKey, type Insight, type InsightInput, type Rate, type SuggestedAction,
} from '../../matchday/insight.ts';
import { agentOfSlot } from '../../matchday/roster.ts';
import { compOf } from '../../matchday/comps.ts';
import { AgentPortrait } from '../../game-assets/GameArt.tsx';
import { agentSkills } from '../../matchday/cards.ts';
import { parseAbilityId } from './ability-data.ts';
import { preparedMinimapUrl } from './assets.ts';
import { VlTabs } from '../../ui/vl.tsx';
import './insight.css';

export type Names = { A: string[]; B: string[] };
export type InsightTab = 'box' | 'econ' | 'sides' | 'openings' | 'clutch' | 'assistant';

/** Display name of a player key ("A3" → our third player's handle). */
export function nameFn(names: Names): (key: string) => string {
  return (key: string) => names[teamOfKey(key)]?.[slotOfKey(key) - 1] ?? key;
}
const pct = (r: Rate) => (r.played ? `${Math.round((100 * r.won) / r.played)}%` : '—');
const frac = (r: Rate) => `${r.won}/${r.played}`;
const fmt0 = (x: number | null) => (x === null ? '—' : String(Math.round(x)));

/** An ability id ("sova:Ability1") as the agent's ability name when the kit table knows it. */
export function abilityLabel(abilityId: string): string {
  const { slug, slot } = parseAbilityId(abilityId);
  const skill = agentSkills(slug).find((s) => s.slot.toLowerCase() === slot.toLowerCase());
  const agent = slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : '?';
  return skill ? `${agent} · ${skill.name}` : `${agent}${slot ? ` · ${slot}` : ''}`;
}

/** A suggested lever, said in words ("B 실행 2라운드", "리스크: 안전하게", "타임아웃: 세이브 · 엔트리 X"). */
export function actionText(t: TFn, a: SuggestedAction, nameOfSide: (sideId: string) => string): string {
  if (a.kind === 'strategy') return t('ins.act.strategy', { what: t(`ostrat.${a.attack ?? a.defense}`), n: a.rounds });
  if (a.kind === 'shout') return t('ins.act.shout', { what: Object.entries(a.shouts).map(([k, v]) => `${t(`mgr.shout.${k}`)} ${t(`mgr.${k}.${v}`)}`).join(' · ') });
  return t('ins.act.timeout', { what: orderParts(t, a.order, nameOfSide) || t('ins.act.talk') });
}
function orderParts(t: TFn, o: TeamOrder, nameOfSide: (sideId: string) => string): string {
  const parts: string[] = [];
  if (o.strategy) parts.push(t(`ostrat.${o.strategy}`));
  if (o.economy) parts.push(t(`oecon.${o.economy}`));
  if (o.tempo) parts.push(t(`otempo.${o.tempo}`));
  if (o.roles?.entry) parts.push(`${t('orders.entry')} ${nameOfSide(o.roles.entry)}`);
  if (o.roles?.lurker) parts.push(`${t('orders.lurker')} ${nameOfSide(o.roles.lurker)}`);
  return parts.join(' · ');
}

export interface InsightActions {
  onAction: (a: SuggestedAction) => void;
  /** Which levers are available right now (manager layer, timeouts left, between rounds). */
  can: { strategy: boolean; shout: boolean; timeout: boolean };
  /** The action is applied through a timeout when the manager lever is not there. */
  busy?: boolean;
}

export interface InsightPanelProps {
  input: InsightInput;
  names: Names;
  teams: { A: { name: string }; B: { name: string } };
  mapId: string;
  actions?: InsightActions | null;
  tab?: InsightTab;
  onTab?: (t: InsightTab) => void;
  /** Live view: the panel only covers the rounds watched so far. */
  liveNote?: boolean;
  testId?: string;
}

export function InsightPanel({ input, names, teams, mapId, actions, tab: tabProp, onTab, liveNote, testId = 'insight-panel' }: InsightPanelProps) {
  const t = useT();
  const [tabState, setTabState] = useState<InsightTab>(tabProp ?? 'box');
  const tab = tabProp ?? tabState;
  const setTab = (k: InsightTab) => { setTabState(k); onTab?.(k); };
  const name = useMemo(() => nameFn(names), [names]);
  const insights = useMemo(() => assistantInsights(input), [input]);
  const nRounds = input.rounds.filter((r) => r.summary && (input.upTo == null || r.roundNum <= input.upTo)).length;
  const tabs: Array<{ id: InsightTab; label: ReactNode; dot?: boolean }> = [
    { id: 'box', label: t('ins.tab.box') }, { id: 'econ', label: t('ins.tab.econ') }, { id: 'sides', label: t('ins.tab.sides') },
    { id: 'openings', label: t('ins.tab.openings') }, { id: 'clutch', label: t('ins.tab.clutch') },
    { id: 'assistant', label: <>{t('ins.tab.assistant')}{insights.length > 0 && <span className="ins-count">{insights.length}</span>}</>, dot: insights.some((x) => x.severity === 'high') },
  ];
  return (
    <div className="ins" data-testid={testId} data-rounds={nRounds}>
      <VlTabs tabs={tabs} value={tab} onChange={setTab} testId="ins-tab" />
      {liveNote && <div className="ins-note muted small">{t('ins.liveNote', { n: nRounds })}</div>}
      {nRounds === 0 ? <div className="ins-empty muted" data-testid="ins-empty">{t('ins.empty')}</div> : (
        <div className="ins-body">
          {tab === 'box' && <BoxTable t={t} input={input} name={name} teams={teams} />}
          {tab === 'econ' && <EconChart t={t} input={input} teams={teams} />}
          {tab === 'sides' && <SideSite t={t} input={input} teams={teams} />}
          {tab === 'openings' && <Openings t={t} input={input} name={name} mapId={mapId} />}
          {tab === 'clutch' && <Clutches t={t} input={input} name={name} />}
          {tab === 'assistant' && <Assistant t={t} insights={insights} name={name} names={names} actions={actions ?? null} />}
        </div>
      )}
    </div>
  );
}

// ── box score ─────────────────────────────────────────────────────────────────────────────────
function BoxTable({ t, input, name, teams }: { t: TFn; input: InsightInput; name: (k: string) => string; teams: InsightPanelProps['teams'] }) {
  const box = useMemo(() => boxScore(input), [input]);
  const our = input.our ?? 'A';
  return (
    <div data-testid="ins-box">
      {(['A', 'B'] as const).map((team) => (
        <div key={team} className={`ins-boxteam s-${team === our ? 'us' : 'them'}`}>
          <div className="ins-kicker">{teams[team].name}</div>
          <div className="dt-scroll">
            <table className="dt ins-table">
              <thead>
                <tr>
                  <th>{t('box.player')}</th>
                  <th className="n" title={t('ins.box.acs.hint')}>ACS</th>
                  <th className="n">K</th><th className="n">D</th><th className="n" title={t('ins.box.a.hint')}>A</th>
                  <th className="n">ADR</th><th className="n" title={t('ins.box.kast.hint')}>KAST</th>
                  <th className="n" title={t('ins.box.fk.hint')}>FB/FD</th>
                  <th className="n" title={t('ins.box.econ.hint')}>{t('ins.box.econ')}</th>
                  <th className="n" title={t('ins.box.util.hint')}>{t('ins.box.util')}</th>
                </tr>
              </thead>
              <tbody>
                {box.lines.filter((l) => l.team === team).map((l) => {
                  const r = ratesOf(l);
                  return (
                    <tr key={l.key} data-testid={`ins-box-row-${l.key}`}>
                      <td className="ins-who"><AgentPortrait slug={compOf(input.match.comps, l.team)[l.slot - 1] ?? null} size={18} shape="round" className="ins-face" /><b>{name(l.key)}</b> <span className="muted small">{agentOfSlot(l.slot, compOf(input.match.comps, l.team))?.name ?? ''}</span></td>
                      <td className="n strong">{fmt0(r.acs)}</td>
                      <td className="n">{l.kills}</td><td className="n muted">{l.deaths}</td><td className="n muted">{box.hasUtility ? l.assists : '—'}</td>
                      <td className="n">{fmt0(r.adr)}</td><td className="n">{Math.round(r.kast * 100)}%</td>
                      <td className={`n ${r.fkDiff > 0 ? 'form-up' : r.fkDiff < 0 ? 'form-down' : ''}`}>{l.firstKills}/{l.firstDeaths}</td>
                      <td className="n">{fmt0(r.econ)}</td>
                      <td className="n small">{box.hasUtility ? t('ins.box.utilCell', { c: l.util.casts, h: l.util.blinds, r: l.util.reveals }) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      <p className="muted small">{t('ins.box.note')}{!box.hasCombat && <> · {t('ins.box.noCombat')}</>}{!box.hasUtility && <> · {t('ins.box.noUtil')}</>}</p>
    </div>
  );
}

// ── economy ───────────────────────────────────────────────────────────────────────────────────
function EconChart({ t, input, teams }: { t: TFn; input: InsightInput; teams: InsightPanelProps['teams'] }) {
  const pts = useMemo(() => economyRounds(input), [input]);
  const our = input.our ?? 'A';
  const them = our === 'A' ? 'B' : 'A';
  const val = (p: (typeof pts)[number], s: 'A' | 'B') => p.loadout[s] ?? p.bank[s];
  const max = Math.max(5000, ...pts.flatMap((p) => [val(p, 'A'), val(p, 'B')]));
  const W = 760; const H = 200; const PAD = 30; const top = 16; const base = H - 34;
  const step = (W - PAD * 2) / Math.max(1, pts.length);
  const bw = Math.max(3, Math.min(14, step / 2 - 2));
  const y = (v: number) => base - (v / max) * (base - top);
  return (
    <div data-testid="ins-econ">
      <div className="ins-legend small"><i className="lg us" />{teams[our].name} <i className="lg them" />{teams[them].name} <span className="muted">{t('ins.econ.legend')}</span></div>
      <svg className="ins-econ" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('ins.tab.econ')}>
        {[0.25, 0.5, 0.75, 1].map((f) => <line key={f} x1={PAD} x2={W - PAD} y1={y(max * f)} y2={y(max * f)} className="grid" />)}
        <text x={PAD - 4} y={y(max) + 4} className="axis" textAnchor="end">{Math.round(max / 1000)}k</text>
        {pts.map((p, i) => {
          const x = PAD + i * step + step / 2;
          const won = p.winner === our;
          return (
            <g key={p.round} data-testid={`ins-econ-r${p.round}`}>
              <title>{t('ins.econ.tip', { n: p.round, us: val(p, our), them: val(p, them), ut: t(`buy.${p.tier[our]}`), tt: t(`buy.${p.tier[them]}`), res: t(won ? 'rev.win' : 'rev.loss') })}</title>
              <rect x={x - bw - 1} y={y(val(p, our))} width={bw} height={base - y(val(p, our))} className="bar us" />
              <rect x={x + 1} y={y(val(p, them))} width={bw} height={base - y(val(p, them))} className="bar them" />
              <rect x={x - step / 2 + 2} y={base + 6} width={step - 4} height={6} className={`res ${won ? 'w' : 'l'}`} />
              {(pts.length <= 16 || p.round % 2 === 1) && <text x={x} y={base + 24} className="axis" textAnchor="middle">{p.round}</text>}
              {p.pistol && <text x={x} y={top - 4} className="axis" textAnchor="middle">P</text>}
            </g>
          );
        })}
      </svg>
      <div className="ins-tiers small">
        {pts.map((p) => <span key={p.round} className={`ins-tier ${p.winner === our ? 'w' : 'l'}`} title={`R${p.round}`}><b className={`buy-${p.tier[our]}`}>{t(`buy.${p.tier[our]}`)}</b><i>{t(`buy.${p.tier[them]}`)}</i></span>)}
      </div>
      <p className="muted small">{t('ins.econ.note')}</p>
    </div>
  );
}

// ── side / site ───────────────────────────────────────────────────────────────────────────────
function SideSite({ t, input, teams }: { t: TFn; input: InsightInput; teams: InsightPanelProps['teams'] }) {
  const v = useMemo(() => sideSite(input), [input]);
  const our = input.our ?? 'A';
  const Bar = ({ r, label, testId }: { r: Rate; label: string; testId?: string }) => (
    <div className="ins-rate" data-testid={testId}>
      <span className="lbl">{label}</span>
      <span className="track"><i style={{ width: r.played ? `${(100 * r.won) / r.played}%` : 0 }} /></span>
      <b>{pct(r)}</b><span className="muted small">{frac(r)}</span>
    </div>
  );
  return (
    <div className="ins-cols" data-testid="ins-sides">
      {(['A', 'B'] as const).map((team) => (
        <div key={team} className={`ins-col s-${team === our ? 'us' : 'them'}`}>
          <div className="ins-kicker">{teams[team].name}</div>
          <Bar r={v.sides[team].attack} label={t('tac.attack')} testId={`ins-side-${team}-attack`} />
          <Bar r={v.sides[team].defense} label={t('tac.defense')} />
          <Bar r={v.sides[team].pistol} label={t('buy.pistol')} />
        </div>
      ))}
      <div className="ins-col">
        <div className="ins-kicker">{t('ins.sites.title', { team: teams[our].name })}</div>
        {v.sites.map((s) => (
          <div key={s.site} className="ins-site" data-testid={`ins-site-${s.site}`}>
            <b className="ins-sitebadge">{s.site}</b>
            <Bar r={s.ourPlants} label={t('ins.sites.ourPlant')} />
            <Bar r={s.theirPlants} label={t('ins.sites.theirPlant')} />
          </div>
        ))}
        <Bar r={v.ourNoPlant} label={t('ins.sites.ourNoPlant')} />
        <Bar r={v.theirNoPlant} label={t('ins.sites.theirNoPlant')} />
        <p className="muted small">{t('ins.sites.note')}</p>
      </div>
    </div>
  );
}

// ── opening duels ─────────────────────────────────────────────────────────────────────────────
function Openings({ t, input, name, mapId }: { t: TFn; input: InsightInput; name: (k: string) => string; mapId: string }) {
  const duels = useMemo(() => openingDuels(input), [input]);
  const zones = useMemo(() => openingByZone(duels), [duels]);
  const tf = mapTransform(mapId);
  const img = preparedMinimapUrl();
  const S = 320;
  // game → minimap (valorant-api axis swap; docs in replay-engine types)
  const at = (p: { x: number; y: number }) => ({ x: (p.y * tf.xMultiplier + tf.xScalarToAdd) * S, y: (p.x * tf.yMultiplier + tf.yScalarToAdd) * S });
  const won = duels.filter((d) => d.ourWin).length;
  return (
    <div className="ins-open" data-testid="ins-openings">
      <div className="ins-openmap">
        <svg viewBox={`0 0 ${S} ${S}`} role="img" aria-label={t('ins.tab.openings')}>
          {img ? <image href={img} x={0} y={0} width={S} height={S} opacity={0.55} /> : <rect x={0} y={0} width={S} height={S} className="nomap" />}
          {duels.filter((d) => d.pos).map((d) => {
            const p = at(d.pos!);
            return (
              <g key={d.round} className={`dot ${d.ourWin ? 'w' : 'l'}`} data-testid="ins-open-dot">
                <title>{t('ins.open.tip', { n: d.round, k: d.killer ? name(d.killer) : '—', v: name(d.victim), zone: d.zone ?? '?' })}</title>
                <circle cx={p.x} cy={p.y} r={6} />
                <text x={p.x} y={p.y + 3} textAnchor="middle">{d.round}</text>
              </g>
            );
          })}
        </svg>
        <div className="ins-legend small"><i className="lg w" />{t('ins.open.won')} <i className="lg l" />{t('ins.open.lost')}</div>
      </div>
      <div className="ins-openside">
        <div className="ins-kicker">{t('ins.open.summary', { w: won, n: duels.length })}</div>
        <table className="dt ins-table">
          <thead><tr><th>{t('ins.open.zone')}</th><th className="n">{t('ins.open.won')}</th><th className="n">{t('ins.open.lost')}</th><th className="n">{t('ins.open.roundsWon')}</th></tr></thead>
          <tbody>{zones.map((z) => <tr key={z.zone}><td>{z.zone.toUpperCase()}</td><td className="n form-up">{z.won}</td><td className="n form-down">{z.lost}</td><td className="n">{z.roundsWon}/{z.won + z.lost}</td></tr>)}</tbody>
        </table>
        <div className="ins-kicker">{t('ins.open.list')}</div>
        <ol className="ins-openlist small">
          {duels.slice(-8).reverse().map((d) => (
            <li key={d.round} className={d.ourWin ? 'w' : 'l'}>R{d.round} · {d.killer ? name(d.killer) : '—'} ▸ {name(d.victim)} <span className="muted">{(d.zone ?? '').toUpperCase()} · {Math.round(d.clockMs / 1000)}s</span></li>
          ))}
        </ol>
      </div>
    </div>
  );
}

// ── clutches ─────────────────────────────────────────────────────────────────────────────────
function Clutches({ t, input, name }: { t: TFn; input: InsightInput; name: (k: string) => string }) {
  const log = useMemo(() => clutchLog(input), [input]);
  const our = input.our ?? 'A';
  if (log.length === 0) return <div className="muted" data-testid="ins-clutch-none">{t('ins.clutch.none')}</div>;
  return (
    <table className="dt ins-table" data-testid="ins-clutch">
      <thead><tr><th>R</th><th>{t('box.player')}</th><th className="n">1vX</th><th className="n">{t('ins.clutch.kills')}</th><th>{t('ins.clutch.result')}</th></tr></thead>
      <tbody>
        {log.map((c, i) => (
          <tr key={i} className={c.team === our ? 'me' : ''} data-testid="ins-clutch-row">
            <td>{c.round}</td><td><b>{name(c.player)}</b></td><td className="n">1v{c.vs}</td><td className="n">{c.kills}</td>
            <td className={c.won ? 'form-up' : 'form-down'}>{t(c.won ? 'ins.clutch.won' : 'ins.clutch.lost')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ── assistant ────────────────────────────────────────────────────────────────────────────────
function Assistant({ t, insights, name, names, actions }: { t: TFn; insights: Insight[]; name: (k: string) => string; names: Names; actions: InsightActions | null }) {
  const nameOfSide = (sideId: string) => names.A[Number(sideId.slice(3)) - 1] ?? sideId;
  const [applied, setApplied] = useState<string | null>(null);
  if (insights.length === 0) return <div className="muted" data-testid="ins-assistant-none">{t('ins.a.none')}</div>;
  const vars = (x: Insight) => {
    const v: Record<string, string | number> = { ...x.vars };
    for (const k of ['player', 'alt'] as const) if (typeof v[k] === 'string') v[k] = name(String(v[k]));
    if (x.rule === 'defStack') v.when = Number(v.cond) ? t('ins.a.defStack.after') : '';
    return v;
  };
  const canDo = (a: SuggestedAction) => !!actions && !actions.busy && (a.kind === 'timeout' ? actions.can.timeout : a.kind === 'strategy' ? actions.can.strategy || actions.can.timeout : actions.can.shout);
  return (
    <div className="ins-assist" data-testid="ins-assistant">
      <p className="muted small">{t('ins.a.hint')}</p>
      {insights.map((x) => (
        <div key={x.id} className={`ins-card sev-${x.severity}`} data-testid="ins-insight" data-rule={x.rule}>
          <div className="ins-cardhead">
            <span className={`ins-sev sev-${x.severity}`}>{t(`ins.sev.${x.severity}`)}</span>
            <b>{t(`ins.a.${x.rule}`, vars(x))}</b>
          </div>
          <div className="ins-evidence muted small">{t(`ins.src.${x.source}`)} · {t('ins.a.rounds', { list: x.rounds.map((r) => `R${r}`).join(' ') })}</div>
          <div className="ins-suggest">
            <span>{t('ins.a.suggest')}</span> <b>{actionText(t, x.action, nameOfSide)}</b>
            {actions && (
              <button className="md-run ins-do" disabled={!canDo(x.action)} onClick={() => { setApplied(x.id); actions.onAction(x.action); }} data-testid={`ins-do-${x.rule}`}>
                {applied === x.id ? t('ins.a.applied') : x.action.kind === 'timeout' || (x.action.kind === 'strategy' && !actions.can.strategy) ? t('ins.a.doTimeout') : t('ins.a.do')}
              </button>
            )}
          </div>
        </div>
      ))}
      {!actions && <p className="muted small">{t('ins.a.readOnly')}</p>}
    </div>
  );
}
