// The weekly cycle on Home (career/loop.ts in @pv/career): why Continue stopped (a report the
// manager set to "stop"), the roster-lock block and its way out, the off-season chapter's
// calendar, and the staff responsibilities (stop / notify / delegate per kind of report).
// Styling reuses the shared career/matchday classes (md-card, home-matchday, md-modetoggle) so it
// follows the common theme tokens without new visual language of its own.
import { useState } from 'react';
import { useLang } from '../../i18n/index.tsx';
import { directorFillRoster, readItem, setDelegation, useCareer } from '../../career/session.ts';
import { money, offseasonPlan, rosterBlocked, STOP_KINDS, STOP_POLICIES, stopPolicy, type CareerState } from '../../career/world.ts';
import { inboxText } from '../../career/view.ts';

/** Continue stopped on reports (stop reason "event"): list them; clicking one opens the inbox. */
export function StopBanner({ go }: { go: (route: string) => void }) {
  const { t, lang } = useLang();
  const cs = useCareer();
  const stop = cs.lastStop;
  if (!stop || stop.stop !== 'event' || !stop.items?.length || !cs.career || stop.date !== cs.career.date) return null;
  return (
    <div className="home-matchday" data-testid="home-stop">
      <div>
        <b>{t('home.stop.title', { n: stop.items.length })}</b>
        <ul className="small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
          {stop.items.map((m) => (
            <li key={m.id} className="home-mail" onClick={() => { readItem(m.id); go(m.ref?.route && m.ref.route !== 'media' ? m.ref.route : 'inbox'); }} data-testid={`home-stop-${m.key}`}>
              {inboxText(t, lang, m).title}
            </li>
          ))}
        </ul>
        <div className="small muted">{t('home.stop.hint')}</div>
      </div>
    </div>
  );
}

/** Roster lock passed with fewer than five: Continue is blocked until the squad is filled. */
export function RosterLockBanner({ go }: { go: (route: string) => void }) {
  const { t } = useLang();
  const cs = useCareer();
  const [signed, setSigned] = useState<string[] | null>(null);
  const c = cs.career;
  if (!c || !rosterBlocked(c)) return signed ? <div className="small muted" data-testid="home-roster-filled">{t('home.roster.filled', { names: signed.join(', ') || '—' })}</div> : null;
  const n = c.world.teams[c.userTeamId]?.roster.length ?? 0;
  return (
    <div className="home-matchday warn" data-testid="home-roster">
      <div>
        <b>{t('home.roster.title', { n })}</b>
        <div className="small muted">{t('home.roster.body')}</div>
      </div>
      <button className="ord-cancel" onClick={() => go('transfers')}>{t('nav.transfers')} →</button>
      <button className="md-run" onClick={() => setSigned(directorFillRoster())} data-testid="home-roster-fill">{t('home.roster.fill')}</button>
    </div>
  );
}

/** The off-season chapter: the dates ahead, the current step highlighted. */
export function OffseasonCard({ c }: { c: CareerState }) {
  const { t } = useLang();
  const plan = offseasonPlan(c);
  if (!plan || c.history.length === 0) return null;
  const steps: Array<{ date: string; label: string }> = [
    { date: plan.windowCloses, label: t(plan.windowOpen ? 'home.offseason.window' : 'home.offseason.windowNext') },
    ...plan.scrims.map((d, i) => ({ date: d, label: t('home.offseason.scrim', { n: i + 1 }) })),
    { date: plan.rosterLock, label: t('home.offseason.lock') },
    { date: plan.kickoff, label: t('home.offseason.kickoff') },
  ].sort((a, b) => a.date.localeCompare(b.date));
  const next = steps.find((s) => s.date >= c.date);
  const team = c.world.teams[c.userTeamId];
  const budget = c.world.club?.finances[c.userTeamId]?.transferBudget ?? 0;
  return (
    <section className="md-card" data-testid="home-offseason">
      <h3>{t('home.offseason.title', { season: plan.season })}</h3>
      <div className="small muted">{t('home.offseason.roster', { n: team?.roster.length ?? 0, budget: money(budget) })}</div>
      <table className="nc-table mt">
        <tbody>
          {steps.map((s) => (
            <tr key={`${s.date}${s.label}`} className={s === next ? 'me' : s.date < c.date ? 'muted' : ''}>
              <td>{s.date}</td><td>{s.label}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** FM's staff responsibilities: what each kind of report does to Continue. */
export function DelegationCard({ c }: { c: CareerState }) {
  const { t } = useLang();
  return (
    <section className="md-card" data-testid="home-delegation">
      <h3>{t('loop.title')}</h3>
      <div className="small muted">{t('loop.hint')}</div>
      <table className="nc-table mt">
        <tbody>
          {STOP_KINDS.map((k) => {
            const cur = stopPolicy(c, k);
            return (
              <tr key={k}>
                <td title={cur === 'delegate' ? t(`loop.delegate.${k}`) : undefined}>{t(`loop.kind.${k}`)}</td>
                <td>
                  <div className="md-modetoggle" data-testid={`loop-${k}`}>
                    {STOP_POLICIES.map((p) => (
                      <button key={p} className={cur === p ? 'on' : ''} onClick={() => setDelegation(k, p)} data-testid={`loop-${k}-${p}`}
                        title={p === 'delegate' ? t(`loop.delegate.${k}`) : undefined}>{t(`loop.policy.${p}`)}</button>
                    ))}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
