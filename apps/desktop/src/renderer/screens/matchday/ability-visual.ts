// What one ability use looks like in the world, shared by the 3D team cams and the 2D tactical map:
// its shape (smoke / wall / area / flash / recon pulse / device), where it sits, how big it is, and
// its life curve (fly-in, bloom, hold, dissipate). Sizes and lifetimes come from game-data
// (ability-data.ts AbilityInfo) first; the tables here only fill what game-data does not carry.
//
// Sources for the tables (every number is visual only — the engine decides what blocks sight):
//  - SMOKE: open-aim's per-agent smoke timing (github.com/unkwsr/open-aim, MIT code; `JQ` table, also
//    docs/research/OPEN_AIM_DEEP.md §6): delay before it forms, expand, full-size life, contract,
//    radius and centre lift. Re-implemented as data here; game-data radius/duration win when present.
//  - WALL: game-data has no wall length/height, so these are manual-approx from in-game footage
//    (marked per row). Forward walls (Viper/Harbor/Phoenix/Neon/Astra) run from the caster toward the
//    landing; cross walls (Sage/Vyse/Iso) stand across the throw at the landing.
//  - FLASH: open-aim fuse / pop height (Phoenix 0.6 s, others 0.7 s; pop 1.2–2.2 m) and its per-agent
//    wash tints (colorB / colorC), reduced to a pair of sRGB hexes.
//
// Pure module (no three.js / DOM): unit-tested in test/matchday/ability-visual.test.ts.
import type { AbilityInfo, AbilityStyle } from './ability-data.ts';
import type { AbilityKind } from './models.ts';

export interface V3 { readonly x: number; readonly y: number; readonly z: number }

export type AbilityShape = 'smoke' | 'wall' | 'area' | 'flash' | 'recon' | 'device';

/** Surface treatment the renderers pick a shader / 2D pattern by. */
export type FxLook =
  | 'smoke' | 'gas' | 'water' | 'fire' | 'ice' | 'electric' | 'cosmic' | 'metal'
  | 'acid' | 'nano' | 'shock' | 'plain';

export interface WallGeom {
  /** Endpoints on the floor, game units (uu). */
  readonly a: V3; readonly b: V3;
  readonly heightM: number;
  readonly thickM: number;
  /** Neon Fast Lane: a second, parallel wall this far to the side (m). */
  readonly pairGapM?: number;
  /** How the wall comes up: 'run' extends from `a` to `b`, 'rise' lifts out of the floor. */
  readonly grow: 'run' | 'rise';
  /** Iso Contingency: the wall travels along the throw at this speed (m/s). */
  readonly travelMps?: number;
}

export interface AbilityVisual {
  readonly shape: AbilityShape;
  readonly kind: AbilityKind;
  readonly look: FxLook;
  readonly agent: string;
  readonly slot: string;
  /** Where the effect sits (uu): the landing / pop point. */
  readonly at: V3;
  /** Throw origin (uu), when known and away from `at`. */
  readonly from: V3 | null;
  /** Unit direction of the throw on the floor (game x/y). */
  readonly dir: { readonly x: number; readonly y: number };
  readonly radiusM: number;
  /** Smoke: centre height over the floor (m). Flash: pop height (m). */
  readonly liftM: number;
  readonly wall: WallGeom | null;
  /** Life curve, ms relative to the cast event: visible from `startMs` (may be < 0 — a projectile in
   *  flight before the cast lands), full size at `fullMs`, starts to go at `fadeMs`, gone at `endMs`. */
  readonly startMs: number;
  readonly fullMs: number;
  readonly fadeMs: number;
  readonly endMs: number;
  /** Recon pulses: how many and how far apart (ms). */
  readonly pulses: number;
  readonly pulseGapMs: number;
  /** Persistent devices (trapwire, camera, turret) stay to the round end; this marks them. */
  readonly persistent: boolean;
  /** Trapwire: the wire's length across the doorway (m). */
  readonly wireM: number;
  /** Colours: base fill, bright rim (from the per-agent style). */
  readonly color: number;
  readonly edge: number;
}

// ── tables ─────────────────────────────────────────────────────────────────────────────────────

interface SmokeSpec { delay: number; expand: number; life: number; contract: number; radius: number; lift: number }
/** open-aim JQ (seconds / metres). `life` is full-size time; game-data durationMs replaces it. */
const SMOKE_SPECS: Readonly<Record<string, SmokeSpec>> = {
  brimstone: { delay: 1, expand: 0.75, life: 19.25, contract: 0.5, radius: 4.1, lift: 0 },
  omen: { delay: 0.3, expand: 0.5, life: 14.7, contract: 1, radius: 4.1, lift: 0.65 },
  astra: { delay: 0, expand: 0.75, life: 15, contract: 0.5, radius: 4.75, lift: 0 },
  clove: { delay: 1, expand: 0.75, life: 13.5, contract: 0.5, radius: 4.1, lift: 0.65 },
  miks: { delay: 1, expand: 0.75, life: 16.25, contract: 1, radius: 4.1, lift: 0 },
  jett: { delay: 0, expand: 0.6, life: 2.5, contract: 0.75, radius: 3.35, lift: 0.65 },
};
const SMOKE_DEFAULT: SmokeSpec = { delay: 0.3, expand: 0.75, life: 15, contract: 0.75, radius: 4.1, lift: 0.3 };
/** Smokes that arrive from above / are placed (no visible throw arc): Brimstone sky smoke, Omen, Astra stars, Clove, Miks. */
const SKY_SMOKES = new Set(['brimstone', 'omen', 'astra', 'clove', 'miks']);

interface WallSpec { lengthM: number; heightM: number; thickM: number; mode: 'forward' | 'across'; grow: 'run' | 'rise'; growMs: number; look: FxLook; pairGapM?: number; travelMps?: number }
/** Wall sizes by ability id (manual-approx — game-data carries none). */
const WALL_SPECS: Readonly<Record<string, WallSpec>> = {
  'viper:Ability2': { lengthM: 42, heightM: 6, thickM: 0.6, mode: 'forward', grow: 'run', growMs: 900, look: 'gas' },        // Toxic Screen
  'harbor:Ability1': { lengthM: 38, heightM: 5, thickM: 0.8, mode: 'forward', grow: 'run', growMs: 3000, look: 'water' },    // High Tide (travels)
  'phoenix:Grenade': { lengthM: 18, heightM: 4, thickM: 0.5, mode: 'forward', grow: 'run', growMs: 700, look: 'fire' },       // Blaze
  'neon:Grenade': { lengthM: 30, heightM: 4.2, thickM: 0.35, mode: 'forward', grow: 'run', growMs: 800, look: 'electric', pairGapM: 4.6 }, // Fast Lane
  'astra:Ultimate': { lengthM: 120, heightM: 28, thickM: 0.6, mode: 'forward', grow: 'run', growMs: 1200, look: 'cosmic' },  // Cosmic Divide
  'sage:Grenade': { lengthM: 10.5, heightM: 3.6, thickM: 0.9, mode: 'across', grow: 'rise', growMs: 1350, look: 'ice' },     // Barrier Orb
  'vyse:Ability1': { lengthM: 10, heightM: 4.5, thickM: 0.25, mode: 'across', grow: 'rise', growMs: 600, look: 'metal' },    // Shear
  'iso:Grenade': { lengthM: 9, heightM: 4, thickM: 0.4, mode: 'across', grow: 'rise', growMs: 400, look: 'electric', travelMps: 4.5 }, // Contingency
  'deadlock:Ability2': { lengthM: 8, heightM: 4, thickM: 0.4, mode: 'across', grow: 'rise', growMs: 900, look: 'metal' },    // Barrier Mesh
};
const WALL_DEFAULT: WallSpec = { lengthM: 9, heightM: 4, thickM: 0.4, mode: 'across', grow: 'rise', growMs: 500, look: 'plain' };

/** Area (molly / field) look per agent. */
const AREA_LOOK: Readonly<Record<string, FxLook>> = {
  brimstone: 'fire', phoenix: 'fire', viper: 'acid', killjoy: 'nano', 'kay-o': 'shock', raze: 'fire', breach: 'shock',
  gekko: 'acid', sova: 'shock', tejo: 'fire',
};
/** Smoke look per agent (Viper's cloud is gas; Astra's nebula cosmic; Harbor's cove water). */
const SMOKE_LOOK: Readonly<Record<string, FxLook>> = { viper: 'gas', astra: 'cosmic', harbor: 'water', cypher: 'electric' };

/** Recon devices that pulse out a reveal (radius from game-data): Sova Recon Bolt, Fade Haunt, KAY/O ZERO/point. */
const RECON_PULSE: Readonly<Record<string, { pulses: number; gapMs: number; lifeMs: number }>> = {
  'sova:Ability2': { pulses: 2, gapMs: 1500, lifeMs: 3600 },
  'fade:Ability2': { pulses: 1, gapMs: 0, lifeMs: 2400 },
  'kay-o:Ability2': { pulses: 1, gapMs: 0, lifeMs: 8000 },
  'cypher:Ultimate': { pulses: 2, gapMs: 1500, lifeMs: 3600 },
};
/** Placed devices that stay for the round (until destroyed — the engine does not model that). */
const PERSISTENT = new Set(['cypher:Grenade', 'cypher:Ability2', 'killjoy:Ability1', 'killjoy:Ability2', 'chamber:Grenade', 'deadlock:Ability1']);
/** Trap wires stretched across a doorway (m). */
const WIRES: Readonly<Record<string, number>> = { 'cypher:Grenade': 7, 'chamber:Grenade': 0 };

/** Flash fuse (cast → pop, ms) and pop height (m). The engine blinds at the cast tick, so the pop is
 *  drawn AT the cast and the throw is drawn before it (fly-in = fuse). */
const FLASH_FUSE_MS: Readonly<Record<string, number>> = { phoenix: 600, 'kay-o': 1300, breach: 500, skye: 900, yoru: 600, reyna: 400, omen: 500, vyse: 500, gekko: 700, fade: 700, harbor: 600, hush: 700 };
const FLASH_LIFT_M: Readonly<Record<string, number>> = { 'kay-o': 2.2, breach: 1.2, reyna: 1.6, vyse: 0.6, gekko: 1.0 };

/** Wash tints per casting agent (open-aim colorB / colorC, tone-mapped to sRGB). */
export const FLASH_TINT: Readonly<Record<string, { rim: number; core: number }>> = {
  phoenix: { rim: 0xff8a4a, core: 0xfff1e0 },
  'kay-o': { rim: 0x8affe8, core: 0xfffbe6 },
  breach: { rim: 0xffa04a, core: 0xfff3dc },
  skye: { rim: 0x9effa8, core: 0xf4ffe8 },
  yoru: { rim: 0x6aa8ff, core: 0xeef4ff },
  vyse: { rim: 0xff8ad8, core: 0xfff4e4 },
  reyna: { rim: 0xc06bff, core: 0xf6ecff },
  omen: { rim: 0x8a5cc4, core: 0xece4ff },
};
const FLASH_TINT_DEFAULT = { rim: 0xffd8a8, core: 0xfffaf2 };
export function flashTint(agent: string): { rim: number; core: number } { return FLASH_TINT[agent] ?? FLASH_TINT_DEFAULT; }

// ── helpers ────────────────────────────────────────────────────────────────────────────────────

const UU = 100; // game units per metre

/** Throw speed for the drawn projectile (m/s) and the longest fly-in we draw (ms). */
const THROW_MPS = 22, MAX_FLIGHT_MS = 900;

function dirOf(from: V3 | null, at: V3, fallbackRad: number): { x: number; y: number } {
  if (from) { const dx = at.x - from.x, dy = at.y - from.y, d = Math.hypot(dx, dy); if (d > 50) return { x: dx / d, y: dy / d }; }
  return { x: Math.cos(fallbackRad), y: Math.sin(fallbackRad) };
}

/** Wall endpoints (uu) for a spec: forward walls start at the caster and run along the throw through the
 *  landing (centred on the landing if it lies beyond reach); cross walls stand across it at the landing. */
export function wallEndpoints(spec: Pick<WallSpec, 'lengthM' | 'mode'>, from: V3 | null, at: V3, dir: { x: number; y: number }): { a: V3; b: V3 } {
  const L = spec.lengthM * UU;
  if (spec.mode === 'forward') {
    const o = from ?? at;
    const reach = from ? Math.hypot(at.x - from.x, at.y - from.y) : 0;
    const start = reach <= L ? o : { x: at.x - dir.x * L * 0.5, y: at.y - dir.y * L * 0.5, z: at.z };
    return { a: { x: start.x, y: start.y, z: at.z }, b: { x: start.x + dir.x * L, y: start.y + dir.y * L, z: at.z } };
  }
  const nx = -dir.y, ny = dir.x;
  return { a: { x: at.x - nx * L / 2, y: at.y - ny * L / 2, z: at.z }, b: { x: at.x + nx * L / 2, y: at.y + ny * L / 2, z: at.z } };
}

export interface VisualInput {
  readonly abilityId: string;
  readonly at: V3;
  readonly from?: V3 | null;
  /** Caster heading at the cast (game x/y radians), used when there is no from→at direction. */
  readonly facingRad?: number;
  /** A wall's two ends when the engine records them (else derived from the throw and the table). */
  readonly wall?: { readonly a: V3; readonly b: V3 } | null;
  /** The effect's length (ms) when the engine records it (else game-data / the tables). */
  readonly durationMs?: number | null;
}

/**
 * Resolve one ability use into its visual. `info` is the game-data row (or null), `kind` the resolved
 * kind, `style` the per-agent colours, `radiusM` / `lifeMs` the bundle's values (game-data first).
 */
export function abilityVisual(inp: VisualInput, info: AbilityInfo | null, kind: AbilityKind, style: AbilityStyle, radiusM: number, lifeMs: number, agentSlug?: string): AbilityVisual {
  const id = inp.abilityId;
  const i = id.lastIndexOf(':');
  const agent = (agentSlug || info?.agentSlug || (i > 0 ? id.slice(0, i) : '')).toLowerCase().replace(/^kayo$/, 'kay-o');
  const slot = info?.slot ?? (i >= 0 ? id.slice(i + 1) : '');
  const key = `${agent}:${slot}`;
  const at = inp.at;
  const from = inp.from && Math.hypot(inp.from.x - at.x, inp.from.y - at.y) > 150 ? inp.from : null;
  const dir = dirOf(inp.from ?? null, at, inp.facingRad ?? 0);
  const flightMs = (mps = THROW_MPS) => from ? Math.min(MAX_FLIGHT_MS, (Math.hypot(at.x - from.x, at.y - from.y) / UU / mps) * 1000) : 0;
  const base = {
    kind, agent, slot, at, from, dir, color: style.color, edge: style.edge,
    wall: null as WallGeom | null, pulses: 0, pulseGapMs: 0, persistent: false, wireM: 0,
  };
  const types = new Set((info?.effectTypes ?? []).map((t) => t.toLowerCase()));

  if (kind === 'smoke') {
    const sp = SMOKE_SPECS[agent] ?? SMOKE_DEFAULT;
    const r = info?.radiusM ?? sp.radius ?? radiusM;
    const life = inp.durationMs ?? info?.durationMs ?? sp.life * 1000;
    // a thrown smoke (Jett, Viper, Harbor's Cove …) flies in BEFORE the cast event so it forms on it —
    // the engine blocks sight from the cast tick; a sky smoke just forms after its delay
    const fly = SKY_SMOKES.has(agent) ? 0 : flightMs(18);
    const start = fly > 0 ? -fly : sp.delay * 1000 * 0.5; // half the game delay: the engine already blocks
    const form = Math.max(0, start);
    const full = form + sp.expand * 1000;
    const fade = full + life;
    return { ...base, shape: 'smoke', look: SMOKE_LOOK[agent] ?? 'smoke', radiusM: r, liftM: sp.lift, startMs: start, fullMs: full, fadeMs: fade, endMs: fade + Math.max(350, sp.contract * 1000) };
  }
  if (kind === 'wall') {
    const sp = WALL_SPECS[key] ?? WALL_DEFAULT;
    const { a, b } = inp.wall ?? wallEndpoints(sp, from, at, dir);
    const life = inp.durationMs ?? info?.durationMs ?? lifeMs;
    return {
      ...base, shape: 'wall', look: sp.look, radiusM: sp.lengthM / 2, liftM: 0,
      wall: { a, b, heightM: sp.heightM, thickM: sp.thickM, grow: sp.grow, ...(sp.pairGapM ? { pairGapM: sp.pairGapM } : {}), ...(sp.travelMps ? { travelMps: sp.travelMps } : {}) },
      startMs: 0, fullMs: sp.growMs, fadeMs: Math.max(sp.growMs, life - 700), endMs: Math.max(sp.growMs + 300, life),
    };
  }
  if (kind === 'area') {
    const fly = flightMs(16);
    const life = inp.durationMs ?? info?.durationMs ?? lifeMs;
    return { ...base, shape: 'area', look: AREA_LOOK[agent] ?? 'fire', radiusM, liftM: 0, startMs: -fly, fullMs: 250, fadeMs: Math.max(300, life - 600), endMs: Math.max(600, life) };
  }
  if (kind === 'flash') {
    const fuse = FLASH_FUSE_MS[agent] ?? 700;
    const fly = from ? Math.min(fuse, flightMs(20) || fuse) : 0;
    return { ...base, shape: 'flash', look: 'plain', radiusM: Math.max(1.2, Math.min(radiusM, 2.5)), liftM: FLASH_LIFT_M[agent] ?? 2.0, startMs: -fly, fullMs: 60, fadeMs: 160, endMs: 520 };
  }
  // orb: a recon pulse, a placed device, or a short-lived gadget
  const pulse = RECON_PULSE[key];
  if (pulse) {
    const fly = flightMs(30);
    return { ...base, shape: 'recon', look: 'electric', radiusM: info?.radiusM ?? 15, liftM: 0.4, startMs: -fly, fullMs: 0, fadeMs: pulse.lifeMs - 400, endMs: pulse.lifeMs, pulses: pulse.pulses, pulseGapMs: pulse.gapMs };
  }
  const persistent = PERSISTENT.has(key);
  const life = persistent ? 100_000 : Math.max(1600, info?.durationMs ?? lifeMs);
  return {
    ...base, shape: 'device', look: types.has('recon') ? 'electric' : 'plain', radiusM: 0.4, liftM: key === 'cypher:Ability2' ? 2.4 : 0.15,
    startMs: 0, fullMs: 250, fadeMs: life - 400, endMs: life, persistent, wireM: WIRES[key] ?? 0,
  };
}

/** Life envelope at `ageMs` (ms since the cast event): `on` while drawn, `grow` 0..1 to full size,
 *  `alpha` 0..1 (fades out), `flight` 0..1 while a projectile is in the air (else -1). */
export function envelope(v: AbilityVisual, ageMs: number): { on: boolean; grow: number; alpha: number; flight: number } {
  if (ageMs < v.startMs || ageMs >= v.endMs) return { on: false, grow: 0, alpha: 0, flight: -1 };
  // in flight: from startMs (< 0) to the cast (0) for thrown smokes / mollies / flashes / recon
  if (v.startMs < 0 && ageMs < 0) return { on: true, grow: 0, alpha: 0, flight: (ageMs - v.startMs) / -v.startMs };
  const formAt = Math.max(0, v.startMs);
  const grow = v.fullMs > formAt ? Math.min(1, Math.max(0, (ageMs - formAt) / (v.fullMs - formAt))) : 1;
  const alpha = ageMs <= v.fadeMs ? 1 : Math.max(0, 1 - (ageMs - v.fadeMs) / Math.max(1, v.endMs - v.fadeMs));
  return { on: true, grow, alpha, flight: -1 };
}

/** Smoothstep-eased grow (a smoke blooms fast and settles). */
export function easeOut(x: number): number { const t = Math.min(1, Math.max(0, x)); return 1 - (1 - t) * (1 - t) * (1 - t); }

/** Kinds a visual of this shape draws in the 2D tactical map's ordering (ground first). */
export const SHAPE_ORDER: Readonly<Record<AbilityShape, number>> = { area: 0, recon: 1, device: 2, wall: 3, smoke: 4, flash: 5 };
