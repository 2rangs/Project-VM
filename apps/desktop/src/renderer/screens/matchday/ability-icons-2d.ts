// Real in-game icons for the 2D tactical map (PixiJS side): each agent's per-skill ability icons, the
// agent head icons for the player tokens and the real role-class icons. The 3D cams load the same art
// as three.js textures (icons-valorant-api.ts); both read the one cached in-game asset catalogue
// (renderer/game-assets — valorant-api.com, cached on disk by the main process, never in the repo).
// Each icon is lazily loaded on first use. Offline or on any failure the map simply has no texture,
// and the 2D layer draws text (role initial) / its plain effect shape instead.
import { Assets, type Texture } from 'pixi.js';
import { abilityIconKey, normName } from './icons-valorant-api.ts';
import { loadGameCatalog, roleIconUrl } from '../../game-assets/catalog.ts';

/**
 * Lazily-loaded PixiJS textures keyed by "agentSlug:slot" (abilityIconKey), "agent:<slug>" and
 * "role:<role>". `prime()` reads the catalogue once; the getters return a ready texture or null
 * (kicking off the load so a later frame has it). Never throws; a failed load just yields null forever.
 */
export class AbilityIcons2D {
  private urls = new Map<string, string>();
  private textures = new Map<string, Texture>();
  private loading = new Set<string>();
  private primed = false;

  /** Read the icon URLs for every agent (textures still load lazily, on first use), so a comp that
   *  changes after the stage was built — or the opponent's agents — still find their icons
   *  (`_agentSlugs` is ignored, kept for callers). Safe to call more than once. */
  async prime(_agentSlugs: readonly string[] = []): Promise<boolean> {
    if (this.primed) return this.urls.size > 0;
    this.primed = true;
    try {
      const cat = await loadGameCatalog();
      for (const [slug, a] of Object.entries(cat.agents)) {
        if (a.icon) this.urls.set(`agent:${slug}`, a.icon);
        for (const [slot, ab] of Object.entries(a.abilities)) this.urls.set(abilityIconKey(slug, slot), ab.icon);
      }
      for (const r of ['duelist', 'initiator', 'controller', 'sentinel']) { const u = roleIconUrl(cat, r); if (u) this.urls.set(`role:${r}`, u); }
    } catch { /* offline: leave the map empty, the 2D layer falls back to text */ }
    if (!this.urls.size) this.primed = false; // nothing cached yet: a later prime may find it
    return this.urls.size > 0;
  }

  private get(key: string): Texture | null {
    const hit = this.textures.get(key);
    if (hit) return hit;
    const url = this.urls.get(key);
    if (!url || this.loading.has(key)) return null;
    this.loading.add(key);
    void Assets.load({ src: url, loadParser: 'loadTextures' })
      .then((t) => { this.textures.set(key, t as Texture); })
      .catch(() => { /* leave it absent; the fallback stays */ })
      .finally(() => this.loading.delete(key));
    return null;
  }

  /** A ready ability texture for (agent, slot), or null. */
  textureFor(agentSlug: string, slot: string): Texture | null { return this.get(abilityIconKey(agentSlug, slot)); }
  /** A ready agent head-icon texture, or null. */
  agentTexture(agentSlug: string | null | undefined): Texture | null { return agentSlug ? this.get(`agent:${normName(agentSlug)}`) : null; }
  /** A ready real role-class icon texture ('duelist' …), or null. */
  roleTexture(role: string): Texture | null { return this.get(`role:${role.toLowerCase()}`); }

  get ready(): boolean { return this.urls.size > 0; }
}
