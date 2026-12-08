// [game-assets] The in-game art as React components — every agent portrait, role icon, ability,
// weapon, armour and map image in the app goes through these. Each one shows the real game asset
// (via the cached catalogue) and, when it is not available (offline, nothing cached yet), plain text
// on the role / team colour. Never invented art.
import type { CSSProperties } from 'react';
import { AGENT_KITS } from '../matchday/agent-kits.ts';
import {
  abilityIconUrl, agentArt, gearIconUrl, mapArt, roleIconUrl, useGameCatalog, weaponArt, assetKey,
} from './catalog.ts';
import './game-art.css';

const roleKey = (r: string | null | undefined): string => (r ?? '').toLowerCase();
const kitRole = (slug: string | null | undefined): string | null => (slug ? AGENT_KITS[assetKey(slug)]?.role ?? null : null);

/** Fallback text for an agent: its in-game name, else the slug. */
const agentLabel = (slug: string): string => AGENT_KITS[assetKey(slug)]?.name ?? slug;

/**
 * An agent's square head portrait (valorant-api `displayIcon` — the agent-select icon, never the
 * full-body art). `shape` crops it: square (cards, tiles), round (tokens, rows), or the kill-feed
 * head crop. Offline: the agent's name on its role colour.
 */
export function AgentPortrait({ slug, size = 32, shape = 'square', className, title, testId }: {
  slug: string | null | undefined; size?: number; shape?: 'square' | 'round' | 'killfeed'; className?: string; title?: string; testId?: string;
}) {
  const cat = useGameCatalog();
  const a = agentArt(cat, slug);
  const role = roleKey(a?.role ?? kitRole(slug));
  const src = shape === 'killfeed' ? a?.killfeed ?? a?.icon : a?.icon;
  const name = slug ? a?.name ?? agentLabel(slug) : '';
  const style: CSSProperties = shape === 'killfeed' ? { height: size } : { width: size, height: size };
  return (
    <span className={`ga-agent ga-${shape} ga-r-${role || 'none'} ${src ? 'ga-real' : 'ga-text'} ${className ?? ''}`} style={style}
      title={title ?? name} data-agent={slug ? assetKey(slug) : undefined} data-testid={testId} data-art={src ? 'real' : 'fallback'}>
      {src ? <img src={src} alt={name} draggable={false} /> : <b style={{ fontSize: Math.max(8, Math.round(size * 0.3)) }} data-label={name.slice(0, 3)} aria-hidden />}
    </span>
  );
}

/**
 * The real role-class icon (Duelist / Initiator / Controller / Sentinel, valorant-api `role.displayIcon`),
 * drawn as a mask so it takes the current text colour (one consistent tint everywhere). Offline: the
 * role's initial in the same box.
 */
export function RoleIcon({ role, size = 14, className, title }: { role: string | null | undefined; size?: number; className?: string; title?: string }) {
  const cat = useGameCatalog();
  const k = roleKey(role);
  if (!k || k === '—') return null;
  const src = roleIconUrl(cat, k);
  const label = title ?? k.charAt(0).toUpperCase() + k.slice(1);
  return src
    ? <span className={`ga-role ga-r-${k} ${className ?? ''}`} role="img" aria-label={label} title={label} data-role-icon={k} data-art="real"
        style={{ width: size, height: size, WebkitMaskImage: `url("${src}")`, maskImage: `url("${src}")` }} />
    : <span className={`ga-role ga-role-text ga-r-${k} ${className ?? ''}`} role="img" aria-label={label} title={label} data-role-icon={k} data-art="fallback"
        style={{ width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.7)) }} data-label={k.charAt(0).toUpperCase()} />;
}

/** The ability keys in the game (fallback label for a missing ability icon). */
const SLOT_KEY: Record<string, string> = { Ability1: 'Q', Ability2: 'E', Grenade: 'C', Ultimate: 'X', Passive: 'P' };

/** An agent's ability icon (valorant-api `abilities[].displayIcon`) by slot; offline its key letter. */
export function AbilityIcon({ agent, slot, size = 18, className, title }: { agent: string | null | undefined; slot: string; size?: number; className?: string; title?: string }) {
  const cat = useGameCatalog();
  const src = abilityIconUrl(cat, agent, slot);
  const name = title ?? agentArt(cat, agent)?.abilities[slot]?.name ?? slot;
  return src
    ? <img className={`ga-ability ${className ?? ''}`} src={src} alt={name} title={name} width={size} height={size} draggable={false} data-art="real" />
    : <span className={`ga-ability ga-ability-text ${className ?? ''}`} title={name} style={{ width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.6)) }} data-art="fallback">{SLOT_KEY[slot] ?? '·'}</span>;
}

/** A weapon's kill-feed silhouette (`killStreamIcon`); offline its name. `flip` faces it left. */
export function WeaponIcon({ name, height = 16, flip, className }: { name: string | null | undefined; height?: number; flip?: boolean; className?: string }) {
  const cat = useGameCatalog();
  const w = weaponArt(cat, name);
  const src = w?.killfeed ?? w?.icon ?? null;
  const label = w?.name ?? name ?? '';
  if (!label) return null;
  return src
    ? <img className={`ga-weapon ${flip ? 'ga-flip' : ''} ${className ?? ''}`} src={src} alt={label} title={label} style={{ height }} draggable={false} data-art="real" />
    : <span className={`ga-weapon ga-weapon-text ${className ?? ''}`} title={label} data-art="fallback">{label}</span>;
}

/** Shield icon (gear Light / Heavy Armor); offline the in-game short label. */
export function ArmorIcon({ kind, size = 14, className }: { kind: 'light' | 'heavy' | 'regen'; size?: number; className?: string }) {
  const cat = useGameCatalog();
  const src = gearIconUrl(cat, kind);
  const label = cat.gear[kind]?.name ?? (kind === 'heavy' ? 'Heavy Armor' : kind === 'light' ? 'Light Armor' : 'Regen Shield');
  return src
    ? <span className={`ga-gear ${className ?? ''}`} role="img" aria-label={label} title={label} data-art="real"
        style={{ width: size, height: size, WebkitMaskImage: `url("${src}")`, maskImage: `url("${src}")` }} />
    : <span className={`ga-gear-text ${className ?? ''}`} title={label} data-art="fallback">{kind === 'heavy' ? 'H' : kind === 'light' ? 'L' : 'R'}</span>;
}

/** A map image: splash (load screen / results), list strip (veto / schedule rows) or minimap. */
export function MapImage({ map, kind = 'splash', className, alt }: { map: string | null | undefined; kind?: 'splash' | 'list' | 'minimap'; className?: string; alt?: string }) {
  const cat = useGameCatalog();
  const m = mapArt(cat, map);
  const src = kind === 'list' ? m?.listIcon ?? m?.splash : kind === 'minimap' ? m?.minimap : m?.splash;
  return src ? <img className={`ga-map ${className ?? ''}`} src={src} alt={alt ?? m?.name ?? map ?? ''} draggable={false} data-art="real" /> : null;
}

/** Agent name with its head portrait in front (roster / scouting / tables). */
export function AgentChip({ slug, size = 20, className }: { slug: string; size?: number; className?: string }) {
  const cat = useGameCatalog();
  const name = agentArt(cat, slug)?.name ?? agentLabel(slug);
  return (
    <span className={`ga-chip ${className ?? ''}`} data-agent={assetKey(slug)}>
      <AgentPortrait slug={slug} size={size} shape="round" />
      <span className="ga-chip-name">{name}</span>
    </span>
  );
}
