// Real VALORANT 2D icons for the team-cam overlays, from valorant-api.com's public assets — the same
// source the app already uses for the minimap, the load-screen agent portraits and the map splash.
// Like those, nothing is stored in git: icons are fetched at runtime and cached by the browser.
//
// This is an IconProvider (overlays.ts): agent icons by game-data slug, weapon kill-feed silhouettes
// by weapon class, and — now — each agent's per-skill ability icons (from `/v1/agents` abilities[].
// displayIcon), keyed by agent + game-data slot, so a smoke/wall/molly on the map carries that exact
// skill's icon. Everything is loaded before the provider is returned, so a swap never shows half-loaded
// icons; any failure (offline, an agent/skill missing upstream) falls back to the original glyph.
import * as THREE from 'three';
import type { Role, WeaponClass, AbilityKind } from './models.ts';
import type { IconHandle, IconProvider } from './overlays.ts';

const FULL = { offset: [0, 0], repeat: [1, 1] } as const;

/** One representative weapon per class (its kill-feed silhouette is what the badge shows). */
export const WEAPON_FOR_CLASS: Readonly<Record<WeaponClass, string>> = {
  rifle: 'vandal', carbine: 'phantom', sniper: 'operator', marksman: 'outlaw', smg: 'spectre',
  shotgun: 'judge', pump: 'bucky', sawnoff: 'shorty', lmg: 'odin', pistol: 'ghost',
  autopistol: 'frenzy', handcannon: 'sheriff',
};

/** game-data slug ↔ valorant-api display name: lower-case, letters and digits only ("KAY/O" → "kayo"). */
export const normName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

interface AbilityRow { slot: string; displayIcon: string | null }
interface AgentRow { displayName: string; displayIcon: string | null; abilities?: AbilityRow[] | null }
interface WeaponRow { displayName: string; killStreamIcon: string | null; displayIcon: string | null }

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
  constructor(fallback: IconProvider, agents: ReadonlyMap<string, THREE.Texture>, weapons: ReadonlyMap<WeaponClass, THREE.Texture>, abilities: ReadonlyMap<string, THREE.Texture> = new Map()) {
    this.fallback = fallback; this.agents = agents; this.weapons = weapons; this.abilities = abilities;
  }
  agent(agentId: string | undefined, role: Role): IconHandle {
    const tex = agentId ? this.agents.get(normName(agentId)) : undefined;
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
 * Fetch the agent icons (only the slugs asked for) and the weapon-class silhouettes. Resolves to a
 * provider once every texture has settled, or null when the catalogue itself cannot be reached.
 */
export async function loadValorantApiIcons(fallback: IconProvider, agentSlugs: readonly string[]): Promise<ValorantApiIcons | null> {
  try {
    const [a, w] = await Promise.all([
      fetch('https://valorant-api.com/v1/agents?isPlayableCharacter=true').then((r) => r.json()) as Promise<{ data?: AgentRow[] }>,
      fetch('https://valorant-api.com/v1/weapons').then((r) => r.json()) as Promise<{ data?: WeaponRow[] }>,
    ]);
    const wanted = new Set(agentSlugs.map(normName));
    const wantedAgents = (a.data ?? []).filter((x) => wanted.has(normName(x.displayName)));
    const agentUrls = wantedAgents.filter((x) => x.displayIcon).map((x) => [normName(x.displayName), x.displayIcon!] as const);
    // each wanted agent's per-skill icons, keyed by agent + slot ("omen:Ability2")
    const abilityUrls = wantedAgents.flatMap((x) => (x.abilities ?? [])
      .filter((ab) => ab.displayIcon && ab.slot)
      .map((ab) => [abilityIconKey(x.displayName, ab.slot), ab.displayIcon!] as const));
    const byWeapon = new Map((w.data ?? []).map((x) => [normName(x.displayName), x.killStreamIcon ?? x.displayIcon] as const));
    const weaponUrls = (Object.entries(WEAPON_FOR_CLASS) as Array<[WeaponClass, string]>).map(([cls, name]) => [cls, byWeapon.get(name) ?? null] as const);

    const agents = new Map<string, THREE.Texture>();
    const weapons = new Map<WeaponClass, THREE.Texture>();
    const abilities = new Map<string, THREE.Texture>();
    await Promise.all([
      ...agentUrls.map(async ([k, url]) => { const t = await loadTexture(url); if (t) agents.set(k, t); }),
      ...weaponUrls.map(async ([cls, url]) => { if (!url) return; const t = await loadTexture(url); if (t) weapons.set(cls, t); }),
      ...abilityUrls.map(async ([k, url]) => { const t = await loadTexture(url); if (t) abilities.set(k, t); }),
    ]);
    return new ValorantApiIcons(fallback, agents, weapons, abilities);
  } catch {
    return null;
  }
}
