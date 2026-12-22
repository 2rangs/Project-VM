// The agents of the most recent / currently selected match comp (both teams), persisted so screens
// outside a live match can target them — the model import wizard stars (★) these so the user kits the
// agents they will actually see, rather than the old fixed five. localStorage, safe without storage;
// pure fallback to the fixed comp when nothing has been played/selected yet. Flattened slugs (comps.ts
// flatAgent), deduplicated, in play order (team A then team B's extras).
import { FIXED_COMP, flatAgent } from './comps.ts';

const KEY = 'pv-recent-comp-agents';

/** Remember the agents in play this match (both teams). Ignores empty / malformed input. */
export function saveRecentComps(agents: Iterable<string> | null | undefined): void {
  if (!agents) return;
  const flat = [...new Set([...agents].map(flatAgent).filter(Boolean))];
  if (flat.length === 0) return;
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(flat)); } catch { /* no storage */ }
}

/** The remembered comp agents (flattened slugs), else the fixed comp. */
export function loadRecentComps(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) {
      const v = JSON.parse(raw) as unknown;
      if (Array.isArray(v)) {
        const flat = [...new Set(v.filter((x): x is string => typeof x === 'string').map(flatAgent).filter(Boolean))];
        if (flat.length) return flat;
      }
    }
  } catch { /* fall through */ }
  return FIXED_COMP.map(flatAgent);
}
