// VCT-broadcast map (set) result: the two teams with their score and WIN/LOSS, a central MVP band
// (one MVP per team, full-body agent portrait, agent + player name, three stat lines facing across
// a centred label column), and the rest of the line-ups in facing rows under the map splash, with
// an original tournament mark. Black field, gold rules. Our own tokens; only the agent art and the
// map splash come from valorant-api at runtime (offline → our glyphs and a plain panel).
//
// Reused by the series screen (per played map) and career match results. The engine box score is
// the only input (MatchResult.boxScore); the full table stays available as a "details" view.
import { useMemo, type ReactNode } from 'react';
import { deriveRates, type PlayerMatchStats } from '../../../../../../packages/match-runner/src/box-score.ts';
import { useT, type TFn } from '../../i18n/index.tsx';
import { useBroadcastArt, type BroadcastArt } from './broadcast-art.tsx';
import { Icon } from './Icons.tsx';
import './map-result.css';

type Slot = 'A' | 'B';
const cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

export interface MapResultProps {
  teams: { A: { id: string; name: string }; B: { id: string; name: string } };
  map: string;
  score: { A: number; B: number };
  winner: Slot;
  /** Per-player stat lines keyed by real player id (MatchResult.boxScore). */
  box: Readonly<Record<string, PlayerMatchStats>>;
  nameOf?: (id: string) => string;
  /** The existing detailed box-score table, shown behind a "details" disclosure. */
  details?: ReactNode;
  testId?: string;
}

interface Row { s: PlayerMatchStats; acs: number; name: string }

/** An original tournament mark (not a real competition logo): a cut hexagon around a stylised V. */
function TourneyMark({ size = 40 }: { size?: number }) {
  return (
    <svg className="mr-emblem" viewBox="0 0 48 48" width={size} height={size} aria-hidden>
      <path d="M24 2l19 11v22L24 46 5 35V13z" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M24 7l14.5 8.4v16.2L24 40 9.5 31.6V15.4z" fill="none" stroke="currentColor" strokeWidth="1" opacity=".5" />
      <path d="M15 16h5l4 13 4-13h5l-6.5 18h-5z" fill="currentColor" />
    </svg>
  );
}

/** Team logo: a per-team runtime asset if one is installed, else an initials crest (always works). */
function TeamCrest({ team, side }: { team: { id: string; name: string }; side: Slot }) {
  const initials = team.name.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).map((w) => w[0] ?? '').join('').slice(0, 3).toUpperCase() || team.name.slice(0, 2).toUpperCase();
  return <span className={`mr-crest s-${side}`} aria-hidden>{initials}</span>;
}

function statRows(t: TFn, s: PlayerMatchStats, acs: number): Array<{ label: string; value: string }> {
  return [
    { label: t('mr.stat.kd'), value: `${s.kills}/${s.deaths}` },
    { label: t('mr.stat.acs'), value: String(Math.round(acs)) },
    { label: t('mr.stat.fk'), value: String(s.firstKills) },
  ];
}

function Mvp({ t, row, art, side }: { t: TFn; row: Row; art: BroadcastArt; side: Slot }) {
  const portrait = art.agentPortrait(row.s.agentId) ?? art.agentIcon(row.s.agentId);
  return (
    <div className={`mr-mvp s-${side}`} data-testid={`map-result-mvp-${side}`}>
      <div className="mr-mvp-art">
        {portrait ? <img src={portrait} alt={row.s.agentId} /> : <Icon name="squad" size={48} />}
        <span className="mr-mvp-badge">MVP</span>
      </div>
      <div className="mr-mvp-id">
        <b>{row.name}</b>
        <span>{cap(row.s.agentId)}</span>
      </div>
    </div>
  );
}

export function MapResult({ teams, map, score, winner, box, nameOf, details, testId = 'map-result' }: MapResultProps) {
  const t = useT();
  const art = useBroadcastArt();
  const name = (id: string) => nameOf?.(id) ?? id;

  const byTeam = useMemo(() => {
    const out: Record<Slot, Row[]> = { A: [], B: [] };
    for (const s of Object.values(box)) {
      const slot: Slot = s.teamSlot === 'B' ? 'B' : 'A';
      out[slot].push({ s, acs: deriveRates(s).acsApprox ?? s.kills * 10, name: name(s.playerId) });
    }
    out.A.sort((a, b) => b.acs - a.acs); out.B.sort((a, b) => b.acs - a.acs);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box, nameOf]);

  const mvp: Record<Slot, Row | null> = { A: byTeam.A[0] ?? null, B: byTeam.B[0] ?? null };
  const rest: Record<Slot, Row[]> = { A: byTeam.A.slice(1), B: byTeam.B.slice(1) };
  const rowCount = Math.max(rest.A.length, rest.B.length);

  const TeamHeader = ({ side }: { side: Slot }) => {
    const won = winner === side;
    return (
      <div className={`mr-team s-${side} ${won ? 'won' : 'lost'}`}>
        {side === 'A' && <TeamCrest team={teams.A} side="A" />}
        <div className="mr-team-id">
          <b>{teams[side].name}</b>
          <span className={`mr-outcome ${won ? 'win' : 'loss'}`}>{won ? t('mr.win') : t('mr.loss')}</span>
        </div>
        <strong className="mr-score">{score[side]}</strong>
        {side === 'B' && <TeamCrest team={teams.B} side="B" />}
      </div>
    );
  };

  return (
    <div className={`mr ${testId === 'map-result' ? '' : ''}`} data-testid={testId} data-art={art.ready ? 'game' : 'none'}>
      <div className="mr-top">
        <TeamHeader side="A" />
        <div className="mr-top-mid"><TourneyMark size={44} /></div>
        <TeamHeader side="B" />
      </div>

      <div className="mr-mvps" data-testid="map-result-mvps">
        {mvp.A ? <Mvp t={t} row={mvp.A} art={art} side="A" /> : <div />}
        <div className="mr-mvp-labels">
          <span className="mr-mvp-kicker">MVP</span>
          {(mvp.A ? statRows(t, mvp.A.s, mvp.A.acs) : statRows(t, mvp.B!.s, mvp.B!.acs)).map((r, i) => (
            <div className="mr-mvp-statrow" key={r.label}>
              <b className="a">{mvp.A ? statRows(t, mvp.A.s, mvp.A.acs)[i].value : ''}</b>
              <span>{r.label}</span>
              <b className="b">{mvp.B ? statRows(t, mvp.B.s, mvp.B.acs)[i].value : ''}</b>
            </div>
          ))}
        </div>
        {mvp.B ? <Mvp t={t} row={mvp.B} art={art} side="B" /> : <div />}
      </div>

      <div className="mr-bottom">
        <div className="mr-mapsplash">
          {art.mapSplash(map) ? <img src={art.mapSplash(map)!} alt={map} /> : <span className="mr-mapfallback" aria-hidden />}
          <span className="mr-maplabel">{map.toUpperCase()}</span>
        </div>
        <div className="mr-rows" data-testid="map-result-rows">
          <div className="mr-rowhead"><span className="side" /><span className="lab">{t('mr.stat.kd')}</span><span className="lab">{t('mr.stat.acs')}</span><span className="side" /></div>
          {Array.from({ length: rowCount }, (_, i) => {
            const a = rest.A[i], b = rest.B[i];
            return (
              <div className="mr-row" key={i}>
                <PlayerCell row={a} art={art} side="A" />
                <span className="mr-row-vals a">{a ? <><b>{a.s.kills}/{a.s.deaths}</b><b>{Math.round(a.acs)}</b></> : null}</span>
                <span className="mr-row-vals b">{b ? <><b>{b.s.kills}/{b.s.deaths}</b><b>{Math.round(b.acs)}</b></> : null}</span>
                <PlayerCell row={b} art={art} side="B" />
              </div>
            );
          })}
        </div>
        <div className="mr-bottom-mark"><TourneyMark size={34} /></div>
      </div>

      {details && <details className="mr-details" data-testid="map-result-details"><summary>{t('mr.details')}</summary>{details}</details>}
    </div>
  );
}

function PlayerCell({ row, art, side }: { row: Row | undefined; art: BroadcastArt; side: Slot }) {
  if (!row) return <span className={`mr-player s-${side} empty`} />;
  const icon = art.agentIcon(row.s.agentId);
  return (
    <span className={`mr-player s-${side}`}>
      <span className="mr-player-ic">{icon ? <img src={icon} alt="" /> : <Icon name="squad" size={16} />}</span>
      <span className="mr-player-id"><b>{row.name}</b><span>{cap(row.s.agentId)}</span></span>
    </span>
  );
}
