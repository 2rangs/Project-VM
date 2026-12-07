// Youth (VALORANT look): the season's youth intake with potential RANGES, the academy and the
// young first-teamers (mentor, individual training focus, familiarity that narrows their ranges),
// and tryouts for free agents (a tryout sharpens the scouts' read before you commit).
import { useState } from 'react';
import { useT } from '../../i18n/index.tsx';
import { updateWorld, useWorld } from '../../career/store.ts';
import { academyRows, intakeView, startTryout, tryoutCandidates, tryouts } from '../../career/depth.ts';
import { academyAction, ownPanel, setMentor } from '../../career/scouting.ts';
import { INDIV_FOCI, setIndividualFocus, type IndivFocus, type World } from '../../career/world.ts';
import { userTeamId } from '../../career/club.ts';
import { RoleChip, VlHead, VlPanel } from '../../ui/vl.tsx';
import { Flag } from '../../ui.tsx';
import './depth.css';

function Range({ r }: { r: [number, number] }) {
  return <span className="dp-range" title={`${r[0]}–${r[1]}`}><span className="dp-range-bar" style={{ left: `${r[0] / 2}%`, width: `${Math.max(1, (r[1] - r[0]) / 2)}%` }} /><span className="dp-range-txt">{r[0]}–{r[1]}</span></span>;
}

export function YouthScreen() {
  const t = useT();
  const w = useWorld();
  const uid = userTeamId(w);
  const [msg, setMsg] = useState<string | null>(null);
  if (!uid || !w.club) return <div className="pad">{t('club.noClub')}</div>;
  const date = w.club.date;
  const intake = intakeView(w);
  const academy = academyRows(w);
  const trials = tryouts(w);
  const cands = tryoutCandidates(w);
  const plan = w.club.training.plans[uid];
  const act = (fn: (x: World) => { world: World; error: string | null }, ok: string) => {
    let err: string | null = null;
    updateWorld((x) => { const r = fn(x); err = r.error; return r.world; });
    setMsg(err ? t(`depth.youth.err.${err}`) : ok);
  };
  return (
    <div className="pad dp" data-testid="youth-screen">
      <VlHead kicker={t('depth.youth.kicker')} title={t('depth.youth.title')} sub={t('depth.youth.sub')} />
      {msg && <div className="small muted" data-testid="youth-msg">{msg}</div>}

      <VlPanel title={t('depth.youth.intake', { season: intake.season ?? '—' })} note={intake.until ? t('depth.youth.until', { date: intake.until }) : undefined} bracket testId="youth-intake">
        {intake.rows.length === 0 && <div className="small muted">{t('depth.youth.noIntake')}</div>}
        <div className="dp-scroll"><table className="dp-table">
          <thead><tr><th>{t('col.handle')}</th><th>{t('col.age')}</th><th>{t('col.role')}</th><th>CA</th><th>PA</th><th>{t('depth.youth.knowledge')}</th><th /></tr></thead>
          <tbody>
            {intake.rows.map((r) => (
              <tr key={r.player.playerId} data-testid={`intake-row-${r.player.playerId}`}>
                <td><b>{r.player.handle}</b> <Flag cc={r.player.country} /></td>
                <td>{r.player.age}</td>
                <td><RoleChip role={r.player.role} /></td>
                <td><Range r={r.ca} /></td>
                <td><Range r={r.pa} /></td>
                <td>{r.knowledge}%</td>
                <td>
                  {r.available
                    ? <button className="club-btn primary" data-testid={`intake-sign-${r.player.playerId}`} onClick={() => act((x) => academyAction(x, 'invite', r.player.playerId, date), t('depth.youth.signed', { player: r.player.handle ?? '' }))}>{t('depth.youth.sign')}</button>
                    : <span className="small muted">{r.player.teamId === uid ? t('depth.youth.ours') : t('depth.youth.gone')}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </VlPanel>

      <VlPanel title={t('depth.youth.academy')} note={t('depth.youth.academyNote')} testId="youth-academy">
        {academy.length === 0 && <div className="small muted">{t('depth.youth.noAcademy')}</div>}
        <div className="dp-scroll"><table className="dp-table">
          <thead><tr><th>{t('col.handle')}</th><th>{t('col.age')}</th><th>PA</th><th>{t('depth.youth.familiarity')}</th><th>{t('dev.mentor')}</th><th>{t('club.train.indiv')}</th></tr></thead>
          <tbody>
            {academy.map((r) => {
              const panel = ownPanel(w, r.player);
              return (
                <tr key={r.player.playerId} data-testid={`academy-row-${r.player.playerId}`}>
                  <td><b>{r.player.handle}</b> <span className="small muted">{r.player.status === 'academy' ? t('depth.youth.inAcademy') : t('depth.youth.firstTeam')}</span></td>
                  <td>{r.player.age}</td>
                  <td><Range r={r.pa} /></td>
                  <td>{r.familiarity}%</td>
                  <td>
                    {panel.canBeMentored ? (
                      <select value={r.mentor ?? ''} data-testid={`youth-mentor-${r.player.playerId}`} onChange={(e) => act((x) => setMentor(x, r.player.playerId, e.target.value || null), t('dev.done'))}>
                        <option value="">{t('dev.noMentor')}</option>
                        {panel.mentorOptions.map((m) => <option key={m.playerId} value={m.playerId}>{m.handle ?? m.playerId}</option>)}
                      </select>
                    ) : '—'}
                  </td>
                  <td>
                    <select value={plan?.individual[r.player.playerId] ?? 'balanced'} data-testid={`youth-focus-${r.player.playerId}`} onChange={(e) => updateWorld((x) => setIndividualFocus(x, uid, r.player.playerId, e.target.value as IndivFocus))}>
                      {INDIV_FOCI.map((f) => <option key={f} value={f}>{t(`club.focus.${f}`)}</option>)}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      </VlPanel>

      <VlPanel title={t('depth.youth.tryouts')} note={t('depth.youth.tryoutsNote')} testId="youth-tryouts">
        {trials.length > 0 && <div className="small" data-testid="tryouts-now">{t('depth.youth.inTrial')}: {trials.map((x) => `${x.player.handle} (→${x.until})`).join(', ')}</div>}
        <div className="dp-scroll"><table className="dp-table">
          <thead><tr><th>{t('col.handle')}</th><th>{t('col.age')}</th><th>{t('col.role')}</th><th>CA</th><th>PA</th><th>{t('depth.youth.knowledge')}</th><th /></tr></thead>
          <tbody>
            {cands.map((r) => (
              <tr key={r.player.playerId} data-testid={`tryout-row-${r.player.playerId}`}>
                <td><b>{r.player.handle}</b> <Flag cc={r.player.country} /></td>
                <td>{r.player.age}</td>
                <td><RoleChip role={r.player.role} /></td>
                <td><Range r={r.ca} /></td>
                <td><Range r={r.pa} /></td>
                <td>{r.knowledge}%</td>
                <td><button className="club-btn" data-testid={`tryout-${r.player.playerId}`} disabled={trials.some((x) => x.player.playerId === r.player.playerId)}
                  onClick={() => act((x) => startTryout(x, r.player.playerId), t('depth.youth.tryoutStarted', { player: r.player.handle ?? '' }))}>{t('depth.youth.tryout')}</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </VlPanel>
    </div>
  );
}
