// Real VALORANT 2D art for the broadcast HUD and the map-result screen — a thin URL view over the one
// cached in-game asset catalogue (renderer/game-assets: valorant-api.com, downloaded at run time,
// cached on disk by the main process, never in git). Offline with nothing cached every accessor
// returns null and the components fall back to text / colour.
import { useMemo } from 'react';
import {
  abilityIconUrl, agentArt, mapArt, roleIconUrl, useGameCatalog, weaponIconUrl, type GameCatalog,
} from '../../game-assets/catalog.ts';

export interface BroadcastArt {
  /** Agent square head portrait (displayIcon) by game-data slug — never the full-body art. */
  agentIcon(slug: string | null | undefined): string | null;
  /** Agent kill-feed head crop (killfeedPortrait) by slug. */
  agentKillfeed(slug: string | null | undefined): string | null;
  /** The real role-class icon by role name (any case). */
  roleIcon(role: string | null | undefined): string | null;
  /** Ability icon (displayIcon) by agent slug + valorant-api slot (Ability1/Ability2/Grenade/Ultimate). */
  abilityIcon(slug: string | null | undefined, apiSlot: string): string | null;
  /** Weapon kill-feed silhouette (killStreamIcon) by weapon display name. */
  weaponIcon(name: string | null | undefined): string | null;
  /** Map splash by display name / id. */
  mapSplash(name: string | null | undefined): string | null;
  /** True once the catalogue loaded (so a caller can switch to the rich look). */
  readonly ready: boolean;
}

export function broadcastArtOf(cat: GameCatalog): BroadcastArt {
  return {
    agentIcon: (slug) => agentArt(cat, slug)?.icon ?? null,
    agentKillfeed: (slug) => { const a = agentArt(cat, slug); return a?.killfeed ?? a?.icon ?? null; },
    roleIcon: (role) => roleIconUrl(cat, role),
    abilityIcon: (slug, apiSlot) => abilityIconUrl(cat, slug, apiSlot),
    weaponIcon: (name) => weaponIconUrl(cat, name),
    mapSplash: (name) => mapArt(cat, name)?.splash ?? null,
    ready: Object.keys(cat.agents).length > 0,
  };
}

/** The broadcast art provider; starts empty (text fallback) and fills in once the catalogue loads. */
export function useBroadcastArt(): BroadcastArt {
  const cat = useGameCatalog();
  return useMemo(() => broadcastArtOf(cat), [cat]);
}
