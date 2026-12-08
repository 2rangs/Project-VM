// Post-match report (FM style): a 1–10 rating per player with the reasons that moved it, the key
// moments of the match linked to the replay (jump into the live view at that instant), and what to
// train next (mapped onto the career training foci). Pure view over ../../matchday/insight.ts.
import { useMemo } from 'react';
import { useT } from '../../i18n/index.tsx';
import { boxScore, keyMoments, playerRatings, slotOfKey, trainingTips, type InsightInput } from '../../matchday/insight.ts';
import { compOf } from '../../matchday/comps.ts';
import { agentOfSlot } from '../../matchday/roster.ts';
import { AgentPortrait } from '../../game-assets/GameArt.tsx';
import { nameFn, type Names } from './InsightPanel.tsx';
import './insight.css';

const band = (r: number) => (r >= 8 ? 'top' : r >= 7 ? 'good' : r >= 6 ? 'ok' : r >= 5 ? 'meh' : 'bad');

export function MatchReport({ input, names, teams, onSeek }: {
  input: InsightInput; names: Names; teams: { A: { name: string }; B: { name: string } };
  /** Jump to a replay instant (opens the live view there); absent = moments are not linked. */
  onSeek?: ((tMs: number, round: number) => void) | null;
}) {
  const t = useT();
  const name = useMemo(() => nameFn(names), [names]);
  const box = useMemo(() => boxScore(input), [input]);
  const ratings = useMemo(() => playerRatings(box), [box]);
  const moments = useMemo(() => keyMoments(input), [input]);
  const tips = useMemo(() => trainingTips(input, box), [input, box]);
  const our = input.our ?? 'A';
  const rv = (vars: Record<string, string | number>) => vars;
  if (box.rounds === 0) return null;
  return (
    <section className="rev-card ins-report" data-testid="match-report">
      <div className="attr-grouplabel">{t('rep.title')} <span className="muted small">{t('rep.sub')}</span></div>
      <div className="rep-grid">
        {(['A', 'B'] as const).map((team) => (
          <div key={team} className={`rep-team s-${team === our ? 'us' : 'them'}`}>
            <div className="ins-kicker">{teams[team].name}</div>
            {ratings.filter((r) => r.team === team).map((r) => (
              <div key={r.key} className="rep-row" data-testid={`rep-rating-${r.key}`} data-rating={r.rating}>
                <span className={`rep-score b-${band(r.rating)}`}>{r.rating.toFixed(1)}</span>
                <span className="rep-who"><AgentPortrait slug={compOf(input.match.comps, r.team)[slotOfKey(r.key) - 1] ?? null} size={22} shape="round" className="rep-face" /><b>{name(r.key)}</b><span className="muted small">{agentOfSlot(slotOfKey(r.key), compOf(input.match.comps, r.team))?.name ?? ''}</span></span>
                <span className="rep-why small">
                  {r.reasons.map((x, i) => <span key={i} className={`why-term ${x.sign > 0 ? 'pos' : 'neg'}`}>{t(`rep.r.${x.id}`, rv(x.vars))}</span>)}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>

      <div className="rep-split">
        <div data-testid="rep-moments">
          <div className="ins-kicker">{t('rep.moments')}</div>
          {moments.length === 0 ? <p className="muted small">{t('rep.moments.none')}</p> : (
            <ul className="rep-moments">
              {moments.map((m, i) => {
                const vars: Record<string, string | number> = { ...m.vars };
                if (typeof vars.player === 'string') vars.player = name(vars.player);
                if (m.kind === 'swing') vars.what = t(`rep.m.what.${String(vars.what)}`);
                return (
                  <li key={i} className={m.good ? 'w' : 'l'} data-testid="rep-moment">
                    <span className="rep-mr">R{m.round}</span>
                    <span>{t(`rep.m.${m.kind}${m.kind === 'clutch' ? (Number(vars.won) ? '.won' : '.lost') : m.kind === 'swing' ? (m.good ? '.up' : '.down') : ''}`, vars)}</span>
                    {onSeek && <button className="mdx-btn rep-seek" onClick={() => onSeek(m.tMs, m.round)} data-testid="rep-seek">{t('rep.watch')}</button>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div data-testid="rep-train">
          <div className="ins-kicker">{t('rep.train')}</div>
          {tips.length === 0 ? <p className="muted small">{t('rep.train.none')}</p> : (
            <ul className="rep-tips">
              {tips.map((x, i) => (
                <li key={i} data-testid="rep-tip">
                  <b>{x.who === 'team' ? teams[our].name : name(x.who)}</b> → <span className="rep-focus">{t(`rep.focus.${x.focus}`)}</span>
                  <div className="muted small">{t(`rep.tip.${x.reason}`, x.vars)}</div>
                </li>
              ))}
            </ul>
          )}
          <p className="muted small">{t('rep.train.note')}</p>
        </div>
      </div>
    </section>
  );
}
