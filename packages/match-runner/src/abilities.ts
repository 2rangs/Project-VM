/**
 * Ability wiring from @pv/game-data (PV-1) into the round-simulator's AbilityCatalog + per-player
 * loadouts (Stage 2 of the runMatchRound migration).
 *
 * game-data's `getAbilityEffects(agent)` returns records whose `slot` (Ability1/Ability2/Grenade/
 * Ultimate), `effectTypes` and `params` match the ability-engine's CatalogEffectRecord field for
 * field, so `abilitySpecFromCatalog` converts each directly. Both teams run a fixed, standard
 * Ascent composition (a richer per-roster comp selection is a later pass). Abilities give the
 * policy real utility (smokes/flashes/recon) to deploy on execute and retake.
 */
import { getAbilityEffects, getAgent } from "@pv/game-data";
import {
  abilitySpecFromCatalog,
  buildAbilityCatalog,
  type AbilityCatalog,
} from "@pv/ability-engine";
import type { RoundAbilityLoadout, LoadoutAbilitySlot } from "@pv/round-simulator";

/** A standard Ascent comp (controller/initiator×2/sentinel/duelist); all exist in game-data. */
export const ASCENT_COMP: readonly string[] = ["omen", "sova", "kayo", "killjoy", "jett"];

/**
 * Agent-slug → lowercased tactical role (controller / initiator / duelist / sentinel) from
 * game-data, for the identity a heard ability cast carries (utility-intel). null when unknown.
 */
export function agentRoleOf(agentId: string): string | null {
  return getAgent(agentId)?.role?.toLowerCase() ?? null;
}

type RawEffect = { abilityId: string; slot: string; charges?: number };

/** game-data slot (Ability1/Ability2/Grenade/Ultimate) → loadout slot (basic/signature/ultimate). */
function loadoutSlot(slot: string): LoadoutAbilitySlot {
  if (slot === "Ultimate") return "ultimate";
  if (slot === "Ability2") return "signature"; // the recharging signature ability (heuristic)
  return "basic"; // Ability1 / Grenade
}

/**
 * Default starting charges per slot (provisional; a basic/signature has 1–2, ult tracked by points).
 *
 * NOTE (session X, ability-usage analysis): VALORANT's placeable utility is really mostly TWO
 * charges (Omen Dark Cover, Jett Cloudburst, Sova Shock Bolt, Killjoy Nanoswarm, KAY/O FLASH/drive;
 * see datasets/community/abilities.json group=ability_charges). Giving those their real 2 charges
 * WAS tried and measured: it makes the cast counts realistic but REGRESSES the gate — attack win
 * rate 0.522 -> 0.555 (out of band) and detonations rise, because the combat model treats a flashed
 * duel as a near-certain loss (188/188), so more flashes just make the attack too strong. Real
 * charge counts are therefore held back until the flash combat is de-deterministic (fade phase /
 * turn-away). See docs/research/ABILITY_USAGE.md §7 backlog #1. Keeping the flat 1 for now.
 */
function defaultCharges(slot: LoadoutAbilitySlot): number {
  return slot === "ultimate" ? 0 : 1;
}

/** An agent's ability effect families (effectType list across all its abilities), for the comp budget. */
export function effectFamiliesOf(agent: string): readonly string[] {
  return getAbilityEffects(agent).flatMap((e) => (e as unknown as { effectTypes?: readonly string[] }).effectTypes ?? []);
}

/** Build one AbilityCatalog spanning every agent in the comp (keyed by abilityId). */
export function loadAbilityCatalog(comp: readonly string[] = ASCENT_COMP): AbilityCatalog {
  const specs = comp.flatMap((agent) =>
    getAbilityEffects(agent).map((e) => abilitySpecFromCatalog(e as never)),
  );
  return buildAbilityCatalog(specs);
}

/** Per-player ability loadout for an agent: one entry per ability, slotted and charged. */
export function agentAbilityLoadout(agent: string): RoundAbilityLoadout[] {
  return getAbilityEffects(agent).map((e): RoundAbilityLoadout => {
    const raw = e as unknown as RawEffect;
    const slot = loadoutSlot(raw.slot);
    return { abilityId: raw.abilityId, slot, charges: defaultCharges(slot) };
  });
}
