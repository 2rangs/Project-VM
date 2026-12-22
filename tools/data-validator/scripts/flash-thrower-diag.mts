// Flash-thrower diagnostic (docs/handoff/abilities2.md §9.5-1, PV9 flash-thrower): why the
// smoke-exit blind WANT fires but the flash is never thrown (watched-exit coverage stays 0%).
// Installs the team-engine blind-want diagnostic sink and bins every blind want by outcome:
//   cast | no_flash_carried | timing_gate | out_of_range | all_busy_or_fighting
// split by whether the want is a flashCombat smoke-exit ungate (§9.5-1) or an ordinary exposure.
//   npx tsx tools/data-validator/scripts/flash-thrower-diag.mts --matches 20 [--seed-start 161]
//     [--no-comp-select] [--no-eco-utility] [--tuning JSON]
// Heavy for many matches. Report-only — never judged.
import { runMatch, simulatableTeamRefs, type MatchConfig } from "../../../packages/match-runner/src/index.ts";
import { setBlindWantDiag, type BlindWantDiag } from "../../../packages/team-engine/src/index.ts";

const argv = process.argv.slice(2);
const arg = (k: string, d: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1]! : d; };
const matches = Number(arg("matches", "20"));
const seedStart = Number(arg("seed-start", "161"));
const noCompSelect = argv.includes("--no-comp-select");
const ecoUtility = !argv.includes("--no-eco-utility");
const tuning = argv.includes("--tuning") ? JSON.parse(arg("tuning", "{}")) : null;
const teams = simulatableTeamRefs();

type Bin = Record<BlindWantDiag["outcome"], number>;
const mk = (): Bin => ({ cast: 0, no_flash_carried: 0, timing_gate: 0, out_of_range: 0, all_busy_or_fighting: 0 });
const smokeExit = mk();
const ordinary = mk();
// Timing detail: eta distribution for smoke-exit wants (to see how far off the FLASH_HOLD_MARGIN cut is).
const etaBuckets: Record<string, number> = { "<=750": 0, "750-1250": 0, "1250-1750": 0, "1750-2250": 0, "2250-4000": 0, ">4000": 0, "inf": 0 };
const etaVals: number[] = [];

setBlindWantDiag((d) => {
  (d.smokeExit ? smokeExit : ordinary)[d.outcome]++;
  if (d.smokeExit) {
    const e = d.etaMs;
    if (!Number.isFinite(e)) { etaBuckets.inf!++; return; }
    etaVals.push(e);
    const k = e <= 750 ? "<=750" : e <= 1250 ? "750-1250" : e <= 1750 ? "1250-1750" : e <= 2250 ? "1750-2250" : e <= 4000 ? "2250-4000" : ">4000";
    etaBuckets[k]!++;
  }
});

// Downstream: of smoke-exit engagements, how many had the defender (watcher) actually blinded.
// Split by round economy and by watched / open, to see where the wants actually land.
type Cov = { n: number; flashed: number; atkWin: number };
const mkc = (): Cov => ({ n: 0, flashed: 0, atkWin: 0 });
const cov = {
  allWatched: mkc(), allOpen: mkc(),
  feWatched: mkc(), feOpen: mkc(),
};
let feRounds = 0, allRounds = 0;

for (let i = 0; i < matches; i++) {
  const a = teams[(2 * i) % teams.length]!, b = teams[(2 * i + 1) % teams.length]!;
  const cfg: MatchConfig = {
    teamA: a, teamB: b, map: "Ascent", seed: seedStart + i, traceEngagements: true,
    enableAbilities: true, abilityMechanics: true, flashCombat: true,
    ...(noCompSelect ? { compSelection: false } : {}),
    ...(ecoUtility ? { ecoUtility: true } : {}),
    ...(tuning ? { tuning } : {}),
  };
  const m = runMatch(cfg);
  for (const r of m.rounds) {
    if (r.phase === "pistol") continue;
    allRounds++;
    const defSlot = r.attacker === "A" ? "B" : "A";
    const atkTier = r.buys[r.attacker].vctTier, defTier = r.buys[defSlot].vctTier;
    const fe = atkTier === "full" && defTier === "eco";
    if (fe) feRounds++;
    for (const g of r.engagements ?? []) {
      if (!g.winnerSide || !g.smokeExit?.attacker) continue;
      const aw = g.winnerSide === "attack" ? 1 : 0, fl = g.defenderFlashedMs > 0 ? 1 : 0;
      const buckets = g.smokeExit.watched
        ? (fe ? [cov.allWatched, cov.feWatched] : [cov.allWatched])
        : (fe ? [cov.allOpen, cov.feOpen] : [cov.allOpen]);
      for (const c of buckets) { c.n++; c.flashed += fl; c.atkWin += aw; }
    }
  }
}
setBlindWantDiag(null);

const pct = (b: Bin) => {
  const tot = Object.values(b).reduce((s, v) => s + v, 0);
  return { total: tot, ...Object.fromEntries(Object.entries(b).map(([k, v]) => [k, `${v} (${((100 * v) / Math.max(1, tot)).toFixed(1)}%)`])) };
};
console.log(JSON.stringify({
  matches, seedStart, compSelect: !noCompSelect, ecoUtility,
  "smoke-exit wants": pct(smokeExit),
  "smoke-exit eta (ms)": etaBuckets,
  "smoke-exit eta stats": etaVals.length ? { n: etaVals.length, min: Math.min(...etaVals), median: etaVals.slice().sort((a, b) => a - b)[Math.floor(etaVals.length / 2)], max: Math.max(...etaVals) } : null,
  "ordinary blind wants": pct(ordinary),
  rounds: { all: allRounds, fullEco: feRounds },
  "smoke-exit engagement coverage": Object.fromEntries(Object.entries(cov).map(([k, c]) => [k, {
    n: c.n, defenderFlashedShare: +(c.flashed / Math.max(1, c.n)).toFixed(3), atkWin: +(c.atkWin / Math.max(1, c.n)).toFixed(3),
  }])),
}, null, 1));
