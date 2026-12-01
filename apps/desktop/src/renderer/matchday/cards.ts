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
// Pure module: type-only imports, so it runs under `node --test`.
import type { Frame } from './frame.ts';
import type { RoundTimeline, TeamSlot } from './timeline.ts';
import { playerEco } from './economy.ts';
import agentsData from '../../../../../packages/game-data/data/agents.json';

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
// The engine does not model ability charges or ultimate cost per agent, so these are our own
// reasonable defaults for the demo, keyed by game-data slug. Any agent not listed falls back to
// a 7-point ultimate and one charge per ability — so the cards work for every agent, not only the
// fixed Ascent comp. Session X owns ability USE; this is only the default grant to draw from.
interface AgentKit { readonly ult: number; readonly charges: Partial<Record<AbilitySlotKey, number>> }
const AGENT_KITS: Readonly<Record<string, AgentKit>> = {
  omen: { ult: 7, charges: { Ability1: 1, Ability2: 2, Grenade: 2 } },
  sova: { ult: 8, charges: { Ability1: 2, Ability2: 1, Grenade: 1 } },
  kayo: { ult: 7, charges: { Ability1: 2, Ability2: 1, Grenade: 1 } },
  killjoy: { ult: 8, charges: { Ability1: 1, Ability2: 1, Grenade: 2 } },
  jett: { ult: 7, charges: { Ability1: 2, Ability2: 1, Grenade: 2 } },
};
const DEFAULT_KIT: AgentKit = { ult: 7, charges: {} };
const SLOT_ORDER: readonly AbilitySlotKey[] = ['Ability1', 'Ability2', 'Grenade'];

export const cardNormName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

interface AgentDataRow { slug: string; name: string; role: string; abilities: Array<{ slot: string; name: string }> }
const AGENTS = agentsData as AgentDataRow[];
const agentBySlug = new Map(AGENTS.map((a) => [cardNormName(a.slug), a]));

/** The fixed Ascent comp (mirror of match-runner ASCENT_COMP / roster.ts COMP_SLUGS). */
const COMP_SLUGS = ['omen', 'sova', 'kayo', 'killjoy', 'jett'] as const;
/** Agent slug for an engine slot 1..5. */
export function agentSlugOfSlot(slot: number): string | null {
  return COMP_SLUGS[slot - 1] ?? null;
}

function roleOf(raw: string | undefined): PlayerCard['role'] {
  return raw && /^(Duelist|Initiator|Controller|Sentinel)$/.test(raw) ? (raw as PlayerCard['role']) : null;
}

/** The three non-ultimate abilities of an agent, with their default charge grant. */
export function agentSkills(agentSlug: string | null): CardSkill[] {
  const row = agentSlug ? agentBySlug.get(cardNormName(agentSlug)) : undefined;
  const kit = (agentSlug && AGENT_KITS[cardNormName(agentSlug)]) || DEFAULT_KIT;
  return SLOT_ORDER.map((key) => {
    const ab = row?.abilities.find((a) => a.slot === key);
    const max = kit.charges[key] ?? 1;
    return { slot: key, name: ab?.name ?? key, charges: max, max };
  });
}

/** Shield points a buy gives (armor already bought is folded into `armor` by playerEco). */
function shieldOf(armor: number): number {
  return armor >= 50 ? 50 : armor >= 25 ? 25 : 0;
}

/** Charges a player has used this round, by ability slot, from recorded ability events (best effort). */
function usedBySlot(round: RoundTimeline | null, playerId: string, agentSlug: string | null): Partial<Record<AbilitySlotKey, number>> {
  const out: Partial<Record<AbilitySlotKey, number>> = {};
  const uses = round?.abilities?.filter((a) => a.playerId === playerId) ?? [];
  if (uses.length === 0) return out;
  const row = agentSlug ? agentBySlug.get(cardNormName(agentSlug)) : undefined;
  for (const u of uses) {
    const id = cardNormName(u.abilityId);
    // Match the engine's ability id against a slot by its name or slot key (tolerant of id scheme).
    const slot = SLOT_ORDER.find((key) => {
      const ab = row?.abilities.find((a) => a.slot === key);
      return id.includes(key.toLowerCase()) || (ab && id.includes(cardNormName(ab.name)));
    });
    if (slot) out[slot] = (out[slot] ?? 0) + 1;
  }
  return out;
}

/** Build the card for one of a team's players at the current frame time. `over` reveals post-round eco. */
export function playerCard(frame: Frame, team: TeamSlot, slot: number, alive: boolean, kills: number, id: string): PlayerCard {
  const round = frame.round;
  const eco = playerEco(round.summary, round.prevSummary ?? null, team, slot, false);
  const agentSlug = agentSlugOfSlot(slot);
  const row = agentSlug ? agentBySlug.get(cardNormName(agentSlug)) : undefined;
  const kit = (agentSlug && AGENT_KITS[cardNormName(agentSlug)]) || DEFAULT_KIT;
  const used = usedBySlot(round, id, agentSlug);
  const skills = agentSkills(agentSlug).map((s) => ({ ...s, charges: Math.max(0, s.charges - (used[s.slot] ?? 0)) }));
  const ultPoints = Math.min(eco?.ultBefore ?? 0, kit.ult);
  return {
    slot, id, agentSlug, agentName: row?.name ?? '', role: roleOf(row?.role),
    alive, hp: alive ? 100 : 0, shield: shieldOf(eco?.armor ?? 0),
    ultPoints, ultRequired: kit.ult, ultReady: ultPoints >= kit.ult,
    skills, weapon: eco?.weapon ?? '', credits: eco?.creditsBefore ?? 0, kills,
  };
}
