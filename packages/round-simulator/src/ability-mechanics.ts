// PROJECT V — ability mechanics in the round (SimConfig.abilityMechanics; docs/handoff/ability-mechanics.md,
// docs/STAT_OUTCOME_MATRIX.md §ability mechanics).
//
// With the flag on, an ability no longer just "happens" at the commanded zone:
//  • it is THROWN — a known lineup (lineup library) lands where the lineup lands, an improvised throw
//    scatters by a skill × distance formula (ability-engine mechanics.ts);
//  • info devices behave like the game's: a Recon Bolt scans twice and can be shot off the wall, a
//    drone flies in and the pilot sees what it sees, a KAY/O knife suppresses and tells who it got,
//    a Guiding Light tells Skye whether it flashed someone; a Fault Line stuns a strip through walls
//    after its charge; a Viper wall stands along a line;
//  • what a device reveals goes to the REVEALING player first (personal knowledge, at once), then to
//    the team by voice (comms delay and error from the player's communication, decision-engine
//    information.ts formulas), or by teammates noticing an outline reveal themselves (minimap), and
//    an empty scan is called "clear" — which is false information when someone hid out of its sight.
// Everything the visuals need (landing, wall end points, scout routes, reveal targets, durations) is
// recorded as AbilityVisualEvent (types.ts), the contract the 2D map / cams consume.
//
// Determinism: every draw is a hash of (seed, label, tick, player) — no RNG stream is touched.

import {
  concussPenaltyMs,
  smokeWatchConeRad,
  displacementResetMs,
  experiencedBlindMs,
  experiencedBlindGeo,
  flashTurnAwayProbability,
  deviceDestroyChance,
  distanceToSegment2d,
  gaussianOffset,
  lineupKnownProbability,
  mechanicsTuning,
  outlineNoticeMs,
  pickLineup,
  pulseTimes,
  throwDispersionUnits,
  utilitySkill,
  type AbilityEngine,
  type AbilityMechanic,
  type AbilityMechanicRecord,
  type AbilityMechanicsTable,
  type AbilityMechanicsTuning,
  type AbilitySpec,
  type Lineup,
  type LineupLibrary,
  type ScoutMechanic,
  type PulseMechanic,
} from "@pv/ability-engine";
import { callErrorChance, callReactionMs, speechMs } from "@pv/decision-engine";
import type { AbilityVisualEvent, AbilityVisualTarget, Side, SimPlayer, SimState, UtilityAttributes } from "./types.js";

type Vec3 = { x: number; y: number; z: number };
/** Per side: enemy id → when/where the team last saw them (the simulator's TeamIntel). */
export type IntelMap = Map<Side, Map<string, { atMs: number; zoneId: string; confidence: number }>>;

/** The data the mechanics run on: per-ability mechanics and the geometry map's lineup library. */
export interface AbilityMechanicsData {
  readonly mechanics: AbilityMechanicsTable;
  readonly lineups: LineupLibrary;
}

/** League-average utility attributes (a player the match did not rate). */
export const AVERAGE_UTILITY: UtilityAttributes = { agentMastery: 0.6, utilityUsage: 0.6, communication: 0.6, awareness: 0.6 };

/** How a reveal reached the revealer: an outline the whole team can see, the device's own camera, or a hit notice. */
export type RevealChannel = "outline" | "deviceSight" | "feedback";

/** Confidence of a reveal by channel: an outline is exact, a camera glimpse firm, a hit notice only says "someone, there". */
export const REVEAL_CONFIDENCE: Readonly<Record<RevealChannel, number>> = { outline: 1, deviceSight: 0.85, feedback: 0.5 };
/** A delivered reveal stays in the team picture this long (then belief diffusion / live sight takes over). */
export const REVEAL_MEMORY_MS = 15000;
/** A camera (scout) re-reports the same enemy at most this often. */
const SCOUT_REPORT_EVERY_MS = 500;

export interface RevealRecord {
  readonly enemyId: string;
  readonly position: Vec3;
  readonly zoneId: string;
  readonly atMs: number;
  readonly revealerId: string;
  readonly side: Side;
  readonly abilityId: string;
  readonly channel: RevealChannel;
  /** How long the revealer sees it (outline / camera window). */
  readonly visibleMs: number;
  /** When the team has it (call delivered, or an outline noticed), and whether the call went out wrong. */
  readonly teamAtMs: number;
  readonly teamZoneId: string;
}

interface Device {
  readonly instanceId: string;
  readonly abilityId: string;
  readonly owner: SimPlayer;
  readonly mech: AbilityMechanic;
  readonly castAtMs: number;
  position: Vec3;
  zoneId: string;
  alive: boolean;
  readonly endsAtMs: number;
  // pulse
  readonly pulseAt?: number[];
  nextPulse: number;
  // scout
  readonly path?: Vec3[];
  pathIdx: number;
  lastReport: Map<string, number>;
  tagged: { enemyId: string; pings: number[]; next: number } | null;
  contactDone: boolean;
  // line
  line?: { a: Vec3; b: Vec3 };
}

/** Hooks into the simulator's geometry (sight, zones, floor, routes) and its seeded uniforms. */
export interface MechanicsHooks {
  lineOf(a: { position: Vec3; zoneId: string }, b: SimPlayer): boolean;
  nearestZone(p: Vec3): string;
  neighbours(zone: string): readonly string[];
  /** The nearest floor point (roadmap node) to `p`, preferring `zone`. */
  floorNear(p: Vec3, zone?: string): Vec3;
  /** Roadmap waypoints from `from` to `toZone`'s standing point (empty: no route). */
  route(from: Vec3, fromZone: string, toZone: string): Vec3[];
  /** Deterministic uniform in [0,1) for (label, player, tick). */
  uniform(label: string, playerId: string, tick: number): number;
}

/** A cast's landing as the mechanics decide it. */
export interface LandingDecision {
  readonly landing: Vec3;
  readonly zoneId: string;
  /** A known lineup reaches by construction (it is thrown from its stand point). */
  readonly reachOverride: boolean;
  readonly lineup: Lineup | null;
  readonly known: boolean;
  readonly errorUnits: number;
}

const d2 = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y);
const d3 = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export class AbilityMechanicsRuntime {
  readonly tuning: AbilityMechanicsTuning;
  readonly events: AbilityVisualEvent[] = [];
  private devices: Device[] = [];
  private reveals: RevealRecord[] = [];
  /** Revealer's own knowledge: player → enemy → last reveal. */
  private personal = new Map<string, Map<string, { atMs: number; zoneId: string; confidence: number }>>();
  /** Team deliveries not yet made (comms in flight). */
  private pending: Array<{ side: Side; enemyId: string | null; zoneId: string; atMs: number; deliverAt: number; confidence: number; clearZones?: readonly string[] }> = [];
  /** Players steering a device: weapon-down until. */
  readonly busyUntil = new Map<string, number>();
  /** v2: the round clock as of the current tick (set by the simulator before movement). */
  clock = 0;
  /** flashCombat (PV9): continuize the experienced blind by the pop geometry (set by the simulator). */
  flashCombat = false;
  /** v2: the round's ability engine (concussions slow the body). */
  engine: AbilityEngine | null = null;
  /** v2: a player's run-speed boost (dash / sprint) — until, × scale. */
  /** FR: until when a holder that turned from a flash is still re-finding its angle. */
  readonly unsettled = new Map<string, number>();
  readonly boosts = new Map<string, { until: number; scale: number }>();
  /** v2: a dash in progress — opponents' tracking load (DE) applies until. */
  readonly dashing = new Map<string, number>();

  constructor(private readonly data: AbilityMechanicsData, private readonly hooks: MechanicsHooks, tuning?: Partial<AbilityMechanicsTuning> | null) {
    this.tuning = mechanicsTuning(tuning ?? null);
  }

  /** Is a v2 part on (tuning.abilityMechanics.disabled lists the ones switched off)? */
  part(name: string): boolean {
    return !this.tuning.disabled.includes(name);
  }

  /**
   * A concussion (stun line, dog / wingman bite, concuss utility): v2 keeps the victim's sight and
   * slows it instead (CZ); with the part off it is the old blind.
   */
  stun(abilityEngine: AbilityEngine, playerId: string, now: number, durationMs: number, src: { instanceId: string; abilityId: string }): void {
    if (this.part("concuss")) abilityEngine.applyConcuss(playerId, now, durationMs, { ...src, effectType: "concuss" });
    else abilityEngine.applyBlind(playerId, now, durationMs, { ...src, effectType: "concuss" });
  }

  /**
   * FT + FB for one flashed player: does it turn away before the pop (reaction race against the
   * ability's telegraph), and how long is it really blind? Seeded per (ability, target, tick).
   */
  flashOutcome(target: SimPlayer, abilityId: string, nominalMs: number, tick: number, geo?: { viewAngleDeg: number; distanceM: number; radiusM: number; fovDeg: number }): { turned: boolean; blindMs: number } {
    const telegraph = this.record(abilityId)?.flash?.telegraphMs ?? this.tuning.flashTelegraphMs;
    const reaction = 260 + (140 - 260) * Math.max(0, Math.min(1, target.skills.reaction ?? 0.6)); // combat params slow 260 → fast 140
    const pTurn = flashTurnAwayProbability(telegraph, reaction, target.traits?.gameSense ?? 0.6);
    const turned = this.hooks.uniform(`flashturn:${abilityId}`, target.id, tick) < pTurn;
    // FR: a holder that turned away has left its angle — it turns back and re-places its crosshair
    // over DS = displaceResetMs · (1.4 − 0.8 · positioning) from the pop.
    if (turned) this.unsettled.set(target.id, Math.max(this.unsettled.get(target.id) ?? 0, this.clock + displacementResetMs(target.traits?.positioning ?? 0.6, this.tuning)));
    // flashCombat (PV9): with the pop geometry, the experienced blind is continuized by view angle and
    // distance (a holder looking off-angle / far is barely blinded) instead of the binary turned/not.
    const blindMs = this.flashCombat && geo
      ? experiencedBlindGeo(nominalMs, geo.viewAngleDeg, geo.distanceM, geo.radiusM, geo.fovDeg, turned, this.tuning)
      : experiencedBlindMs(nominalMs, turned, this.tuning);
    return { turned, blindMs };
  }

  /** FR: what is left of a turned-away holder's re-settle window (ms; 0 when settled or the part is off). */
  unsettledPenalty(p: SimPlayer): number {
    if (!this.part("flash")) return 0;
    return Math.max(0, (this.unsettled.get(p.id) ?? 0) - this.clock);
  }

  /**
   * Run-speed multiplier of a body this tick (v2): a dash / sprint boost, × concuss slow. The mover
   * multiplies its run speed by it (with the drawn-weapon scale).
   */
  speedScale(p: SimPlayer): number {
    let k = 1;
    const b = this.boosts.get(p.id);
    if (b && b.until > this.clock) k *= b.scale;
    if (this.engine && this.part("concuss") && this.engine.concussRemainingMs(p.id, this.clock) > 0) k *= this.tuning.concussSpeedScale;
    return k;
  }

  /** CZ: the extra reaction a concussed player pays in a duel (0 when not concussed or the part is off). */
  /** SW: the smoke-edge watch cone of a holder (rad), or null when the part is off (legacy: the whole field of view). */
  smokeWatchCone(p: SimPlayer): number | null {
    return this.part("smokeEdge") ? smokeWatchConeRad(p.skills.crosshairPlacement ?? 0.6, this.tuning) : null;
  }

  concussPenalty(p: SimPlayer, remainingMs: number): number {
    return this.part("concuss") ? concussPenaltyMs(remainingMs, p.traits?.clutch ?? 0.6, this.tuning) : 0;
  }

  record(abilityId: string): AbilityMechanicRecord | undefined {
    return this.data.mechanics[abilityId] ?? this.data.mechanics[abilityId.replace(/^kayo:/, "kay-o:")];
  }

  /** The spec as the mechanics run it: catalog gaps filled from the mechanics record; devices live as long as they work. */
  runtimeSpec(spec: AbilitySpec): AbilitySpec {
    const rec = this.record(spec.abilityId);
    if (!rec) return spec;
    const fill = rec.fill ?? {};
    let durationMs = spec.durationMs ?? fill.durationMs ?? null;
    const m = rec.mechanic;
    if (m?.kind === "pulse") durationMs = m.armMs + (m.pulses - 1) * m.pulseIntervalMs + m.revealMs;
    if (m?.kind === "scout") durationMs = m.lifeMs;
    if (m?.kind === "wallLine") durationMs = m.durationMs;
    if (m?.kind === "line") durationMs = m.delayMs + m.durationMs;
    return {
      ...spec,
      durationMs,
      radiusUnits: spec.radiusUnits ?? fill.radiusUnits ?? null,
      revealDurationMs: spec.revealDurationMs ?? fill.revealDurationMs ?? null,
    };
  }

  /** True when the ability's reveal / effect is run by a device here (no legacy one-shot snapshot). */
  ownsReveal(abilityId: string): boolean {
    const k = this.record(abilityId)?.mechanic?.kind;
    return k === "pulse" || k === "scout" || k === "hitFeedback";
  }

  // ── throwing: lineups and dispersion ──

  /**
   * Where a thrown / placed ability lands. A lineup the player knows (Rasch, mechanics.ts) is thrown
   * from its stand point onto its target with a small scatter; anything else is improvised onto the
   * simulator's intended point (`intended`) with the improvised dispersion. The landing is set down
   * on the floor (the nearest roadmap node), so a wild throw can end up in the next zone.
   */
  landing(p: SimPlayer, spec: AbilitySpec, targetZone: string, intended: Vec3, opts: { tick: number; mapId: string; planted: boolean; spike: Vec3 | null }): LandingDecision {
    const util = p.utility ?? AVERAGE_UTILITY;
    const skill = utilitySkill(util.agentMastery, util.utilityUsage, this.tuning);
    const rec = this.record(spec.abilityId);
    const pick = pickLineup(this.data.lineups, {
      abilityId: spec.abilityId, side: p.side, targetZone, from: p.position, fromZone: p.zoneId,
      ...(opts.planted && p.side === "attack" ? { purposes: ["post-plant-deny"] as const } : {}),
    });
    const usable = !!pick && (pick.inStandZone || pick.standDistanceUnits <= this.tuning.lineupStandReachUnits);
    let lineup: Lineup | null = null;
    let known = false;
    let aim = intended;
    if (usable) {
      lineup = pick!.lineup;
      known = this.hooks.uniform(`lineup:${lineup.id}`, p.id, opts.tick) < lineupKnownProbability(skill, lineup.difficulty, this.tuning);
      if (known) {
        // A post-plant lineup lands on the default plant; it is on the spike only when the spike is there.
        const onSpike = opts.planted && opts.spike && d2(opts.spike, lineup.target.position) > this.tuning.lineupSpikeMatchUnits;
        aim = onSpike ? intended : lineup.target.position;
        if (onSpike) known = false;
      }
    }
    const sigma = throwDispersionUnits(skill, d2(p.position, aim), known, rec?.mapPlaced === true, this.tuning);
    const off = gaussianOffset(this.hooks.uniform(`throw1:${spec.abilityId}`, p.id, opts.tick), this.hooks.uniform(`throw2:${spec.abilityId}`, p.id, opts.tick), sigma);
    const raw = { x: aim.x + off.dx, y: aim.y + off.dy, z: aim.z };
    const landing = sigma > 1 ? this.hooks.floorNear(raw, targetZone) : { ...aim };
    const zoneId = this.hooks.nearestZone(landing);
    return { landing, zoneId, reachOverride: usable && known, lineup, known, errorUnits: d2(landing, aim) };
  }

  /** Viper / Harbor wall: from the caster (or a known wall lineup's stand) along the throw direction. */
  wallSegment(p: SimPlayer, spec: AbilitySpec, aimAt: Vec3, lineup: Lineup | null, known: boolean): { a: Vec3; b: Vec3 } | null {
    const m = this.record(spec.abilityId)?.mechanic;
    if (m?.kind !== "wallLine") return null;
    if (lineup && known && lineup.wallEnd) return { a: { ...lineup.stand.position }, b: { ...lineup.wallEnd.position } };
    const dx = aimAt.x - p.position.x, dy = aimAt.y - p.position.y;
    const len = Math.hypot(dx, dy) || 1;
    const a = { ...p.position };
    return { a, b: { x: a.x + (dx / len) * m.lengthUnits, y: a.y + (dy / len) * m.lengthUnits, z: a.z } };
  }

  // ── casting ──

  /**
   * A cast went out: start its device (pulse / scout / line), or resolve its hit feedback, and record
   * the cast for the visuals. `flashed` = who the cast's flash already caught (hit feedback).
   */
  onCast(state: SimState, p: SimPlayer, spec: AbilitySpec, instanceId: string, landing: Vec3, landingZone: string, extra: {
    readonly lineup?: LandingDecision | null;
    readonly targets: readonly AbilityVisualTarget[];
    readonly wall?: { a: Vec3; b: Vec3 } | null;
    readonly targetZone?: string;
  }, intel: IntelMap): void {
    const now = state.elapsedMs;
    const m = this.record(spec.abilityId)?.mechanic;
    const base = this.baseEvent(p, spec, instanceId, now);
    this.events.push({
      ...base, kind: "cast", from: { ...p.position }, landing: { ...landing }, zoneId: landingZone,
      ...(spec.radiusUnits != null ? { radiusUnits: spec.radiusUnits } : {}),
      ...(spec.durationMs != null ? { durationMs: spec.durationMs } : {}),
      ...(extra.targets.length ? { targets: extra.targets } : {}),
      ...(extra.wall ? { wall: { a: extra.wall.a, b: extra.wall.b, heightUnits: 400, thicknessUnits: 2 * (spec.radiusUnits ?? 150) } } : {}),
      ...(extra.lineup?.lineup ? { lineup: { id: extra.lineup.lineup.id, known: extra.lineup.known, errorUnits: Math.round(extra.lineup.errorUnits), standZone: extra.lineup.lineup.stand.zone } } : extra.lineup ? { lineup: { id: null, known: false, errorUnits: Math.round(extra.lineup.errorUnits), standZone: null } } : {}),
    });
    if (!m) return;
    const dev: Device = {
      instanceId, abilityId: spec.abilityId, owner: p, mech: m, castAtMs: now, position: { ...landing }, zoneId: landingZone, alive: true,
      endsAtMs: now + (spec.durationMs ?? 0), nextPulse: 0, pathIdx: 0, lastReport: new Map(), tagged: null, contactDone: false,
    };
    if (m.kind === "pulse") {
      this.devices.push({ ...dev, pulseAt: pulseTimes(m).map((t) => now + t) });
    } else if (m.kind === "scout") {
      const path = this.hooks.route(p.position, p.zoneId, extra.targetZone ?? landingZone);
      const start = { ...p.position };
      this.devices.push({ ...dev, position: start, zoneId: p.zoneId, path: path.length ? path : [start, { ...landing }], endsAtMs: now + m.lifeMs });
      if (m.controlled) this.busyUntil.set(p.id, now + m.lifeMs);
    } else if (m.kind === "line") {
      // the strip starts a body in front of the caster and runs through the aim point to its full length
      const dx = landing.x - p.position.x, dy = landing.y - p.position.y;
      const len = Math.hypot(dx, dy) || 1;
      const a = { x: p.position.x + (dx / len) * 400, y: p.position.y + (dy / len) * 400, z: p.position.z };
      const reach = Math.min(m.lengthUnits, Math.max(len + m.widthUnits / 2, 800));
      const b = { x: p.position.x + (dx / len) * reach, y: p.position.y + (dy / len) * reach, z: landing.z };
      this.devices.push({ ...dev, line: { a, b }, endsAtMs: now + m.delayMs });
    } else if (m.kind === "hitFeedback") {
      // Guiding Light: the caster hears whether it flashed anyone — how many, and roughly where (the pop).
      const hit = extra.targets.filter((t) => t.effect === "flashed");
      for (const t of hit) this.reveal(state, p, spec.abilityId, t.playerId, landing, landingZone, "feedback", 0, intel);
      if (hit.length) this.events.push({ ...base, kind: "feedback", landing: { ...landing }, zoneId: landingZone, count: hit.length });
    }
  }

  /**
   * A one-shot recon with no device of its own (Killjoy turret, Cypher camera, …): the enemies it saw
   * on placement are the owner's camera glimpse, called to the team like any other.
   */
  snapshotReveal(state: SimState, p: SimPlayer, abilityId: string, seen: ReadonlyArray<{ enemyId: string; position: Vec3 }>, visibleMs: number): void {
    for (const e of seen) this.reveal(state, p, abilityId, e.enemyId, e.position, this.hooks.nearestZone(e.position), "deviceSight", visibleMs, new Map());
  }

  // ── per tick ──

  /** Advance every device (pulses, scouting, being shot off, delayed lines) and deliver calls that are due. */
  tick(state: SimState, abilityEngine: AbilityEngine, intel: IntelMap, dtMs: number): void {
    const now = state.elapsedMs;
    for (const dev of this.devices) {
      if (!dev.alive) continue;
      if (!dev.owner.alive && dev.mech.kind === "scout" && dev.mech.controlled) { this.end(dev, now, abilityEngine, "pilotDown"); continue; }
      if (this.shotOff(state, dev, now, dtMs, abilityEngine)) continue;
      switch (dev.mech.kind) {
        case "pulse": this.pulse(state, dev, dev.mech, abilityEngine, intel); break;
        case "scout": this.scout(state, dev, dev.mech, abilityEngine, intel, dtMs); break;
        case "line": this.lineFire(state, dev, dev.mech, abilityEngine); break;
        default: break;
      }
      if (dev.alive && now >= dev.endsAtMs) this.end(dev, now, abilityEngine, null);
    }
    this.devices = this.devices.filter((d) => d.alive);
    this.deliver(now, intel);
  }

  private pulse(state: SimState, dev: Device, m: PulseMechanic, abilityEngine: AbilityEngine, intel: IntelMap): void {
    const now = state.elapsedMs;
    while (dev.pulseAt && dev.nextPulse < dev.pulseAt.length && now >= dev.pulseAt[dev.nextPulse]!) {
      const idx = dev.nextPulse++;
      const at = { position: dev.position, zoneId: dev.zoneId };
      const hit = state.players.filter((e) => e.alive && e.side !== dev.owner.side && d3(e.position, dev.position) <= m.radiusUnits && (!m.needsSight || this.hooks.lineOf(at, e)));
      const channel: RevealChannel = m.suppressMs ? "feedback" : "outline";
      const targets: AbilityVisualTarget[] = [];
      for (const e of hit) {
        if (m.suppressMs) {
          abilityEngine.applySuppress(e.id, now, m.suppressMs, { instanceId: dev.instanceId, abilityId: dev.abilityId, effectType: "suppress" });
          targets.push({ playerId: e.id, position: { ...e.position }, effect: "suppressed", durationMs: m.suppressMs });
        } else targets.push({ playerId: e.id, position: { ...e.position }, effect: "revealed", durationMs: m.revealMs });
        // a knife tells WHO it got, not where they stand: the team places them at the knife
        this.reveal(state, dev.owner, dev.abilityId, e.id, channel === "feedback" ? dev.position : e.position, channel === "feedback" ? dev.zoneId : e.zoneId, channel, m.revealMs, intel);
      }
      this.events.push({ ...this.baseEvent(dev.owner, null, dev.instanceId, now, dev.abilityId), kind: "pulse", landing: { ...dev.position }, zoneId: dev.zoneId, radiusUnits: m.radiusUnits, durationMs: m.revealMs, pulseIndex: idx, ...(targets.length ? { targets } : {}) });
      if (hit.length === 0 && !m.suppressMs) this.clearCall(state, dev.owner, dev.zoneId, now, intel);
    }
    if (dev.pulseAt && dev.nextPulse >= dev.pulseAt.length && now >= dev.endsAtMs) this.end(dev, now, abilityEngine, null);
  }

  private scout(state: SimState, dev: Device, m: ScoutMechanic, abilityEngine: AbilityEngine, intel: IntelMap, dtMs: number): void {
    const now = state.elapsedMs;
    // fly along the route
    let step = (m.speedUnitsPerSec * dtMs) / 1000;
    const path = dev.path ?? [];
    while (step > 0 && dev.pathIdx < path.length) {
      const wp = path[dev.pathIdx]!;
      const d = d3(dev.position, wp);
      if (d <= step) { dev.position = { ...wp }; dev.pathIdx++; step -= d; } else {
        const f = step / d;
        dev.position = { x: dev.position.x + (wp.x - dev.position.x) * f, y: dev.position.y + (wp.y - dev.position.y) * f, z: dev.position.z + (wp.z - dev.position.z) * f };
        step = 0;
      }
    }
    dev.zoneId = this.hooks.nearestZone(dev.position);
    const at = { position: dev.position, zoneId: dev.zoneId };
    const seen = state.players.filter((e) => e.alive && e.side !== dev.owner.side && d3(e.position, dev.position) <= m.sightUnits && this.hooks.lineOf(at, e));
    for (const e of seen) {
      const last = dev.lastReport.get(e.id);
      if (last !== undefined && now - last < SCOUT_REPORT_EVERY_MS) continue;
      dev.lastReport.set(e.id, now);
      this.reveal(state, dev.owner, dev.abilityId, e.id, e.position, e.zoneId, "deviceSight", SCOUT_REPORT_EVERY_MS, intel);
      if (m.tagRevealMs && !dev.tagged) {
        // Owl Drone marker dart: the first enemy seen is tagged; the tag pings twice for the whole team
        dev.tagged = { enemyId: e.id, pings: [now + 1600, now + 2800], next: 0 };
        this.events.push({ ...this.baseEvent(dev.owner, null, dev.instanceId, now, dev.abilityId), kind: "tag", landing: { ...dev.position }, targets: [{ playerId: e.id, position: { ...e.position }, effect: "revealed", durationMs: 2800 + m.tagRevealMs }] });
      }
    }
    if (dev.tagged) {
      const t = dev.tagged;
      while (t.next < t.pings.length && now >= t.pings[t.next]!) {
        t.next++;
        const e = state.players.find((q) => q.id === t.enemyId);
        if (e?.alive) {
          this.reveal(state, dev.owner, dev.abilityId, e.id, e.position, e.zoneId, "outline", m.tagRevealMs ?? 600, intel);
          this.events.push({ ...this.baseEvent(dev.owner, null, dev.instanceId, now, dev.abilityId), kind: "pulse", landing: { ...e.position }, zoneId: e.zoneId, durationMs: m.tagRevealMs ?? 600, targets: [{ playerId: e.id, position: { ...e.position }, effect: "revealed", durationMs: m.tagRevealMs ?? 600 }] });
        }
      }
    }
    // contact: the dog / prowler / wingman goes off on the first enemy it reaches
    if (m.contact && !dev.contactDone) {
      const reach = seen.filter((e) => d3(e.position, dev.position) <= m.contact!.radiusUnits);
      if (reach.length) {
        dev.contactDone = true;
        const kind = m.contact.effect === "flash" ? "flash" : "concuss";
        const targets: AbilityVisualTarget[] = [];
        for (const e of reach) {
          if (kind === "concuss") this.stun(abilityEngine, e.id, now, m.contact.durationMs, { instanceId: dev.instanceId, abilityId: dev.abilityId });
          else abilityEngine.applyBlind(e.id, now, m.contact.durationMs, { instanceId: dev.instanceId, abilityId: dev.abilityId, effectType: kind });
          targets.push({ playerId: e.id, position: { ...e.position }, effect: m.contact.effect === "flash" ? "nearsighted" : "concussed", durationMs: m.contact.durationMs });
        }
        this.events.push({ ...this.baseEvent(dev.owner, null, dev.instanceId, now, dev.abilityId), kind: "contact", landing: { ...dev.position }, zoneId: dev.zoneId, radiusUnits: m.contact.radiusUnits, durationMs: m.contact.durationMs, targets });
        this.end(dev, now, abilityEngine, null);
      }
    }
  }

  private lineFire(state: SimState, dev: Device, m: Extract<AbilityMechanic, { kind: "line" }>, abilityEngine: AbilityEngine): void {
    const now = state.elapsedMs;
    if (now < dev.endsAtMs || !dev.line) return;
    const { a, b } = dev.line;
    const len = d2(a, b) || 1;
    const targets: AbilityVisualTarget[] = [];
    for (const e of state.players) {
      if (!e.alive || e.side === dev.owner.side) continue;
      // inside the strip: within half its width of the segment, and not behind its start
      const along = ((e.position.x - a.x) * (b.x - a.x) + (e.position.y - a.y) * (b.y - a.y)) / len;
      if (along < 0 || along > len || distanceToSegment2d(e.position, a, b) > m.widthUnits / 2) continue;
      this.stun(abilityEngine, e.id, now, m.durationMs, { instanceId: dev.instanceId, abilityId: dev.abilityId });
      targets.push({ playerId: e.id, position: { ...e.position }, effect: "concussed", durationMs: m.durationMs });
    }
    this.events.push({ ...this.baseEvent(dev.owner, null, dev.instanceId, now, dev.abilityId), kind: "lineFire", line: { a, b, widthUnits: m.widthUnits }, durationMs: m.durationMs, ...(targets.length ? { targets } : {}) });
    dev.alive = false;
  }

  /** An enemy with a sightline to a destroyable device may shoot it off (constant-hazard model). */
  private shotOff(state: SimState, dev: Device, now: number, dtMs: number, abilityEngine: AbilityEngine): boolean {
    const m = dev.mech;
    if ((m.kind !== "pulse" && m.kind !== "scout") || !m.destroyable) return false;
    if (m.kind === "pulse" && now < dev.castAtMs + m.armMs / 2) return false; // still in flight
    const at = { position: dev.position, zoneId: dev.zoneId };
    // a tougher device takes longer to shoot down (√ of hit points over a 20-HP bolt, capped)
    const toughness = Math.min(1.5, Math.sqrt(20 / Math.max(1, m.hp ?? 20)));
    for (const e of state.players) {
      if (!e.alive || e.side === dev.owner.side) continue;
      if (abilityEngine.blindRemainingMs(e.id, now) > 0) continue;
      if (d3(e.position, dev.position) > this.tuning.destroyRangeUnits || !this.hooks.lineOf(at, e)) continue;
      const p = deviceDestroyChance(e.traits?.gameSense ?? 0.6, dtMs, this.tuning) * toughness;
      if (this.hooks.uniform(`shoot:${dev.instanceId}`, e.id, state.tick) < p) {
        this.events.push({ ...this.baseEvent(dev.owner, null, dev.instanceId, now, dev.abilityId), kind: "destroyed", landing: { ...dev.position }, zoneId: dev.zoneId, destroyedBy: e.id });
        dev.alive = false;
        abilityEngine.destroy(dev.instanceId, now);
        if (m.kind === "scout" && m.controlled) this.busyUntil.set(dev.owner.id, now);
        return true;
      }
    }
    return false;
  }

  private end(dev: Device, now: number, abilityEngine: AbilityEngine, reason: string | null): void {
    if (!dev.alive) return;
    dev.alive = false;
    if (dev.mech.kind === "scout" && dev.mech.controlled) this.busyUntil.set(dev.owner.id, Math.min(this.busyUntil.get(dev.owner.id) ?? now, now));
    if (reason) abilityEngine.destroy(dev.instanceId, now);
    this.events.push({ ...this.baseEvent(dev.owner, null, dev.instanceId, now, dev.abilityId), kind: "expire", landing: { ...dev.position }, zoneId: dev.zoneId, ...(dev.path ? { path: dev.path.slice(0, Math.max(1, dev.pathIdx + 1)) } : {}) });
  }

  // ── knowledge: revealer first, then the team by voice ──

  /**
   * One reveal: the revealer knows at once; the team when the call is delivered (communication) —
   * or, for an outline the whole team can see, when a teammate notices it, whichever is first. A
   * call can name the wrong zone (callErrorChance); a noticed outline cannot.
   */
  private reveal(state: SimState, revealer: SimPlayer, abilityId: string, enemyId: string, position: Vec3, zoneId: string, channel: RevealChannel, visibleMs: number, _intel: IntelMap): void {
    const now = state.elapsedMs;
    const util = revealer.utility ?? AVERAGE_UTILITY;
    const conf = REVEAL_CONFIDENCE[channel];
    let mine = this.personal.get(revealer.id);
    if (!mine) this.personal.set(revealer.id, (mine = new Map()));
    mine.set(enemyId, { atMs: now, zoneId, confidence: conf });
    const prof = { communication: util.communication, awareness: util.awareness, composure: 0.6, callQuality: 0.6 };
    const callAt = now + callReactionMs(prof, 0) + speechMs(prof, "sighting");
    let teamAt = callAt;
    let teamZone = zoneId;
    if (channel === "outline") {
      const mates = state.players.filter((q) => q.alive && q.side === revealer.side && q.id !== revealer.id);
      const best = mates.reduce((b, q) => Math.max(b, q.utility?.awareness ?? AVERAGE_UTILITY.awareness), 0);
      if (mates.length) teamAt = Math.min(callAt, now + outlineNoticeMs(best, this.tuning));
    }
    if (teamAt === callAt) {
      const wrong = callErrorChance(prof, 0).wrong;
      if (this.hooks.uniform(`callwrong:${enemyId}:${now}`, revealer.id, state.tick) < wrong) {
        const nb = this.hooks.neighbours(zoneId);
        if (nb.length) teamZone = nb[Math.floor(this.hooks.uniform(`callzone:${enemyId}:${now}`, revealer.id, state.tick) * nb.length)]!;
      }
    }
    this.reveals.push({ enemyId, position: { ...position }, zoneId, atMs: now, revealerId: revealer.id, side: revealer.side, abilityId, channel, visibleMs, teamAtMs: teamAt, teamZoneId: teamZone });
    this.pending.push({ side: revealer.side, enemyId, zoneId: teamZone, atMs: now, deliverAt: teamAt, confidence: conf });
  }

  /** An empty scan: "clear" over the scanned zone — the team drops older calls there (false if someone hid out of sight). */
  private clearCall(_state: SimState, revealer: SimPlayer, zoneId: string, now: number, _intel: IntelMap): void {
    const util = revealer.utility ?? AVERAGE_UTILITY;
    const prof = { communication: util.communication, awareness: util.awareness, composure: 0.6, callQuality: 0.6 };
    const deliverAt = now + callReactionMs(prof, 0) + speechMs(prof, "clear");
    const mine = this.personal.get(revealer.id);
    if (mine) for (const [id, k] of mine) if (k.zoneId === zoneId && k.atMs < now) mine.delete(id);
    this.pending.push({ side: revealer.side, enemyId: null, zoneId, atMs: now, deliverAt, confidence: 0, clearZones: [zoneId] });
    this.events.push({ ...this.baseEvent(revealer, null, `clear:${revealer.id}:${now}`, now, "clear"), kind: "clearCall", zoneId });
  }

  private deliver(now: number, intel: IntelMap): void {
    if (!this.pending.length) return;
    const keep: typeof this.pending = [];
    for (const c of this.pending) {
      if (c.deliverAt > now) { keep.push(c); continue; }
      let m = intel.get(c.side);
      if (!m) intel.set(c.side, (m = new Map()));
      if (c.clearZones) {
        for (const [id, k] of m) if (c.clearZones.includes(k.zoneId) && k.atMs < c.atMs) m.delete(id);
        continue;
      }
      const prev = m.get(c.enemyId!);
      if (!prev || prev.atMs <= c.atMs) m.set(c.enemyId!, { atMs: c.atMs, zoneId: c.zoneId, confidence: c.confidence });
    }
    this.pending = keep;
  }

  /** The revealer's own knowledge of an enemy (fresher than the team's while the call is in flight). */
  personalIntel(playerId: string, enemyId: string): { atMs: number; zoneId: string; confidence: number } | undefined {
    return this.personal.get(playerId)?.get(enemyId);
  }

  /** Reveals the side's TEAM has by now (delivered calls / noticed outlines), latest per enemy, within memory. */
  teamReveals(side: Side, now: number): Array<{ enemyId: string; position: Vec3; zoneId: string; atMs: number; confidence: number }> {
    const out = new Map<string, { enemyId: string; position: Vec3; zoneId: string; atMs: number; confidence: number }>();
    for (const r of this.reveals) {
      if (r.side !== side || r.teamAtMs > now || now - r.atMs > REVEAL_MEMORY_MS) continue;
      const prev = out.get(r.enemyId);
      if (prev && prev.atMs > r.atMs) continue;
      // a wrong call puts the enemy in the called zone (the team has no better place for it)
      const position = r.teamZoneId === r.zoneId ? r.position : null;
      out.set(r.enemyId, { enemyId: r.enemyId, position: position ?? r.position, zoneId: r.teamZoneId, atMs: r.atMs, confidence: REVEAL_CONFIDENCE[r.channel] });
    }
    return [...out.values()];
  }

  /** What a player is seeing through their own utility right now (outline / camera / hit notice). */
  ownReveals(playerId: string, now: number): Array<{ enemyId: string; position: Vec3; zoneId: string; atMs: number; abilityId: string; channel: RevealChannel }> {
    const out = new Map<string, { enemyId: string; position: Vec3; zoneId: string; atMs: number; abilityId: string; channel: RevealChannel }>();
    for (const r of this.reveals) {
      if (r.revealerId !== playerId || now - r.atMs > Math.max(r.visibleMs, 100)) continue;
      out.set(r.enemyId, { enemyId: r.enemyId, position: r.position, zoneId: r.zoneId, atMs: r.atMs, abilityId: r.abilityId, channel: r.channel });
    }
    return [...out.values()];
  }

  /** Summary counts for reports. */
  summary(): { reveals: number; outline: number; deviceSight: number; feedback: number; destroyed: number; lineupsKnown: number; lineupsImprovised: number; clears: number } {
    let destroyed = 0, known = 0, improv = 0, clears = 0;
    for (const e of this.events) {
      if (e.kind === "destroyed") destroyed++;
      if (e.kind === "clearCall") clears++;
      if (e.kind === "cast" && e.lineup) { if (e.lineup.known) known++; else improv++; }
    }
    return {
      reveals: this.reveals.length,
      outline: this.reveals.filter((r) => r.channel === "outline").length,
      deviceSight: this.reveals.filter((r) => r.channel === "deviceSight").length,
      feedback: this.reveals.filter((r) => r.channel === "feedback").length,
      destroyed, lineupsKnown: known, lineupsImprovised: improv, clears,
    };
  }

  private baseEvent(p: SimPlayer, spec: AbilitySpec | null, instanceId: string, now: number, abilityId?: string): Omit<AbilityVisualEvent, "kind"> {
    return {
      tMs: now, instanceId, abilityId: spec?.abilityId ?? abilityId ?? "", agentId: p.agentId ?? null, casterId: p.id, side: p.side,
      effectType: spec?.effectType ?? this.record(abilityId ?? "")?.mechanic?.kind ?? "device",
    };
  }
}
