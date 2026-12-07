// The match's real comps (both teams), handed down the live view / review so every agent tag, card
// and icon names the agent that team actually fields. No provider (or null) → the fixed comp, which
// is what replays recorded before the engine reported comps were played with (matchday/comps.ts).
import { createContext, useContext } from 'react';
import { compOf, type CompTeam, type MatchComps } from '../../matchday/comps.ts';

export const CompsContext = createContext<MatchComps | null>(null);

/** A team's five agents (lineup order = engine slot order) from the nearest provider. */
export function useTeamComp(team: CompTeam): readonly string[] {
  return compOf(useContext(CompsContext), team);
}
