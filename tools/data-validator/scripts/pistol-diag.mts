// Pistol diagnostic (docs/handoff/abilities2.md §9.5-2): why pistol attack-win is high (0.588) with
// skill ON + ESTIMATES ON in seg2, when skill OFF passes. Compares pistol attack-win across the
// knobs that §9.5-2 named (skill, ESTIMATES, eco-utility) and bins the mechanism:
//   - attack util casts per pistol round, defence util casts,
//   - first-engagement attack-win (the opening duel that usually decides a pistol),
//   - round-end reasons.
//   npx tsx tools/data-validator/scripts/pistol-diag.mts --matches 160 [--seed-start 161]
// Heavy. Report-only — never judged. Toggled by PV_ENGINE_ESTIMATES in the environment per variant.
import { runMatch, simulatableTeamRefs, type MatchConfig } from "../../../packages/match-runner/src/index.ts";
import { setEngineEstimates } from "../../../packages/game-data/src/index.ts";

const argv = process.argv.slice(2);
const arg = (k: string, d: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1]! : d; };
const matches = Number(arg("matches", "160"));
const seedStart = Number(arg("seed-start", "161"));
const trace = argv.includes("--trace"); // traceEngagements is very heavy; off by default (drops firstEngAtkWin)
const teams = simulatableTeamRefs();
const sideOf = (id: string | undefined): "attack" | "defense" => (String(id).startsWith("atk") ? "attack" : "defense");

type Variant = { label: string; estimates: boolean; abilities: boolean; mechanics: boolean; ecoUtility: boolean };
const allVariants: Variant[] = [
  { label: "skillOff+est", estimates: true, abilities: false, mechanics: false, ecoUtility: false },
  { label: "skillOn+estOff", estimates: false, abilities: true, mechanics: true, ecoUtility: true },
  { label: "skillOn+estOn", estimates: true, abilities: true, mechanics: true, ecoUtility: true },
];
// --variants a,b to restrict (default all three).
const want = argv.includes("--variants") ? new Set(arg("variants", "").split(",")) : null;
const variants = want ? allVariants.filter((v) => want.has(v.label)) : allVariants;

type Acc = { n: number; atkWin: number; atkUtil: number; defUtil: number; firstN: number; firstAtkWin: number; reasons: Record<string, number> };
const mk = (): Acc => ({ n: 0, atkWin: 0, atkUtil: 0, defUtil: 0, firstN: 0, firstAtkWin: 0, reasons: {} });

const out: Record<string, unknown> = { matches, seedStart };
for (const v of variants) {
  setEngineEstimates(v.estimates);
  const acc = mk();
  for (let i = 0; i < matches; i++) {
    const a = teams[(2 * i) % teams.length]!, b = teams[(2 * i + 1) % teams.length]!;
    const cfg: MatchConfig = {
      teamA: a, teamB: b, map: "Ascent", seed: seedStart + i, ...(trace ? { traceEngagements: true } : {}),
      ...(v.abilities ? { enableAbilities: true } : {}),
      ...(v.mechanics ? { abilityMechanics: true } : {}),
      ...(v.ecoUtility ? { ecoUtility: true } : {}),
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
      const first = (r.engagements ?? []).find((g) => g.winnerSide);
      if (first) { acc.firstN++; acc.firstAtkWin += first.winnerSide === "attack" ? 1 : 0; }
    }
  }
  const rate = (w: number, n: number) => +(w / Math.max(1, n)).toFixed(3);
  out[v.label] = {
    n: acc.n, atkWin: rate(acc.atkWin, acc.n),
    atkUtilPerRound: +(acc.atkUtil / Math.max(1, acc.n)).toFixed(2), defUtilPerRound: +(acc.defUtil / Math.max(1, acc.n)).toFixed(2),
    firstEngAtkWin: rate(acc.firstAtkWin, acc.firstN),
    reasons: Object.fromEntries(Object.entries(acc.reasons).map(([k, c]) => [k, rate(c, acc.n)])),
  };
}
setEngineEstimates(true);
console.log(JSON.stringify(out, null, 1));
