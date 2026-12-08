// Round review — "why" (post-match): the IGL's call with the alternatives it weighed (igl-utility;
// absent when the engine ran without it), the duels that decided the round with the engine terms
// that tipped each one and the attribute behind each term, the ability events (flashes, reveals,
// lineups) and each team's buy with the options the economy weighed. Shown under the round
// decisions of the picked round (DecisionsPanel). Pure view over ../../matchday/insight.ts.
import { useMemo } from 'react';
import type { IglChoice } from '../../../shared/ipc.ts';
import { useT, strategyLabel, type TFn } from '../../i18n/index.tsx';
import { roundWhy, teamOfKey, type DuelTerm, type EconDecision, type InsightInput } from '../../matchday/insight.ts';
import type { RoundTimeline, TeamSlot } from '../../matchday/timeline.ts';
import { abilityLabel, nameFn, type Names } from './InsightPanel.tsx';
import './insight.css';

const callName = (t: TFn, id: string) => { const k = `ostrat.${id}`; const v = t(k); return v === k ? strategyLabel(t, id) : v; };

function IglBlock({ t, choice, team }: { t: TFn; choice: IglChoice; team: string }) {
  return (
    <div className="why-igl" data-testid="why-igl">
      <div className="ins-kicker">{t('why.igl.title', { team })} <span className="muted small">{t('why.igl.read', { rho: Math.round(choice.read * 100) })}</span></div>
      <div className="why-tablewrap"><table className="dt ins-table">
        <thead><tr><th>{t('why.igl.call')}</th><th className="n">{t('why.igl.prob')}</th><th className="n">{t('why.igl.pwin')}</th><th>{t('why.igl.terms')}</th></tr></thead>
        <tbody>
          {choice.candidates.slice(0, 5).map((c) => {
            const terms = (Object.entries(c.terms) as Array<[string, number]>).filter(([, v]) => Math.abs(v) >= 0.05).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3);
            return (
              <tr key={c.strategy} className={c.strategy === choice.chosen ? 'sel' : ''} data-testid="why-igl-cand">
                <td><b>{callName(t, c.strategy)}</b>{c.strategy === choice.chosen && <span className="ins-pick">{t('why.igl.chosen')}</span>}</td>
                <td className="n">{Math.round(c.probability * 100)}%</td>
                <td className="n">{c.expectedWin.toFixed(2)}</td>
                <td className="small">{terms.map(([k, v]) => <span key={k} className={`why-term ${v > 0 ? 'pos' : 'neg'}`}>{t(`why.igl.term.${k}`)} {v > 0 ? '+' : ''}{v.toFixed(2)}</span>)}</td>
              </tr>
            );
          })}
        </tbody>
      </table></div>
    </div>
  );
}

function termText(t: TFn, x: DuelTerm): string {
  return t(`why.term.${x.id}`, { ms: x.ms ?? 0, deg: x.deg ?? 0 });
}

const planLabel = (t: TFn, p: string) => { const k = `buy.${p}`; const v = t(k); return v === k ? p : v; };

function Econ({ t, e, team }: { t: TFn; e: EconDecision; team: string }) {
  return (
    <div className="why-econ" data-testid="why-econ">
      <b>{team}</b> <span className={`buy-badge buy-${e.tier}`}>{t(`buy.${e.tier}`)}</span> <span className="muted small">{e.weapon}{e.loadout !== null ? ` · ${e.loadout}c` : ''}{e.bankBefore !== null ? ` · ${t('why.econ.bank', { n: e.bankBefore })}` : ''}</span>
      {e.options.length > 1 && (
        <div className="small muted">{t('why.econ.options')} {e.options.map((o, i) => <span key={i} className={`why-term ${i === 0 ? 'pos' : ''}`}>{planLabel(t, o.plan)}{o.ultHold ? '+ult' : ''} {t('why.econ.win', { p: Math.round(o.winNow * 100) })}</span>)}</div>
      )}
    </div>
  );
}

export function RoundWhy({ round, input, names, teams }: { round: RoundTimeline; input: InsightInput; names: Names; teams: Record<TeamSlot, { name: string }> }) {
  const t = useT();
  const why = useMemo(() => roundWhy(round, input), [round, input]);
  const name = useMemo(() => nameFn(names), [names]);
  if (!why) return null;
  const our = input.our ?? 'A';
  return (
    <div className="why" data-testid="round-why" data-round={why.round}>
      <div className="ins-kicker why-head">{t('why.title', { n: why.round })}</div>

      {/* the IGL's call and its alternatives */}
      {why.igl[our] ? <IglBlock t={t} choice={why.igl[our]!} team={teams[our].name} /> : (
        <p className="muted small" data-testid="why-igl-none">
          {why.calls[our] ? t('why.igl.only', { call: callName(t, why.calls[our]!.opening), final: callName(t, why.calls[our]!.final), n: why.calls[our]!.revisions }) : ''} {t('why.igl.off')}
        </p>
      )}
      {why.igl[our === 'A' ? 'B' : 'A'] && <IglBlock t={t} choice={why.igl[our === 'A' ? 'B' : 'A']!} team={teams[our === 'A' ? 'B' : 'A'].name} />}

      <div className="why-split">
        {/* key duels */}
        <section className="why-sec">
          <div className="ins-kicker">{t('why.duels')}</div>
          {why.duels.length === 0 ? <p className="muted small" data-testid="why-duels-none">{t('why.duels.none')}</p> : (
            <ul className="why-duels" data-testid="why-duels">
              {why.duels.map((d, i) => (
                <li key={i} className={d.won ? 'w' : 'l'} data-testid="why-duel">
                  <span className="why-duelhead">
                    {d.first && <span className="ins-pick">{t('why.duel.first')}</span>}
                    <b>{name(d.ours)}</b> {d.won ? '▸' : '◂'} <b>{name(d.theirs)}</b>
                    <span className="muted small"> {d.zone.toUpperCase()} · {d.distanceM}m · {Math.round((d.tMs - round.startMs) / 1000)}s</span>
                  </span>
                  <span className="why-terms small">
                    {d.terms.length === 0 ? <span className="muted">{t('why.duel.even')}</span> : d.terms.slice(0, 3).map((x, j) => (
                      <span key={j} className={`why-term ${x.favours === 'ours' ? 'pos' : 'neg'}`} title={t(`why.attr.${x.attr}`)}>
                        {termText(t, x)} <i>({t(`why.attr.${x.attr}`)})</i>
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* ability events */}
        <section className="why-sec">
          <div className="ins-kicker">{t('why.util')}</div>
          {why.abilities.length === 0 ? <p className="muted small" data-testid="why-util-none">{t('why.util.none')}</p> : (
            <ul className="why-util small" data-testid="why-util">
              {why.abilities.map((a, i) => (
                <li key={i} className={teamOfKey(a.caster) === our ? 'us' : 'them'}>
                  <span className="why-ut muted">{Math.max(0, Math.round((a.tMs - round.startMs) / 1000))}s</span>
                  <span className="why-ubody"><b>{name(a.caster)}</b> {abilityLabel(a.abilityId)}
                  {a.blinded.length > 0 && <span className="why-term pos">{t('why.util.blind', { who: a.blinded.map(name).join(', ') })}</span>}
                  {a.selfBlinded.length > 0 && <span className="why-term neg">{t('why.util.self', { who: a.selfBlinded.map(name).join(', ') })}</span>}
                  {a.revealed.length > 0 && <span className="why-term pos">{t('why.util.reveal', { who: a.revealed.map(name).join(', ') })}</span>}
                  {a.lineup && <span className={`why-term ${a.lineup.known ? 'pos' : ''}`}>{t(a.lineup.known ? 'why.util.lineup' : 'why.util.improv', { e: Math.round(a.lineup.errorUnits / 100 * 10) / 10 })}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* economy */}
      <div className="ins-kicker">{t('why.econ')}</div>
      <div className="why-econs">
        <Econ t={t} e={why.economy[our]} team={teams[our].name} />
        <Econ t={t} e={why.economy[our === 'A' ? 'B' : 'A']} team={teams[our === 'A' ? 'B' : 'A'].name} />
      </div>
      <p className="muted small">{t('why.note')}</p>
    </div>
  );
}
