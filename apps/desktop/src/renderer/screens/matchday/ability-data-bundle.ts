// App-facing ability lookup: builds the index from the committed @pv/game-data effect bundle and
// resolves an engine ability id to its kind / radius / duration / per-agent style. The pure logic and
// the agent style table live in ./ability-data.ts (unit-tested); this thin layer only wires the JSON.
import abilityEffects from '../../../../../../packages/game-data/data/ability-effects.json';
import { ABILITY_LIFE_MS, type AbilityKind } from './models.ts';
import {
  buildAbilityIndex, lookupAbility, styleFor, buildAbilityNameIndex, lookupAbilityByName,
  type AbilityEffectRow, type AbilityIndex, type AbilityInfo, type AbilityStyle, type AbilityNameIndex, type AbilitySubject,
} from './ability-data.ts';

const INDEX: AbilityIndex = buildAbilityIndex(abilityEffects as AbilityEffectRow[]);
const NAME_INDEX: AbilityNameIndex = buildAbilityNameIndex(abilityEffects as AbilityEffectRow[]);

/** Resolve a dumped skill-model folder/file name ("owl-drone") to its casting agent + placeholder kind,
 *  for the model-import wizard. Null when the name matches no known ability. */
export function abilitySubjectForName(rawName: string | null | undefined): AbilitySubject | null {
  return lookupAbilityByName(NAME_INDEX, rawName);
}

/** Resolve an engine ability id ("<slug>:<slot>") to its game-data info, or null when unknown. */
export function abilityInfoFor(abilityId: string | null | undefined): AbilityInfo | null {
  return lookupAbility(INDEX, abilityId);
}

/** Fallback effect radius (metres) per kind, used only when game-data has no radiusMeters for an ability. */
const RADIUS_FALLBACK_M: Readonly<Record<AbilityKind, number>> = { smoke: 4, wall: 4.5, area: 4.5, flash: 1.5, orb: 1 };

/** Effect radius in metres: the game-data value when present, else a per-kind default. */
export function abilityRadiusM(info: AbilityInfo | null, kind: AbilityKind): number {
  return info?.radiusM ?? RADIUS_FALLBACK_M[kind];
}

/**
 * Prop lifetime in ms. For smoke / wall / area the game-data duration IS the on-map lifetime, so we use
 * it. For flash / orb the game-data "duration" is a gameplay effect (blind / device time), not how long
 * the burst should be drawn, so those keep the short placeholder default.
 */
export function abilityLifeMs(info: AbilityInfo | null, kind: AbilityKind): number {
  if (kind === 'flash' || kind === 'orb') return ABILITY_LIFE_MS[kind];
  return info?.durationMs ?? ABILITY_LIFE_MS[kind];
}

/** The placeholder kind for an engine ability id (replaces the broken keyword heuristic for real ids). */
export function abilityKindForId(abilityId: string | null | undefined, fallback: AbilityKind): AbilityKind {
  return abilityInfoFor(abilityId)?.kind ?? fallback;
}

/** Resolved style + geometry for an ability use, ready for the 2D tokens and 3D volumes. */
export interface ResolvedAbility {
  readonly info: AbilityInfo | null;
  readonly kind: AbilityKind;
  readonly style: AbilityStyle;
  readonly radiusM: number;
  readonly lifeMs: number;
}

/**
 * Resolve one ability use. `agentSlug` is the caster's agent (for the per-agent style); it falls back
 * to the id's own slug when the caller does not know the comp. `kindHint` (from the old heuristic) is
 * used only when the id is unknown to game-data.
 */
export function resolveAbility(abilityId: string | null | undefined, agentSlug: string | null | undefined, kindHint: AbilityKind): ResolvedAbility {
  const info = abilityInfoFor(abilityId);
  const kind = info?.kind ?? kindHint;
  const slug = agentSlug || info?.agentSlug || '';
  return { info, kind, style: styleFor(slug, kind), radiusM: abilityRadiusM(info, kind), lifeMs: abilityLifeMs(info, kind) };
}
