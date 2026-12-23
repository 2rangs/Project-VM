// Pistol attribute-channel decomposition (docs/handoff/abilities2.md §11; follows §10.4).
//
// §10.4 found ESTIMATES ON lifts skill-ON pistol attack-win +0.085 (0.525 → 0.610) in seg2, with util
// cast counts ~unchanged — so the lift is attribute amplification, not buying. This attributes that
// lift to the individual attrHook channels that ESTIMATES feeds, by selectively zeroing each channel's
// per-point coefficient while keeping ESTIMATES ON (so the estimated spread is present but a given
// channel cannot act on it). attrHooks is default ON; a Partial<AttrHookParams> on tuning.attrHooks
// overrides only the named coefficients (resolveAttrHooks merges onto DEFAULT_ATTR_HOOKS).
//
//   npx tsx tools/data-validator/scripts/pistol-attr-diag.mts --matches 160 [--seed-start 161] [--max-rounds 1]
//
// --max-rounds 1 plays only round 1 (the attack/defence pistol of that seed; RNG at round 1 is identical
// to the full match, so the round-1 pistol is byte-identical) for a ~12× speedup during decomposition.
// Heavy. Report-only — never judged.
import { runMatch, simulatableTeamRefs, type MatchConfig } from "../../../packages/match-runner/src/index.ts";
import { setEngineEstimates } from "../../../packages/game-data/src/index.ts";
import { DEFAULT_ATTR_HOOKS, type AttrHookParams } from "../../../packages/round-simulator/src/attr-hooks.ts";

const argv = process.argv.slice(2);
const arg = (k: string, d: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1]! : d; };
const matches = Number(arg("matches", "160"));
const seedStart = Number(arg("seed-start", "161"));
const maxRounds = argv.includes("--max-rounds") ? Number(arg("max-rounds", "0")) : undefined;
const teams = simulatableTeamRefs();
const sideOf = (id: string | undefined): "attack" | "defense" => (String(id).startsWith("atk") ? "attack" : "defense");

const D = DEFAULT_ATTR_HOOKS;
// A deep clone of the defaults with the named coefficients overridden to 0.
const zero = (patch: Partial<AttrHookParams> & { combat?: Partial<AttrHookParams["combat"]> }): Partial<AttrHookParams> => ({
  ...D, ...patch,
  combat: {
    spray: { ...D.combat.spray, ...(patch.combat?.spray ?? {}) },
    legs: { ...D.combat.legs, ...(patch.combat?.legs ?? {}) },
    counterStrafe: { ...D.combat.counterStrafe, ...(patch.combat?.counterStrafe ?? {}) },
  },
});
const noCombat = zero({
  combat: { spray: { ...D.combat.spray, perPoint: 0 }, legs: { ...D.combat.legs, perPoint: 0, perPitchDeg: 0 }, counterStrafe: { ...D.combat.counterStrafe, perPoint: 0 } },
});

type Variant = { label: string; estimates: boolean; attrHooks?: boolean | Partial<AttrHookParams> };
const allVariants: Variant[] = [
  { label: "estOff(ref)", estimates: false },                                          // attrHooks inert (raw→0.6)
  { label: "full", estimates: true },                                                  // default attrHooks ON
  { label: "noUtilRadius", estimates: true, attrHooks: zero({ utilityRadiusPerPoint: 0 }) },
  { label: "noMasteryWindup", estimates: true, attrHooks: zero({ masteryWindupPerPoint: 0 }) },
  { label: "noAbilityTerms", estimates: true, attrHooks: zero({ utilityRadiusPerPoint: 0, masteryWindupPerPoint: 0 }) },
  { label: "noCombat", estimates: true, attrHooks: noCombat },
  { label: "noAttrHooks", estimates: true, attrHooks: false },                         // ESTIMATES non-attrHook channels only (gameSense etc.)
];
const want = argv.includes("--variants") ? new Set(arg("variants", "").split(",")) : null;
const variants = want ? allVariants.filter((v) => want.has(v.label)) : allVariants;

type Acc = { n: number; atkWin: number; atkUtil: number; defUtil: number; reasons: Record<string, number> };
const mk = (): Acc => ({ n: 0, atkWin: 0, atkUtil: 0, defUtil: 0, reasons: {} });

const out: Record<string, unknown> = { matches, seedStart, maxRounds: maxRounds ?? "full" };
for (const v of variants) {
  setEngineEstimates(v.estimates);
  const acc = mk();
  for (let i = 0; i < matches; i++) {
    const a = teams[(2 * i) % teams.length]!, b = teams[(2 * i + 1) % teams.length]!;
    const cfg: MatchConfig = {
      teamA: a, teamB: b, map: "Ascent", seed: seedStart + i,
      enableAbilities: true, abilityMechanics: true, ecoUtility: true,
      ...(maxRounds ? { maxRounds } : {}),
      ...(v.attrHooks !== undefined ? { tuning: { attrHooks: v.attrHooks } } : {}),
    };
    const m = runMatch(cfg);
    for (const r of m.rounds) {
      if (r.phase !== "pistol") continue;
      acc.n++;
      acc.atkWin += r.winnerSide === "attack" ? 1 : 0;
      acc.reasons[r.reason] = (acc.reasons[r.reason] ?? 0) + 1;
      for (const e of r.events ?? []) {
        if (e.kind !== "abilityUsed") continue;
        if (sideOf(e.actor) === "attack") acc.atkUtil++; else acc.defUtil++;
      }
    }
  }
  const rate = (w: number, n: number) => +(w / Math.max(1, n)).toFixed(3);
  out[v.label] = {
    n: acc.n, atkWin: rate(acc.atkWin, acc.n),
    atkUtilPerRound: +(acc.atkUtil / Math.max(1, acc.n)).toFixed(2), defUtilPerRound: +(acc.defUtil / Math.max(1, acc.n)).toFixed(2),
    reasons: Object.fromEntries(Object.entries(acc.reasons).map(([k, c]) => [k, rate(c, acc.n)])),
  };
}
setEngineEstimates(true);
console.log(JSON.stringify(out, null, 1));
