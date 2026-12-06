/**
 * DecisionPolicy — the contract PV-4's round-simulator calls to drive agents (Handoff §17
 * Team Engine, README §23–24). PV-3 proposes this shape; PV-4's `round-simulator` was not
 * yet pushed when this was written, so this is the authority until reconciled (reported to
 * the orchestrator).
 *
 * Hard rule (DECISION-004, tested): the policy INPUT is a {@link PolicyView} — the deciding
 * team's *observable* state. It has NO `WorldState` and NO enemy ground truth; enemies are
 * known only through `observation`/`belief`. Own-team players ARE fully known (they are
 * yours). The map (`SpatialQuery`) is a construction dependency of the policy, not part of
 * the per-decision input.
 *
 * The OUTPUT is a set of {@link ActionCommand}s whose kinds mirror the individual Action
 * Schema (README §16.3): move/walk/run, hold, peek, use ability, plant, defuse, save.
 */
import type { AbilityId, MapId, PatchVersion, PlayerId, Side, TeamId } from "./ids.js";
import type { BeliefState } from "./belief.js";
import type { ObservationState } from "./observation.js";
import type { PlayerState, SpikeState } from "./world-state.js";
import type { TeamEconomyState } from "./economy.js";
import type { ZoneId } from "./spatial-query.js";

export type MoveMode = "walk" | "run";

export type ActionCommandKind =
  | "move"
  | "hold"
  | "peek"
  | "useAbility"
  | "plant"
  | "defuse"
  | "save";

export interface ActionCommand {
  readonly playerId: PlayerId;
  readonly kind: ActionCommandKind;
  /** Destination/aim zone for move/peek/plant/defuse/save. */
  readonly targetZone?: ZoneId;
  readonly moveMode?: MoveMode;
  readonly abilityId?: AbilityId;
  /** Coordination offset in ms (teamwork: util before entry, staggered pushes). */
  readonly executeAtMs?: number;
  /** The CandidateAction id this command was chosen from (trace link). */
  readonly sourceActionId?: string;
  /**
   * The zone a holding/stationary player watches (a choke/entry). The round-simulator sets the
   * player's facing from it while not moving, which drives perception FOV and combat pre-aim.
   * When absent on a hold/peek the simulator falls back to `targetZone`, then to the enemy
   * entry choke. Optional; a policy that omits it keeps the default-choke behaviour.
   */
  readonly aimZone?: ZoneId;
  /**
   * useAbility with a vision blocker (smoke): the zone to HIDE from `targetZone`'s view. The smoke
   * is thrown into `targetZone` and lands where it cuts the most of that zone's view of
   * `screenZone` while keeping off the walkway between the two (a cover smoke on the holders' side
   * of an entry, which the team then walks in beside rather than out of). Optional; without it the
   * landing follows `aimZone` / the thrower as before.
   */
  readonly screenZone?: ZoneId;
  /**
   * How the route to `targetZone` should be chosen. The policy picks the goal and the purpose;
   * the navigation layer finds the path. Default FASTEST.
   */
  readonly routePreference?: "FASTEST" | "SAFEST" | "STEALTH" | "TACTICAL";
  /**
   * Extra cost of passing through a zone (>= 0), from the team's BELIEF — seen / heard /
   * suspected enemies, utility, teammates' lanes. Never true enemy positions. Ignored by FASTEST.
   */
  readonly zoneCosts?: Readonly<Record<string, number>>;
  /**
   * A defender holding with a close-range gun (a shotgun) holds the angle up close: of the spots that
   * see the watched zone, the one nearest to it, so a fight starts within the gun's range. Default false.
   */
  readonly holdClose?: boolean;
}

/**
 * The deciding team's observable view — the policy's only per-decision input. No WorldState.
 */
export interface PolicyView {
  readonly contextId: string;
  readonly scenarioRef: string | null;
  readonly teamId: TeamId;
  readonly side: Side;
  readonly roundNumber: number;
  readonly timeRemainingMs: number;
  readonly mapId: MapId;
  readonly patchVersion: PatchVersion;
  readonly spike: SpikeState; // public spike state
  /**
   * Own team's players — fully known (they are yours). The producer (round-simulator) MUST
   * populate these fields, which the policy reads for buy/ability/positioning decisions:
   * `id, teamId, side, agentId, position, facing, health, armor, alive, weapon, inventory`
   * (weapon + shield), `abilities` (charges/cooldown/ultimate points), `credits`,
   * `ultimatePoints`. The player's zone is derived via `SpatialQuery.nearestZone`; the
   * per-round tactical role is assigned by the IGL (output, not input).
   */
  readonly teammates: readonly PlayerState[];
  /** Team-aggregate observation (merged last-seen picture). */
  readonly observation: ObservationState;
  /**
   * Per-player observations keyed by PlayerId — each player's own line of sight / hearing,
   * for individual-vision decisions (peek, reaction). The round-simulator fills this from
   * the perception engine; may be empty if only the team aggregate is available.
   */
  readonly perPlayerObservation?: Readonly<Record<string, ObservationState>>;
  /**
   * The deciding team's belief (enemy position distributions, threat zones). REQUIRED and
   * non-empty: built by PV-3's `buildBelief(prev, teamObservation, spatial, dtMs)` in
   * @pv/decision-engine and called each tick by the round-simulator. An empty belief makes
   * information warfare meaningless, so producers must not pass a blank belief.
   */
  readonly belief: BeliefState;
  readonly economy: TeamEconomyState;
  readonly knownEnemyAliveCount: number | null;
  readonly matchScore: readonly [number, number] | null;
  /**
   * Passable hazards (molly / area-denial) the team can currently OBSERVE (a teammate in the
   * zone or with line of sight to it): zone id + remaining lifetime in ms. A path may cross one
   * and take damage or wait it out, so the policy can choose. Observation-limited
   * (DECISION-004) — unseen hazards are absent. Optional; producers without hazard tracking omit it.
   */
  readonly visibleHazards?: readonly { readonly zoneId: ZoneId; readonly remainingMs: number }[];
}

/** Team strategy the IGL selects (Handoff §16). */
export type TeamStrategy =
  | "default"
  | "aExecute"
  | "bExecute"
  /** Three-site maps (Haven, Lotus). */
  | "cExecute"
  | "midControl"
  | "fakeAtoB"
  | "fakeBtoA"
  | "lurkDefault"
  | "save"
  // defense
  | "defaultHold"
  | "aggroPush"
  | "stackA"
  | "stackB"
  | "stackC"
  | "retake";

export type PlayerRole = "entry" | "support" | "lurker" | "anchor" | "rotator" | "igl";

export interface RoleAssignment {
  readonly playerId: PlayerId;
  readonly role: PlayerRole;
}

export interface PolicyDecision {
  readonly strategy: TeamStrategy;
  readonly roles: readonly RoleAssignment[];
  readonly commands: readonly ActionCommand[];
}

/**
 * Minimal deterministic randomness source. `@pv/simulation-core`'s RngStream satisfies it
 * structurally, so the policy stays independent of that package while remaining seedable.
 */
export interface RandomSource {
  nextFloat(): number;
  nextInt(minInclusive: number, maxExclusive: number): number;
}

export interface DecisionPolicy {
  decide(view: PolicyView, rng: RandomSource): PolicyDecision;
}

/** Player tendencies / abilities that bias decisions (README §23.1 subset), each 0..1. */
export interface PlayerProfile {
  readonly playerId: PlayerId;
  readonly aggression: number; // appetite for risky peeks/entries
  readonly discipline: number; // tacticalDiscipline — follows team orders
  readonly decisionMaking: number; // avoids bad fights
  readonly teamwork: number; // timing alignment with the team
  /**
   * Attribute hooks (MatchTuning.attrHooks; absent = off, the pre-hook behaviour):
   *  - lurking:   who the IGL designates lurker (team-engine assignRoles, lurkSelectWeight).
   *  - anchoring: how long a holder keeps its post (throw hazard z term, anchorHoldWeight).
   */
  readonly lurking?: number;
  readonly anchoring?: number;
}

export const NEUTRAL_PROFILE: Omit<PlayerProfile, "playerId"> = {
  aggression: 0.5,
  discipline: 0.5,
  decisionMaking: 0.5,
  teamwork: 0.5,
};
