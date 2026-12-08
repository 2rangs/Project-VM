// Real per-skill ability icons for the 2D tactical map (PixiJS side). The 3D cams load these as
// three.js textures (icons-valorant-api.ts); the 2D map uses PixiJS, so it needs its own textures from
// the same source — valorant-api.com /v1/agents → abilities[].displayIcon. Nothing is stored in git:
// the URL map is fetched once and each icon is lazily loaded (and browser-cached) on first use. Offline
// or on any failure the map simply has no texture for a skill, and the 2D layer draws its glyph instead.
import { Assets, type Texture } from 'pixi.js';
import { abilityIconKey } from './icons-valorant-api.ts';

interface AbilityRow { slot: string; displayIcon: string | null }
interface AgentRow { displayName: string; abilities?: AbilityRow[] | null }

/**
 * Lazily-loaded PixiJS textures for agent ability icons, keyed by "agentSlug:slot" (abilityIconKey).
 * `prime()` fetches the URL catalogue once; `textureFor()` returns a ready texture or null (kicking off
 * the load so a later frame has it). Never throws; a failed fetch/load just yields null forever.
 */
export class AbilityIcons2D {
  private urls = new Map<string, string>();
  private textures = new Map<string, Texture>();
  private loading = new Set<string>();
  private primed = false;

  /** Fetch the agent→ability-icon URL map. URLs are kept for every agent (textures still load lazily,
   *  on first use), so a comp that changes after the stage was built — or the opponent's agents — still
   *  find their icons (`_agentSlugs` is ignored, kept for callers). Safe to call more than once. */
  async prime(_agentSlugs: readonly string[] = []): Promise<boolean> {
    if (this.primed) return this.urls.size > 0;
    this.primed = true;
    try {
      const res = await fetch('https://valorant-api.com/v1/agents?isPlayableCharacter=true');
      const json = (await res.json()) as { data?: AgentRow[] };
      for (const a of json.data ?? []) {
        for (const ab of a.abilities ?? []) {
          if (ab.displayIcon && ab.slot) this.urls.set(abilityIconKey(a.displayName, ab.slot), ab.displayIcon);
        }
      }
    } catch { /* offline: leave the map empty, the 2D layer falls back to glyphs */ }
    return this.urls.size > 0;
  }

  /** A ready texture for (agent, slot), or null. On a miss with a known URL, starts loading for later. */
  textureFor(agentSlug: string, slot: string): Texture | null {
    const key = abilityIconKey(agentSlug, slot);
    const hit = this.textures.get(key);
    if (hit) return hit;
    const url = this.urls.get(key);
    if (!url || this.loading.has(key)) return null;
    this.loading.add(key);
    void Assets.load({ src: url, loadParser: 'loadTextures' })
      .then((t) => { this.textures.set(key, t as Texture); })
      .catch(() => { /* leave it absent; the glyph fallback stays */ })
      .finally(() => this.loading.delete(key));
    return null;
  }

  get ready(): boolean { return this.urls.size > 0; }
}
