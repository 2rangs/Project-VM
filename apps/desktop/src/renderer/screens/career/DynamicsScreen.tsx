// Squad dynamics (FM's Dynamics screen, VALORANT look): cohesion, the hierarchy (leader,
// influential, core, fringe), language cliques, every player's mood and grievances, contract
// promises, open requests (answered here or in the Inbox) and the transfer list.
// Morale here is the club's TRACKED morale; its match effect stays behind CLUB_FLAGS.moraleInMatch.
import { useT } from '../../i18n/index.tsx';
import { useCareer } from '../../career/session.ts';
import { updateWorld } from '../../career/store.ts';
import { answerRequest, dynamicsView, toggleListed } from '../../career/depth.ts';
import type { PlayerRequestAnswer } from '../../career/world.ts';
import { Meter, RoleChip, VlHead, VlPanel } from '../../ui/vl.tsx';
import { Flag } from '../../ui.tsx';
import './depth.css';

const ANSWERS: Record<string, PlayerRequestAnswer[]> = {
  playingTime: ['promise', 'list', 'dismiss'],
  brokenPromise: ['promise', 'list', 'dismiss'],
  transfer: ['list', 'refuse'],
};

export function DynamicsScreen() {
  const t = useT();
  const c = useCareer().career;
  if (!c) return <div className="pad">{t('club.noClub')}</div>;
  const v = dynamicsView(c);
  if (!v) return <div className="pad">{t('club.noClub')}</div>;
  const pct = (x: number) => Math.round(x * 100);
  return (
    <div className="pad dp" data-testid="dynamics-screen">
      <VlHead kicker={t('depth.dyn.kicker')} title={t('depth.dyn.title')} sub={t('depth.dyn.sub')} />
      <div className="dp-cards">
        <VlPanel title={t('depth.dyn.cohesion')} bracket testId="dyn-cohesion">
          <div className="dp-big" data-value={pct(v.cohesion.cohesion)}>{pct(v.cohesion.cohesion)}</div>
          <div className="small muted">{t('depth.dyn.cohesionParts', { chem: pct(v.cohesion.chemistry), lang: pct(v.cohesion.languageShare), settled: pct(v.cohesion.settledShare) })}</div>
        </VlPanel>
        <VlPanel title={t('depth.dyn.credibility')} bracket testId="dyn-credibility">
          <div className="dp-big">{pct(v.credibility)}</div>
          <div className="small muted">{t('depth.dyn.record', { kept: v.record.kept, broken: v.record.broken })}</div>
        </VlPanel>
        <VlPanel title={t('depth.dyn.cliques')} bracket testId="dyn-cliques">
          {v.cliques.length === 0 && <div className="small muted">{t('depth.dyn.noCliques')}</div>}
          {v.cliques.map((q) => (
            <div key={q.language} className="dp-clique">
              <span className="dp-lang">{t(`depth.lang.${q.language}`)}</span>
              {q.members.map((p) => <span key={p.playerId} className={`dp-chip ${p.playerId === q.leader.playerId ? 'lead' : ''}`}>{p.handle}</span>)}
            </div>
          ))}
        </VlPanel>
      </div>

      <VlPanel title={t('depth.dyn.requests')} note={t('depth.dyn.requestsNote')} testId="dyn-requests">
        {v.requests.length === 0 && <div className="small muted">{t('depth.dyn.noRequests')}</div>}
        {v.requests.map((r) => (
          <div key={r.id} className="dp-request" data-testid={`dyn-request-${r.id}`}>
            <b>{r.handle}</b> <span className="small">{t(`depth.req.${r.kind}`)}</span> <span className="small muted">{r.date} · {t(`depth.reqStatus.${r.status}`)}</span>
            {r.status === 'open' && (
              <span className="club-actions">
                {ANSWERS[r.kind]!.map((a) => <button key={a} className="club-btn" data-testid={`dyn-answer-${a}`} onClick={() => updateWorld((x) => answerRequest(x, r.id, a))}>{t(`depth.answer.${a}`)}</button>)}
              </span>
            )}
          </div>
        ))}
      </VlPanel>

      <VlPanel title={t('depth.dyn.hierarchy')} testId="dyn-hierarchy">
        <div className="dp-scroll"><table className="dp-table">
          <thead><tr>
            <th>{t('col.handle')}</th><th>{t('col.role')}</th><th>{t('depth.dyn.tier')}</th><th>{t('depth.dyn.influence')}</th>
            <th>{t('depth.dyn.language')}</th><th>{t('col.morale')}</th><th>{t('depth.dyn.mood')}</th><th>{t('depth.dyn.promise')}</th><th />
          </tr></thead>
          <tbody>
            {v.rows.map((r) => (
              <tr key={r.player.playerId} data-testid={`dyn-row-${r.player.playerId}`}>
                <td><b>{r.player.handle}</b> <Flag cc={r.player.country} /></td>
                <td><RoleChip role={r.player.role} /></td>
                <td><span className={`dp-tier t-${r.tier}`}>{t(`depth.tier.${r.tier}`)}</span></td>
                <td><Meter value={r.influence} /></td>
                <td className="small">{t(`depth.lang.${r.language}`)}</td>
                <td><Meter value={r.morale} testId={`dyn-morale-${r.player.playerId}`} /></td>
                <td className="small"><span className={`dp-mood m-${r.mood}`}>{t(`depth.mood.${r.mood}`)}</span>{r.reasons.length > 0 && <div className="muted">{r.reasons.map((x) => t(`depth.why.${x}`)).join(', ')}</div>}</td>
                <td className="small">{r.promise ? `${t(`depth.role.${r.promise.role}`)} · ${t(`depth.promise.${r.promise.status}`)}` : '—'}</td>
                <td><button className="club-btn" onClick={() => updateWorld((x) => toggleListed(x, r.player.playerId))} data-testid={`dyn-list-${r.player.playerId}`}>{t(r.listed ? 'depth.unlist' : 'depth.list')}</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </VlPanel>
    </div>
  );
}
