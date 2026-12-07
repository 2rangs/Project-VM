// Slot-target options for the import wizard: which key an imported model should fill. Characters and
// first-person arms can target a specific AGENT (요원별) or a role fallback; weapons a class; ability
// props an ability kind, optionally scoped to one agent ("jett:smoke"). Agent list comes from game-data
// (read-only), keyed by the lowercased slug the cams resolve with (CamStage3D.agentSlugOfSlot).
import agents from '../../../../../../packages/game-data/data/agents.json';
import { FIXED_COMP } from '../../matchday/comps.ts';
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

// ★ = the fixed comp (the fallback every old replay shows). Matches now field per-map comps (any agent;
// matchday/comps.ts), so every agent's row and per-agent targets are useful — ★ only orders the list.
const liveComp = new Set<string>(FIXED_COMP.map((s) => s.toLowerCase()));

/** Character / first-person target keys: every agent (per-agent), then the four role fallbacks. The
 *  fixed comp's agents are flagged ★ (the fallback comp); per-map comps can field any of them. */
export function agentTargets(): TargetOption[] {
  const perAgent = AGENTS.map((a) => ({ value: a.slug, label: `${a.name} (${a.slug})`, live: liveComp.has(a.slug) }));
  const roles = ROLE_KEYS.map((r) => ({ value: r, label: `역할: ${ROLE_LABEL[r]}` }));
  return [...perAgent, ...roles];
}

/** Weapon target keys: the weapon classes (a specific weapon id can still be typed by the user). */
export function weaponTargets(): TargetOption[] {
  const ids = Object.entries(WEAPON_IDS).map(([id, c]) => ({ value: id, label: `${id} (${c})` }));
  return [...WEAPON_CLASSES.map((c) => ({ value: c, label: `분류: ${c}` })), ...ids];
}

/** Prop/ability target keys: a bare ability kind, plus per-agent variants for the live comp agents. */
export function propTargets(): TargetOption[] {
  const base: TargetOption[] = PROP_SLOT_KEYS.map((k) => ({ value: k, label: k }));
  const perAgent: TargetOption[] = [];
  for (const slug of liveComp) for (const k of PROP_SLOT_KEYS) if (k !== 'spike') perAgent.push({ value: `${slug}:${k}`, label: `${slug} · ${k}`, live: true });
  return [...base, ...perAgent];
}

export const LIVE_COMP_SLUGS = [...liveComp];
