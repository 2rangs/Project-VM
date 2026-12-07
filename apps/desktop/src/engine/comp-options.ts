// [comps] A team's comp options for a map, for the tactics / series pre-match pickers: the engine's
// own scoring and draw (match-runner teamCompOptions — the five the AI would field with this seed and
// salt, and every candidate with its probability), the agents the engine can field at all, and
// validateComp of a proposed five. Shared by the bundled engine host (op `comp.options`).
import { teamCompOptions, validateComp, fieldableAgent } from '../../../../packages/match-runner/src/index.ts';
import type { RosterPlayer } from '../../../../packages/match-runner/src/teams.ts';
import { listAgents } from '../../../../packages/game-data/src/index.ts';
import { deriveSeed } from '../../../../packages/round-simulator/src/rng.ts';
import type { CompOptionsRequest, CompOptionsView } from '../shared/ipc.ts';

let fieldable: CompOptionsView['fieldable'] | null = null;

export function compOptions(req: CompOptionsRequest): CompOptionsView {
  fieldable ??= listAgents()
    .filter((a) => fieldableAgent(a.slug))
    .map((a) => ({ slug: a.slug, name: a.name, role: a.role ?? '' }))
    .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
  const choice = teamCompOptions({ teamId: req.teamId, map: req.map, ...(req.roster ? { roster: req.roster as RosterPlayer[] } : {}), seed: req.seedKey ? deriveSeed(req.seed, req.seedKey) : req.seed, salt: req.salt });
  let validated: CompOptionsView['validated'];
  if (req.validate) {
    try { validated = { ok: true, agents: validateComp(req.validate) }; } catch (e) { validated = { ok: false, error: (e as Error).message }; }
  }
  return {
    pick: choice ? [...choice.agents] : null,
    candidates: (choice?.candidates ?? []).map((c) => ({ agents: [...c.agents], kind: c.kind, utility: c.utility, probability: c.probability, fit: c.fit, meta: c.meta, proven: c.proven, winRate: c.winRate })),
    temperature: choice?.temperature ?? null,
    fieldable: fieldable ?? [],
    ...(validated ? { validated } : {}),
  };
}
