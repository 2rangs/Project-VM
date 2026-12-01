// Per-player data for the VCT-broadcast player cards on the live match screen. A card is a pure
// function of the state the app already holds — the Frame (alive / dead per tick), the round
// summary's per-player economy (shield, weapon, credits, ult points carried in) and, when the
// engine recorded ability use, the round's ability events. Nothing here is simulated and nothing
// here changes the match result: it is an output projection over data the engine already produced.
//
// Values the engine exposes publicly, and where they come from:
//   · HP     — alive → 100, dead → 0. The zone-hop engine resolves duels instantly and does not
//              publish a surviving player's partial health to the replay, so the bar is full while
//              a player lives and empties on death. The field is a number so a future engine that
//              records partial HP drops straight in.
//   · shield — round-start armor from the buy (0 / 25 / 50). Not depleted per tick (not recorded).
//   · ult    — points carried into the round (prev round economy) and the agent's point cost.
//   · skills — the agent's non-ultimate abilities and their default grant, less any use the engine
//              recorded this round (abilities are OFF by default — then the full grant shows).
//   · weapon — what the player entered the round with (the buy).
//   · credits— credits before the buy.
//
// The agent kit (names / roles / ability slots / ult cost / default charges) is a small static
// table for the fixed Ascent comp (mirror of roster.ts COMP_SLUGS); charges and ult cost are our
// own presentational defaults (the engine models neither). Kept inline so this module imports no
// JSON and runs under `node --test`.
import type { Frame } from './frame.ts';
import type { RoundTimeline, TeamSlot } from './timeline.ts';
import { playerEco } from './economy.ts';

export type AbilitySlotKey = 'Ability1' | 'Ability2' | 'Grenade';

export interface CardSkill {
  readonly slot: AbilitySlotKey;
  readonly name: string;
  /** Charges remaining this round (default grant minus recorded use). */
  readonly charges: number;
  /** The default grant (max pips drawn). */
  readonly max: number;
}

export interface PlayerCard {
  readonly slot: number;
  readonly id: string;
  /** game-data agent slug (for valorant-api art), or null when the slot has no agent. */
  readonly agentSlug: string | null;
  readonly agentName: string;
  readonly role: 'Duelist' | 'Initiator' | 'Controller' | 'Sentinel' | null;
  readonly alive: boolean;
  /** 0..100. */
  readonly hp: number;
  /** Round-start shield points: 0, 25 or 50. */
  readonly shield: number;
  readonly ultPoints: number;
  readonly ultRequired: number;
  readonly ultReady: boolean;
  readonly skills: readonly CardSkill[];
  /** Weapon held (buy), e.g. "Vandal"; empty when unknown. */
  readonly weapon: string;
  readonly credits: number;
  readonly kills: number;
}

// ── agent kit (static; presentational) ───────────────────────────────────────────────────────
interface AgentAbility { readonly slot: AbilitySlotKey; readonly name: string; readonly charges: number }
interface AgentKit {
  readonly name: string;
  readonly role: PlayerCard['role'];
  readonly ult: number;
  /** The three non-ultimate abilities, in display order (Ability1 / Ability2 / Grenade). */
  readonly abilities: readonly AgentAbility[];
}

const ABILITY_SLOTS: readonly AbilitySlotKey[] = ['Ability1', 'Ability2', 'Grenade'];

/** The fixed Ascent comp the match-runner fields (mirror of match-runner ASCENT_COMP / roster.ts). */
const COMP_SLUGS = ['omen', 'sova', 'kayo', 'killjoy', 'jett'] as const;

const AGENT_KITS: Readonly<Record<string, AgentKit>> = {
  omen: { name: 'Omen', role: 'Controller', ult: 7, abilities: [
    { slot: 'Ability1', name: 'Paranoia', charges: 1 }, { slot: 'Ability2', name: 'Dark Cover', charges: 2 }, { slot: 'Grenade', name: 'Shrouded Step', charges: 2 }] },
  sova: { name: 'Sova', role: 'Initiator', ult: 8, abilities: [
    { slot: 'Ability1', name: 'Shock Bolt', charges: 2 }, { slot: 'Ability2', name: 'Recon Bolt', charges: 1 }, { slot: 'Grenade', name: 'Owl Drone', charges: 1 }] },
  kayo: { name: 'KAY/O', role: 'Initiator', ult: 7, abilities: [
    { slot: 'Ability1', name: 'FLASH/drive', charges: 2 }, { slot: 'Ability2', name: 'ZERO/point', charges: 1 }, { slot: 'Grenade', name: 'FRAG/ment', charges: 1 }] },
  killjoy: { name: 'Killjoy', role: 'Sentinel', ult: 8, abilities: [
    { slot: 'Ability1', name: 'Alarmbot', charges: 1 }, { slot: 'Ability2', name: 'Turret', charges: 1 }, { slot: 'Grenade', name: 'Nanoswarm', charges: 2 }] },
  jett: { name: 'Jett', role: 'Duelist', ult: 7, abilities: [
    { slot: 'Ability1', name: 'Updraft', charges: 2 }, { slot: 'Ability2', name: 'Tailwind', charges: 1 }, { slot: 'Grenade', name: 'Cloudburst', charges: 2 }] },
};
const DEFAULT_KIT: AgentKit = {
  name: '', role: null, ult: 7,
  abilities: ABILITY_SLOTS.map((slot) => ({ slot, name: slot, charges: 1 })),
};

export const cardNormName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
function kitOf(agentSlug: string | null): AgentKit {
  return (agentSlug && AGENT_KITS[cardNormName(agentSlug)]) || DEFAULT_KIT;
}

/** Agent slug for an engine slot 1..5 (the fixed comp), or null outside it. */
export function agentSlugOfSlot(slot: number): string | null {
  return COMP_SLUGS[slot - 1] ?? null;
}

/** The three non-ultimate abilities of an agent, with their default charge grant. */
export function agentSkills(agentSlug: string | null): CardSkill[] {
  return kitOf(agentSlug).abilities.map((a) => ({ slot: a.slot, name: a.name, charges: a.charges, max: a.charges }));
}

/** Shield points a buy gives (armor already bought is folded into `armor` by playerEco). */
function shieldOf(armor: number): number {
  return armor >= 50 ? 50 : armor >= 25 ? 25 : 0;
}

/** Charges a player has used this round, by ability slot, from recorded ability events (best effort). */
function usedBySlot(round: RoundTimeline | null, playerId: string, kit: AgentKit): Partial<Record<AbilitySlotKey, number>> {
  const out: Partial<Record<AbilitySlotKey, number>> = {};
  const uses = round?.abilities?.filter((a) => a.playerId === playerId) ?? [];
  for (const u of uses) {
    const id = cardNormName(u.abilityId);
    // Match the engine's ability id against a slot by its name or slot key (tolerant of id scheme).
    const ab = kit.abilities.find((a) => id.includes(a.slot.toLowerCase()) || (a.name && id.includes(cardNormName(a.name))));
    if (ab) out[ab.slot] = (out[ab.slot] ?? 0) + 1;
  }
  return out;
}

/** Build the card for one of a team's players at the current frame time. */
export function playerCard(frame: Frame, team: TeamSlot, slot: number, alive: boolean, kills: number, id: string): PlayerCard {
  const round = frame.round;
  const eco = playerEco(round.summary, round.prevSummary ?? null, team, slot, false);
  const agentSlug = agentSlugOfSlot(slot);
  const kit = kitOf(agentSlug);
  const used = usedBySlot(round, id, kit);
  const skills = agentSkills(agentSlug).map((s) => ({ ...s, charges: Math.max(0, s.charges - (used[s.slot] ?? 0)) }));
  const ultPoints = Math.min(eco?.ultBefore ?? 0, kit.ult);
  return {
    slot, id, agentSlug, agentName: kit.name, role: kit.role,
    alive, hp: alive ? 100 : 0, shield: shieldOf(eco?.armor ?? 0),
    ultPoints, ultRequired: kit.ult, ultReady: ultPoints >= kit.ult,
    skills, weapon: eco?.weapon ?? '', credits: eco?.creditsBefore ?? 0, kills,
  };
}
