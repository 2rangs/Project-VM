// A flash's blind on one player, as the screen should show it: the engine decides WHO is blinded and
// for HOW LONG (abilityUse.blinded / blindMs, round-simulator abilityLanding); this turns that span into
// the white-out envelope a monitor draws and the HUD "blind" flag.
//
// Envelope (after open-aim's flash wash, github.com/unkwsr/open-aim, MIT — re-implemented): the wash
// holds at full strength for the whole blind the engine applied (the player sees nothing — the HUD says
// "blind" exactly then), then clears over a short tail; the bright rays toward the pop fade over the
// last quarter of the hold (open-aim `uSource`: 1 → 0 between 75 % and 90 % of the blind). Peak strength
// follows how squarely the player faced the pop (open-aim's yaw falloff: full within 50°, fading to
// 80°), floored so an engine-confirmed blind always reads as one.
//
// Pure module: runs under `node --test`.
import type { Vec3 } from './nav.ts';

/** The minimal slice of a recorded ability use this needs (timeline.ts AbilityUse). */
export interface BlindSource {
  readonly tMs: number;
  readonly playerId: string;
  readonly abilityId: string;
  readonly pos: Vec3 | null;
  readonly blinded?: readonly string[];
  readonly blindMs?: number;
}

/** How long the white clears after the engine's blind ends (ms). */
export const BLIND_TAIL_MS = 450;

export interface BlindState {
  /** 0..1 white-out strength now. */
  readonly level: number;
  /** 'hold' while the engine has the player blind (HUD "blind"), 'tail' while the white clears. */
  readonly phase: 'hold' | 'tail';
  /** 0..1 strength of the rays toward the pop (the source glare). */
  readonly rays: number;
  /** Where the flash popped (game units), when known. */
  readonly pop: Vec3 | null;
  /** Casting agent slug (from the ability id), for the tint. */
  readonly agent: string;
  /** ms into the blind, and the engine's blind length. */
  readonly ageMs: number;
  readonly holdMs: number;
}

const smooth = (e0: number, e1: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

/**
 * Peak strength from the angle between the player's facing and the pop (degrees, horizontal): 1 within
 * 50°, easing to the floor by 80° (open-aim yaw falloff), never below `floor` — the engine already
 * decided this player IS blinded, so a glancing flash still washes the screen, just less hard.
 */
export function facingStrength(yawDeg: number, floor = 0.62): number {
  const k = 1 - smooth(50, 80, Math.abs(yawDeg));
  return floor + (1 - floor) * k;
}

/**
 * The blind a player is under at `tMs` (or null): the latest flash that names them whose hold + tail
 * covers `tMs`. `facingRad` (game x/y heading) and `eye` scale the peak by how squarely they faced it.
 */
export function blindAt(uses: readonly BlindSource[] | undefined, playerId: string, tMs: number, facingRad?: number, eye?: Vec3 | null): BlindState | null {
  if (!uses) return null;
  let best: BlindSource | null = null;
  for (const a of uses) {
    if (!a.blinded || !a.blindMs || a.tMs > tMs) continue;
    if (tMs - a.tMs >= a.blindMs + BLIND_TAIL_MS) continue;
    if (!a.blinded.includes(playerId)) continue;
    if (!best || a.tMs > best.tMs) best = a;
  }
  if (!best) return null;
  const age = tMs - best.tMs, hold = best.blindMs!;
  let peak = 1;
  if (facingRad != null && eye && best.pos) {
    const dx = best.pos.x - eye.x, dy = best.pos.y - eye.y;
    if (Math.hypot(dx, dy) > 1) {
      let d = Math.atan2(dy, dx) - facingRad;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      peak = facingStrength((d * 180) / Math.PI);
    }
  }
  const inHold = age < hold;
  // the tail eases out (fast at first, as the eye recovers)
  const level = inHold ? peak : peak * (1 - smooth(0, 1, (age - hold) / BLIND_TAIL_MS));
  const rays = inHold ? 1 - smooth(0.75, 0.9, age / hold) : 0;
  const i = best.abilityId.indexOf(':');
  return { level, phase: inHold ? 'hold' : 'tail', rays, pop: best.pos, agent: i > 0 ? best.abilityId.slice(0, i).toLowerCase() : '', ageMs: age, holdMs: hold };
}

/** True while the engine has the player blinded by a recorded flash (the HUD flag). */
export function blindHeld(uses: readonly BlindSource[] | undefined, playerId: string, tMs: number): boolean {
  return blindAt(uses, playerId, tMs)?.phase === 'hold';
}

// ── recon reveals ─────────────────────────────────────────────────────────────────────────────

/** A recon reveal with no recorded length is shown this long (ms) — about one pulse's highlight in game. */
export const REVEAL_DEFAULT_MS = 2000;

export interface RevealSource extends BlindSource {
  readonly revealed?: readonly string[];
  readonly revealMs?: number;
}

/**
 * Enemies a team's recon has revealed at `tMs` (recon bolt / drone / haunt / knife): id → ms left, the
 * reveal's length and where the device sits. `casters` is the team whose devices count (the team the
 * view follows), so only that team's cams and map get the highlight.
 */
export function revealsAt(uses: readonly RevealSource[] | undefined, casters: ReadonlySet<string>, tMs: number): Map<string, { leftMs: number; lifeMs: number; from: Vec3 | null }> {
  const out = new Map<string, { leftMs: number; lifeMs: number; from: Vec3 | null }>();
  if (!uses) return out;
  for (const a of uses) {
    if (!a.revealed || a.tMs > tMs || !casters.has(a.playerId)) continue;
    const life = a.revealMs ?? REVEAL_DEFAULT_MS;
    const left = a.tMs + life - tMs;
    if (left <= 0) continue;
    for (const id of a.revealed) { const cur = out.get(id); if (!cur || cur.leftMs < left) out.set(id, { leftMs: left, lifeMs: life, from: a.pos }); }
  }
  return out;
}
