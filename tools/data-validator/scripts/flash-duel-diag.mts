// Flash-duel diagnostic (docs/handoff/abilities2.md §8.4, PV9 flash-combat): how deterministic is a
// flashed duel, and does the head-turn / fade model actually vary the outcome? Measures, over the
// skill-on gate config (compSelection + abilities + ability-mechanics + eco-utility by default):
//   - flashed-duel outcome: when exactly one side is blinded at contact, the win rate of the side
//     that is NOT blinded (the "flasher advantage"), split by which side was blinded;
//   - blind-remaining distribution at contact (how much of the flash actually lands in a fight) and
//     the win rate per blind bucket — if the turn-away/fade model works, low buckets are common and
//     their outcome is near 50/50;
//   - the same cells by economy matchup (full/eco, full/full, semi/semi) so we can see which gate
//     cell the flash determinism is driving.
//   npx tsx tools/data-validator/scripts/flash-duel-diag.mts --matches 40 [--seed-start 1]
//     [--no-comp-select] [--no-eco-utility] [--flash-combat] [--tuning JSON]
// Heavy for many matches. Report-only — never judged.
import { runMatch, simulatableTeamRefs, type MatchConfig } from "../../../packages/match-runner/src/index.ts";

const argv = process.argv.slice(2);
const arg = (k: string, d: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1]! : d; };
const matches = Number(arg("matches", "40"));
const seedStart = Number(arg("seed-start", "1"));
const noCompSelect = argv.includes("--no-comp-select");
const noEcoUtility = argv.includes("--no-eco-utility");
const flashCombat = argv.includes("--flash-combat");
const tuning = argv.includes("--tuning") ? JSON.parse(arg("tuning", "{}")) : null;
const teams = simulatableTeamRefs();

type Bucket = { n: number; flasherWin: number };
const mk = (): Bucket => ({ n: 0, flasherWin: 0 });
// blind-remaining buckets (ms) at the moment of contact
const BK = [0, 150, 300, 600, 1000, 1500, 2500, 1e9];
const blindBuckets: Record<string, Bucket> = {};
for (let i = 0; i < BK.length - 1; i++) blindBuckets[`${BK[i]}-${BK[i + 1] === 1e9 ? "inf" : BK[i + 1]}`] = mk();
const bucketKey = (ms: number) => {
  for (let i = 0; i < BK.length - 1; i++) if (ms >= BK[i]! && ms < BK[i + 1]!) return `${BK[i]}-${BK[i + 1] === 1e9 ? "inf" : BK[i + 1]}`;
  return "0-150";
};

// overall: duels where exactly one side is blinded
const bySide = { defenderBlind: mk(), attackerBlind: mk() }; // flasherWin = the non-blinded side won
// by economy cell (attacker tier / defender tier), among flashed duels
const byCell: Record<string, Bucket> = { "full/eco": mk(), "eco/full": mk(), "full/full": mk(), "semi/semi": mk(), "other": mk() };
// initial experienced blind at the pop (abilityUsed.blindMs, needs abilityLanding) — the aggregate to
// check against VCT flash_blind_experienced 0.56–0.72 s (no-fit sanity, not a judged gate).
const expBlind: number[] = [];
// per-round: does the round's winner correlate with "who flashed whom"
let flashedDuels = 0, totalDecisiveDuels = 0;
// disengage: when blinded, how often does the duel end in disengage (the blinded side backed off)
const disengage = { blindN: 0, blindDisengaged: 0 };

for (let i = 0; i < matches; i++) {
  const a = teams[(2 * i) % teams.length]!, b = teams[(2 * i + 1) % teams.length]!;
  const cfg: MatchConfig = {
    teamA: a, teamB: b, map: "Ascent", seed: seedStart + i, traceEngagements: true,
    enableAbilities: true, abilityMechanics: true, abilityLanding: true,
    ...(noCompSelect ? { compSelection: false } : {}),
    ...(noEcoUtility ? {} : { ecoUtility: true }),
    ...(flashCombat ? { flashCombat: true } : {}),
    ...(tuning ? { tuning } : {}),
  } as MatchConfig;
  const m = runMatch(cfg);
  for (const r of m.rounds) {
    for (const e of (r.events ?? [])) {
      if (e.kind === "abilityUsed" && typeof (e as { blindMs?: number }).blindMs === "number") expBlind.push((e as { blindMs: number }).blindMs);
    }
    const defSlot = r.attacker === "A" ? "B" : "A";
    const atkTier = r.buys[r.attacker].vctTier, defTier = r.buys[defSlot].vctTier;
    const cellKey = `${atkTier}/${defTier}`;
    const cell = byCell[cellKey] ?? byCell["other"]!;
    for (const g of (r.engagements ?? [])) {
      if (!g.winnerSide) continue;
      totalDecisiveDuels++;
      const atkBlind = g.attackerFlashedMs > 0;
      const defBlind = g.defenderFlashedMs > 0;
      if (atkBlind === defBlind) continue; // only duels where exactly one side is blinded
      flashedDuels++;
      const blindMs = defBlind ? g.defenderFlashedMs : g.attackerFlashedMs;
      const flasherWon = defBlind ? (g.winnerSide === "attack") : (g.winnerSide === "defense");
      const bk = blindBuckets[bucketKey(blindMs)]!;
      bk.n++; if (flasherWon) bk.flasherWin++;
      const side = defBlind ? bySide.defenderBlind : bySide.attackerBlind;
      side.n++; if (flasherWon) side.flasherWin++;
      cell.n++; if (flasherWon) cell.flasherWin++;
      disengage.blindN++; if (g.disengaged) disengage.blindDisengaged++;
    }
  }
}

const rate = (w: number, n: number) => +(w / Math.max(1, n)).toFixed(3);
const fmt = (b: Bucket) => ({ n: b.n, flasherWin: rate(b.flasherWin, b.n) });
const pct = (arr: number[], q: number) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]!; };
const mean = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
const out = {
  config: { matches, seedStart, compSelect: !noCompSelect, ecoUtility: !noEcoUtility, flashCombat },
  totals: { decisiveDuels: totalDecisiveDuels, flashedDuels, flashedShare: rate(flashedDuels, totalDecisiveDuels) },
  bySide: { defenderBlind: fmt(bySide.defenderBlind), attackerBlind: fmt(bySide.attackerBlind) },
  byBlindRemainingMs: Object.fromEntries(Object.entries(blindBuckets).map(([k, v]) => [k, fmt(v)])),
  byEconomyCell: Object.fromEntries(Object.entries(byCell).map(([k, v]) => [k, fmt(v)])),
  blindedDisengageShare: rate(disengage.blindDisengaged, disengage.blindN),
  // initial experienced blind at the pop (s): VCT flash_blind_experienced band is 0.56–0.72 s.
  experiencedBlindS: { n: expBlind.length, mean: +(mean(expBlind) / 1000).toFixed(3), p50: +(pct(expBlind, 0.5) / 1000).toFixed(3), p90: +(pct(expBlind, 0.9) / 1000).toFixed(3) },
};
console.log(JSON.stringify(out, null, 1));
