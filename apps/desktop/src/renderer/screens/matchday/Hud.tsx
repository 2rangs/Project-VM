// HUD pieces of the live match screen: the top score bar, the two roster panels, the kill
// feed, the situational banners and the bottom transport / coach bar. All of them are plain
// functions of the current Frame — they hold no match state of their own.
import type { ReactNode } from 'react';
import type { MatchSummary, SessionState } from '../../../shared/ipc.ts';
import type { TFn } from '../../i18n/index.tsx';
import type { Frame, FrameUnit } from '../../matchday/frame.ts';
import type { MonitorStatus } from '../../matchday/monitor.ts';
import { formatClock, planOf, roundMarks } from '../../matchday/monitor.ts';
import { duelCards } from '../../matchday/duels.ts';
import { parseCall, type CallLabel } from '../../decisions.ts';
import { findPlayer, isAlive, teamPlayers, type MatchTimeline, type RoundTimeline, type TeamSlot } from '../../matchday/timeline.ts';
import { TEMPOS, HIGHLIGHT_LEVELS, type Tempo, type ViewMode, type HighlightLevel } from '../../matchday/prefs.ts';
import { keyRoundReasons } from '../../matchday/highlights.ts';
import type { SwingMoment } from '../../matchday/winprob.ts';
import { agentOfSlot } from '../../matchday/roster.ts';
import { buyReason, dropsOf } from '../../matchday/economy.ts';
import { Icon, STATE_ICON, type IconName } from './Icons.tsx';
import { AgentPortrait, WeaponIcon } from '../../game-assets/GameArt.tsx';
import { useBroadcastArt } from './broadcast-art.tsx';
import { PlayerCardView } from './BroadcastCards.tsx';
import { playerCard } from '../../matchday/cards.ts';
import { useTeamComp } from './comps-context.tsx';

export type NameOf = (id: string) => string;
export type ZoneName = (id: string | null | undefined) => string;
const other = (t: TeamSlot): TeamSlot => (t === 'A' ? 'B' : 'A');

/** One line describing what a player is doing, for roster rows and monitor captions. */
export function statusText(t: TFn, s: MonitorStatus, zoneName: ZoneName, nameOf: NameOf): string {
  switch (s.state) {
    case 'dead': return s.opponentId ? t('mdx.state.deadBy', { name: nameOf(s.opponentId) }) : t('mdx.state.dead');
    case 'fighting': return s.opponentId ? t('mdx.state.fightingVs', { name: nameOf(s.opponentId) }) : t('mdx.state.fighting');
    case 'planting': return t('mdx.state.planting', { pct: Math.round((s.progress ?? 0) * 100) });
    case 'defusing': return t('mdx.state.defusing', { pct: Math.round((s.progress ?? 0) * 100) });
    case 'moving': return t(s.moveMode === 'walk' ? 'mdx.state.walking' : 'mdx.state.moving', { zone: zoneName(s.toZone) });
    default: return t('mdx.state.holding', { zone: zoneName(s.zone) });
  }
}

/** Agent head portrait + agent name for engine slot `slot` of `team` (default: our team A) — the
 *  team's real comp from CompsContext (identity label; the role name is the tooltip). */
export function AgentTag({ slot, t, team = 'A' }: { slot: number; t: TFn; team?: TeamSlot }) {
  const comp = useTeamComp(team);
  const agent = agentOfSlot(slot, comp);
  if (!agent) return null;
  return <span className="mdx-agent" title={t(`mdx.role.${agent.role}`)}><AgentPortrait slug={comp[slot - 1] ?? agent.name} size={14} shape="round" title={agent.name} />{agent.name}</span>;
}

// ── top bar ────────────────────────────────────────────────────────────────────────────────

function Pips({ alive, team }: { alive: number; team: 'ally' | 'enemy' }) {
  return (
    <span className={`mdx-pips ${team}`} aria-label={`${alive}/5`}>
      {[0, 1, 2, 3, 4].map((i) => <i key={i} className={i < alive ? 'on' : ''} />)}
    </span>
  );
}

export function TopHud({
  t, mode, onMode, onExit, onReview, teams, viewTeam, score, frame, round, nextRound, pov, onPov, povLocked,
  belief, onBelief, hasPerception, sourceLabel, mapName, seed, cams3d = true,
}: {
  t: TFn; mode: ViewMode; onMode: (m: ViewMode) => void; onExit: () => void; onReview: (() => void) | null;
  cams3d?: boolean;
  teams: MatchSummary['teams']; viewTeam: TeamSlot; score: Record<TeamSlot, number>;
  frame: Frame | null; round: RoundTimeline | null; nextRound: { roundNumber: number; attacker: TeamSlot } | null;
  pov: TeamSlot; onPov: (p: TeamSlot) => void; povLocked: boolean;
  belief: boolean; onBelief: (v: boolean) => void; hasPerception: boolean;
  sourceLabel: string; mapName: string; seed: number | null;
}) {
  const ally = viewTeam, enemy = other(viewTeam);
  const attacker = nextRound?.attacker ?? round?.attacker ?? 'A';
  const sit = frame?.situation;
  const phase = nextRound ? (nextRound.roundNumber === 1 || nextRound.roundNumber === 13 ? 'pistol' : null) : round?.summary?.phase;
  const roundNo = nextRound?.roundNumber ?? round?.roundNum ?? 1;
  const matchPoint = Math.max(score.A, score.B) === 12 && score.A !== score.B; // regulation match point
  const spikeOn = sit && (sit.spike.phase === 'planted' || sit.spike.phase === 'defusing');
  const side = (team: TeamSlot) => (team === attacker ? t('mdx.side.attack') : t('mdx.side.defense'));

  return (
    <header className="mdx-top">
      <div className="mdx-top-left">
        <button className="mdx-crumb" onClick={onExit} data-testid="md-exit" title={t('mdx.exit.hint')}>
          <Icon name="back" size={12} /><span>{t('mdx.exit')}</span><i>//</i><b>{t('mdx.crumb.match')}</b>
        </button>
        {cams3d && (
          <div className="mdx-seg" role="tablist" aria-label={t('mdx.mode.label')} data-testid="view-mode">
            <button role="tab" aria-selected={mode === 'tactical'} className={mode === 'tactical' ? 'on' : ''} onClick={() => onMode('tactical')} data-testid="view-mode-tactical">{t('mdx.mode.tactical')}</button>
            <button role="tab" aria-selected={mode === 'cams'} className={mode === 'cams' ? 'on' : ''} onClick={() => onMode('cams')} data-testid="view-mode-cams">{t('mdx.mode.cams')}</button>
          </div>
        )}
      </div>

      <div className="mdx-score" data-testid="scoreboard">
        <div className="mdx-team ally">
          <span className="mdx-team-name">{teams[ally].name}</span>
          <span className="mdx-team-meta"><span className="mdx-sidetag"><Icon name={ally === attacker ? 'attack' : 'defense'} size={11} />{side(ally)}</span><Pips alive={sit?.alive[ally] ?? 5} team="ally" /></span>
        </div>
        <b className="mdx-pts ally">{score[ally]}</b>
        <div className={`mdx-clock ${spikeOn ? 'spike' : ''} ${spikeOn && (sit!.spike.remainingMs ?? 0) < 10000 ? 'urgent' : ''}`}>
          <span className="mdx-clock-label">
            {nextRound ? t('mdx.round.next', { n: roundNo }) : t('mdx.round.n', { n: roundNo })}
            {phase === 'pistol' && <em>{t('mdx.phase.pistol')}</em>}
            {phase === 'overtime' && <em>{t('mdx.phase.ot')}</em>}
            {matchPoint && phase !== 'overtime' && <em className="hot">{t('mdx.phase.matchPoint')}</em>}
            {sit?.buyPhase && !nextRound && <em className="buy">{t('mdx.phase.buy')}</em>}
          </span>
          <strong className="mdx-clock-time">{spikeOn && <Icon name="spike" size={18} />}{sit && !nextRound ? formatClock(sit.clockMs) : formatClock(100000)}</strong>
        </div>
        <b className="mdx-pts enemy">{score[enemy]}</b>
        <div className="mdx-team enemy">
          <span className="mdx-team-name">{teams[enemy].name}</span>
          <span className="mdx-team-meta"><Pips alive={sit?.alive[enemy] ?? 5} team="enemy" /><span className="mdx-sidetag"><Icon name={enemy === attacker ? 'attack' : 'defense'} size={11} />{side(enemy)}</span></span>
        </div>
      </div>

      <div className="mdx-top-right">
        <span className="rv-src rv-src-simulated" title={sourceLabel}>SIMULATED · {mapName}{seed != null ? ` · seed ${seed}` : ''}</span>
        {hasPerception && (
          <>
            <label className="mdx-ctl" title={t('mdx.fog.hint')}>
              <span className="mdx-ctl-tag" data-testid="fog-on">{t('mdx.fog')}</span>
              <select value={pov === 'A' ? 0 : 1} onChange={(e) => onPov(Number(e.target.value) === 0 ? 'A' : 'B')} disabled={povLocked} data-testid="fog-pov">
                <option value={0}>{teams.A.name}</option>
                <option value={1}>{t('mdx.fog.debugPov', { name: teams.B.name })}</option>
              </select>
            </label>
            <label className="mdx-ctl check">
              <input type="checkbox" checked={belief} onChange={(e) => onBelief(e.target.checked)} data-testid="fog-belief" />
              {t('mdx.belief')}
            </label>
          </>
        )}
        {onReview && <button className="mdx-btn ghost" onClick={onReview} data-testid="tab-review">{t('mdx.review')}</button>}
      </div>
    </header>
  );
}

// ── rosters ────────────────────────────────────────────────────────────────────────────────

/** Our-vs-theirs at a glance: players alive as two opposing bars, so the balance reads without counting dots. */
export function MatchupStrip({ t, frame }: { t: TFn; frame: Frame | null }) {
  if (!frame) return null;
  const me = frame.team, foe = other(me);
  const a = frame.situation.alive[me], b = frame.situation.alive[foe];
  const tone = a > b ? 'up' : a < b ? 'down' : 'even';
  return (
    <div className={`mdx-matchup ${tone}`} data-testid="matchup-strip" title={t('mdx.matchup.hint')}>
      <b className="ally">{a}</b>
      <span className="mdx-mu-bar" aria-hidden>
        <i className="ally" style={{ width: `${(a / 5) * 50}%` }} />
        <i className="enemy" style={{ width: `${(b / 5) * 50}%` }} />
      </span>
      <b className="enemy">{b}</b>
    </div>
  );
}

/** Why our team bought what it did (the plan, the call that forced it, the alternative it beat), and who got a dropped weapon. */
export function BuyReasonPanel({ t, frame, nameOf }: { t: TFn; frame: Frame | null; nameOf: NameOf }) {
  const round = frame?.round;
  const buy = round?.summary?.buys[frame!.team];
  const reason = buyReason(buy);
  if (!round || !reason) return null;
  const drops = dropsOf(buy);
  const slotName = (slot: number) => nameOf(`${round.players.find((p) => p.team === frame!.team)?.id.replace(/\d+$/, '') ?? 'atk'}${slot}`);
  return (
    <div className="mdx-intel mdx-buyreason" data-testid="buy-reason">
      <div className="mdx-feedhead"><i>//</i>{t('mdx.buy')}</div>
      <p className="mdx-buyline"><b>{t(`mdx.plan.${reason.plan}`)}</b>
        {reason.loadoutValue != null && <span>{t('mdx.buy.value', { n: reason.loadoutValue.toLocaleString() })}</span>}
        {reason.vctTier && <span className={`mdx-buy buy-${reason.tier}`}>{reason.vctTier}</span>}
      </p>
      {reason.call && <p className="mdx-buynote call">{t('mdx.buy.call', { call: t(`oecon.${reason.call}`) })}</p>}
      {reason.chosen && reason.beat && (
        <p className="mdx-buynote" title={t('mdx.buy.beat.tip')}>{t('mdx.buy.beat', { a: t(`mdx.plan.${reason.chosen.plan}`), av: reason.chosen.value.toFixed(2), b: t(`mdx.plan.${reason.beat.plan}`), bv: reason.beat.value.toFixed(2) })}</p>
      )}
      {drops.length > 0 && <p className="mdx-buynote">{drops.map((d) => t('mdx.buy.drop', { from: slotName(d.from), to: slotName(d.to), weapon: d.weapon })).join(' · ')}</p>}
    </div>
  );
}

/** Attack (coral) when this team is the round's attacker, else defense (mint). Flips at the half. */
function sideOfTeam(round: RoundTimeline | null, team: TeamSlot): 'attack' | 'defense' {
  return round && team === round.attacker ? 'attack' : 'defense';
}

/** Team header for a broadcast roster panel: name, side tag and the team bank. */
function PanelHead({ t, teamName, tone, side, bank }: {
  t: TFn; teamName: string; tone: 'ally' | 'enemy'; side: 'attack' | 'defense'; bank: { credits: number; ultPoints: number } | null;
}) {
  return (
    <div className={`bc-head ${tone} side-${side}`}>
      <div className="bc-head-id">
        <b>{teamName}</b>
        <span className="bc-head-side"><Icon name={side === 'attack' ? 'attack' : 'defense'} size={11} />{t(side === 'attack' ? 'mdx.side.attack' : 'mdx.side.defense')}</span>
      </div>
      {bank && (
        <div className="bc-head-bank">
          <span className="mdx-credits"><Icon name="credits" size={12} />{bank.credits.toLocaleString()}</span>
          <span className="mdx-ult"><Icon name="ult" size={10} />{t('mdx.ult', { n: bank.ultPoints })}</span>
        </div>
      )}
    </div>
  );
}

export function AllyPanel({ t, frame, teamName, nameOf, zoneName, bank, onPick, focusId, children }: {
  t: TFn; frame: Frame | null; teamName: string; nameOf: NameOf; zoneName: ZoneName;
  bank: { credits: number; ultPoints: number } | null; onPick?: (u: FrameUnit) => void; focusId?: string | null; children?: ReactNode;
}) {
  const art = useBroadcastArt();
  const round = frame?.round ?? null;
  const side = frame ? sideOfTeam(round, frame.team) : 'attack';
  const comp = useTeamComp(frame?.team ?? 'A');
  return (
    <aside className={`mdx-panel bc-panel ally side-${side}`} data-testid="ally-panel">
      <PanelHead t={t} teamName={teamName} tone="ally" side={side} bank={bank} />
      <ul className="bc-cards">
        {(frame?.units ?? []).map((u) => {
          const card = playerCard(frame!, frame!.team, u.slot, u.pose.alive, u.kills, u.id, comp);
          const prog = (u.status.state === 'planting' || u.status.state === 'defusing') ? (u.status.progress ?? 0) : null;
          return (
            <PlayerCardView key={u.slot} card={card} name={nameOf(u.id)} art={art} side={side} mirror={false}
              focused={focusId === u.id} onPick={onPick ? () => onPick(u) : undefined} progress={prog}
              sub={<span className={`bc-state st-${u.status.state}`}><Icon name={STATE_ICON[u.status.state] ?? 'hold'} size={10} />{statusText(t, u.status, zoneName, nameOf)}</span>}
              testId={`ally-card-${u.slot}`} />
          );
        })}
      </ul>
      {children}
    </aside>
  );
}

export function EnemyPanel({ t, frame, teamName, nameOf, zoneName, bank, children }: {
  t: TFn; frame: Frame | null; teamName: string; nameOf: NameOf; zoneName: ZoneName;
  bank: { credits: number; ultPoints: number } | null; children?: ReactNode;
}) {
  const art = useBroadcastArt();
  const round = frame?.round ?? null;
  const enemy = frame ? other(frame.team) : 'B';
  const side = frame ? sideOfTeam(round, enemy) : 'defense';
  const comp = useTeamComp(enemy);
  const players = round ? teamPlayers(round, enemy) : [];
  const killsBy = new Map<string, number>();
  for (const k of frame?.kills ?? []) if (k.killerId) killsBy.set(k.killerId, (killsBy.get(k.killerId) ?? 0) + 1);
  return (
    <aside className={`mdx-panel bc-panel enemy side-${side}`} data-testid="enemy-panel">
      <PanelHead t={t} teamName={teamName} tone="enemy" side={side} bank={bank} />
      <ul className="bc-cards">
        {players.map((p) => {
          const alive = isAlive(p, frame!.tMs);
          const known = frame!.lastKnown.get(p.id);
          const intel = !alive ? t('mdx.intel.dead')
            : known?.visible ? t('mdx.intel.visible', { zone: zoneName(known.zone) })
            : known ? t('mdx.intel.lastSeen', { zone: zoneName(known.zone), s: Math.round(known.ageMs / 1000) })
            : t('mdx.intel.unknown');
          const card = playerCard(frame!, enemy, p.slot, alive, killsBy.get(p.id) ?? 0, p.id, comp);
          return (
            <PlayerCardView key={p.slot} card={card} name={nameOf(p.id)} art={art} side={side} mirror
              sub={<span className={`bc-state ${known?.visible && alive ? 'st-fighting' : ''}`}>{intel}</span>}
              testId={`enemy-card-${p.slot}`} />
          );
        })}
      </ul>
      {children}
    </aside>
  );
}

export function KillFeed({ t, frame, nameOf, zoneName, limit = 6 }: { t: TFn; frame: Frame | null; nameOf: NameOf; zoneName: ZoneName; limit?: number }) {
  const comps = { A: useTeamComp('A'), B: useTeamComp('B') };
  if (!frame) return <div className="mdx-feed" data-testid="event-feed"><div className="mdx-feedhead"><i>//</i>{t('mdx.feed')}</div><p className="mdx-empty">{t('mdx.feed.empty')}</p></div>;
  const { round, tMs, team } = frame;
  type Item = { tMs: number; node: ReactNode; key: string };
  // the in-game kill feed: killer's agent head · killer · the gun's kill-feed silhouette · victim's head · victim
  const agentOf = (id: string | null): string | null => { const p = findPlayer(round, id); return p ? comps[p.team][p.slot - 1] ?? null : null; };
  const weaponOf = (id: string | null): string => { const p = findPlayer(round, id); return p ? playerCard(frame, p.team, p.slot, true, 0, p.id, comps[p.team]).weapon : ''; };
  const items: Item[] = frame.kills.map((k, i) => ({
    tMs: k.tMs, key: `k${i}`,
    node: (
      <>
        {agentOf(k.killerId) && <AgentPortrait slug={agentOf(k.killerId)} size={18} shape="killfeed" className="mdx-feed-agent" />}
        <b className={k.killerTeam === team ? 'ally' : 'enemy'}>{k.killerId ? nameOf(k.killerId) : '—'}</b>
        {weaponOf(k.killerId)
          ? <span className="mdx-killmark" title={t('mdx.feed.killed')}><WeaponIcon name={weaponOf(k.killerId)} height={13} flip={false} /></span>
          : <Icon name="kill" size={12} className="mdx-killmark" title={t('mdx.feed.killed')} />}
        {agentOf(k.victimId) && <AgentPortrait slug={agentOf(k.victimId)} size={18} shape="killfeed" className="mdx-feed-agent victim" />}
        <b className={k.victimTeam === team ? 'ally' : 'enemy'}>{nameOf(k.victimId)}</b>
        {k.zone && <span className="mdx-feed-zone">{zoneName(k.zone)}</span>}
      </>
    ),
  }));
  if (round.plant && tMs >= round.plant.tMs) items.push({ tMs: round.plant.tMs, key: 'plant', node: <><Icon name="spike" size={13} className="hot" /><span className="mdx-feed-note">{t('mdx.feed.plant', { name: round.plant.playerId ? nameOf(round.plant.playerId) : '—', site: round.plant.site ?? '?' })}</span></> });
  if (round.defuse && tMs >= round.defuse.tMs) items.push({ tMs: round.defuse.tMs, key: 'defuse', node: <><Icon name="spike" size={13} className="safe" /><span className="mdx-feed-note">{t('mdx.feed.defuse', { name: round.defuse.playerId ? nameOf(round.defuse.playerId) : '—' })}</span></> });
  items.sort((a, b) => b.tMs - a.tMs);
  return (
    <div className="mdx-feed" data-testid="event-feed">
      <div className="mdx-feedhead"><i>//</i>{t('mdx.feed')}</div>
      {items.length === 0 && <p className="mdx-empty">{t('mdx.feed.empty')}</p>}
      <ol>
        {items.slice(0, limit).map((it) => (
          <li key={it.key}><span className="mdx-feed-t">{formatClock(it.tMs - round.startMs)}</span>{it.node}</li>
        ))}
      </ol>
    </div>
  );
}

const SOUND_KEYS: Record<string, string> = { footstep: 'footstep', gunfire: 'gunfire', landing: 'landing', spikeDefuse: 'defuse', spikePlant: 'plant', abilityCast: 'ability' };
const SOUND_ICONS: Record<string, IconName> = { footstep: 'footstep', gunfire: 'gunfire', landing: 'footstep', spikeDefuse: 'spike', spikePlant: 'spike', abilityCast: 'ult' };

/** What the team knows about the enemy right now: contacts, remembered sightings, sound cues. */
export function IntelPanel({ t, frame, nameOf, zoneName, limit = 6 }: { t: TFn; frame: Frame | null; nameOf: NameOf; zoneName: ZoneName; limit?: number }) {
  const rows: Array<{ key: string; cls: string; icon: IconName; text: string; right: string }> = [];
  if (frame) {
    for (const e of frame.seen) rows.push({ key: `s${e.id}`, cls: 'enemy', icon: 'eye', text: t('mdx.intel.row.visible', { name: nameOf(e.id) }), right: zoneName(e.zone) });
    for (const g of frame.ghosts) rows.push({ key: `g${g.id}`, cls: 'enemy', icon: 'lastSeen', text: t('mdx.intel.row.ghost', { name: nameOf(g.id), s: Math.round(g.ageMs / 1000) }), right: zoneName(g.zone) });
    for (const s of frame.sounds) {
      if (s.kind !== 'footstep' && s.ageMs > 3000) continue;
      const label = t(`mdx.sound.${SOUND_KEYS[s.kind] ?? 'other'}`);
      rows.push({ key: `a${s.zone}${s.kind}`, cls: s.masked ? 'sound masked' : 'sound', icon: SOUND_ICONS[s.kind] ?? 'footstep', text: s.masked ? `${label} · ${t('mdx.sound.masked')}` : label, right: zoneName(s.zone) });
    }
  }
  return (
    <div className="mdx-intel" data-testid="intel-panel">
      <div className="mdx-feedhead"><i>//</i>{t('mdx.intel')}</div>
      {rows.length === 0 && <p className="mdx-empty">{t('mdx.intel.empty')}</p>}
      <ul>
        {rows.slice(0, limit).map((r) => <li key={r.key} className={r.cls}><Icon name={r.icon} size={12} /><span>{r.text}</span><span>{r.right}</span></li>)}
      </ul>
    </div>
  );
}

const REGION_LABEL: Record<string, string> = { A: 'A', B: 'B', C: 'C', mid: '미드' };
const PLAN_LABEL: Record<string, string> = {
  executeA: 'A 실행', executeB: 'B 실행', executeC: 'C 실행', split: '미드 스플릿',
  fakeThenRotate: '페이크 후 로테이트', midControl: '미드 장악', defaultLateExecute: '기본 후 늦은 실행',
};
const EFFECT_LABEL: Record<string, string> = {
  smoke: '연막', flash: '섬광', recon: '정찰', molly: '몰로토프', wall: '장벽', concuss: '진동',
  slow: '감속', trap: '장치', decoy: '교란', heal: '회복', movement: '이동기', suppress: '무력화',
};
const AGENT_KO: Record<string, string> = {
  omen: '오멘', brimstone: '브림스톤', viper: '바이퍼', astra: '아스트라', harbor: '하버', clove: '클로브',
  sova: '소바', breach: '브리치', skye: '스카이', kayo: '케이오', 'kay-o': '케이오', fade: '페이드', gekko: '게코',
  jett: '제트', raze: '레이즈', phoenix: '피닉스', reyna: '레이나', yoru: '요루', neon: '네온', iso: '이소',
  killjoy: '킬조이', cypher: '사이퍼', sage: '세이지', chamber: '체임버', deadlock: '데드록', vyse: '바이스',
};
const agentKo = (slug: string): string => AGENT_KO[slug.toLowerCase()] ?? slug;

type FrameHypothesis = NonNullable<Frame['hypothesis']>;

/**
 * Build the IGL's Korean call sentence from the STRUCTURED hypothesis (the engine ships ASCII-only
 * data; the sentence is composed here so no multibyte text crosses the engine line protocol).
 * "{근거} 보아하니 {구역별 인원} 추정 → {콜}."
 */
export function hypothesisNarrativeKo(h: FrameHypothesis): string {
  if (h.headcounts.length === 0) return '뚜렷한 단서 없음 — 기본(default)으로 정보 수집.';
  const cues = h.located.slice(0, 3).map((l) => {
    const where = l.region ? `${REGION_LABEL[l.region] ?? l.region} ` : '';
    const eff = l.abilityKind ? EFFECT_LABEL[l.abilityKind] ?? l.abilityKind : '스킬';
    return l.agentId ? `${where}${agentKo(l.agentId)} ${eff}` : `${where}${eff}`;
  });
  const cueClause = cues.length > 0 ? `${cues.join(', ')} 소리` : h.headcounts.slice(0, 2).map((c) => `${REGION_LABEL[c.region] ?? c.region} 쪽 기척`).join(', ');
  const counts = h.headcounts.map((c) => `${REGION_LABEL[c.region] ?? c.region}에 ${c.low === c.high ? `${c.low}명` : `${c.low}–${c.high}명`}`).join(', ');
  const R = (r: string | null) => (r ? REGION_LABEL[r] ?? r : '');
  let call: string;
  if (h.planHint === 'fakeThenRotate' && h.stackedRegion && h.targetRegion) call = `${R(h.stackedRegion)} 페이크 후 ${R(h.targetRegion)}로 로테이트`;
  else if ((h.planHint === 'executeA' || h.planHint === 'executeB' || h.planHint === 'executeC') && h.targetRegion) call = `${R(h.targetRegion)} 빠른 실행`;
  else if (h.planHint === 'split') call = '미드 장악 후 스플릿';
  else call = '기본(default) 후 늦은 실행';
  return `${cueClause} 보아하니 ${counts} 추정 → ${call}.`;
}

/**
 * The IGL's utility-intel read: the Korean hypothesis/call, per-site headcount estimate and the
 * agents it located from heard skill sounds. Rendered only when utility-intel recorded a hypothesis.
 */
export function HypothesisPanel({ frame, agentNameKo }: { frame: Frame | null; agentNameKo?: (slug: string) => string }) {
  const h = frame?.hypothesis;
  if (!h) return null;
  const pct = Math.round((h.confidence ?? 0) * 100);
  return (
    <div className="mdx-intel mdx-hypothesis" data-testid="hypothesis-panel">
      <div className="mdx-feedhead"><i>//</i>IGL 가설
        {h.planHint && <span className="mdx-plan-badge" data-testid="hypothesis-plan">{PLAN_LABEL[h.planHint] ?? h.planHint}</span>}
        <span className="mdx-conf" title="신뢰도">{pct}%</span>
      </div>
      <p className="mdx-hypo-call" data-testid="hypothesis-call">{hypothesisNarrativeKo(h)}</p>
      {h.headcounts.length > 0 && (
        <div className="mdx-hypo-counts">
          {h.headcounts.map((c) => (
            <span key={c.region} className={`mdx-count${c.region === h.stackedRegion ? ' stacked' : ''}${c.region === h.targetRegion ? ' target' : ''}`}>
              <b>{REGION_LABEL[c.region] ?? c.region}</b>{c.low === c.high ? `${c.low}` : `${c.low}–${c.high}`}명
            </span>
          ))}
        </div>
      )}
      {h.located.length > 0 && (
        <div className="mdx-hypo-agents">
          {h.located.slice(0, 5).map((l, i) => (
            <span key={`${l.zone}${i}`} className="mdx-agent-chip">
              {l.region ? `${REGION_LABEL[l.region] ?? l.region} ` : ''}
              {l.agentId ? (agentNameKo?.(l.agentId) ?? l.agentId) : (l.abilityKind ? '미상' : '?')}
              {l.abilityKind ? ` ${EFFECT_LABEL[l.abilityKind] ?? l.abilityKind}` : ''}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** The coach order in force for the round on screen (set during a tactical timeout). */
export function OrderChip({ t, order }: { t: TFn; order: { strategy?: string; economy?: string; tempo?: string } | null }) {
  if (!order) return null;
  const parts = [order.strategy && t(`ostrat.${order.strategy}`), order.economy && t(`oecon.${order.economy}`), order.tempo && t(`otempo.${order.tempo}`)].filter(Boolean);
  return <div className="mdx-order" data-testid="order-chip"><b>{t('mdx.order')}</b><span>{parts.join(' · ') || '—'}</span></div>;
}

// ── banners over the stage ─────────────────────────────────────────────────────────────────

export function Banners({ t, frame, nameOf, viewTeam }: { t: TFn; frame: Frame | null; nameOf: NameOf; viewTeam: TeamSlot }) {
  if (!frame || frame.situation.over) return null;
  const { spike, clutch } = frame.situation;
  const planted = spike.phase === 'planted' || spike.phase === 'defusing';
  return (
    <div className="mdx-banners" aria-live="polite">
      {spike.phase === 'planting' && <div className="mdx-banner spike soft">{t('mdx.spike.planting')}</div>}
      {planted && (
        <div className={`mdx-banner spike ${(spike.remainingMs ?? 0) < 10000 ? 'urgent' : ''}`} data-testid="spike-banner">
          <Icon name="spike" size={16} className="hot" />
          <span>{t('mdx.spike.planted', { site: spike.site ?? '?' })}</span>
          <strong>{formatClock(spike.remainingMs ?? 0)}</strong>
          <i className="mdx-banner-bar" style={{ width: `${Math.max(0, Math.min(100, ((spike.remainingMs ?? 0) / 45000) * 100))}%` }} />
        </div>
      )}
      {clutch && (
        <div className={`mdx-banner clutch ${clutch.team === viewTeam ? 'ally' : 'enemy'}`} data-testid="clutch-banner">
          <Icon name="fight" size={14} /><strong>1 v {clutch.versus}</strong>
          <span>{t('mdx.clutch', { name: nameOf(clutch.playerId) })}</span>
        </div>
      )}
    </div>
  );
}

/** A plan call in the same words the Review uses ("A 실행", "A 사이트 커밋", "… (슬로우)"). */
export function callText(t: TFn, text: string): string {
  const c: CallLabel = parseCall(text);
  if (c.kind === 'commit') return t('rev.dec.call.commit', { site: c.site });
  if (c.kind === 'rotate') return t(`rev.dec.call.${c.mode}`, { site: c.site, n: c.count });
  if (c.kind === 'hold') return t('rev.dec.call.hold');
  if (c.kind === 'raw') return c.text;
  const key = `ostrat.${c.id}`; const label = t(key); const base = label === key ? c.id : label;
  return c.slow ? t('rev.dec.call.slow', { call: base }) : base;
}

/** Duel cards: for each fight of the round, who saw first, who was pre-aimed, who was crossfired, what the angle cost. */
export function DuelCards({ t, round, viewTeam, nameOf, zoneName }: { t: TFn; round: RoundTimeline; viewTeam: TeamSlot; nameOf: NameOf; zoneName: ZoneName }) {
  const cards = duelCards(round.summary?.engagement, round.startMs, round.attacker, viewTeam);
  if (cards.length === 0) return <p className="mdx-duel-none" data-testid="duel-cards-none">{t('mdx.duel.none')}</p>;
  const side = (f: typeof cards[number]['ours']) => [
    f.preAim && t('mdx.duel.preaim'), f.moving && t('mdx.duel.moving'), f.crossfire && t('mdx.duel.crossfire'), f.info && t('mdx.duel.info'),
    f.angleDelayMs != null && f.angleDelayMs > 0 && t('mdx.duel.angle', { ms: Math.round(f.angleDelayMs) }), f.flashedMs > 0 && t('mdx.duel.flashed'),
  ].filter(Boolean).join(' · ') || '—';
  return (
    <ol className="mdx-duels" data-testid="duel-cards">
      {cards.slice(0, 8).map((c, i) => (
        <li key={i} className={c.winner ?? ''}>
          <header><span>{formatClock(c.tMs - round.startMs)}</span><b className="ally">{nameOf(c.ours.id)}</b><i>vs</i><b className="enemy">{nameOf(c.theirs.id)}</b><em>{zoneName(c.zone)} · {c.distanceM}m</em></header>
          <p className="first">{t(`mdx.duel.first.${c.firstSight}`)}{c.winner && <span className={c.winner}>{t(`mdx.duel.won.${c.winner}`)}</span>}</p>
          <p><b className="ally">{nameOf(c.ours.id)}</b> {side(c.ours)}</p>
          <p><b className="enemy">{nameOf(c.theirs.id)}</b> {side(c.theirs)}</p>
        </li>
      ))}
    </ol>
  );
}

/** Plan data a round may carry (RoundRecord.decisions, when the bridge passes it through). */
interface PlanLike { opening?: string | null; strategy?: string | null; feint?: string | null; revisions?: ReadonlyArray<{ atMs: number; from: string; to: string; reason?: string }> }

/**
 * Between-rounds summary: shown only once playback has reached the end of the round. Result and
 * reason, kills, economy after the round, our own plan changes (never the opponent's), and the
 * way forward.
 */
export function RoundResult({ t, round, viewTeam, score, teams, hint, nextLabel, onNext, nextDisabled, nameOf, zoneName, swings = [] }: {
  t: TFn; round: RoundTimeline; viewTeam: TeamSlot; score: Record<TeamSlot, number>; teams: MatchSummary['teams']; hint: string | null; nameOf: NameOf; zoneName: ZoneName;
  nextLabel: string | null; onNext: () => void; nextDisabled: boolean; swings?: readonly SwingMoment[];
}) {
  const sum = round.summary;
  const winner = sum?.winner;
  if (!winner || !sum) return null;
  const won = winner === viewTeam;
  const enemy = other(viewTeam);
  const plan = (sum as unknown as { decisions?: { plans?: Partial<Record<TeamSlot, PlanLike | null>> } | null }).decisions?.plans?.[viewTeam] ?? null;
  return (
    <div className={`mdx-result ${won ? 'won' : 'lost'}`} data-testid="round-result">
      <span className="mdx-result-kicker">{t('mdx.round.n', { n: round.roundNum })} · {t(`reason.${round.endReason ?? 'elimination'}`)}</span>
      <strong>{won ? t('mdx.result.won') : t('mdx.result.lost')}</strong>
      <span className="mdx-result-score">{teams[viewTeam].name} <b>{score[viewTeam]}</b> : <b>{score[enemy]}</b> {teams[enemy].name}</span>
      <dl className="mdx-result-facts">
        <div><dt>{t('mdx.sum.kills')}</dt><dd><b className="ally">{sum.kills[viewTeam]}</b> – <b className="enemy">{sum.kills[enemy]}</b></dd></div>
        <div><dt>{t('mdx.sum.economy')}</dt><dd>{sum.economy[viewTeam].credits.toLocaleString()} / {sum.economy[enemy].credits.toLocaleString()}</dd></div>
        <div><dt>{t('mdx.sum.buys')}</dt><dd>{t(`buy.${sum.buys[viewTeam].tier}`)} / {t(`buy.${sum.buys[enemy].tier}`)}</dd></div>
        {plan && (
          <div className="wide"><dt>{t('mdx.sum.plan')}</dt>
            <dd>{callText(t, plan.opening ?? '—')}{plan.strategy && plan.strategy !== plan.opening ? ` → ${callText(t, plan.strategy)}` : ''}
              {plan.feint && <span className="mdx-result-rev">{t('mdx.plan.feint', { site: plan.feint.replace(/^([a-z])-.*/, (_m, c) => c.toUpperCase()) })}</span>}
              {(plan.revisions ?? []).map((r, i) => <span key={i} className="mdx-result-rev">{formatClock(r.atMs)} {callText(t, r.from)} → {callText(t, r.to)}{r.reason ? ` (${r.reason})` : ''}</span>)}
            </dd>
          </div>
        )}
      </dl>
      {swings.length > 0 && (
        <div className="mdx-swings" data-testid="round-swings">
          <span className="mdx-swings-head">{t('mdx.swing.title')}</span>
          {swings.map((s, i) => (
            <span key={i} className={`mdx-swing ${s.delta >= 0 ? 'up' : 'down'}`}>
              <i>{formatClock(Math.max(0, s.tMs - round.startMs))}</i>
              {t(`mdx.swing.${s.kind}`)}
              <b>{s.delta >= 0 ? '+' : '−'}{Math.round(Math.abs(s.delta) * 100)}%</b>
            </span>
          ))}
        </div>
      )}
      {round.summary?.engagement !== undefined && (
        <details className="mdx-duelbox"><summary>{t('mdx.duel.title')}</summary><DuelCards t={t} round={round} viewTeam={viewTeam} nameOf={nameOf} zoneName={zoneName} /></details>
      )}
      {hint && <span className="mdx-result-hint">{hint}</span>}
      {nextLabel && <button className="mdx-btn primary" onClick={onNext} disabled={nextDisabled} data-testid="summary-next"><Icon name="play" size={13} />{nextLabel}</button>}
    </div>
  );
}

// ── live win probability (추정) ───────────────────────────────────────────────────────────────

/**
 * A compact split bar over the stage: the viewer team's estimated chance of winning the round now.
 * Labelled as an estimate (추정) and pinned to the real result once the round ends, so it never
 * contradicts the engine. Cheap: one arithmetic read per frame (src/renderer/matchday/winprob.ts).
 */
export function WinProbBar({ t, prob, teamName, enemyName }: { t: TFn; prob: number; teamName: string; enemyName: string }) {
  const ours = Math.round(prob * 100);
  return (
    <div className="mdx-winprob" data-testid="win-prob" title={t('mdx.winprob.hint')} aria-label={t('mdx.winprob.aria', { pct: ours })}>
      <span className="mdx-winprob-label">{t('mdx.winprob.title')}</span>
      <div className="mdx-winprob-bar">
        <i className="ally" style={{ width: `${ours}%` }} />
        <i className="enemy" style={{ width: `${100 - ours}%` }} />
        <b className="ally" title={teamName}>{ours}%</b>
        <b className="enemy" title={enemyName}>{100 - ours}%</b>
      </div>
    </div>
  );
}

// ── bottom bar ─────────────────────────────────────────────────────────────────────────────

export function BottomBar({
  t, tl, round, tMs, playing, onToggle, tempo, onTempo, onSeek, onRound, viewTeam, session, autoPlay, onAutoPlay,
  onNext, onTimeout, canAdvance, watchedTo, timeouts, onPrevEvent, onNextEvent, onSkipEnd, detail, onDetail, swings = [],
}: {
  /** Furthest point of this round the viewer has reached: later events stay unmarked (no spoilers). */
  watchedTo: number;
  /** Teams that called a tactical timeout before this round. */
  timeouts: readonly TeamSlot[];
  onPrevEvent: () => void; onNextEvent: () => void; onSkipEnd: () => void;
  /** Highlight detail (관전 상세도): how much of each round is played. */
  detail: HighlightLevel; onDetail: (v: HighlightLevel) => void;
  /** Win-probability swing moments of the round (marked on the scrubber as they are reached). */
  swings?: readonly SwingMoment[];
  t: TFn; tl: MatchTimeline; round: RoundTimeline | null; tMs: number; playing: boolean; onToggle: () => void;
  tempo: Tempo; onTempo: (v: Tempo) => void; onSeek: (ms: number) => void; onRound: (r: RoundTimeline) => void;
  viewTeam: TeamSlot; session: { state: SessionState; busy: boolean; ordersOpen: boolean } | null;
  autoPlay: boolean; onAutoPlay: (v: boolean) => void; onNext: () => void; onTimeout: () => void; canAdvance: boolean;
}) {
  const span = round ? Math.max(1, round.endMs - round.buyStartMs) : 1;
  const pct = (ms: number) => `${Math.max(0, Math.min(100, ((ms - (round?.buyStartMs ?? 0)) / span) * 100))}%`;
  const st = session?.state;
  return (
    <footer className="mdx-bottom">
      <div className="mdx-transport">
        <button className="mdx-play" onClick={onToggle} disabled={!round} data-testid="playpause" data-playing={playing ? '' : undefined} aria-label={playing ? t('mdx.pause') : t('mdx.play')}>
          <Icon name={playing ? 'pause' : 'play'} size={18} />
        </button>
        <div className="mdx-seg small icons" aria-label={t('mdx.events')}>
          <button onClick={onPrevEvent} disabled={!round} data-testid="prev-event" title={t('mdx.prevEvent')} aria-label={t('mdx.prevEvent')}><Icon name="prev" size={13} /></button>
          <button onClick={onNextEvent} disabled={!round} data-testid="next-event" title={t('mdx.nextEvent')} aria-label={t('mdx.nextEvent')}><Icon name="next" size={13} /></button>
          <button onClick={onSkipEnd} disabled={!round} data-testid="skip-end" title={t('mdx.skipEnd')} aria-label={t('mdx.skipEnd')}><Icon name="end" size={13} /></button>
        </div>
        <div className="mdx-seg small" aria-label={t('mdx.tempo')}>
          {TEMPOS.map((v) => (
            <button key={v} className={tempo === v ? 'on' : ''} onClick={() => onTempo(v)} data-testid={`tempo-${v}`}>{v}×</button>
          ))}
        </div>
        <div className="mdx-seg small" aria-label={t('mdx.detail')} title={t('mdx.detail.hint')}>
          {HIGHLIGHT_LEVELS.map((v) => (
            <button key={v} className={detail === v ? 'on' : ''} onClick={() => onDetail(v)} data-testid={`detail-${v}`} title={t(`mdx.detail.${v}.hint`)}>{t(`mdx.detail.${v}`)}</button>
          ))}
        </div>
      </div>

      <div className="mdx-timeline">
        <div className="mdx-chips" data-testid="roundstrip">
          {tl.rounds.map((r, i) => {
            const done = r.endReason != null && (r.roundNum < (round?.roundNum ?? 0) || (r === round && tMs >= r.endMs));
            const winner = done ? r.summary?.winner : undefined;
            const cls = winner ? (winner === viewTeam ? 'won' : 'lost') : '';
            // Key rounds (why they were shown under "key rounds only") are marked once watched — no spoilers.
            const why = done ? keyRoundReasons(tl.rounds, i) : [];
            const title = [t('mdx.round.n', { n: r.roundNum }), ...why.map((w) => t(`mdx.keyRound.${w}`))].join(' · ');
            return (
              <button key={r.roundNum} className={`mdx-chip ${cls} ${r === round ? 'cur' : ''} ${r.summary?.phase === 'pistol' ? 'pistol' : ''} ${why.length ? 'key' : ''}`}
                onClick={() => onRound(r)} data-testid={`round-chip-${r.roundNum}`} data-key={why.length ? why.join(',') : undefined} title={title}>
                {r.roundNum}
              </button>
            );
          })}
          {tl.rounds.length === 0 && <span className="mdx-empty">{t('mdx.timeline.empty')}</span>}
        </div>
        <div className="mdx-scrubrow">
          <span className="mdx-time">{formatClock(round ? tMs - round.startMs : 0).padStart(4, '0')}</span>
          <div className="mdx-scrub">
            <i className="mdx-scrub-fill" style={{ width: round ? pct(tMs) : '0%' }} />
            {timeouts.map((team) => <i key={team} className={`mdx-tick timeout ${team === viewTeam ? 'ally' : 'enemy'}`} style={{ left: 0 }} title={t('mdx.timeout')} />)}
            {/* our plan's mid-round revisions (our team only), revealed as they are reached */}
            {round && planOf(round, viewTeam)?.marks.filter((m) => m.tMs <= watchedTo).map((m, i) => (
              <i key={`pl${i}`} className="mdx-tick plan" style={{ left: pct(m.tMs) }} title={`${callText(t, m.from)} → ${callText(t, m.to)}${m.reason ? ` (${m.reason})` : ''}`} />
            ))}
            {/* events appear on the timeline as they are reached — the future stays unmarked */}
            {round && roundMarks(round).filter((m) => m.tMs <= watchedTo && m.kind !== 'end').map((m, i) => (
              <i key={i} className={`mdx-tick ${m.kind === 'kill' ? (m.team === viewTeam ? 'ally' : 'enemy') : m.kind === 'plant' ? 'spike' : 'defuse'}`} style={{ left: pct(m.tMs) }} />
            ))}
            {/* win-probability swings: a larger diamond above the biggest turning points, as reached */}
            {round && swings.filter((s) => s.tMs <= watchedTo && s.kind !== 'end').map((s, i) => (
              <i key={`sw${i}`} className={`mdx-tick swing ${s.delta >= 0 ? 'up' : 'down'}`} style={{ left: pct(s.tMs) }}
                title={t('mdx.swing.tick', { pct: `${s.delta >= 0 ? '+' : '−'}${Math.round(Math.abs(s.delta) * 100)}` })} />
            ))}
            <input className="rv-scrub" type="range" min={round?.buyStartMs ?? 0} max={round?.endMs ?? 0} step={50} value={round ? tMs : 0}
              onChange={(e) => onSeek(Number(e.target.value))} disabled={!round} aria-label={t('mdx.scrub')} />
          </div>
          <span className="mdx-time">{formatClock(round ? round.endMs - round.startMs : 0).padStart(4, '0')}</span>
        </div>
      </div>

      <div className="mdx-coach" data-testid={st ? 'session-bar' : 'watch-bar'}>
        {st ? (
          !st.finished ? (
            <>
              <button className="mdx-btn warn" onClick={onTimeout} data-testid="call-timeout"
                disabled={session!.busy || session!.ordersOpen || st.timeoutsRemaining.A <= 0 || st.timeoutActive.A}>
                <Icon name="timeout" size={14} /><span>{st.timeoutActive.A ? t('mdx.timeout.active') : t('mdx.timeout')}</span>
                <span className="mdx-tokens">{[0, 1].map((i) => <i key={i} className={i < st.timeoutsRemaining.A ? 'on' : ''} />)}</span>
              </button>
              <label className="mdx-ctl check"><input type="checkbox" checked={autoPlay} onChange={(e) => onAutoPlay(e.target.checked)} data-testid="auto-play" />{t('mdx.auto')}</label>
              <button className={`mdx-btn primary ${canAdvance ? 'ready' : ''}`} onClick={onNext} disabled={session!.busy || session!.ordersOpen} data-testid="next-round">
                {session!.busy ? t('mdx.simulating') : <><Icon name="play" size={13} />{t('mdx.next', { n: st.roundNumber })}</>}
              </button>
            </>
          ) : <span className="mdx-done">{t('mdx.finished')}</span>
        ) : (
          <label className="mdx-ctl check"><input type="checkbox" checked={autoPlay} onChange={(e) => onAutoPlay(e.target.checked)} data-testid="auto-play" />{t('mdx.autoWatch')}</label>
        )}
      </div>
    </footer>
  );
}
