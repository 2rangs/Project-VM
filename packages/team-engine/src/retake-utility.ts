/**
 * Retake utility — the ability casts that support a DEFENSE retake, decided at the moment the group
 * goes in (not before, when the retakers are still holding and have no route to reason about).
 *
 * Why this is its own pass. `planUtility` runs once, early, over the self-drawn commands; its casts
 * are timed from a mover's own exposure ETA. Post-plant the retakers are holding then (no transit),
 * so it sees nothing to serve, and whatever it did emit `commitDefuser` then overwrites when it
 * sends the five defenders to stage and swing. The result was measured at ~0.03 casts/round after
 * the plant (abilities2.md §1, §6). Simply keeping `planUtility`'s casts through `commitDefuser`
 * made it worse (defuse 0.144 → 0.104): a retaker that cast instead of joining the stack left the
 * group a man short and the cast was timed to a route it was no longer walking.
 *
 * So the retake gets its own judgment, run from inside `commitDefuser` once the retake commands are
 * known. It reads the same observation the rest of the policy does (no ground truth) and serves, in
 * order, the three things a retake actually wants onto the planted site:
 *
 *   blind   a flash on the plant zone, so the retakers swing in on blinded holders. Only as the
 *           group goes in, and only by a thrower whose own flash still blinds by the time it reaches
 *           the site (travel < blind − margin), picked from the retakers still approaching so the
 *           one-tick cast pause leads the entry rather than stalling a defender already on the spike.
 *   scout   a recon on the plant zone, for where the holders are, late enough to be fresh at contact.
 *   screen  a smoke / wall onto an OFF-ANGLE the retake is exposed to — a zone next to the plant the
 *           team has evidence of enemies in, never the plant zone itself (that would wall the spike
 *           off from its own retakers).
 *
 * Hard rules: the defuser never casts (it has to reach the spike and defuse); at least one other
 * retaker always keeps swinging (casting pulls a man for a tick, so we never pull the last one); and
 * a per-round cap keeps a retake from turning into a utility dump. Ground / fire is never thrown for
 * the retake — a molly on the lane the team is about to cross denies its own entry.
 *
 * Pure and deterministic. With abilities off the view carries no ability facts, so `carriedOf`
 * finds nothing and this returns the commands untouched (the OFF path is byte-identical).
 */
import type { ActionCommand, PolicyView, SpatialQuery, ZoneId } from "@pv/shared-types";
import {
  abilityReaches, DEFAULT_BLIND_MS, FLASH_HOLD_MARGIN_MS, SEEN_EVIDENCE_WINDOW_MS, SOUND_EVIDENCE_WEIGHT,
  type EffectLookup, type UtilityFamily,
} from "./utility.js";

const FAMILY_OF: Readonly<Record<string, UtilityFamily>> = {
  flash: "flash", concuss: "flash",
  molly: "ground", slow: "ground",
  smoke: "vision", wall: "vision",
  recon: "recon",
};

type RetakeView = PolicyView & {
  readonly abilityFacts?: Readonly<Record<string, { readonly effectType: string; readonly durationMs?: number | null; readonly flashDurationMs?: number | null; readonly rangeUnits?: number | null }>>;
};
type Teammate = PolicyView["teammates"][number];

interface Carried {
  readonly abilityId: string;
  readonly family: UtilityFamily;
  readonly effectType: string;
  readonly blindMs: number;
  readonly rangeUnits: number | null;
}

/** Abilities a player still has a charge of, as families, from the view's facts (or the effect lookup). */
function carriedOf(view: RetakeView, p: Teammate, effectOf?: EffectLookup): Carried[] {
  const facts = view.abilityFacts;
  const slots = [...p.abilities.basic, ...(p.abilities.signature ? [p.abilities.signature] : [])];
  const out: Carried[] = [];
  for (const a of slots) {
    if (a.charges <= 0) continue;
    const id = String(a.abilityId);
    const f = facts?.[id];
    const effectType = f?.effectType ?? effectOf?.(id);
    if (!effectType) continue;
    const family = FAMILY_OF[effectType];
    if (!family) continue;
    out.push({ abilityId: id, family, effectType, blindMs: f?.flashDurationMs ?? f?.durationMs ?? DEFAULT_BLIND_MS, rangeUnits: f?.rangeUnits ?? null });
  }
  return out;
}

const v2 = (p: { x: number; y: number }) => ({ x: p.x, y: p.y });

/** Enemy evidence per zone in seen-enemy units (same shape as utility.ts, enough for off-angle picks). */
function evidenceByZone(view: PolicyView, spatial: SpatialQuery): Map<string, number> {
  const out = new Map<string, number>();
  const now = view.observation.timestampMs;
  for (const e of view.observation.visibleEnemies) {
    const zone = String(spatial.nearestZone(v2(e.lastSeenPosition)));
    const w = e.currentlyVisible ? 1 : Math.max(0, 1 - Math.abs(now - e.lastSeenAtMs) / SEEN_EVIDENCE_WINDOW_MS);
    if (w > 0) out.set(zone, Math.max(out.get(zone) ?? 0, w));
  }
  for (const s of view.observation.audibleEvents) {
    const zone = String(spatial.nearestZone(v2(s.approxPosition)));
    const age = Math.max(0, now - s.heardAtMs);
    const w = s.confidence * Math.max(0, 1 - age / SEEN_EVIDENCE_WINDOW_MS) * SOUND_EVIDENCE_WEIGHT;
    if (w > 0) out.set(zone, Math.max(out.get(zone) ?? 0, w));
  }
  return out;
}

const RUN_UNITS_PER_MS = 0.675;

export interface RetakeUtilityOpts {
  /** The group is swinging in (retakeGo) rather than still staging — a flash is only thrown on the go. */
  readonly going: boolean;
  readonly effectOf?: EffectLookup;
  /** Most casts this call may issue (one tick), after the defuser and one keep-swinging man are kept clear. */
  readonly cap: number;
}

/**
 * Overlay retake-supporting casts onto the retake commands. `defuserId` and anyone fighting is left
 * on their order; every cast replaces a non-defuser retaker's move/hold for this one tick.
 */
export function planRetakeUtility(
  view: RetakeView, spatial: SpatialQuery, plantZone: ZoneId, defuserId: string | null,
  commands: readonly ActionCommand[], opts: RetakeUtilityOpts,
): ActionCommand[] {
  const out = commands.slice();
  if (opts.cap <= 0) return out;
  const alive = view.teammates.filter((p) => p.alive);
  if (alive.length < 2) return out; // defuser + at least one swinger before any of them can peel off to cast

  const zoneOf = new Map<string, ZoneId>();
  for (const p of alive) zoneOf.set(String(p.id), spatial.nearestZone(v2(p.position)));
  const fighting = (zone: ZoneId): boolean =>
    view.observation.visibleEnemies.some((e) => e.currentlyVisible && spatial.nearestZone(v2(e.lastSeenPosition)) === zone);
  const evidence = evidenceByZone(view, spatial);

  // Candidate casters: alive, not the defuser, not in a fight. Keep at least one of them swinging.
  const candidates = alive.filter((p) => String(p.id) !== (defuserId ?? "") && !fighting(zoneOf.get(String(p.id))!));
  if (candidates.length < 2) return out;
  let budget = Math.min(opts.cap, candidates.length - 1);
  if (budget <= 0) return out;

  const used = new Set<string>();
  const indexOf = new Map(out.map((c, i) => [String(c.playerId), i] as const));
  const issue = (p: Teammate, a: Carried, target: ZoneId, purpose: string): void => {
    used.add(String(p.id));
    budget--;
    const cmd: ActionCommand = {
      playerId: p.id, kind: "useAbility", abilityId: a.abilityId as ActionCommand["abilityId"], targetZone: target,
      executeAtMs: 0, sourceActionId: `retake-util:${purpose}:${a.effectType}`,
    };
    const idx = indexOf.get(String(p.id));
    if (idx !== undefined) out[idx] = cmd;
  };
  /** The nearest caster to the plant zone carrying `family` in reach of `target`, passing `ok`. */
  const pick = (family: UtilityFamily, target: ZoneId, ok?: (p: Teammate, a: Carried, travelMs: number) => boolean) => {
    let best: { p: Teammate; a: Carried } | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const p of candidates) {
      const id = String(p.id);
      if (used.has(id)) continue;
      const pz = zoneOf.get(id)!;
      const travel = pz === target ? 0 : spatial.shortestTravelTimeMs(pz, target, "run") ?? Number.POSITIVE_INFINITY;
      for (const a of carriedOf(view, p, opts.effectOf)) {
        if (a.family !== family || !abilityReaches(spatial, pz, target, a.rangeUnits)) continue;
        if (ok && !ok(p, a, travel)) continue;
        if (travel < bestScore) { best = { p, a }; bestScore = travel; }
      }
    }
    return best;
  };

  // 1. BLIND: a flash on the spike, as the group goes in, from a thrower still approaching so the
  //    cast-tick pause leads the swing and the blind still holds when the retakers arrive.
  if (opts.going && budget > 0) {
    const flasher = pick("flash", plantZone, (p, a, travel) =>
      zoneOf.get(String(p.id))! !== plantZone && travel + RUN_UNITS_PER_MS * 0 <= a.blindMs - FLASH_HOLD_MARGIN_MS);
    if (flasher) issue(flasher.p, flasher.a, plantZone, "blind");
  }
  // 2. SCOUT: a recon on the spike for where the holders are (fresh at contact).
  if (budget > 0) {
    const scout = pick("recon", plantZone);
    if (scout) issue(scout.p, scout.a, plantZone, "scout");
  }
  // 3. SCREEN: a smoke / wall onto an off-angle the retake is exposed to (enemy-evidence zone next to
  //    the plant), never the plant zone itself.
  if (budget > 0) {
    let offAngle: ZoneId | null = null;
    let bestEv = 0;
    for (const [zone, ev] of evidence) {
      if (zone === String(plantZone) || ev <= 0) continue;
      if (!spatial.hasLineOfSight(plantZone, zone as ZoneId)) continue;
      if (ev > bestEv) { bestEv = ev; offAngle = zone as ZoneId; }
    }
    if (offAngle) {
      const screener = pick("vision", offAngle);
      if (screener) issue(screener.p, screener.a, offAngle, "screen");
    }
  }
  return out;
}
