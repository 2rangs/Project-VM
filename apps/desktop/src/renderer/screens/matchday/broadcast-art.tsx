// Real VALORANT 2D art for the broadcast HUD and the map-result screen, from valorant-api.com's
// public assets — the same runtime source the minimap, the load screen and the team-cam overlays
// already use (nothing stored in git; fetched once and cached by the browser). Offline, every
// accessor returns null and the components fall back to our own glyphs and plain panels.
//
// This is a React-level provider of image URLs (the cards render <img>, not 3D textures — the
// three.js IconProvider in icons-valorant-api.ts stays as it is for the cams). One fetch per
// catalogue, shared module-wide.
import { useEffect, useState } from 'react';

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface BroadcastArt {
  /** Agent square portrait (displayIcon) by game-data slug. */
  agentIcon(slug: string | null | undefined): string | null;
  /** Agent full-body portrait (fullPortrait) by slug — for the map result. */
  agentPortrait(slug: string | null | undefined): string | null;
  /** Ability icon (displayIcon) by agent slug + valorant-api slot (Ability1/Ability2/Grenade/Ultimate). */
  abilityIcon(slug: string | null | undefined, apiSlot: string): string | null;
  /** Weapon kill-feed silhouette (killStreamIcon) by weapon display name. */
  weaponIcon(name: string | null | undefined): string | null;
  /** Map splash by display name. */
  mapSplash(name: string | null | undefined): string | null;
  /** True once at least the agent catalogue loaded (so a caller can switch to the rich look). */
  readonly ready: boolean;
}

interface AgentRow { uuid: string; displayName: string; displayIcon: string | null; fullPortrait: string | null; isPlayableCharacter: boolean; abilities: Array<{ slot: string; displayIcon: string | null }> }
interface WeaponRow { displayName: string; killStreamIcon: string | null; displayIcon: string | null }
interface MapRow { displayName: string; splash: string | null }

interface ArtData {
  agentIcon: Map<string, string>;
  agentPortrait: Map<string, string>;
  abilityIcon: Map<string, string>; // key `${slug}:${slot}`
  weaponIcon: Map<string, string>;
  mapSplash: Map<string, string>;
}

let artPromise: Promise<ArtData> | null = null;
function loadArt(): Promise<ArtData> {
  if (!artPromise) {
    artPromise = Promise.all([
      fetch('https://valorant-api.com/v1/agents?isPlayableCharacter=true').then((r) => r.json()).catch(() => ({ data: [] })) as Promise<{ data?: AgentRow[] }>,
      fetch('https://valorant-api.com/v1/weapons').then((r) => r.json()).catch(() => ({ data: [] })) as Promise<{ data?: WeaponRow[] }>,
      fetch('https://valorant-api.com/v1/maps').then((r) => r.json()).catch(() => ({ data: [] })) as Promise<{ data?: MapRow[] }>,
    ]).then(([a, w, m]) => {
      const agentIcon = new Map<string, string>();
      const agentPortrait = new Map<string, string>();
      const abilityIcon = new Map<string, string>();
      for (const x of a.data ?? []) {
        const slug = norm(x.displayName);
        if (x.displayIcon) agentIcon.set(slug, x.displayIcon);
        if (x.fullPortrait) agentPortrait.set(slug, x.fullPortrait);
        for (const ab of x.abilities ?? []) if (ab.displayIcon) abilityIcon.set(`${slug}:${ab.slot}`, ab.displayIcon);
      }
      const weaponIcon = new Map<string, string>();
      for (const x of w.data ?? []) { const u = x.killStreamIcon ?? x.displayIcon; if (u) weaponIcon.set(norm(x.displayName), u); }
      const mapSplash = new Map<string, string>();
      for (const x of m.data ?? []) if (x.splash) mapSplash.set(norm(x.displayName), x.splash);
      return { agentIcon, agentPortrait, abilityIcon, weaponIcon, mapSplash };
    });
  }
  return artPromise;
}

function makeProvider(d: ArtData | null): BroadcastArt {
  return {
    agentIcon: (slug) => (slug ? d?.agentIcon.get(norm(slug)) ?? null : null),
    agentPortrait: (slug) => (slug ? d?.agentPortrait.get(norm(slug)) ?? null : null),
    abilityIcon: (slug, apiSlot) => (slug ? d?.abilityIcon.get(`${norm(slug)}:${apiSlot}`) ?? null : null),
    weaponIcon: (name) => (name ? d?.weaponIcon.get(norm(name)) ?? null : null),
    mapSplash: (name) => (name ? d?.mapSplash.get(norm(name)) ?? null : null),
    ready: !!d,
  };
}

const EMPTY = makeProvider(null);

/** The broadcast art provider; starts empty (our glyphs) and fills in once valorant-api responds. */
export function useBroadcastArt(): BroadcastArt {
  const [art, setArt] = useState<BroadcastArt>(EMPTY);
  useEffect(() => {
    let alive = true;
    void loadArt().then((d) => { if (alive) setArt(makeProvider(d)); });
    return () => { alive = false; };
  }, []);
  return art;
}
