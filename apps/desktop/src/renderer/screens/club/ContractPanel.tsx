// Contract panel (player detail) and the offer form: the player's contract, and — for another
// club's player or a free agent — an offer (transfer / loan / free); for one of ours, a renewal or
// a release. The answers come from the club and player utilities in @pv/career (club/transfers.ts).
import { useState } from 'react';
import { useLang, useT } from '../../i18n/index.tsx';
import { updateWorld, useWorld } from '../../career/store.ts';
import { agentFee, agentOf, answerCounter, releasePlayer, scoutedAbility, playerValue, type NegTerms, type Negotiation, type OfferKind, type PromiseRole, type TransferOffer, type World } from '../../career/world.ts';
import { acceptCounter, credibility, isDeadlineDay, isListed, openingFor, personalityView, propose, startTalks, talksFor, toggleListed, walkAway } from '../../career/depth.ts';
import { Meter, TierBadge } from '../../ui/vl.tsx';
import '../career/depth.css';
import { offerKindFor, toggleShortlist, usd, userTeamId, windowInfo } from '../../career/club.ts';

export function OfferStatus({ o }: { o: TransferOffer }) {
  const t = useT();
  const { lang } = useLang();
  return (
    <div className={`offer-status st-${o.status}`} data-testid="offer-status" data-status={o.status}>
      <b>{t(`club.status.${o.status}`)}</b>
      {o.reason && <span className="small"> — {o.reason[lang]}</span>}
      {o.counter && <div className="small">{t('club.counterTerms', { fee: usd(o.counter.fee), wage: usd(o.counter.wage), years: o.counter.years })}</div>}
    </div>
  );
}

const EXTRA_KEYS = ['signingBonus', 'loyaltyBonus', 'winBonus', 'titleBonus', 'releaseClause', 'sellOn'] as const;
type ExtraKey = (typeof EXTRA_KEYS)[number];
const ROLES: Array<PromiseRole | ''> = ['', 'star', 'starter', 'rotation', 'prospect'];

/** Talks status (FM-style negotiation): the stage, the last answer and the patience left on each side. */
function TalksStatus({ n }: { n: Negotiation }) {
  const t = useT();
  const { lang } = useLang();
  return (
    <div className={`offer-status st-${n.status}`} data-testid="offer-status" data-status={n.status}>
      <b>{t(`depth.neg.status.${n.status}`)}</b> <span className="muted small">{t(`depth.neg.stage.${n.stage}`)}</span>
      {n.reason && <span className="small"> — {n.reason[lang]}</span>}
      {n.status === 'open' && (
        <div className="neg-patience small">
          {n.stage === 'club' && <span>{t('depth.neg.patienceClub')} <Meter value={n.patience.club} testId="neg-patience-club" /></span>}
          <span>{t('depth.neg.patiencePlayer')} <Meter value={n.patience.player / 1.5} testId="neg-patience-player" /></span>
        </div>
      )}
    </div>
  );
}

function termsLine(t: ReturnType<typeof useT>, x: NegTerms): string {
  const parts = [t('club.terms', { fee: usd(x.fee), wage: usd(x.wage), years: x.years })];
  if (x.role) parts.push(t(`depth.role.${x.role}`));
  if (x.signingBonus) parts.push(`${t('club.offer.signingBonus')} ${usd(x.signingBonus)}`);
  if (x.releaseClause !== undefined) parts.push(`${t('club.offer.releaseClause')} ${usd(x.releaseClause)}`);
  if (x.sellOn) parts.push(`${t('club.offer.sellOn')} ${Math.round(x.sellOn * 100)}%`);
  return parts.join(' · ');
}

function Rounds({ n }: { n: Negotiation }) {
  const t = useT();
  const { lang } = useLang();
  return (
    <ol className="neg-rounds" data-testid="neg-rounds">
      {n.rounds.map((r, i) => (
        <li key={i} className={`neg-r by-${r.by} v-${r.verdict ?? 'ask'}`}>
          <span className="neg-who">{t(`depth.neg.by.${r.by}`)}</span>
          {r.verdict ? <b> {t(`depth.neg.verdict.${r.verdict}`)}</b> : null}
          <span className="small"> {termsLine(t, r.terms)}</span>
          {r.note && r.verdict !== 'accept' && <div className="small muted">{r.note[lang]}</div>}
        </li>
      ))}
    </ol>
  );
}

function PersonalityLine({ playerId }: { playerId: string }) {
  const t = useT();
  const w = useWorld();
  const p = w.players[playerId];
  if (!p) return null;
  const pv = personalityView(w, p);
  return (
    <div className="small muted neg-pers" data-testid="neg-personality" title={pv.estimated ? t('depth.pers.estimatedTip', { basis: pv.basis }) : undefined}>
      {t('depth.pers.ambition')} <TierBadge v={pv.ambition} estimated={pv.estimated} /> {t('depth.pers.loyalty')} <TierBadge v={pv.loyalty} estimated={pv.estimated} /> {t('depth.pers.greed')} <TierBadge v={pv.greed} estimated={pv.estimated} />
      {pv.estimated && <span> · {t('depth.pers.estimated')}</span>}
      <span> · {t('depth.neg.credibility', { n: Math.round(credibility(w) * 100) })}</span>
    </div>
  );
}

export function OfferForm({ playerId }: { playerId: string }) {
  const t = useT();
  const w = useWorld();
  const p = w.players[playerId];
  const uid = userTeamId(w);
  const talks = talksFor(w, playerId);
  const open = talks?.status === 'open' ? talks : null;
  const baseKind = p ? offerKindFor(w, p) : 'free';
  const [kind, setKind] = useState<OfferKind>(open?.kind ?? baseKind);
  const seed: NegTerms = open
    ? (open.counter ?? open.rounds.filter((r) => r.by === 'buyer').at(-1)?.terms ?? { fee: 0, wage: 0, years: 1 })
    : p && uid ? openingFor(w, playerId, kind) : { fee: 0, wage: 0, years: 1 };
  const [fee, setFee] = useState(seed.fee);
  const [wage, setWage] = useState(seed.wage);
  const [years, setYears] = useState(seed.years);
  const [share, setShare] = useState(seed.wageShare ?? 0.5);
  const [role, setRole] = useState<PromiseRole | ''>(seed.role ?? '');
  const [extra, setExtra] = useState<Partial<Record<ExtraKey, number>>>(() => Object.fromEntries(EXTRA_KEYS.filter((k) => seed[k] !== undefined).map((k) => [k, seed[k]])));
  const [showMore, setShowMore] = useState(Object.keys(extra).length > 0);
  const [error, setError] = useState<string | null>(null);
  if (!p || !uid) return null;
  const win = windowInfo(w);
  const kinds: OfferKind[] = baseKind === 'transfer' ? ['transfer', 'loan'] : [baseKind];
  const load = (x: NegTerms) => {
    setFee(x.fee); setWage(x.wage); setYears(x.years); setRole(x.role ?? ''); setShare(x.wageShare ?? 0.5);
    const e = Object.fromEntries(EXTRA_KEYS.filter((k) => x[k] !== undefined).map((k) => [k, x[k]]));
    setExtra(e);
    if (Object.keys(e).length) setShowMore(true);
  };
  const pickKind = (k: OfferKind) => { setKind(k); load(openingFor(w, playerId, k)); };
  const terms = (): NegTerms => {
    const clauses = Object.fromEntries(Object.entries(extra).filter(([k, v]) => v !== undefined && v > 0 && (k !== 'sellOn' || kind === 'transfer')));
    return { fee: kind === 'loan' ? 0 : fee, wage, years: kind === 'loan' ? 1 : years, ...(kind === 'loan' ? { wageShare: share } : clauses), ...(role && kind !== 'loan' ? { role } : {}) };
  };
  const run = (fn: (x: World) => { world: World; neg: Negotiation | null; error: string | null }) => {
    let err: string | null = null;
    updateWorld((x) => { const r = fn(x); err = r.error; return r.world; });
    setError(err ? t(`club.err.${err}`) : null);
  };
  const submit = () => run((x) => (open ? propose(x, open.id, terms()) : startTalks(x, playerId, kind, terms())));
  const clubStage = !!open && open.stage === 'club';

  return (
    <div className="offer-form" data-testid="offer-form">
      <div className="small muted">{t(`club.kindHint.${kind}`)}</div>
      <PersonalityLine playerId={playerId} />
      {kinds.length > 1 && !open && (
        <div className="md-tabs">
          {kinds.map((k) => <button key={k} className={k === kind ? 'on' : ''} onClick={() => pickKind(k)} data-testid={`offer-kind-${k}`}>{t(`club.kind.${k}`)}</button>)}
        </div>
      )}
      {(kind === 'transfer' || kind === 'loan') && !win.open && <div className="warn small">{t('club.windowClosedNote', { days: win.days })}</div>}
      {(kind === 'transfer' || kind === 'loan') && win.open && isDeadlineDay(w.club!.date) && <div className="warn small" data-testid="deadline-day">{t('depth.deadlineDay')}</div>}
      {talks && <Rounds n={talks} />}
      {talks && <TalksStatus n={talks} />}
      {kind === 'transfer' && !(open && open.stage === 'player') && (
        <label className="of-row">{t('club.fee')}<input type="number" step={5000} value={fee} onChange={(e) => setFee(Number(e.target.value))} data-testid="offer-fee" /><span className="muted small">{usd(fee)}</span></label>
      )}
      {kind !== 'loan' && (
        <>
          <label className="of-row">{t('club.wage')}<input type="number" step={1000} value={wage} onChange={(e) => setWage(Number(e.target.value))} data-testid="offer-wage" /><span className="muted small">{usd(wage)}</span></label>
          <label className="of-row">{t('club.years')}<input type="number" min={1} max={4} value={years} onChange={(e) => setYears(Math.max(1, Math.min(4, Number(e.target.value))))} data-testid="offer-years" /></label>
          <label className="of-row">{t('depth.role.label')}
            <select value={role} onChange={(e) => setRole(e.target.value as PromiseRole | '')} data-testid="offer-role">
              {ROLES.map((r) => <option key={r} value={r}>{r ? t(`depth.role.${r}`) : t('depth.role.none')}</option>)}
            </select>
            <span className="muted small">{t('depth.role.hint')}</span>
          </label>
        </>
      )}
      {kind === 'loan' && (
        <label className="of-row">{t('club.wageShare')}<input type="number" min={0} max={1} step={0.05} value={share} onChange={(e) => setShare(Number(e.target.value))} data-testid="offer-share" /><span className="muted small">{Math.round(share * 100)}%</span></label>
      )}
      {kind !== 'loan' && (
        <>
          <button className="club-btn" onClick={() => setShowMore(!showMore)} data-testid="offer-more">{t(showMore ? 'club.offer.less' : 'club.offer.more')}</button>
          {showMore && ([...EXTRA_KEYS].filter((k) => k !== 'sellOn' || kind === 'transfer')).map((k) => (
            <label key={k} className="of-row">{t(`club.offer.${k}`)}
              <input type="number" min={0} step={k === 'sellOn' ? 0.05 : 5000} value={extra[k] ?? ''} placeholder={k === 'releaseClause' ? t('club.offer.default') : '0'}
                onChange={(e) => setExtra({ ...extra, [k]: e.target.value === '' ? undefined : Number(e.target.value) })} data-testid={`offer-${k}`} />
              <span className="muted small">{k === 'sellOn' ? `${Math.round((extra[k] ?? 0) * 100)}%` : usd(extra[k] ?? 0)}</span>
            </label>
          ))}
          <div className="small muted" data-testid="offer-agent">{t('club.offer.agent', { hard: Math.round(agentOf(w, playerId).hardness * 100), fee: usd(agentFee(w, playerId, { fee, wage, years })) })}</div>
        </>
      )}
      {clubStage && <div className="small muted">{t('depth.neg.clubFirst')}</div>}
      <div className="club-actions">
        <button className="club-btn primary" onClick={submit} data-testid="offer-submit">{t(open ? 'depth.neg.propose' : kind === 'renewal' ? 'club.submitRenewal' : 'club.submitOffer')}</button>
        {open?.counter && <button className="club-btn" onClick={() => run((x) => acceptCounter(x, open.id))} data-testid="counter-accept">{t('club.acceptCounter')}</button>}
        {open && <button className="club-btn" onClick={() => updateWorld((x) => walkAway(x, open.id))} data-testid="counter-withdraw">{t('depth.neg.walk')}</button>}
      </div>
      {error && <div className="err small" data-testid="offer-error">{error}</div>}
    </div>
  );
}

function UtilityLine({ o }: { o: TransferOffer }) {
  const t = useT();
  const u = o.utility!;
  const f = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(2);
  return (
    <div className="small muted" data-testid="offer-utility">
      {t('club.utility', { total: f(u.total), wage: f(u.wage), amb: f(u.ambition), role: f(u.role), len: f(u.length) })}
      {u.margin !== undefined && <> · {t('club.utilityMargin', { m: f(u.margin) })}</>}
      {(u.morale !== undefined || u.playTime !== undefined) && <> · {t('club.utilityRenewal', { morale: f(u.morale ?? 0), time: f(u.playTime ?? 0) })}</>}
    </div>
  );
}

export function CounterButtons({ o }: { o: TransferOffer }) {
  const t = useT();
  return (
    <div className="club-actions">
      <button className="club-btn primary" onClick={() => updateWorld((w) => answerCounter(w, o.id, true))} data-testid="counter-accept">{t('club.acceptCounter')}</button>
      <button className="club-btn" onClick={() => updateWorld((w) => answerCounter(w, o.id, false))} data-testid="counter-withdraw">{t('club.withdraw')}</button>
    </div>
  );
}

/** Contract panel for the player detail. */
export function ContractPanel({ playerId }: { playerId: string }) {
  const t = useT();
  const w = useWorld();
  const p = w.players[playerId];
  const uid = userTeamId(w);
  if (!p || !w.club) return null;
  const c = w.club.contracts[playerId];
  const mine = !!uid && p.teamId === uid;
  const loan = w.club.loans.find((l) => l.playerId === playerId);
  const est = scoutedAbility(w, uid, p);
  const shortlisted = w.club.shortlist.includes(playerId);
  // Our latest offer for this player (kept in the world, so it survives the player changing club).
  const last = w.club.offers.filter((o) => o.playerId === playerId && o.toTeamId === uid).at(-1);
  const talks = talksFor(w, playerId);
  return (
    <div className="contract-panel" data-testid="contract-panel">
      <div className="attr-grouplabel">{t('club.contract')}</div>
      {c ? (
        <div className="small">
          <div>{t('club.contractLine', { team: w.teams[c.teamId]?.name ?? c.teamId, end: c.endSeason })}</div>
          {mine && <div>{t('club.salaryLine', { wage: usd(c.salary) })}</div>}
          {c.buyout !== null && <div>{t('club.buyoutLine', { buyout: usd(c.buyout) })}</div>}
          <div className="muted">{t(`club.squadRole.${c.squadRole}`)}{loan ? ` · ${t('club.onLoan', { team: w.teams[loan.toTeamId]?.name ?? loan.toTeamId })}` : ''}</div>
        </div>
      ) : <div className="small muted" data-testid="contract-none">{t('club.noContract')}</div>}
      {!mine && <div className="small mt">{t('club.valueLine', { value: usd(p.teamId ? playerValue(w, p, uid) : 0), ca: `${est.caLo}–${est.caHi}`, pa: `${est.paLo}–${est.paHi}` })}</div>}
      {!mine && <button className="club-btn" onClick={() => updateWorld((x) => toggleShortlist(x, playerId))} data-testid="shortlist-toggle">{t(shortlisted ? 'club.unshortlist' : 'club.shortlist')}</button>}
      {uid && <OfferForm key={`${playerId}-${p.teamId ?? 'free'}-${talks?.id ?? 'new'}-${talks?.status ?? ''}-${talks?.rounds.length ?? 0}`} playerId={playerId} />}
      {last && !talks && <OfferStatus o={last} />}
      {last?.status === 'countered' && !talks && <CounterButtons o={last} />}
      {last?.utility && !talks && <UtilityLine o={last} />}
      {mine && !loan && (
        <div className="club-actions mt">
          <button className="club-btn" onClick={() => updateWorld((x) => toggleListed(x, playerId))} data-testid="list-toggle">{t(isListed(w, playerId) ? 'depth.unlist' : 'depth.list')}</button>
          <button className="club-btn danger" onClick={() => updateWorld((x) => releasePlayer(x, playerId))} data-testid="release-player">{t('club.release')}</button>
        </div>
      )}
    </div>
  );
}
