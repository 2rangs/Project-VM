/**
 * Real team & player data from @pv/game-data (PV-1), wired into the match.
 *
 * - `resolveTeamRef(id)` → the real display name for a team id (falls back to the id).
 * - `teamSkills(id)` → a team-aggregate CombatSkills built by averaging the roster's real
 *   player ratings (game-data attributes map 1:1 onto CombatSkills keys); players without
 *   ratings (`hasRatings:false`) and unknown teams fall back to AVERAGE_SKILLS. This feeds the
 *   round-simulator's per-side skill, so stronger rosters shoot better — a real-data signal
 *   without touching PV-4's SimState (per-player skills are a later, finer pass).
 */
import { getTeam, getPlayer, getAgent, getAgentPool, normalizeAgentSlug, listSimulatableTeams, engineAttrValue, type Player } from "@pv/game-data";
import { AVERAGE_SKILLS, type CombatSkills } from "@pv/combat-engine";
import { AVERAGE_TRAITS, type TacticalTraits } from "@pv/round-simulator";
import { NEUTRAL_PROFILE, type PlayerProfile } from "@pv/shared-types";
import { AVERAGE_INFO_PROFILE, type InfoProfile } from "@pv/decision-engine";
import { deriveHumanity, deriveAgentMastery, NEUTRAL_HUMANITY, type PlayerHumanity, type HumanityInput } from "@pv/player-humanity";
import type { TeamRef } from "./match.js";

/**
 * A player the match can field instead of the team's game-data roster (MatchConfig.rosters): any
 * game-data-shaped player — e.g. a generated prospect from a career world (@pv/career).
 */
export type RosterPlayer = Pick<Player, "playerId" | "attributes" | "hasRatings">;

const SKILL_KEYS: ReadonlyArray<keyof CombatSkills> = [
  "aim",
  "reaction",
  "tracking",
  "firstBulletAccuracy",
  "crosshairPlacement",
  "movement",
  "weaponControl",
];

/** Resolve a team id to its real name via game-data; fall back to the id when unknown. */
export function resolveTeamRef(id: string): TeamRef {
  const team = getTeam(id);
  return { id, name: team?.name ?? id };
}

/**
 * Every game-data team with a full roster, as the `TeamRef` a MatchConfig takes. game-data keys
 * teams by `teamId` (there is no `id` field): reading `t.id` gives `undefined`, which resolves to
 * no team and silently plays both sides with league-average players. Build team refs here.
 */
export function simulatableTeamRefs(): TeamRef[] {
  return listSimulatableTeams().map((t) => ({ id: t.teamId, name: t.name ?? t.teamId }));
}

/** Whether game-data knows this team (has a roster). */
export function isKnownTeam(id: string): boolean {
  return getTeam(id) !== undefined;
}

function attrValue(attrs: unknown, key: string): number | null {
  // Estimated slots are read only with the engine-estimates flag on (game-data estimates.ts).
  return engineAttrValue((attrs as Record<string, unknown> | null)?.[key]);
}

function skillsFromAttributes(attrs: unknown, hasRatings: boolean): CombatSkills {
  const out = {} as Record<keyof CombatSkills, number>;
  for (const key of SKILL_KEYS) {
    const v = hasRatings ? attrValue(attrs, key) : null;
    out[key] = v !== null ? v : AVERAGE_SKILLS[key];
  }
  return out;
}

/**
 * Team-aggregate CombatSkills from the roster's real ratings. Each skill is the mean of the
 * rostered players' values for that attribute; missing values fall back to AVERAGE_SKILLS.
 */
export function teamSkills(id: string): CombatSkills {
  const team = getTeam(id);
  if (!team) return AVERAGE_SKILLS;
  const players = team.roster.map((r) => getPlayer(r.playerId)).filter((p): p is NonNullable<typeof p> => !!p);
  if (players.length === 0) return AVERAGE_SKILLS;

  const out = {} as Record<keyof CombatSkills, number>;
  for (const key of SKILL_KEYS) {
    const vals = players
      .map((p) => (p.hasRatings ? attrValue(p.attributes, key) : null))
      .filter((v): v is number => v !== null);
    out[key] = vals.length > 0 ? vals.reduce((s, v) => s + v, 0) / vals.length : AVERAGE_SKILLS[key];
  }
  return out;
}

/**
 * Per-player CombatSkills for the first `count` roster players (real ratings, AVERAGE fallback
 * for players without ratings or beyond the roster). Feeds runMatchRound's per-player `skills`.
 */
export function rosterSkills(id: string, count: number, override?: readonly RosterPlayer[]): CombatSkills[] {
  const players = override ?? gameDataRoster(id);
  const out: CombatSkills[] = [];
  for (let i = 0; i < count; i++) {
    const p = players[i];
    out.push(p ? skillsFromAttributes(p.attributes, p.hasRatings) : AVERAGE_SKILLS);
  }
  return out;
}

/** A team's game-data roster (empty for an unknown team). */
function gameDataRoster(id: string): RosterPlayer[] {
  const team = getTeam(id);
  return team ? team.roster.map((r) => getPlayer(r.playerId)).filter((p): p is NonNullable<typeof p> => !!p) : [];
}

/**
 * The first `count` players of a team (undefined beyond the roster / unknown team): the override
 * when one is given (MatchConfig.rosters), else the game-data roster.
 */
function rosterPlayers(id: string, count: number, override?: readonly RosterPlayer[]): Array<RosterPlayer | undefined> {
  const players = override ?? gameDataRoster(id);
  return Array.from({ length: count }, (_, i) => players[i]);
}

/** A rated attribute in [0,1], or the fallback when the player/attribute has no rating. */
function rated(p: ReturnType<typeof rosterPlayers>[number], key: string, fallback: number): number {
  const v = p?.hasRatings ? attrValue(p.attributes, key) : null;
  return v !== null ? v : fallback;
}

/**
 * Per-player TacticalTraits (the duel-situation ratings; docs/STAT_OUTCOME_MATRIX.md):
 *   gameSense ← mean(impact, mapAwareness)   (measured round impact + the estimated read of the map)
 *   trading   ← trading
 *   clutch    ← clutch
 * With `attrHooks` (MatchTuning.attrHooks) also the attribute-hook ratings, each ← its own attribute:
 *   positioning, lurking, utilityUsage, agentMastery   (round-simulator attr-hooks.ts)
 * Unrated players get the league-average trait.
 */
export function rosterTraits(id: string, count: number, override?: readonly RosterPlayer[], attrHooks = false): TacticalTraits[] {
  return rosterPlayers(id, count, override).map((p) => ({
    gameSense: (rated(p, "impact", AVERAGE_TRAITS.gameSense) + rated(p, "mapAwareness", rated(p, "impact", AVERAGE_TRAITS.gameSense))) / 2,
    trading: rated(p, "trading", AVERAGE_TRAITS.trading),
    clutch: rated(p, "clutch", AVERAGE_TRAITS.clutch),
    ...(attrHooks ? {
      positioning: rated(p, "positioning", 0.6),
      lurking: rated(p, "lurking", 0.6),
      utilityUsage: rated(p, "utilityUsage", 0.6),
      agentMastery: rated(p, "agentMastery", 0.6),
    } : {}),
  }));
}

/** Decision tendencies without the (side-dependent) sim player id. */
export type RosterProfile = Omit<PlayerProfile, "playerId">;

/**
 * Per-player decision profile (drives throws / save-vs-hero calls in the TeamDecisionPolicy):
 *   aggression     ← entryAggression
 *   discipline     ← teamworkDiscipline, else consistency
 *   decisionMaking ← mean(impact, clutch)
 *   teamwork       ← trading
 * With `attrHooks`: lurking ← lurking (lurker designation), anchoring ← anchoring (throw hazard).
 * Unrated players get NEUTRAL_PROFILE.
 */
export function rosterProfiles(id: string, count: number, override?: readonly RosterPlayer[], attrHooks = false): RosterProfile[] {
  return rosterPlayers(id, count, override).map((p) => ({
    aggression: rated(p, "entryAggression", NEUTRAL_PROFILE.aggression),
    discipline: rated(p, "teamworkDiscipline", rated(p, "consistency", NEUTRAL_PROFILE.discipline)),
    decisionMaking: (rated(p, "impact", NEUTRAL_PROFILE.decisionMaking) + rated(p, "clutch", NEUTRAL_PROFILE.decisionMaking)) / 2,
    teamwork: rated(p, "trading", NEUTRAL_PROFILE.teamwork),
    ...(attrHooks ? { lurking: rated(p, "lurking", 0.6), anchoring: rated(p, "anchoring", 0.6) } : {}),
  }));
}

/**
 * Per-player information attributes (decision-engine information.ts; docs/INFORMATION_LAYER.md):
 *   communication ← communication, else trading   (a trade is a teammate acting on your call)
 *   awareness     ← mapAwareness,  else impact    (the gameSense proxy: reading the fight)
 *   composure     ← clutch
 *   callQuality   ← mean(impact, clutch)          (the decisionMaking proxy)
 * `key` is the real player id (the match trust ledger follows the player across sides).
 * Unrated players get the league average.
 */
export function rosterInfoProfiles(id: string, count: number, override?: readonly RosterPlayer[]): Array<Omit<InfoProfile, "key"> & { key: string | null }> {
  const avg = AVERAGE_INFO_PROFILE;
  return rosterPlayers(id, count, override).map((p) => ({
    key: p?.playerId ?? null,
    communication: rated(p, "communication", rated(p, "trading", avg.communication)),
    awareness: rated(p, "mapAwareness", rated(p, "impact", avg.awareness)),
    composure: rated(p, "clutch", avg.composure),
    callQuality: (rated(p, "impact", avg.callQuality) + rated(p, "clutch", avg.callQuality)) / 2,
  }));
}

/** Per-player consistency rating (league average 0.6 when unrated) — sizes the round-form swing. */
export function rosterConsistency(id: string, count: number, override?: readonly RosterPlayer[]): number[] {
  return rosterPlayers(id, count, override).map((p) => rated(p, "consistency", 0.6));
}

/** Total maps carried on any rated attribute (players.json has no top-level maps; nMaps is per-attr). */
function attrNMaps(attrs: unknown): number | null {
  const a = attrs as Record<string, { nMaps?: number }> | null;
  if (!a) return null;
  for (const k of Object.keys(a)) {
    const n = a[k]?.nMaps;
    if (typeof n === "number") return n;
  }
  return null;
}

/**
 * Per-player PlayerHumanity for the first `count` roster players, given the agent each is assigned
 * this match (the comp slot's agent). Derived from COMMITTED data only — agent-pool membership,
 * role congruence (player role vs agent role), total maps, and attributes — never from per-agent
 * play counts (our data has none; see docs/handoff/player-humanity.md §2). Unknown/unrated players
 * get NEUTRAL_HUMANITY. A career `agentMasteryOverride` (per-agent mastery the manager builds) can
 * be threaded later via a richer RosterPlayer; here the pro-roster prior is used.
 */
export function rosterHumanity(id: string, count: number, assignedAgents: readonly string[], override?: readonly RosterPlayer[]): PlayerHumanity[] {
  return rosterPlayers(id, count, override).map((rp, i) => {
    const assignedAgent = assignedAgents[i];
    if (!assignedAgent || !rp) return NEUTRAL_HUMANITY;
    return deriveHumanity(humanityInput(rp, assignedAgent));
  });
}

/** The committed-data HumanityInput of one player on one agent (shared by humanity and comp choice). */
function humanityInput(rp: RosterPlayer, assignedAgent: string): HumanityInput {
  const agentRole = getAgent(normalizeAgentSlug(assignedAgent))?.role ?? null;
  return {
    assignedAgent,
    assignedAgentRole: agentRole,
    playerRole: getPlayer(rp.playerId)?.role ?? null,
    // getAgentPool returns null when the player's pool is not in the data → leave undefined
    // ("unknown"), which derive treats as neutral mastery rather than "off every agent".
    agentPool: getAgentPool(rp.playerId) ?? undefined,
    maps: attrNMaps(rp.attributes),
    hasRatings: rp.hasRatings,
    attrs: {
      aim: attrValue(rp.attributes, "aim"),
      firstBulletAccuracy: attrValue(rp.attributes, "firstBulletAccuracy"),
      gameSense: attrValue(rp.attributes, "impact"),
      aggression: attrValue(rp.attributes, "entryAggression"),
      clutch: attrValue(rp.attributes, "clutch"),
      consistency: attrValue(rp.attributes, "consistency"),
    },
  };
}

/**
 * Per roster index: the player's mastery of an agent, as a function of the agent — player-humanity
 * `deriveAgentMastery` (pool membership × role congruence × experience), the same prior humanity
 * uses. A seat with no player reads NEUTRAL_HUMANITY.agentMastery on every agent. Feeds the comp
 * choice (comp-select.ts). Pure: committed data only.
 */
export function rosterAgentMastery(id: string, count: number, override?: readonly RosterPlayer[]): Array<(agent: string) => number> {
  return rosterPlayers(id, count, override).map((rp) => (agent: string): number =>
    rp ? deriveAgentMastery(humanityInput(rp, agent)) : NEUTRAL_HUMANITY.agentMastery);
}

/** game-data primary role (lower-case) of each roster seat, or null (unknown player / no role). */
export function rosterRoles(id: string, count: number, override?: readonly RosterPlayer[]): Array<string | null> {
  return rosterPlayers(id, count, override).map((rp) => (rp ? getPlayer(rp.playerId)?.role?.toLowerCase() ?? null : null));
}

/**
 * Per-player utility attributes for the ability mechanics (round-simulator ability-mechanics.ts;
 * docs/STAT_OUTCOME_MATRIX.md §ability mechanics):
 *   agentMastery  ← the player-humanity prior for the ASSIGNED agent (pool, role fit, experience)
 *   utilityUsage  ← utilityUsage (estimated on claude/pv7-attr-fill), else impact
 *   communication ← communication, else trading   (as rosterInfoProfiles)
 *   awareness     ← mapAwareness,  else impact
 * Unrated players get the league average 0.6.
 */
export function rosterUtility(id: string, count: number, assignedAgents: readonly string[], override?: readonly RosterPlayer[]): Array<{ agentMastery: number; utilityUsage: number; communication: number; awareness: number }> {
  const mastery = rosterHumanity(id, count, assignedAgents, override);
  return rosterPlayers(id, count, override).map((p, i) => ({
    agentMastery: p?.hasRatings ? mastery[i]?.agentMastery ?? 0.6 : 0.6,
    utilityUsage: rated(p, "utilityUsage", rated(p, "impact", 0.6)),
    communication: rated(p, "communication", rated(p, "trading", 0.6)),
    awareness: rated(p, "mapAwareness", rated(p, "impact", 0.6)),
  }));
}

/** Form standard deviation for a player with consistency 0 (σ = FORM_SIGMA_MAX × (1 − consistency)). */
export const FORM_SIGMA_MAX = 0.08;
/** Form shift per clutch rating point in a pressure round (clutch 1.0 → +2%, 0.2 → −2%). */
export const PRESSURE_FORM_PER_POINT = 0.05;

/**
 * Round form (Football-Manager style hidden attributes): an inconsistent player has hot and cold
 * rounds, and big rounds separate the composed from the nervous. Form is normally distributed:
 *     k = 1 + σ · z + nerve,   σ = FORM_SIGMA_MAX × (1 − consistency),   z ~ N(0,1) clamped to ±2
 *     nerve = (clutch − 0.6) × PRESSURE_FORM_PER_POINT   (pressure rounds only: match point / overtime)
 * `u1`,`u2` are two uniform (0,1) draws for this player/round (Box–Muller → z). Every mechanical
 * skill is multiplied by k and clamped to [0,1]. consistency 1.0 → always exactly on level.
 */
export function applyRoundForm(skills: CombatSkills, consistency: number, u1: number, u2: number, pressure?: { readonly clutch: number }, sigmaMax: number = FORM_SIGMA_MAX): CombatSkills {
  const z = Math.max(-2, Math.min(2, Math.sqrt(-2 * Math.log(Math.max(u1, 1e-12))) * Math.cos(2 * Math.PI * u2)));
  const sigma = sigmaMax * (1 - Math.min(1, Math.max(0, consistency)));
  const nerve = pressure ? (pressure.clutch - 0.6) * PRESSURE_FORM_PER_POINT : 0;
  const k = 1 + sigma * z + nerve;
  const out = {} as Record<keyof CombatSkills, number>;
  for (const key of SKILL_KEYS) out[key] = Math.min(1, Math.max(0, skills[key] * k));
  return out;
}

/** game-data player ids of the first `count` rostered players (null beyond the roster / unknown team). */
export function rosterPlayerIds(id: string, count: number, override?: readonly RosterPlayer[]): Array<string | null> {
  return rosterPlayers(id, count, override).map((p) => p?.playerId ?? null);
}
