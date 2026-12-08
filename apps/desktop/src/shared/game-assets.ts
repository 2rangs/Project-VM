// [game-assets] The one in-game art catalogue the whole app reads: agent portraits (the square head
// icon, never the full-body art), the four real role-class icons, ability icons, weapon kill-feed
// silhouettes, map splash / list / minimap images, armour and competitive-tier icons — all from
// valorant-api.com's public mirror of the game's own UI assets.
//
// Nothing here is stored in git. The main process (src/main/game-assets.ts) downloads the raw
// catalogues once, builds this compact catalogue with `buildGameCatalog`, rewrites every image URL to
// its disk-cached `pvart://media/...` form and serves it to the renderer; the plain-browser fallback
// builds the same catalogue from the network directly. Pure: no fetch, no DOM, no node — unit-tested.

export const GAME_CATALOG_VERSION = 1;

/** Game-data slug ↔ valorant-api display name: lower-case, letters and digits only ("KAY/O" → "kayo"). */
export const assetKey = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export type RoleName = 'Duelist' | 'Initiator' | 'Controller' | 'Sentinel';
export const ROLE_NAMES: readonly RoleName[] = ['Duelist', 'Initiator', 'Controller', 'Sentinel'];

export interface AgentArt {
  name: string;
  uuid: string;
  role: RoleName | null;
  /** Square head portrait (agent select icon, `displayIcon`). */
  icon: string | null;
  /** Small head portrait (`displayIconSmall`). */
  iconSmall: string | null;
  /** Kill-feed head crop (`killfeedPortrait`). */
  killfeed: string | null;
  /** Minimap head (`minimapPortrait`). */
  minimap: string | null;
  /** Ability icons by valorant-api slot: Ability1 / Ability2 / Grenade / Ultimate / Passive. */
  abilities: Record<string, { name: string; icon: string }>;
  /** Agent theme colours (`backgroundGradientColors`, "rrggbbaa"), for tinting cards. */
  colors: string[];
}

export interface WeaponArt { name: string; uuid: string; killfeed: string | null; icon: string | null; category: string }
export interface MapArt { name: string; uuid: string; splash: string | null; listIcon: string | null; minimap: string | null; stylized: string | null }
export interface TierArt { tier: number; name: string; icon: string | null; color: string | null }

export interface GameCatalog {
  version: number;
  /** When the catalogue was built (ms epoch). */
  builtAt: number;
  agents: Record<string, AgentArt>;
  roles: Record<string, { name: RoleName; icon: string | null }>;
  weapons: Record<string, WeaponArt>;
  maps: Record<string, MapArt>;
  /** Shields: 'light' | 'heavy' | 'regen'. */
  gear: Record<string, { name: string; icon: string | null }>;
  /** The latest competitive-tier set (rank icons), in tier order. */
  tiers: TierArt[];
}

// ── raw valorant-api row shapes (only what we read) ──
interface RawAbility { slot?: string | null; displayName?: string | null; displayIcon?: string | null }
interface RawAgent {
  uuid?: string; displayName?: string; isPlayableCharacter?: boolean;
  displayIcon?: string | null; displayIconSmall?: string | null; killfeedPortrait?: string | null; minimapPortrait?: string | null;
  backgroundGradientColors?: string[] | null;
  role?: { displayName?: string | null; displayIcon?: string | null } | null;
  abilities?: RawAbility[] | null;
}
interface RawWeapon { uuid?: string; displayName?: string; category?: string | null; killStreamIcon?: string | null; displayIcon?: string | null }
interface RawMap { uuid?: string; displayName?: string; splash?: string | null; listViewIcon?: string | null; displayIcon?: string | null; stylizedBackgroundImage?: string | null }
interface RawGear { displayName?: string; displayIcon?: string | null }
interface RawTierSet { uuid?: string; tiers?: Array<{ tier?: number; tierName?: string; smallIcon?: string | null; largeIcon?: string | null; color?: string | null }> | null }

export interface RawCatalogs {
  agents?: { data?: RawAgent[] } | null;
  weapons?: { data?: RawWeapon[] } | null;
  maps?: { data?: RawMap[] } | null;
  gear?: { data?: RawGear[] } | null;
  competitivetiers?: { data?: RawTierSet[] } | null;
}

/** The raw catalogues the builder reads (valorant-api `/v1/<path>`). */
export const RAW_CATALOG_PATHS: Readonly<Record<keyof RawCatalogs, string>> = {
  agents: 'agents?isPlayableCharacter=true',
  weapons: 'weapons',
  maps: 'maps',
  gear: 'gear',
  competitivetiers: 'competitivetiers',
};

const isRole = (s: unknown): s is RoleName => typeof s === 'string' && (ROLE_NAMES as readonly string[]).includes(s);

/**
 * Build the compact catalogue from the raw valorant-api responses. `url` maps every image URL (the
 * main process points them at its disk cache; identity in the browser fallback). Missing or broken
 * catalogues just leave their section empty.
 */
export function buildGameCatalog(raw: RawCatalogs, url: (u: string) => string = (u) => u, now = Date.now()): GameCatalog {
  const u = (s: string | null | undefined): string | null => (typeof s === 'string' && s ? url(s) : null);
  const agents: GameCatalog['agents'] = {};
  const roles: GameCatalog['roles'] = {};
  for (const a of raw.agents?.data ?? []) {
    if (!a?.displayName || a.isPlayableCharacter === false) continue;
    const role = isRole(a.role?.displayName) ? a.role!.displayName as RoleName : null;
    if (role && !roles[role]) roles[role] = { name: role, icon: u(a.role?.displayIcon) };
    const abilities: AgentArt['abilities'] = {};
    for (const ab of a.abilities ?? []) {
      const icon = u(ab?.displayIcon);
      if (ab?.slot && icon) abilities[ab.slot] = { name: ab.displayName ?? ab.slot, icon };
    }
    agents[assetKey(a.displayName)] = {
      name: a.displayName, uuid: a.uuid ?? '', role,
      icon: u(a.displayIcon), iconSmall: u(a.displayIconSmall ?? a.displayIcon),
      killfeed: u(a.killfeedPortrait), minimap: u(a.minimapPortrait),
      abilities, colors: Array.isArray(a.backgroundGradientColors) ? a.backgroundGradientColors.filter((c) => typeof c === 'string') : [],
    };
  }
  const weapons: GameCatalog['weapons'] = {};
  for (const w of raw.weapons?.data ?? []) {
    if (!w?.displayName) continue;
    weapons[assetKey(w.displayName)] = {
      name: w.displayName, uuid: w.uuid ?? '', killfeed: u(w.killStreamIcon), icon: u(w.displayIcon),
      category: String(w.category ?? '').replace(/^EEquippableCategory::/, ''),
    };
  }
  const maps: GameCatalog['maps'] = {};
  for (const m of raw.maps?.data ?? []) {
    if (!m?.displayName) continue;
    const k = assetKey(m.displayName);
    // "The Range" appears twice; keep the first one that has a minimap (playable maps all do)
    if (maps[k] && (maps[k]!.minimap || !m.displayIcon)) continue;
    maps[k] = { name: m.displayName, uuid: m.uuid ?? '', splash: u(m.splash), listIcon: u(m.listViewIcon), minimap: u(m.displayIcon), stylized: u(m.stylizedBackgroundImage) };
  }
  const gear: GameCatalog['gear'] = {};
  for (const g of raw.gear?.data ?? []) {
    const n = g?.displayName ?? '';
    const k = /heavy/i.test(n) ? 'heavy' : /light/i.test(n) ? 'light' : /regen/i.test(n) ? 'regen' : null;
    if (k) gear[k] = { name: n, icon: u(g.displayIcon) };
  }
  const sets = raw.competitivetiers?.data ?? [];
  const latest = sets.length ? sets[sets.length - 1] : null;
  const tiers: TierArt[] = (latest?.tiers ?? [])
    .filter((t) => typeof t?.tier === 'number' && t.tierName && !/^unused/i.test(t.tierName))
    .map((t) => ({ tier: t.tier!, name: t.tierName!, icon: u(t.smallIcon ?? t.largeIcon), color: t.color ?? null }));
  return { version: GAME_CATALOG_VERSION, builtAt: now, agents, roles, weapons, maps, gear, tiers };
}

/** An empty catalogue (offline, nothing cached): every lookup misses and the UI shows text / colour. */
export const EMPTY_CATALOG: GameCatalog = { version: GAME_CATALOG_VERSION, builtAt: 0, agents: {}, roles: {}, weapons: {}, maps: {}, gear: {}, tiers: [] };

// ── the cache protocol (main ↔ renderer) ──

/** Custom scheme the main process serves the cached assets on. */
export const ASSET_SCHEME = 'pvart';
/** The compact catalogue (built + cached by main). */
export const CATALOG_URL = `${ASSET_SCHEME}://catalog/v${GAME_CATALOG_VERSION}.json`;
const MEDIA_HOST = 'https://media.valorant-api.com/';

/** Rewrite a media.valorant-api.com URL to its cached pvart:// form (other URLs pass through). */
export function toCachedMediaUrl(u: string): string {
  return u.startsWith(MEDIA_HOST) ? `${ASSET_SCHEME}://media/${u.slice(MEDIA_HOST.length)}` : u;
}

/** A media path the cache accepts: relative, no traversal, an image. Returns the remote URL or null. */
export function mediaRemoteUrl(mediaPath: string): string | null {
  const p = mediaPath.replace(/^\/+/, '');
  if (!/^[A-Za-z0-9][A-Za-z0-9/_.-]{0,200}\.(png|jpg|jpeg|webp)$/i.test(p) || p.includes('..') || p.includes('//')) return null;
  return MEDIA_HOST + p;
}
