// My squad (UX-5) + the FM-style player profile + player comparison (UX-10). Own players only
// (+ academy). The world's player list stays in "Player search" (SquadScreen).
import { useMemo, useState } from 'react';
import { useT, type TFn } from '../../i18n/index.tsx';
import { useCareer } from '../../career/session.ts';
import { FIT_ROLES, devPoints, mySquad, profileGroups, roleFits, type AttrView, type MySquadRow } from '../../career/squad.ts';
import { scoutedAbility, type CareerState, type WorldPlayer } from '../../career/world.ts';
import { usd } from '../../career/club.ts';
import { agentRole } from '../../matchday/roster.ts';
import { Icon } from '../matchday/Icons.tsx';
import { AgentPortrait, RoleIcon } from '../../game-assets/GameArt.tsx';
import { ContractPanel } from '../club/ContractPanel.tsx';
import { SeasonBox } from '../SquadScreen.tsx';
import { Flag } from '../../ui.tsx';
import { Meter, RoleChip, Stars, TierBadge, VlHead, VlPanel } from '../../ui/vl.tsx';
import './squad.css';

const pct = (v: number) => Math.round(v * 100);

function AttrRow({ a, t }: { a: AttrView; t: TFn }) {
  const title = a.estimated ? t('sq.attr.estimated', { basis: a.basis ?? '—' }) : t('sq.attr.measured');
  return (
    <div className={`sq-attr ${a.estimated ? 'est' : ''}`} data-testid={`attr-${a.key}`}>
      <span className="sq-attr-name">{t(`attr.${a.key}`)}</span>
      <TierBadge v={a.v} lo={a.lo} hi={a.hi} estimated={a.estimated} title={title} />
    </div>
  );
}

function groupMean(list: AttrView[]): number {
  return list.length ? Math.round(list.reduce((s, a) => s + a.v, 0) / list.length) : 0;
}

function DevGraph({ c, p, t }: { c: CareerState; p: WorldPlayer; t: TFn }) {
  const pts = devPoints(c, p);
  if (pts.length === 0) return <p className="muted small">{t('dev.noHistory')}</p>;
  const W = 340, H = 130, PAD = 26;
  const ys = pts.map((q) => q.ca);
  const yMin = Math.max(1, Math.min(...ys) - 10), yMax = Math.min(200, Math.max(...ys) + 10);
  const xs = pts.map((q) => q.season);
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  const X = (x: number) => PAD + (xMax === xMin ? (W - 2 * PAD) / 2 : ((x - xMin) / (xMax - xMin)) * (W - 2 * PAD));
  const Y = (y: number) => H - PAD - ((y - yMin) / Math.max(1, yMax - yMin)) * (H - 2 * PAD);
  return (
    <svg className="sq-dev" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={t('sq.dev')} data-testid="sq-dev">
      <line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} className="sq-dev-axis" />
      <text x={2} y={Y(yMax) + 4} className="sq-dev-tick">{Math.round(yMax)}</text>
      <text x={2} y={Y(yMin) + 4} className="sq-dev-tick">{Math.round(yMin)}</text>
      {pts.length > 1 && <polyline className="sq-dev-line" points={pts.map((q) => `${X(q.season)},${Y(q.ca)}`).join(' ')} />}
      {pts.map((q) => (
        <g key={q.season}>
          <rect x={X(q.season) - 4} y={Y(q.ca) - 4} width={8} height={8} transform={`rotate(45 ${X(q.season)} ${Y(q.ca)})`} className={q.now ? 'sq-dev-now' : 'sq-dev-dot'}><title>{`${q.season}: CA ${q.ca}`}</title></rect>
          <text x={X(q.season)} y={H - 8} className="sq-dev-tick" textAnchor="middle">{q.now ? t('sq.dev.now') : q.season}</text>
        </g>
      ))}
    </svg>
  );
}

export function PlayerProfile({ c, playerId, onBack }: { c: CareerState; playerId: string; onBack: () => void }) {
  const t = useT();
  const w = c.world;
  const p = w.players[playerId]!;
  const row = mySquad(c).find((r) => r.playerId === playerId);
  const own = !!row;
  const groups = profileGroups(w, p, own, c.date);
  const fits = roleFits(w, p, own);
  const est = scoutedAbility(w, own ? null : c.userTeamId, p);
  const mastery = groups.teamwork?.find((a) => a.key === 'agentMastery');
  return (
    <div className="pad sq-profile" data-testid="player-profile">
      <button className="ord-cancel" onClick={onBack} data-testid="profile-back"><Icon name="back" size={11} /> {t('sq.back')}</button>
      <section className="sq-hero vl-panel vl-bracket">
        {p.agentPool.length > 0 && <AgentPortrait slug={p.agentPool[0]} size={84} className="sq-hero-face" testId="profile-main-agent" />}
        <div className="sq-hero-id">
          <div className="vl-kicker">{row?.academy ? t('sq.academy') : row?.inLineup ? t('sq.starter') : own ? t('sq.squad') : t('sq.other')}</div>
          <div className="sq-hero-handle" data-testid="profile-handle">{p.handle ?? p.playerId}</div>
          <div className="sq-hero-meta">
            <RoleChip role={p.role} label={p.role ? t(`sq.role.${p.role}`) : '—'} />
            <Flag cc={p.country} />
            <span>{t(p.ageEstimated ? 'career.ageEst' : 'career.age', { n: p.age })}</span>
            {p.name && <span className="muted">{p.name}</span>}
          </div>
        </div>
        <div className="sq-hero-ca">
          <div><span className="vl-label">CA</span><b className="vl-num">{own ? est.ca : `${est.caLo}–${est.caHi}`}</b></div>
          <div><span className="vl-label">PA</span><b className="vl-num">{est.paLo === est.paHi ? est.pa : `${est.paLo}–${est.paHi}`}</b></div>
        </div>
        <div className="sq-hero-groups">
          {(['technical', 'mental', 'teamwork'] as const).map((g) => (
            <div key={g}><span className="vl-label">{t(`sq.group.${g}`)}</span><TierBadge v={groupMean(groups[g] ?? [])} /></div>
          ))}
        </div>
        {row && (
          <div className="sq-hero-state">
            <div><span className="vl-label">{t('sq.col.condition')}</span><Meter value={row.condition} /></div>
            <div><span className="vl-label">{t('sq.col.sharpness')}</span><Meter value={row.sharpness} /></div>
            <div><span className="vl-label">{t('sq.col.morale')}</span><Meter value={row.morale} /></div>
          </div>
        )}
      </section>

      <div className="sq-attrgrid">
        {(['technical', 'mental', 'teamwork'] as const).map((g) => (
          <VlPanel key={g} title={t(`sq.group.${g}`)} note={t('sq.group.mean', { n: groupMean(groups[g] ?? []) })} testId={`profile-group-${g}`}>
            {(groups[g] ?? []).map((a) => <AttrRow key={a.key} a={a} t={t} />)}
          </VlPanel>
        ))}
      </div>
      <p className="muted small sq-legend"><span className="vl-tier t-b est">12–15</span> {t('sq.legend.est')} · <span className="vl-tier t-b">13</span> {t('sq.legend.measured')}</p>

      <div className="sq-lower">
        <VlPanel title={t('sq.agents')} note={mastery ? t('sq.agents.mastery', { v: mastery.lo === mastery.hi ? mastery.v : `${mastery.lo}–${mastery.hi}` }) : undefined} testId="profile-agents">
          <div className="sq-agents">
            {p.agentPool.length === 0 && <span className="muted small">{t('sq.agents.none')}</span>}
            {p.agentPool.slice(0, 12).map((a, i) => {
              const role = agentRole(a);
              return (
                <span key={a} className={`sq-agent ${i < 3 ? 'main' : ''}`} title={role ? t(`mdx.role.${role}`) : undefined}>
                  <AgentPortrait slug={a} size={22} shape="round" />{role && <RoleIcon role={role} size={12} />}<b>{a}</b>
                </span>
              );
            })}
          </div>
          <p className="muted small">{t('sq.agents.note')}</p>
        </VlPanel>
        <VlPanel title={t('sq.fit')} note={t('sq.fit.note')} testId="profile-fit">
          {FIT_ROLES.map((r) => (
            <div key={r} className={`sq-fit ${p.role === r ? 'own' : ''}`}><RoleChip role={r} label={t(`sq.role.${r}`)} /><Stars value={fits[r] ?? 0} title={`${(fits[r] ?? 0).toFixed(1)}/5`} /></div>
          ))}
        </VlPanel>
        <VlPanel title={t('sq.dev')} note={t('sq.dev.note')} testId="profile-dev">
          <DevGraph c={c} p={p} t={t} />
        </VlPanel>
        <VlPanel title={t('box.season')} testId="profile-season">
          {(c.stats[playerId]?.maps ?? 0) > 0 ? <SeasonBox playerId={playerId} /> : <p className="muted small">{t('sq.season.none')}</p>}
        </VlPanel>
        <VlPanel title={t('sq.contract')} className="sq-span2" testId="profile-contract">
          <ContractPanel playerId={playerId} />
        </VlPanel>
      </div>
    </div>
  );
}

function Compare({ c, ids, onClose }: { c: CareerState; ids: string[]; onClose: () => void }) {
  const t = useT();
  const w = c.world;
  const cols = ids.map((id) => ({ id, p: w.players[id]!, g: profileGroups(w, w.players[id]!, true, c.date) }));
  return (
    <VlPanel title={t('sq.compare')} bracket testId="sq-compare">
      <table className="sq-cmp">
        <thead><tr><th />{cols.map((x) => <th key={x.id}>{x.p.handle}</th>)}</tr></thead>
        <tbody>
          {(['technical', 'mental', 'teamwork'] as const).flatMap((g) => [
            <tr key={g} className="sq-cmp-group"><td colSpan={cols.length + 1}>{t(`sq.group.${g}`)}</td></tr>,
            ...(cols[0]?.g[g] ?? []).map((a0) => {
              const vals = cols.map((x) => x.g[g]?.find((a) => a.key === a0.key));
              const best = Math.max(...vals.map((v) => v?.v ?? 0));
              return (
                <tr key={a0.key}>
                  <td>{t(`attr.${a0.key}`)}</td>
                  {vals.map((v, i) => <td key={i} className={v && v.v === best && cols.length > 1 ? 'best' : ''}>{v ? <TierBadge v={v.v} lo={v.lo} hi={v.hi} estimated={v.estimated} /> : '—'}</td>)}
                </tr>
              );
            }),
          ])}
        </tbody>
      </table>
      <button className="ord-cancel mt" onClick={onClose} data-testid="sq-compare-close">{t('sq.compare.close')}</button>
    </VlPanel>
  );
}

type SortKey = 'default' | 'ca' | 'fit' | 'condition' | 'sharpness' | 'morale' | 'form' | 'contract' | 'wage';

export function MySquadScreen() {
  const t = useT();
  const cs = useCareer();
  const c = cs.career!;
  const rows = useMemo(() => mySquad(c), [c, cs.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = useState<string | null>(null);
  const [sort, setSort] = useState<SortKey>('default');
  const [cmp, setCmp] = useState<string[]>([]);
  const [showCmp, setShowCmp] = useState(false);
  if (open && c.world.players[open]) return <PlayerProfile c={c} playerId={open} onBack={() => setOpen(null)} />;

  const sv = (r: MySquadRow): number => (sort === 'ca' ? r.ca : sort === 'fit' ? r.fit : sort === 'condition' ? r.condition : sort === 'sharpness' ? r.sharpness
    : sort === 'morale' ? r.morale : sort === 'form' ? r.form ?? -1 : sort === 'contract' ? -(r.contractEnd ?? 9999) : sort === 'wage' ? r.wage ?? 0 : 0);
  const list = sort === 'default' ? rows : [...rows].sort((a, b) => sv(b) - sv(a));
  const th = (k: SortKey, label: string) => <th className={`sortable ${sort === k ? 'on' : ''}`} onClick={() => setSort(sort === k ? 'default' : k)} data-testid={`sq-sort-${k}`}>{label}</th>;
  const season = c.world.season;
  const toggleCmp = (id: string) => setCmp((x) => (x.includes(id) ? x.filter((y) => y !== id) : x.length >= 3 ? [...x.slice(1), id] : [...x, id]));

  return (
    <div className="pad sq" data-testid="my-squad">
      <VlHead kicker={c.world.teams[c.userTeamId]?.name} title={t('sq.title')} sub={t('sq.sub', { n: rows.filter((r) => !r.academy).length, a: rows.filter((r) => r.academy).length })}>
        <button className="ord-cancel" disabled={cmp.length < 2} onClick={() => setShowCmp(true)} data-testid="sq-compare-open">{t('sq.compare.n', { n: cmp.length })}</button>
      </VlHead>
      {showCmp && cmp.length >= 2 && <Compare c={c} ids={cmp} onClose={() => setShowCmp(false)} />}
      <div className="dt-scroll">
        <table className="dt sq-table">
          <thead>
            <tr>
              <th title={t('sq.compare.pick')}>⇄</th>
              <th>{t('home.squad.player')}</th>
              <th>{t('col.role')}</th>
              {th('fit', t('sq.col.fit'))}
              {th('ca', 'CA')}
              {th('condition', t('sq.col.condition'))}
              {th('sharpness', t('sq.col.sharpness'))}
              {th('morale', t('sq.col.morale'))}
              {th('form', t('sq.col.form'))}
              {th('contract', t('sq.col.contract'))}
              {th('wage', t('sq.col.wage'))}
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.playerId} className={`click ${r.inLineup ? 'starter' : ''} ${r.academy ? 'academy' : ''}`} onClick={() => setOpen(r.playerId)} data-testid={`sq-row-${r.playerId}`}>
                <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={cmp.includes(r.playerId)} onChange={() => toggleCmp(r.playerId)} aria-label={t('sq.compare.pick')} data-testid={`sq-cmp-${r.playerId}`} /></td>
                <td>
                  <b className="sq-handle">{r.handle}</b>
                  {r.inLineup && <span className="sq-tag lead">{t('sq.tag.start')}</span>}
                  {r.academy && <span className="sq-tag">{t('sq.tag.academy')}</span>}
                  <div className="muted small sq-sub">{t('career.age', { n: r.age })}<span className="sq-mains" aria-hidden>{r.player.agentPool.slice(0, 3).map((a) => <AgentPortrait key={a} slug={a} size={18} shape="round" />)}</span></div>
                </td>
                <td><RoleChip role={r.role} label={r.role !== '—' ? t(`sq.role.${r.role}`) : '—'} /></td>
                <td><Stars value={r.fit} title={t('sq.fit.best', { role: t(`sq.role.${r.bestRole}`) })} /></td>
                <td className="vl-num sq-ca">{r.ca}</td>
                <td><Meter value={r.condition} /></td>
                <td><Meter value={r.sharpness} /></td>
                <td><Meter value={r.morale} /></td>
                <td className={r.form === null ? 'muted' : r.form >= 0.55 ? 'form-up' : r.form <= 0.45 ? 'form-down' : ''}>{r.form === null ? '—' : <><span className="vl-num">{pct(r.form)}</span> <span className="muted small">{r.kills}/{r.deaths}</span></>}</td>
                <td className={r.contractEnd !== null && r.contractEnd <= season ? 'warn' : ''}>{r.contractEnd ?? '—'}</td>
                <td>{r.wage !== null ? usd(r.wage) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small mt">{t('sq.note')}</p>
    </div>
  );
}
