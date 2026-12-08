import type { SpatialEngine } from "@pv/spatial-engine";
import { wallOccluderCenters } from "./mechanics.js";
import type {
  AbilityEvent,
  AbilitySpec,
  AbilityUsage,
  ActiveEffect,
  RevealSnapshot,
  Vec3,
} from "./types.js";

/** Radius (uu) of each occluder sphere standing in for a segment wall when the spec carries none. */
export const WALL_SEGMENT_RADIUS_UNITS = 150;

/** Enemy position snapshot the caller resolves (in-radius enemies) for recon/trap reveals. */
export interface SnapshotEnemy {
  readonly enemyId: string;
  readonly teamId: string;
  readonly position: Vec3;
}

export interface UseOptions {
  /** Players caught by a flash/concuss (caller resolves LoS/range via perception). */
  readonly affectedPlayerIds?: readonly string[];
  /** Enemies within a recon radius at trigger time — frozen into the reveal snapshot. */
  readonly snapshotEnemies?: readonly SnapshotEnemy[];
}

/**
 * Ability-engine (v0). Deploys abilities as live effect objects on an increasing
 * millisecond clock (`startedAtMs` / `nowMs`), and exposes adapters that feed the
 * spatial (LoS/path), perception (smoke/reveal) and combat (flash) engines.
 *
 * Effects start, expire and can be destroyed; every transition is an AbilityEvent.
 */
export class AbilityEngine {
  private readonly effects = new Map<string, ActiveEffect>();
  private readonly blinds = new Map<string, number>(); // playerId -> blind expiry (ms)
  private readonly suppressions = new Map<string, number>(); // playerId -> ability-silence expiry (ms)
  private readonly concussions = new Map<string, number>(); // playerId -> concuss expiry (ms) — v2: sees, but slowed (abilities2)
  private readonly log: AbilityEvent[] = [];

  constructor(private readonly spatial: SpatialEngine) {}

  get events(): readonly AbilityEvent[] {
    return this.log;
  }

  private emit(e: AbilityEvent): void {
    this.log.push(e);
  }

  /** Deploy an ability instance. Returns the created effect. */
  use(spec: AbilitySpec, usage: AbilityUsage, opts: UseOptions = {}): ActiveEffect {
    const zoneId = usage.zoneId ?? this.spatial.nearestZone(usage.origin).id;
    const expiresAtMs = spec.durationMs != null ? usage.startedAtMs + spec.durationMs : null;
    const flashDurationMs = spec.flashDurationMs ?? 0;
    const suppressDurationMs = spec.suppressDurationMs ?? 0;

    const reveals: RevealSnapshot[] = (opts.snapshotEnemies ?? []).map((e) => ({
      enemyId: e.enemyId,
      teamId: e.teamId,
      position: { ...e.position }, // frozen copy — never updated afterwards
      revealedAtMs: usage.startedAtMs,
      byAbilityId: spec.abilityId,
    }));

    const effect: ActiveEffect = {
      instanceId: usage.instanceId,
      abilityId: spec.abilityId,
      effectType: spec.effectType,
      effectTypes: spec.effectTypes,
      ownerId: usage.ownerId,
      teamId: usage.teamId,
      origin: { ...usage.origin },
      zoneId,
      doorToZoneId: usage.doorToZoneId ?? null,
      startedAtMs: usage.startedAtMs,
      expiresAtMs,
      radiusUnits: spec.radiusUnits ?? 0,
      hp: spec.wallHp ?? null,
      destroyed: false,
      flashDurationMs,
      blocksVision: spec.blocksVision ?? (spec.effectType === "smoke" || spec.effectType === "wall"),
      reveals,
      ...(usage.segment
        ? { segment: { a: { ...usage.segment.a }, b: { ...usage.segment.b } }, occluderCenters: wallOccluderCenters(usage.segment.a, usage.segment.b, spec.radiusUnits ?? WALL_SEGMENT_RADIUS_UNITS) }
        : {}),
    };
    this.effects.set(effect.instanceId, effect);
    this.emit({ kind: "effectStart", timeMs: usage.startedAtMs, instanceId: effect.instanceId, abilityId: spec.abilityId, effectType: spec.effectType });

    for (const pid of opts.affectedPlayerIds ?? []) {
      if (flashDurationMs > 0) {
        this.blinds.set(pid, Math.max(this.blinds.get(pid) ?? 0, usage.startedAtMs + flashDurationMs));
        this.emit({ kind: "flashApplied", timeMs: usage.startedAtMs, instanceId: effect.instanceId, abilityId: spec.abilityId, effectType: spec.effectType, targetId: pid });
      }
      if (suppressDurationMs > 0) {
        this.suppressions.set(pid, Math.max(this.suppressions.get(pid) ?? 0, usage.startedAtMs + suppressDurationMs));
        this.emit({ kind: "suppressApplied", timeMs: usage.startedAtMs, instanceId: effect.instanceId, abilityId: spec.abilityId, effectType: spec.effectType, targetId: pid });
      }
    }
    for (const r of reveals) {
      this.emit({ kind: "reveal", timeMs: usage.startedAtMs, instanceId: effect.instanceId, abilityId: spec.abilityId, effectType: spec.effectType, targetId: r.enemyId });
    }
    return effect;
  }

  /**
   * Blind (flash / concuss / nearsight) a player from `atMs` for `durationMs` — for effects that go
   * off AFTER their cast (a Fault Line after its charge, a scout's bite). Emits flashApplied.
   */
  applyBlind(playerId: string, atMs: number, durationMs: number, source: { instanceId: string; abilityId: string; effectType: ActiveEffect["effectType"] }): void {
    if (durationMs <= 0) return;
    this.blinds.set(playerId, Math.max(this.blinds.get(playerId) ?? 0, atMs + durationMs));
    this.emit({ kind: "flashApplied", timeMs: atMs, instanceId: source.instanceId, abilityId: source.abilityId, effectType: source.effectType, targetId: playerId });
  }

  /** Suppress (ability-silence) a player from `atMs` for `durationMs` — a delayed pulse (KAY/O knife). */
  applySuppress(playerId: string, atMs: number, durationMs: number, source: { instanceId: string; abilityId: string; effectType: ActiveEffect["effectType"] }): void {
    if (durationMs <= 0) return;
    this.suppressions.set(playerId, Math.max(this.suppressions.get(playerId) ?? 0, atMs + durationMs));
    this.emit({ kind: "suppressApplied", timeMs: atMs, instanceId: source.instanceId, abilityId: source.abilityId, effectType: source.effectType, targetId: playerId });
  }

  /**
   * Concuss a player (v2 mechanics, docs/handoff/abilities2.md): unlike a blind, a concussed player
   * still sees — it is slowed and its fire is slow and inaccurate (round-simulator CZ formula).
   */
  applyConcuss(playerId: string, atMs: number, durationMs: number, source: { instanceId: string; abilityId: string; effectType: ActiveEffect["effectType"] }): void {
    if (durationMs <= 0) return;
    this.concussions.set(playerId, Math.max(this.concussions.get(playerId) ?? 0, atMs + durationMs));
    this.emit({ kind: "flashApplied", timeMs: atMs, instanceId: source.instanceId, abilityId: source.abilityId, effectType: "concuss", targetId: playerId });
  }

  /** Remaining concuss (ms) for a player (v2). */
  concussRemainingMs(playerId: string, nowMs: number): number {
    const exp = this.concussions.get(playerId);
    return exp != null && exp > nowMs ? exp - nowMs : 0;
  }

  /** Remove an effect before its time (a device shot off). Emits effectDestroyed. */
  destroy(instanceId: string, nowMs: number): boolean {
    const e = this.effects.get(instanceId);
    if (!e || e.destroyed) return false;
    e.destroyed = true;
    this.effects.delete(instanceId);
    this.emit({ kind: "effectDestroyed", timeMs: nowMs, instanceId, abilityId: e.abilityId, effectType: e.effectType });
    return true;
  }

  /** Advance the clock: expire timed effects and clear elapsed blinds. */
  advance(nowMs: number): void {
    for (const [id, e] of this.effects) {
      if (e.destroyed) continue;
      if (e.expiresAtMs != null && nowMs >= e.expiresAtMs) {
        this.effects.delete(id);
        this.emit({ kind: "effectExpire", timeMs: e.expiresAtMs, instanceId: id, abilityId: e.abilityId, effectType: e.effectType });
      }
    }
    for (const [pid, exp] of this.blinds) {
      if (nowMs >= exp) this.blinds.delete(pid);
    }
    for (const [pid, exp] of this.suppressions) {
      if (nowMs >= exp) this.suppressions.delete(pid);
    }
    for (const [pid, exp] of this.concussions) {
      if (nowMs >= exp) this.concussions.delete(pid);
    }
  }

  /** Damage a destructible wall. Returns true if it was destroyed by this hit. */
  damageWall(instanceId: string, amount: number, nowMs: number): boolean {
    const e = this.effects.get(instanceId);
    if (!e || e.hp == null || e.destroyed) return false;
    e.hp -= amount;
    if (e.hp <= 0) {
      e.hp = 0;
      e.destroyed = true;
      this.effects.delete(instanceId);
      this.emit({ kind: "effectDestroyed", timeMs: nowMs, instanceId, abilityId: e.abilityId, effectType: e.effectType });
      return true;
    }
    return false;
  }

  /** Trigger a trap/tripwire: records a reveal snapshot of nearby enemies. */
  triggerTrap(instanceId: string, snapshotEnemies: readonly SnapshotEnemy[], nowMs: number): void {
    const e = this.effects.get(instanceId);
    if (!e) return;
    const reveals = snapshotEnemies.map((s) => ({
      enemyId: s.enemyId,
      teamId: s.teamId,
      position: { ...s.position },
      revealedAtMs: nowMs,
      byAbilityId: e.abilityId,
    }));
    (e.reveals as RevealSnapshot[]).push(...reveals);
    this.emit({ kind: "trapTriggered", timeMs: nowMs, instanceId, abilityId: e.abilityId, effectType: e.effectType });
    for (const r of reveals) {
      this.emit({ kind: "reveal", timeMs: nowMs, instanceId, abilityId: e.abilityId, effectType: e.effectType, targetId: r.enemyId });
    }
  }

  // ---- state access ----

  activeEffects(): ActiveEffect[] {
    return [...this.effects.values()];
  }

  effectsOfType(type: ActiveEffect["effectType"]): ActiveEffect[] {
    return this.activeEffects().filter((e) => e.effectType === type);
  }

  getEffect(instanceId: string): ActiveEffect | undefined {
    return this.effects.get(instanceId);
  }

  /** Remaining blind duration (ms) for a player — feeds combat posture.flashBlindMs. */
  blindRemainingMs(playerId: string, nowMs: number): number {
    const exp = this.blinds.get(playerId);
    return exp != null && exp > nowMs ? exp - nowMs : 0;
  }

  /**
   * Remaining ability-silence (ms) for a player: while > 0 the player cannot cast abilities
   * (suppress — KAY/O knife, Killjoy ult). Combat is unaffected. The round-simulator checks
   * this before honouring a useAbility command.
   */
  suppressRemainingMs(playerId: string, nowMs: number): number {
    const exp = this.suppressions.get(playerId);
    return exp != null && exp > nowMs ? exp - nowMs : 0;
  }
}
