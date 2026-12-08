// Match load screen — what covers the wait while a match is simulated / a session starts and the
// live view's assets are prepared. Laid out like a shooter's pre-match screen: the map name large
// in the centre, the two five-player line-ups facing each other with their side (attack /
// defense), a VS between them, and the progress underneath.
//
// Agent head portraits, the real role icons and the map splash come from the one cached in-game asset
// catalogue (renderer/game-assets — valorant-api.com, cached on disk by the main process, never in
// git). Offline with nothing cached the tiles show the agent's name on its role colour and the plain
// gradient — no invented art.
import { useEffect, useState } from 'react';
import { useT } from '../i18n/index.tsx';
import { rosterHandles, agentOfSlot } from '../matchday/roster.ts';
import { hashStr, mediaManifest, mediaUrl } from '../matchday/media.ts';
import { AgentPortrait, RoleIcon } from '../game-assets/GameArt.tsx';
import { mapArt, useGameCatalog } from '../game-assets/catalog.ts';
import { LoadingBanner, useLoadingBanner, type BannerStage } from './StreakBanner.tsx';
import './loading.css';

/** Player cards the user fetched from Kingdom Archives (scripts/fetch-playercards.mjs): one per player, stable. */
function useCardPool(): Array<{ id: string }> {
  const [pool, setPool] = useState<Array<{ id: string }>>([]);
  useEffect(() => { let alive = true; void mediaManifest<Array<{ id: string }>>('playercards').then((m) => { if (alive && Array.isArray(m)) setPool(m); }); return () => { alive = false; }; }, []);
  return pool;
}
function CardArt({ id, children }: { id: string | null; children: React.ReactNode }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { let alive = true; setUrl(null); if (id) void mediaUrl('playercards', `${id}_wide.png`).then((u) => { if (alive) setUrl(u); }); return () => { alive = false; }; }, [id]);
  return <span className={`pvm-card ${url ? 'has-art' : ''}`} style={url ? { backgroundImage: `linear-gradient(90deg, rgba(8,14,20,.55), rgba(8,14,20,.05) 60%), url(${url})` } : undefined}>{children}</span>;
}
/** Account level shown on the card; derived from the player so it is stable between loads. */
export function playerLevel(handle: string): number { return 18 + (hashStr(`lv:${handle}`) % 322); }

export interface MatchLoadTeam {
  id: string; name: string; side: 'attack' | 'defense';
  /** The five agents the team fields (lineup order). Omitted → the fixed comp (engines without per-map
   *  comps); null → not known yet (the engine picks it as the map starts): no agent is shown. */
  comp?: readonly string[] | null;
}

function Lineup({ team, tone }: { team: MatchLoadTeam; tone: 'ally' | 'enemy' }) {
  const t = useT();
  const handles = rosterHandles(team.id);
  const pool = useCardPool();
  return (
    <section className={`pvm-team ${tone}`} data-testid={`matchload-${tone}`}>
      <header><span>{t(team.side === 'attack' ? 'load.match.attacking' : 'load.match.defending')}</span><b>{team.name}</b></header>
      <ol>
        {handles.map((handle, i) => {
          const agent = team.comp === null ? null : agentOfSlot(i + 1, team.comp ?? undefined);
          return (
            <li key={i}>
              <span className="pvm-tile">{agent && <AgentPortrait slug={agent.name} size={64} />}</span>
              <CardArt id={pool.length ? pool[hashStr(`${team.id}:${handle}`) % pool.length].id : null}>
                <i>{String(i + 1).padStart(2, '0')}</i><em>{agent?.name ?? ''}</em>
                <span className="pvm-lv" title={t('load.match.level')}><small>LV</small>{playerLevel(handle)}</span>
              </CardArt>
              <b className="pvm-name">{handle}</b>
              <span className="pvm-agent">{agent ? <><RoleIcon role={agent.role} size={12} title={t(`mdx.role.${agent.role}`)} />{`${t(`mdx.role.${agent.role}`)} · ${agent.name}`}</> : ''}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function MatchLoadScreen({ map, mode, ally, enemy, progress, steps, testId = 'loading-screen' }: {
  map: string; mode: string; ally: MatchLoadTeam; enemy: MatchLoadTeam;
  /** 0..1 when the work reports progress; null for an indeterminate bar. */
  progress: number | null; steps: string | null; testId?: string;
}) {
  const banner = useLoadingBanner();
  const cat = useGameCatalog();
  const splash = mapArt(cat, map)?.splash ?? null;
  const hasArt = Object.keys(cat.agents).length > 0;
  const pct = progress == null ? null : Math.round(Math.min(1, Math.max(0, progress)) * 100);
  const stage: BannerStage = pct == null ? 'loop' : (Math.min(5, Math.floor(pct / 20) + 1) as BannerStage);
  return (
    <div className="pvm" role="status" aria-live="polite" aria-busy="true" data-testid={testId} data-banner={banner} data-layout="match" data-art={hasArt ? 'game' : 'none'}>
      {splash && <img className="pvm-splash" src={splash} alt="" />}
      <Lineup team={ally} tone="ally" />
      <div className="pvm-mid">
        <h1>{map}</h1>
        <p>{mode}</p>
        <div className="pvm-vs"><LoadingBanner variant={banner} stage={stage} size={132} /><strong>VS</strong></div>
        <div className={`pvl-bar ${pct == null ? 'indeterminate' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}><i style={pct == null ? undefined : { width: `${pct}%` }} /></div>
        <span className="pvl-steps" data-testid="loading-steps">{steps ?? (pct != null ? `${pct}%` : ' ')}</span>
      </div>
      <Lineup team={enemy} tone="enemy" />
    </div>
  );
}
