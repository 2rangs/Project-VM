// Pistol attribute-channel decomposition, PAIRED (docs/handoff/abilities2.md §11).
//
// Same as pistol-attr-diag but variance-reduced: every variant is run on the SAME seed per match, so
// the round-1 pistol differs between variants only where the attrHook/estimates change actually flips
// an outcome. We report, per variant, the attack-win rate AND — paired against `full` — the flip
// counts (def→atk minus atk→def), which isolate each channel's causal effect with far less variance
// than comparing two independent aggregate rates.
//
//   npx tsx tools/data-validator/scripts/pistol-paired-diag.mts --matches 160 [--seed-start 161]
//
// Round-1 pistol only (maxRounds 1) for speed; report-only, never judged.
import { runMatch, simulatableTeamRefs, type MatchConfig } from "../../../packages/match-runner/src/index.ts";
import { setEngineEstimates } from "../../../packages/game-data/src/index.ts";
import { DEFAULT_ATTR_HOOKS, type AttrHookParams } from "../../../packages/round-simulator/src/attr-hooks.ts";

const argv = process.argv.slice(2);
const arg = (k: string, d: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1]! : d; };
const matches = Number(arg("matches", "160"));
const seedStart = Number(arg("seed-start", "161"));
const teams = simulatableTeamRefs();

const D = DEFAULT_ATTR_HOOKS;
const withCombat = (p: Partial<AttrHookParams>): Partial<AttrHookParams> => ({
  ...D, ...p,
  combat: { spray: { ...D.combat.spray }, legs: { ...D.combat.legs }, counterStrafe: { ...D.combat.counterStrafe } },
});
const noCombat = withCombat({});
noCombat.combat = { spray: { ...D.combat.spray, perPoint: 0 }, legs: { ...D.combat.legs, perPoint: 0, perPitchDeg: 0 }, counterStrafe: { ...D.combat.counterStrafe, perPoint: 0 } };

type Variant = { label: string; estimates: boolean; attrHooks?: boolean | Partial<AttrHookParams> };
const variants: Variant[] = [
  { label: "estOff(ref)", estimates: false },
  { label: "full", estimates: true },
  { label: "noAttrHooks", estimates: true, attrHooks: false },               // base-ESTIMATES channels only
  { label: "noAbilityTerms", estimates: true, attrHooks: withCombat({ utilityRadiusPerPoint: 0, masteryWindupPerPoint: 0 }) },
  { label: "noCombat", estimates: true, attrHooks: noCombat },
  { label: "onlyCombat", estimates: true, attrHooks: withCombat({ coverPerPoint: 0, offAngleMsPerPoint: 0, lurkQuietPerPoint: 0, utilityRadiusPerPoint: 0, masteryWindupPerPoint: 0 }) },
];

const win = new Map<string, number[]>(); // label -> per-match round1 attack-win (1/0/-1 none)
for (const v of variants) win.set(v.label, []);

for (let i = 0; i < matches; i++) {
  const a = teams[(2 * i) % teams.length]!, b = teams[(2 * i + 1) % teams.length]!;
  for (const v of variants) {
    setEngineEstimates(v.estimates);
    const cfg: MatchConfig = {
      teamA: a, teamB: b, map: "Ascent", seed: seedStart + i, maxRounds: 1,
      enableAbilities: true, abilityMechanics: true, ecoUtility: true,
      ...(v.attrHooks !== undefined ? { tuning: { attrHooks: v.attrHooks } } : {}),
    };
    const m = runMatch(cfg);
    const r = m.rounds.find((x) => x.phase === "pistol");
    win.get(v.label)!.push(r ? (r.winnerSide === "attack" ? 1 : 0) : -1);
  }
}
setEngineEstimates(true);

const base = win.get("full")!;
const rate = (xs: number[]) => +(xs.filter((x) => x === 1).length / Math.max(1, xs.filter((x) => x >= 0).length)).toFixed(3);
const out: Record<string, unknown> = { matches, seedStart, maxRounds: 1 };
for (const v of variants) {
  const xs = win.get(v.label)!;
  // paired vs full: among matches where both decided, count flips
  let toAtk = 0, toDef = 0, same = 0;
  for (let i = 0; i < xs.length; i++) {
    if (xs[i]! < 0 || base[i]! < 0) continue;
    if (xs[i] === base[i]) same++;
    else if (xs[i] === 1) toAtk++; else toDef++;
  }
  out[v.label] = { atkWin: rate(xs), vsFull: { flipsToAtk: toAtk, flipsToDef: toDef, net: toAtk - toDef, same } };
}
console.log(JSON.stringify(out, null, 1));
