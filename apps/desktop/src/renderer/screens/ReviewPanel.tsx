// Post-match Review (manager-game convention). Shown after a match finishes, from
// the Match Day "리뷰" tab. Everything here is from the REAL match-runner summary +
// the simulated replay. The match is over, so the ground-truth replay is allowed here
// (labelled "경기 후 전체 시점") — unlike the live Match Day fog view.
import { useMemo, type ReactNode } from 'react';
import { ReplayViewer } from '@pv/replay-viewer';
import { minimapUrl } from '../game-assets/catalog.ts';
import type { Replay } from '@pv/replay-engine';
import type { MatchSummary, TeamOrder, TimeoutLogEntry } from '../../shared/ipc.ts';
import { computeMvp, economySeries } from '../review.ts';
import { DecisionsPanel } from './DecisionsPanel.tsx';
import { useT, strategyLabel, type TFn } from '../i18n/index.tsx';

/** Render a coach order compactly: "A 실행 · 포스 · 패스트". */
function orderText(t: TFn, order: TeamOrder | null, names?: string[]): string {
  const who = (id: string) => { const i = Number(id.slice(3)) - 1; return names?.[i] ?? id; };
  if (!order) return '—';
  const parts: string[] = [];
  if (order.strategy) parts.push(t(`ostrat.${order.strategy}`));
  if (order.economy) parts.push(t(`oecon.${order.economy}`));
  if (order.tempo) parts.push(t(`otempo.${order.tempo}`));
  if (order.roles?.entry) parts.push(`${t('orders.entry')} ${who(order.roles.entry)}`);
  if (order.roles?.lurker) parts.push(`${t('orders.lurker')} ${who(order.roles.lurker)}`);
  return parts.join(' · ') || '—';
}

/** [UX-2] Our opening calls in THIS match: rounds and wins per call, per side (RoundRecord.decisions). */
export function callRecord(match: MatchSummary): Array<{ side: 'attack' | 'defense'; call: string; rounds: number; won: number; lastRound: number }> {
  const by = new Map<string, { side: 'attack' | 'defense'; call: string; rounds: number; won: number; lastRound: number }>();
  for (const r of match.rounds) {
    const call = r.decisions?.plans?.A?.opening;
    if (!call) continue;
    const side = r.attacker === 'A' ? 'attack' : 'defense';
    const k = `${side}:${call}`;
    const e = by.get(k) ?? { side, call, rounds: 0, won: 0, lastRound: 0 };
    e.rounds++; if (r.winner === 'A') e.won++; e.lastRound = r.roundNumber;
    by.set(k, e);
  }
  return [...by.values()].sort((a, b) => (a.side === b.side ? b.rounds - a.rounds : a.side === 'attack' ? -1 : 1));
}

export function ReviewPanel({ match, replay, timeoutLog = [], names, roundExtra, top }: {
  match: MatchSummary; replay: Replay | null; timeoutLog?: TimeoutLogEntry[]; names?: string[];
  /** [insight] The round review "why" under the picked round of the decisions panel. */
  roundExtra?: (roundNumber: number) => ReactNode;
  /** [insight] The post-match report + stats, shown right under the score line. */
  top?: ReactNode;
}) {
  const t = useT();
  const reasonShort = (r: string) => t(`reason.${r}`);
  const calls = useMemo(() => callRecord(match), [match]);

  const econ = useMemo(() => economySeries(match), [match]);
  const { mvp, lines } = useMemo(() => (replay ? computeMvp(match, replay) : { mvp: null, lines: [] }), [match, replay]);
  const teamClass = (t: 'A' | 'B') => (t === 'A' ? 'rv-a' : 'rv-b');

  // economy timeline geometry
  const W = 560; const H = 150; const PAD = 28;
  const maxC = Math.max(9000, ...econ.flatMap((p) => [p.a, p.b]));
  const x = (i: number) => PAD + (econ.length <= 1 ? 0 : (i / (econ.length - 1)) * (W - PAD * 2));
  const y = (c: number) => H - PAD - (c / maxC) * (H - PAD * 2);
  const path = (sel: (p: { a: number; b: number }) => number) =>
    econ.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(sel(p)).toFixed(1)}`).join(' ');

  return (
    <div className="review" data-testid="review-panel">
      <div className="rev-head">
        <span className="rev-score">
          <b className={match.winner === 'A' ? 'win' : ''}>{match.teams.A.name}</b> {match.score.A}
          <span className="muted"> – </span>{match.score.B} <b className={match.winner === 'B' ? 'win' : ''}>{match.teams.B.name}</b>
        </span>
        <span className="muted small">{t('rev.meta', { map: match.map, seed: match.seed, ot: match.wentToOvertime ? t('rev.ot') : '', n: match.rounds.length })}</span>
      </div>

      {top}

      {/* round result strip */}
      <section className="rev-card">
        <div className="attr-grouplabel">{t('rev.roundResults')} <span className="muted small">{t('rev.roundResults.sub', { team: match.teams.A.name })}</span></div>
        <div className="rev-strip" data-testid="rev-strip">
          {match.rounds.map((r) => {
            const won = r.winner === 'A';
            return (
              <div key={r.roundNumber} className={`rev-rcell ${won ? 'w' : 'l'}`} title={`R${r.roundNumber} ${r.phase} · ${won ? t('rev.win') : t('rev.loss')} · ${reasonShort(r.reason)} · A ${r.buys.A.tier}/${r.buys.A.weapon} · B ${r.buys.B.tier}/${r.buys.B.weapon}`}>
                <span className="rc-n">{r.roundNumber}</span>
                <span className="rc-wl">{won ? t('rev.win') : t('rev.loss')}</span>
                <span className="rc-reason">{reasonShort(r.reason)}</span>
                <span className={`rc-buy buy-${r.buys.A.tier}`}>{t(`buy.${r.buys.A.tier}`)}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* round decisions: each team's read, call, plan changes and what the round showed */}
      <DecisionsPanel match={match} extra={roundExtra} />

      {/* economy timeline */}
      <section className="rev-card">
        <div className="attr-grouplabel">{t('rev.econ')} <span className="muted small">{t('rev.econ.sub')}</span></div>
        <svg className="rev-econ" viewBox={`0 0 ${W} ${H}`} data-testid="rev-econ" role="img" aria-label="economy timeline">
          <line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} stroke="#2b3440" />
          <line x1={PAD} y1={PAD} x2={PAD} y2={H - PAD} stroke="#2b3440" />
          <path d={path((p) => p.a)} fill="none" stroke="#3cdcff" strokeWidth={2} />
          <path d={path((p) => p.b)} fill="none" stroke="#ff9f40" strokeWidth={2} />
          <text x={W - PAD} y={PAD - 8} fill="#3cdcff" fontSize={10} textAnchor="end">{match.teams.A.name}</text>
          <text x={W - PAD} y={PAD + 6} fill="#ff9f40" fontSize={10} textAnchor="end">{match.teams.B.name}</text>
        </svg>
      </section>

      {/* our calls in this match (no fixture traces: only this match's RoundRecord.decisions); hidden without data */}
      {calls.length > 0 && (
        <section className="rev-card" data-testid="rev-calls">
          <div className="attr-grouplabel">{t('rev.calls')} <span className="muted small">{t('rev.calls.sub', { team: match.teams.A.name })}</span></div>
          <div className="rev-decisions">
            {calls.map((c) => (
              <div key={`${c.side}:${c.call}`} className="rev-dcard" data-testid="rev-decision">
                <div className="rev-dhead">
                  <span className="pill">{t(c.side === 'attack' ? 'tac.attack' : 'tac.defense')}</span>
                  <b>{strategyLabel(t, c.call)}</b>
                </div>
                <p className="rev-drationale small">{t('rev.calls.line', { won: c.won, n: c.rounds, pct: Math.round((100 * c.won) / Math.max(1, c.rounds)) })}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* tactical timeout log (interactive matches) */}
      {timeoutLog.length > 0 && (
        <section className="rev-card" data-testid="rev-timeouts">
          <div className="attr-grouplabel">{t('rev.timeouts')} <span className="muted small">{t('rev.timeouts.sub')}</span></div>
          <table className="rev-mvptable">
            <tbody>
              {timeoutLog.map((e, i) => (
                <tr key={i}>
                  <td className="muted">{t('rev.to.round', { n: e.round })}</td>
                  <td><b>{match.teams[e.team].name}</b></td>
                  <td><span className={`tag ${e.team === 'A' ? 'rv-a' : 'rv-b'}`}>{t(`rev.to.by.${e.by}`)}</span></td>
                  <td className="small">{orderText(t, e.order, e.team === 'A' ? names : undefined)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* MVP */}
      <section className="rev-card" data-testid="rev-mvp">
        <div className="attr-grouplabel">{t('rev.mvp')} <span className="muted small">{t('rev.mvp.sub')}</span></div>
        {mvp ? (
          <>
            <div className="rev-mvpline">
              <span className={`mvp-badge ${teamClass(mvp.team)}`}>MVP</span>
              <b>{mvp.handle}</b> <span className="muted small">({mvp.teamName})</span>
              <span className="mvp-stat">{t('rev.mvp.k', { n: mvp.kills })}</span>
              <span className="mvp-stat muted">{t('rev.mvp.survived', { s: mvp.survived, n: match.rounds.length })}</span>
            </div>
            <table className="rev-mvptable">
              <tbody>
                {lines.slice(0, 6).map((l, i) => (
                  <tr key={i} className={i === 0 ? 'top' : ''}>
                    <td className="muted">{i + 1}</td>
                    <td><b>{l.handle}</b> <span className={`tag ${teamClass(l.team)}`}>{l.teamName}</span></td>
                    <td>{t('rev.mvp.kd.k', { n: l.kills })}</td>
                    <td className="muted">{t('rev.mvp.kd.d', { n: l.deaths })}</td>
                    <td className="muted small">{t('rev.mvp.pts', { n: l.score })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : <div className="row small muted">{t('rev.mvp.none')}</div>}
      </section>

      {/* post-match ground truth — allowed because the match is over */}
      {replay && (
        <section className="rev-card">
          <div className="attr-grouplabel">{t('rev.truth')} <span className="muted small">{t('rev.truth.sub')}</span></div>
          <ReplayViewer replay={replay} size={560} minimapResolver={minimapUrl} />
        </section>
      )}
    </div>
  );
}
