// Real VALORANT 2D icons for the team-cam overlays, from the one cached in-game asset catalogue
// (renderer/game-assets: valorant-api.com, downloaded at run time and kept in the app's userData by
// the main process). Nothing is stored in the repository.
//
// This is an IconProvider (overlays.ts): agent icons by game-data slug, weapon kill-feed silhouettes
// by weapon class, and — now — each agent's per-skill ability icons (from `/v1/agents` abilities[].
// displayIcon), keyed by agent + game-data slot, so a smoke/wall/molly on the map carries that exact
// skill's icon. Everything is loaded before the provider is returned, so a swap never shows half-loaded
// icons; any failure (offline, an agent/skill missing upstream) falls back to the original glyph.
import * as THREE from 'three';
import type { Role, WeaponClass, AbilityKind } from './models.ts';
import type { IconHandle, IconProvider } from './overlays.ts';
import { loadGameCatalog, roleIconUrl } from '../../game-assets/catalog.ts';

const FULL = { offset: [0, 0], repeat: [1, 1] } as const;

/** One representative weapon per class (its kill-feed silhouette is what the badge shows). */
export const WEAPON_FOR_CLASS: Readonly<Record<WeaponClass, string>> = {
  rifle: 'vandal', carbine: 'phantom', sniper: 'operator', marksman: 'outlaw', smg: 'spectre',
  shotgun: 'judge', pump: 'bucky', sawnoff: 'shorty', lmg: 'odin', pistol: 'ghost',
  autopistol: 'frenzy', handcannon: 'sheriff',
};

/** game-data slug ↔ valorant-api display name: lower-case, letters and digits only ("KAY/O" → "kayo"). */
export const normName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Key for a per-skill ability icon: normalised agent slug + game-data slot ("omen:Ability2"). */
export const abilityIconKey = (agentSlug: string, slot: string): string => `${normName(agentSlug)}:${slot}`;

function loadTexture(url: string): Promise<THREE.Texture | null> {
  return new Promise((resolve) => {
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    loader.load(url, (tex) => { tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; resolve(tex); }, undefined, () => resolve(null));
  });
}

export class ValorantApiIcons implements IconProvider {
  private readonly fallback: IconProvider;
  private readonly agents: ReadonlyMap<string, THREE.Texture>;
  private readonly weapons: ReadonlyMap<WeaponClass, THREE.Texture>;
  private readonly abilities: ReadonlyMap<string, THREE.Texture>;
  private readonly roles: ReadonlyMap<Role, THREE.Texture>;
  constructor(fallback: IconProvider, agents: ReadonlyMap<string, THREE.Texture>, weapons: ReadonlyMap<WeaponClass, THREE.Texture>, abilities: ReadonlyMap<string, THREE.Texture> = new Map(), roles: ReadonlyMap<Role, THREE.Texture> = new Map()) {
    this.fallback = fallback; this.agents = agents; this.weapons = weapons; this.abilities = abilities; this.roles = roles;
  }
  agent(agentId: string | undefined, role: Role): IconHandle {
    // the agent's head icon, else the real role-class icon, else the offline fallback
    const tex = (agentId ? this.agents.get(normName(agentId)) : undefined) ?? this.roles.get(role);
    return tex ? { texture: tex, uv: FULL } : this.fallback.agent(agentId, role);
  }
  weapon(cls: WeaponClass): IconHandle {
    const tex = this.weapons.get(cls);
    return tex ? { texture: tex, uv: FULL } : this.fallback.weapon(cls);
  }
  ability(kind: AbilityKind, agentSlug?: string, slot?: string): IconHandle {
    const tex = agentSlug && slot ? this.abilities.get(abilityIconKey(agentSlug, slot)) : undefined;
    return tex ? { texture: tex, uv: FULL } : this.fallback.ability(kind, agentSlug, slot);
  }
  get loadedCounts(): { agents: number; weapons: number; abilities: number } {
    return { agents: this.agents.size, weapons: this.weapons.size, abilities: this.abilities.size };
  }
}

/**
 * Load the agent head icons (only the slugs asked for), the real role-class icons (for an agent the
 * catalogue lacks), every wanted agent's per-skill icons and the weapon-class silhouettes from the one
 * cached in-game asset catalogue (renderer/game-assets). Resolves to a provider once every texture has
 * settled, or null when the catalogue is empty (offline, nothing cached).
 */
export async function loadValorantApiIcons(fallback: IconProvider, agentSlugs: readonly string[]): Promise<ValorantApiIcons | null> {
  try {
    const cat = await loadGameCatalog();
    if (!Object.keys(cat.agents).length) return null;
    const wanted = [...new Set(agentSlugs.map(normName))];
    const agentUrls = wanted.map((k) => [k, cat.agents[k]?.icon ?? null] as const);
    // each wanted agent's per-skill icons, keyed by agent + slot ("omen:Ability2")
    const abilityUrls = wanted.flatMap((k) => Object.entries(cat.agents[k]?.abilities ?? {}).map(([slot, ab]) => [abilityIconKey(k, slot), ab.icon] as const));
    const weaponUrls = (Object.entries(WEAPON_FOR_CLASS) as Array<[WeaponClass, string]>).map(([cls, name]) => [cls, cat.weapons[name]?.killfeed ?? cat.weapons[name]?.icon ?? null] as const);
    const roleUrls = (['duelist', 'initiator', 'controller', 'sentinel'] as const).map((r) => [r, roleIconUrl(cat, r)] as const);

    const agents = new Map<string, THREE.Texture>();
    const weapons = new Map<WeaponClass, THREE.Texture>();
    const abilities = new Map<string, THREE.Texture>();
    const roles = new Map<Role, THREE.Texture>();
    await Promise.all([
      ...agentUrls.map(async ([k, url]) => { if (!url) return; const t = await loadTexture(url); if (t) agents.set(k, t); }),
      ...weaponUrls.map(async ([cls, url]) => { if (!url) return; const t = await loadTexture(url); if (t) weapons.set(cls, t); }),
      ...abilityUrls.map(async ([k, url]) => { const t = await loadTexture(url); if (t) abilities.set(k, t); }),
      ...roleUrls.map(async ([r, url]) => { if (!url) return; const t = await loadTexture(url); if (t) roles.set(r, t); }),
    ]);
    return new ValorantApiIcons(fallback, agents, weapons, abilities, roles);
  } catch {
    return null;
  }
}
