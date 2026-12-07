import type { SpatialEngine } from "@pv/spatial-engine";
import type {
  AbilityState,
  HealthBand,
  ObservedEnemy,
  PlayerState,
  SoundObservation,
  WorldState,
} from "./shared-mirror.js";
import { DEFAULT_PARAMS, type PerceptionParams } from "./params.js";
import { canSee, type SightOccluder, type VisionContext } from "./vision.js";
import { collectSoundSources, hearSounds } from "./hearing.js";

/**
 * Pluggable perception interface PV-3 (world-state package) consumes. This mirrors
 * `@pv/shared-types` `VisibilityOracle` so a `SpatialPerceptionOracle` can be passed
 * straight into PV-3's `observeWorld(world, observerId, { oracle })`.
 */
export interface VisibilityOracle {
  canSee(observer: PlayerState, target: PlayerState, world: WorldState): boolean;
  hearableSounds?(observer: PlayerState, world: WorldState): readonly SoundObservation[];
}

/** Coarse, perceivable band — never the exact HP of an unobserved enemy (mirror of PV-3). */
export function healthBand(health: number): HealthBand {
  if (health <= 0) return "unknown";
  if (health >= 100) return "full";
  if (health >= 50) return "hurt";
  return "low";
}

/** Build the ObservedEnemy a currently-visible target yields (last-seen = now). */
export function observedEnemyFromVisible(target: PlayerState, atMs: number): ObservedEnemy {
  return {
    playerId: target.id,
    agentId: target.agentId,
    lastSeenPosition: target.position,
    lastSeenAtMs: atMs,
    healthBand: healthBand(target.health),
    observedWeaponId: target.weapon?.weaponId ?? null,
    currentlyVisible: true,
  };
}

export interface OracleOptions {
  readonly params?: PerceptionParams;
  /** Classifies an active ability as a vision-blocking smoke. Default: id contains "smoke". */
  readonly isSmoke?: (a: AbilityState) => boolean;
  /**
   * Smokes block sight as a VOLUME (a sphere of the ability's radius at its landing point,
   * vision.ts SightOccluder) instead of by the zone rule. Default false (legacy zone rule).
   */
  readonly smokeVolumes?: boolean;
  /** Smoke radius (uu) when an active smoke carries none (manual-approx; catalog smokes are 3.35–4.1 m). */
  readonly defaultSmokeRadiusUnits?: number;
}

/** Fallback smoke radius (uu, ≈4 m) — only for a smoke whose catalog record has no radius. */
export const DEFAULT_SMOKE_RADIUS_UNITS = 400;

export class SpatialPerceptionOracle implements VisibilityOracle {
  private readonly spatial: SpatialEngine;
  private readonly params: PerceptionParams;
  private readonly isSmoke: (a: AbilityState) => boolean;
  private readonly smokeCache = new WeakMap<object, ReadonlyArray<readonly [string, string]>>();
  private readonly volumeCache = new WeakMap<object, readonly SightOccluder[]>();
  /** Per-world (one perception tick) memo of each body's located roadmap node; see VisionContext.nodeCache. */
  private readonly nodeCache = new WeakMap<object, Map<object, number | null>>();
  private readonly smokeVolumes: boolean;
  private readonly defaultSmokeRadius: number;

  constructor(spatial: SpatialEngine, opts: OracleOptions = {}) {
    this.spatial = spatial;
    this.params = opts.params ?? DEFAULT_PARAMS;
    this.isSmoke = opts.isSmoke ?? ((a) => a.abilityId.toLowerCase().includes("smoke"));
    this.smokeVolumes = opts.smokeVolumes ?? false;
    this.defaultSmokeRadius = opts.defaultSmokeRadiusUnits ?? DEFAULT_SMOKE_RADIUS_UNITS;
  }

  /** Active smokes as volumes (cached per world). */
  occluders(world: WorldState): readonly SightOccluder[] {
    const cached = this.volumeCache.get(world);
    if (cached) return cached;
    const out: SightOccluder[] = [];
    for (const ab of world.activeAbilities) {
      if (!this.isSmoke(ab)) continue;
      out.push({ center: ab.origin, radius: ab.radiusUnits && ab.radiusUnits > 0 ? ab.radiusUnits : this.defaultSmokeRadius });
    }
    this.volumeCache.set(world, out);
    return out;
  }

  /** Zone-id pairs blocked by active smokes (incident smokeable sightlines). Cached per world. */
  private smokedPairs(world: WorldState): ReadonlyArray<readonly [string, string]> {
    const cached = this.smokeCache.get(world);
    if (cached) return cached;
    const pairs: Array<readonly [string, string]> = [];
    for (const ab of world.activeAbilities) {
      if (!this.isSmoke(ab)) continue;
      const zone = this.spatial.nearestZone(ab.origin).id;
      for (const n of this.spatial.visibleZonesFrom(zone)) pairs.push([zone, n]);
    }
    this.smokeCache.set(world, pairs);
    return pairs;
  }

  /** The per-world locate memo, so the O(n²) canSee pass locates each body once (byte-identical). */
  private nodeCacheFor(world: WorldState): Map<object, number | null> {
    let c = this.nodeCache.get(world);
    if (!c) { c = new Map(); this.nodeCache.set(world, c); }
    return c;
  }

  /** sim-perf: one vision context per world (it only bundles per-world caches), not one per canSee pair. */
  private readonly contextCache = new WeakMap<object, VisionContext>();
  private visionContext(world: WorldState): VisionContext {
    const cached = this.contextCache.get(world);
    if (cached) return cached;
    const nodeCache = this.nodeCacheFor(world);
    const ctx: VisionContext = this.smokeVolumes
      ? { spatial: this.spatial, params: this.params, smokedPairs: [], occluders: this.occluders(world), nodeCache }
      : { spatial: this.spatial, params: this.params, smokedPairs: this.smokedPairs(world), nodeCache };
    this.contextCache.set(world, ctx);
    return ctx;
  }

  canSee(observer: PlayerState, target: PlayerState, world: WorldState): boolean {
    return canSee(observer, target, this.visionContext(world));
  }

  /** sim-perf: per-world sound sources — the same list for every observer of one tick, built once. */
  private readonly soundCache = new WeakMap<object, ReturnType<typeof collectSoundSources>>();

  hearableSounds(observer: PlayerState, world: WorldState): readonly SoundObservation[] {
    let sources = this.soundCache.get(world);
    if (!sources) { sources = collectSoundSources(world, this.params); this.soundCache.set(world, sources); }
    return hearSounds(observer.position, sources, this.spatial, this.params, world.timeRemainingMs, observer.teamId, world.maskers);
  }
}
