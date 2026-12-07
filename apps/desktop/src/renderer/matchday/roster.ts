// Real roster handles for the two teams on the live match screen.
//
// The match-runner fields the FIRST FIVE players of a team's game-data roster, in roster order,
// as engine slots 1..5 (atk1..5 / def1..5 depending on the side). This mirrors that mapping so a
// monitor can say "s0m" instead of "atk3". The roster file is read from @pv/game-data (read-only
// import, so the order always matches the engine); handles come from the desktop's names file.
import rosters from '../../../../../packages/game-data/data/rosters.json';
import playerNames from '../../data/player_names.json';
import agents from '../../../../../packages/game-data/data/agents.json';

const handleById = new Map<string, string>(
  (playerNames as { players: Array<{ playerId: string; handle: string }> }).players.map((p) => [p.playerId, p.handle]),
);

/** Handles for engine slots 1..5 of a team (falls back to P1..P5 for unknown teams/players). */
export function rosterHandles(teamId: string | undefined): string[] {
  const roster = teamId ? (rosters as Record<string, Array<{ playerId: string }>>)[teamId] : undefined;
  return Array.from({ length: 5 }, (_, i) => {
    const id = roster?.[i]?.playerId;
    return (id && handleById.get(id)) || `P${i + 1}`;
  });
}

/** game-data player ids of a team's first `count` rostered players (the slots the engine fields). */
export function rosterPlayerIds(teamId: string | undefined, count = 5): string[] {
  const roster = teamId ? (rosters as Record<string, Array<{ playerId: string }>>)[teamId] : undefined;
  return (roster ?? []).slice(0, count).map((r) => r.playerId);
}

/**
 * The default agent each engine slot plays. Mirrors @pv/match-runner `ASCENT_COMP` (both teams field
 * this fixed comp unless MatchConfig.compSelection / comps is set; slot i plays agent i). With either
 * set, the engine reports each team's real comp (session state / run result `comps`) — pass it to
 * agentOfSlot. TODO(ui follow-up): LiveMatch / CamStage3D / cards still read this constant.
 */
export const COMP_SLUGS = ['omen', 'sova', 'kayo', 'killjoy', 'jett'] as const;

export interface SlotAgent { readonly name: string; readonly role: 'Duelist' | 'Initiator' | 'Controller' | 'Sentinel' }
const FALLBACK: Record<string, SlotAgent> = { kayo: { name: 'KAY/O', role: 'Initiator' } };
const agentBySlug = new Map((agents as Array<{ slug: string; name: string; role: string }>).map((a) => [a.slug.replace(/[^a-z]/g, ''), a]));

/**
 * Agent name and role for engine slot 1..5 (name from game-data, never translated). `comp` is the
 * team's real comp for the map (engine state / result `comps[team]`, seat order = slot order —
 * match-runner MatchConfig.compSelection / comps); omitted → the fixed comp.
 */
export function agentOfSlot(slot: number, comp: readonly string[] = COMP_SLUGS): SlotAgent | null {
  const slug = comp[slot - 1]?.replace(/[^a-z]/g, '');
  if (!slug) return null;
  const a = agentBySlug.get(slug);
  if (a && /^(Duelist|Initiator|Controller|Sentinel)$/.test(a.role)) return { name: a.name, role: a.role as SlotAgent['role'] };
  return FALLBACK[slug] ?? null;
}

/** Role of an agent by name or slug (game-data), for agent-pool chips; null when unknown. */
export function agentRole(nameOrSlug: string): SlotAgent['role'] | null {
  const key = nameOrSlug.toLowerCase().replace(/[^a-z]/g, '');
  const a = agentBySlug.get(key) ?? [...agentBySlug.values()].find((x) => x.name.toLowerCase().replace(/[^a-z]/g, '') === key);
  if (a && /^(Duelist|Initiator|Controller|Sentinel)$/.test(a.role)) return a.role as SlotAgent['role'];
  return key === 'kayo' ? 'Initiator' : null;
}
