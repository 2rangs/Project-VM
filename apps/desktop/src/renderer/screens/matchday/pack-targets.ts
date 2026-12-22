// Slot-target options for the import wizard: which key an imported model should fill. Characters and
// first-person arms can target a specific AGENT (요원별) or a role fallback; weapons a class; ability
// props an ability kind, optionally scoped to one agent ("jett:smoke"). Agent list comes from game-data
// (read-only), keyed by the lowercased slug the cams resolve with (CamStage3D.agentSlugOfSlot).
import agents from '../../../../../../packages/game-data/data/agents.json';
import { FIXED_COMP, flatAgent } from '../../matchday/comps.ts';
import { WEAPON_CLASSES } from './models.ts';
import { PROP_SLOT_KEYS } from './model-packs.ts';
import { WEAPON_IDS } from './pack-import.ts';

export interface TargetOption { readonly value: string; readonly label: string; readonly live?: boolean }

const ROLE_KEYS = ['duelist', 'initiator', 'controller', 'sentinel'] as const;
const ROLE_LABEL: Record<string, string> = { duelist: '듀얼리스트', initiator: '이니시에이터', controller: '컨트롤러', sentinel: '센티넬' };

/** Agents as {slug,name,role}, slug lowercased to match the runtime resolution key. */
export const AGENTS: ReadonlyArray<{ slug: string; name: string; role: string }> =
  (agents as Array<{ slug: string; name: string; role: string }>)
    .map((a) => ({ slug: a.slug.toLowerCase(), name: a.name, role: a.role.toLowerCase() }))
    .sort((a, b) => a.name.localeCompare(b.name));

/** The ★ set every target helper flags "live": the agents of the current / selected match comp
 *  (matchday/recent-comps.ts), so the import wizard surfaces the agents actually in play. Passed in by
 *  the caller; defaults to the fixed comp when no match has been played/selected yet. */
export const FIXED_COMP_SLUGS: readonly string[] = FIXED_COMP.map(flatAgent);
const liveSet = (live: readonly string[] | undefined): Set<string> =>
  new Set((live && live.length ? live : FIXED_COMP_SLUGS).map(flatAgent));

/** Character / first-person target keys: every agent (per-agent), then the four role fallbacks. The
 *  live comp's agents are flagged ★ (current / selected match); per-map comps can field any of them. */
export function agentTargets(live?: readonly string[]): TargetOption[] {
  const star = liveSet(live);
  const perAgent = AGENTS.map((a) => ({ value: a.slug, label: `${a.name} (${a.slug})`, live: star.has(a.slug) }));
  const roles = ROLE_KEYS.map((r) => ({ value: r, label: `역할: ${ROLE_LABEL[r]}` }));
  return [...perAgent, ...roles];
}

/** Weapon target keys: the weapon classes (a specific weapon id can still be typed by the user). */
export function weaponTargets(): TargetOption[] {
  const ids = Object.entries(WEAPON_IDS).map(([id, c]) => ({ value: id, label: `${id} (${c})` }));
  return [...WEAPON_CLASSES.map((c) => ({ value: c, label: `분류: ${c}` })), ...ids];
}

/** Prop/ability target keys: a bare ability kind, plus per-agent variants for the live comp agents. */
export function propTargets(live?: readonly string[]): TargetOption[] {
  const base: TargetOption[] = PROP_SLOT_KEYS.map((k) => ({ value: k, label: k }));
  const perAgent: TargetOption[] = [];
  for (const slug of liveSet(live)) for (const k of PROP_SLOT_KEYS) if (k !== 'spike') perAgent.push({ value: `${slug}:${k}`, label: `${slug} · ${k}`, live: true });
  return [...base, ...perAgent];
}

/** The fixed comp's slugs — the ★ fallback when no match has been played (kept for callers / tests). */
export const LIVE_COMP_SLUGS = [...FIXED_COMP_SLUGS];
