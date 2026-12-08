// Reusable post-match / season player box score (UPGRADE_BACKLOG #2). Renders a @pv/match-runner
// MatchBoxScore (or a season aggregate — any Record<playerId, PlayerMatchStats>) as a VLR-style
// Korean table: K / D / A / +/- / KAST% / ADR / HS% / FK-FD / multikill / clutch / trade. The
// numbers come straight from the engine's box score; ratios via deriveRates. Nothing is simulated
// here. Used by the series screen (per map + aggregate) and the player view (season total).
import { deriveRates, type PlayerMatchStats } from '../../../../../packages/match-runner/src/box-score.ts';
import { useT } from '../i18n/index.tsx';
import { AgentPortrait } from '../game-assets/GameArt.tsx';
import './box-score.css';

const pct = (x: number | null): string => (x === null ? '—' : `${Math.round(x * 100)}%`);
const num = (x: number | null): string => (x === null ? '—' : String(Math.round(x)));
const cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));

/** Multikill rounds as a compact string ("2K×3 · 3K×1"), or "—" when none. */
function multiText(mk: PlayerMatchStats['multiKills']): string {
  const parts: string[] = [];
  // k2..k5 are "rounds with >= n kills"; show them as exact-n buckets for a readable breakdown.
  const exact = { k2: mk.k2 - mk.k3, k3: mk.k3 - mk.k4, k4: mk.k4 - mk.k5, k5: mk.k5 };
  if (exact.k2 > 0) parts.push(`2K×${exact.k2}`);
  if (exact.k3 > 0) parts.push(`3K×${exact.k3}`);
  if (exact.k4 > 0) parts.push(`4K×${exact.k4}`);
  if (exact.k5 > 0) parts.push(`5K×${exact.k5}`);
  return parts.length ? parts.join(' · ') : '—';
}

export interface BoxScoreProps {
  /** Per-player stat lines keyed by real player id (a match box score, or a season aggregate). */
  players: Readonly<Record<string, PlayerMatchStats>>;
  /** Real player id → display handle. Defaults to the raw id. */
  nameOf?: (id: string) => string;
  /** Team id to mark as the user's team (its rows get the `me` highlight). */
  highlightTeam?: string;
  /** Show the KAST caption (KAST is K/S/T only — no assists — so it reads slightly below VCT). */
  caption?: boolean;
  testId?: string;
}

/** The post-match / season player box score as a Korean FM-style table. */
export function BoxScore({ players, nameOf, highlightTeam, caption = true, testId = 'box-score' }: BoxScoreProps) {
  const t = useT();
  const rows = Object.values(players)
    .map((s) => ({ s, r: deriveRates(s) }))
    .sort((a, b) => (b.r.acsApprox ?? b.s.kills * 10) - (a.r.acsApprox ?? a.s.kills * 10) || b.s.kills - a.s.kills);
  if (rows.length === 0) return <div className="muted small" data-testid={`${testId}-empty`}>{t('box.none')}</div>;
  const name = (id: string) => nameOf?.(id) ?? id;

  return (
    <div className="bx-wrap" data-testid={testId}>
      <div className="dt-scroll">
        <table className="dt bx-table">
          <thead>
            <tr>
              <th className="bx-rank">#</th>
              <th>{t('box.player')}</th>
              <th>{t('box.agent')}</th>
              <th className="bx-n" title={t('box.acs.hint')}>ACS*</th>
              <th className="bx-n">{t('box.k')}</th>
              <th className="bx-n">{t('box.d')}</th>
              <th className="bx-n">{t('box.a')}</th>
              <th className="bx-n">{t('box.pm')}</th>
              <th className="bx-n">{t('box.kast')}</th>
              <th className="bx-n">{t('box.adr')}</th>
              <th className="bx-n">{t('box.hs')}</th>
              <th className="bx-n">{t('box.fkfd')}</th>
              <th>{t('box.multi')}</th>
              <th className="bx-n">{t('box.clutch')}</th>
              <th className="bx-n">{t('box.trade')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ s, r }, i) => (
              <tr key={s.playerId} className={`${highlightTeam && s.teamId === highlightTeam ? 'me' : ''} ${i === 0 ? 'bx-mvp' : ''}`} data-testid={`box-row-${s.playerId}`}>
                <td className="bx-rank">{i === 0 ? <span className="bx-mvpbadge" title={t('box.mvp')}>MVP</span> : i + 1}</td>
                <td className="bx-name"><b>{name(s.playerId)}</b></td>
                <td className="muted"><span className="bx-agent"><AgentPortrait slug={s.agentId} size={18} shape="round" />{cap(s.agentId)}</span></td>
                <td className="bx-n bx-acs">{num(r.acsApprox)}</td>
                <td className="bx-n"><b>{s.kills}</b></td>
                <td className="bx-n muted">{s.deaths}</td>
                <td className="bx-n muted">{s.assists}</td>
                <td className={`bx-n ${s.kills - s.deaths > 0 ? 'form-up' : s.kills - s.deaths < 0 ? 'form-down' : 'muted'}`}>{signed(s.kills - s.deaths)}</td>
                <td className="bx-n">{pct(r.kast)}</td>
                <td className="bx-n">{num(r.adr)}</td>
                <td className="bx-n">{pct(r.hsPct)}</td>
                <td className="bx-n" title={t('box.fkfd.hint')}>{s.firstKills}/{s.firstDeaths}{r.fkDiff !== 0 && <span className="muted small"> ({signed(r.fkDiff)})</span>}</td>
                <td className="bx-multi small">{multiText(s.multiKills)}</td>
                <td className="bx-n">{s.clutch.attempts > 0 ? `${s.clutch.wins}/${s.clutch.attempts}` : '—'}</td>
                <td className="bx-n muted">{s.tradeKills}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {caption && <p className="muted small bx-note">{t('box.kastNote')} · {t('box.acsNote')}</p>}
    </div>
  );
}
