// [game-assets] Renderer side of the single in-game asset resolver. Loads the compact catalogue once
// (Electron: `pvart://catalog/v1.json` from the main process's disk cache; plain browser: built from
// valorant-api.com directly) and answers every "which real art for X" question from it. Offline with
// an empty cache, the catalogue is empty: every lookup is null and the UI shows text / colour — never
// invented art.
import { useSyncExternalStore } from 'react';
import {
  CATALOG_URL, EMPTY_CATALOG, RAW_CATALOG_PATHS, assetKey, buildGameCatalog,
  type AgentArt, type GameCatalog, type MapArt, type RawCatalogs, type WeaponArt,
} from '../../shared/game-assets.ts';

export { assetKey };
export type { AgentArt, GameCatalog, MapArt, WeaponArt };

let current: GameCatalog = EMPTY_CATALOG;
let pending: Promise<GameCatalog> | null = null;
let lastFailAt = 0;
const listeners = new Set<() => void>();
const RETRY_MS = 60000;

const isElectron = (): boolean => typeof window !== 'undefined' && !!(window as unknown as { pv?: unknown }).pv;

async function fetchCatalog(): Promise<GameCatalog | null> {
  if (isElectron()) {
    const r = await fetch(CATALOG_URL);
    if (!r.ok) return null;
    return (await r.json()) as GameCatalog;
  }
  // plain-browser fallback (no main process): the same catalogue, straight from the network
  const names = Object.keys(RAW_CATALOG_PATHS) as Array<keyof RawCatalogs>;
  const parts = await Promise.all(names.map((n) => fetch(`https://valorant-api.com/v1/${RAW_CATALOG_PATHS[n]}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
  const raw = Object.fromEntries(names.map((n, i) => [n, parts[i]])) as RawCatalogs;
  return raw.agents ? buildGameCatalog(raw) : null;
}

/** Load (or join the load of) the catalogue. Never rejects; an offline miss retries after a minute. */
export function loadGameCatalog(): Promise<GameCatalog> {
  if (current !== EMPTY_CATALOG) return Promise.resolve(current);
  if (pending) return pending;
  if (lastFailAt && Date.now() - lastFailAt < RETRY_MS) return Promise.resolve(current);
  pending = fetchCatalog().catch(() => null).then((c) => {
    pending = null;
    if (c && c.agents) { current = c; for (const l of listeners) l(); } else lastFailAt = Date.now();
    return current;
  });
  return pending;
}

/** The catalogue right now (empty until loaded). */
export const gameCatalogNow = (): GameCatalog => current;

/** The catalogue for React; starts empty, re-renders once it loads. */
export function useGameCatalog(): GameCatalog {
  const cat = useSyncExternalStore((l) => { listeners.add(l); void loadGameCatalog(); return () => { listeners.delete(l); }; }, () => current, () => current);
  return cat;
}

// ── lookups (pure over a catalogue) ──

export const agentArt = (cat: GameCatalog, slug: string | null | undefined): AgentArt | null => (slug ? cat.agents[assetKey(slug)] ?? null : null);
/** Square head portrait (never the full-body art). */
export const agentIconUrl = (cat: GameCatalog, slug: string | null | undefined): string | null => agentArt(cat, slug)?.icon ?? null;
/** The real role-class icon (Duelist / Initiator / Controller / Sentinel), any case. */
export function roleIconUrl(cat: GameCatalog, role: string | null | undefined): string | null {
  if (!role) return null;
  const k = role.charAt(0).toUpperCase() + role.slice(1).toLowerCase();
  return cat.roles[k]?.icon ?? null;
}
/** Ability icon by agent + valorant-api slot (Ability1 / Ability2 / Grenade / Ultimate / Passive). */
export const abilityIconUrl = (cat: GameCatalog, slug: string | null | undefined, slot: string): string | null => agentArt(cat, slug)?.abilities[slot]?.icon ?? null;
export const weaponArt = (cat: GameCatalog, name: string | null | undefined): WeaponArt | null => (name ? cat.weapons[assetKey(name)] ?? null : null);
/** Kill-feed silhouette (killStreamIcon), else the weapon's display icon. */
export const weaponIconUrl = (cat: GameCatalog, name: string | null | undefined): string | null => { const w = weaponArt(cat, name); return w?.killfeed ?? w?.icon ?? null; };
export const mapArt = (cat: GameCatalog, name: string | null | undefined): MapArt | null => (name ? cat.maps[assetKey(name)] ?? null : null);
export const gearIconUrl = (cat: GameCatalog, kind: 'light' | 'heavy' | 'regen'): string | null => cat.gear[kind]?.icon ?? null;

/** Map minimap image for the replay viewer / tactical map (MinimapResolver shape). */
export async function minimapUrl(displayName: string | null): Promise<string | null> {
  if (!displayName) return null;
  const cat = await loadGameCatalog();
  return mapArt(cat, displayName)?.minimap ?? null;
}
