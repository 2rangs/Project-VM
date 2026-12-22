// Eco-utility diagnostic (docs/handoff/abilities2.md §7.4, PV9-A): why defence ecos steal full buys
// with abilities on. Measures, for VCT-tier eco-vs-full rounds (the gate's economy_matchup cell):
//   - defence utility budget: credits spent on utility (paid) and the ability casts by family,
//   - flash-through coverage: watched enemy-smoke exits and the share covered by a flash on the watcher.
//   npx tsx tools/data-validator/scripts/eco-utility-diag.mts --matches 40 [--seed-start 1] [--no-mechanics]
//     [--no-comp-select] [--tuning JSON]
// Heavy for many matches. Report-only — never judged.
import { runMatch, simulatableTeamRefs, type MatchConfig } from "../../../packages/match-runner/src/index.ts";
import effects from "../../../packages/game-data/data/ability-effects.json" with { type: "json" };

const argv = process.argv.slice(2);
const arg = (k: string, d: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1]! : d; };
const matches = Number(arg("matches", "40"));
const seedStart = Number(arg("seed-start", "1"));
const mechanics = !argv.includes("--no-mechanics");
const noCompSelect = argv.includes("--no-comp-select");
const ecoUtility = argv.includes("--eco-utility");
const flashCombat = argv.includes("--flash-combat");
const tuning = argv.includes("--tuning") ? JSON.parse(arg("tuning", "{}")) : null;
const teams = simulatableTeamRefs();
const sideOf = (id: string | undefined): "attack" | "defense" => (String(id).startsWith("atk") ? "attack" : "defense");

// abilityId -> family bin (for binning defence casts in eco rounds).
const binOf = new Map<string, "smoke" | "flash" | "molly" | "recon" | "other">();
for (const e of effects as Array<{ abilityId: string; effectTypes?: string[] }>) {
  const t = new Set(e.effectTypes ?? []);
  const bin = t.has("smoke") || t.has("wall") ? "smoke"
    : t.has("flash") || t.has("concuss") ? "flash"
    : t.has("molly") || t.has("fire") || t.has("slow") ? "molly"
    : t.has("recon") ? "recon" : "other";
  binOf.set(e.abilityId, bin);
}

type Cell = {
  n: number; atkWin: number; defUtilCredits: number;
  casts: Record<string, number>; // family -> count
  detail: Record<string, number>; // abilityId -> count
  freeAllCasts: number; totalCasts: number; // casts in rounds where every defender util credit was 0
  reasons: Record<string, number>;
};
const mk = (): Cell => ({ n: 0, atkWin: 0, defUtilCredits: 0, casts: {}, detail: {}, freeAllCasts: 0, totalCasts: 0, reasons: {} });
const cells: Record<string, Cell> = { "full/eco": mk(), "eco/full": mk() };
// Smoke-exit coverage in the failing cell (full attack vs eco defence).
const exit = { watched: { n: 0, atkWin: 0, flashCovered: 0 }, open: { n: 0, atkWin: 0 } };
const choke = { n: 0, atkWin: 0 };

for (let i = 0; i < matches; i++) {
  const a = teams[(2 * i) % teams.length]!, b = teams[(2 * i + 1) % teams.length]!;
  const cfg: MatchConfig = {
    teamA: a, teamB: b, map: "Ascent", seed: seedStart + i, traceEngagements: true,
    enableAbilities: true, ...(mechanics ? { abilityMechanics: true } : {}),
    ...(noCompSelect ? { compSelection: false } : {}),
    ...(ecoUtility ? { ecoUtility: true } : {}),
    ...(flashCombat ? { flashCombat: true } : {}),
    ...(tuning ? { tuning } : {}),
  };
  const m = runMatch(cfg);
  for (const r of m.rounds) {
    if (r.phase === "pistol") continue;
    const defSlot = r.attacker === "A" ? "B" : "A";
    const atkTier = r.buys[r.attacker].vctTier, defTier = r.buys[defSlot].vctTier;
    const key = atkTier === "full" && defTier === "eco" ? "full/eco" : atkTier === "eco" && defTier === "full" ? "eco/full" : null;
    if (!key) continue;
    const c = cells[key]!;
    c.n++;
    c.atkWin += r.winnerSide === "attack" ? 1 : 0;
    c.reasons[r.reason] = (c.reasons[r.reason] ?? 0) + 1;
    const defBuys = r.buys[defSlot].players;
    for (const pb of defBuys) c.defUtilCredits += pb.utility;
    const defUtilZero = defBuys.every((pb) => pb.utility === 0);
    for (const e of r.events) {
      if (e.kind !== "abilityUsed" || sideOf(e.actor) !== "defense") continue;
      const id = String(e.detail);
      const fam = binOf.get(id) ?? "other";
      c.casts[fam] = (c.casts[fam] ?? 0) + 1;
      c.detail[id] = (c.detail[id] ?? 0) + 1;
      c.totalCasts++;
      if (defUtilZero) c.freeAllCasts++;
    }
    if (key === "full/eco") {
      let first = true;
      for (const g of r.engagements ?? []) {
        if (!g.winnerSide) continue;
        const aw = g.winnerSide === "attack" ? 1 : 0;
        if (first) { first = false; choke.n++; choke.atkWin += aw; }
        if (g.smokeExit?.attacker) {
          if (g.smokeExit.watched) { exit.watched.n++; exit.watched.atkWin += aw; if (g.defenderFlashedMs > 0) exit.watched.flashCovered++; }
          else { exit.open.n++; exit.open.atkWin += aw; }
        }
      }
    }
  }
}

const rate = (w: number, n: number) => +(w / Math.max(1, n)).toFixed(3);
const out: Record<string, unknown> = { matches, seedStart, mechanics, compSelect: !noCompSelect };
for (const [k, c] of Object.entries(cells)) {
  out[k] = {
    n: c.n, atkWin: rate(c.atkWin, c.n), defWin: rate(c.n - c.atkWin, c.n),
    defUtilCreditsPerRound: +(c.defUtilCredits / Math.max(1, c.n)).toFixed(1),
    defCastsPerRound: { smoke: rate(c.casts.smoke ?? 0, c.n), flash: rate(c.casts.flash ?? 0, c.n), molly: rate(c.casts.molly ?? 0, c.n), recon: rate(c.casts.recon ?? 0, c.n) },
    freeChargeCastShare: rate(c.freeAllCasts, c.totalCasts),
    reasons: Object.fromEntries(Object.entries(c.reasons).map(([rk, v]) => [rk, rate(v, c.n)])),
    topDefCasts: Object.fromEntries(Object.entries(c.detail).sort((x, y) => y[1] - x[1]).slice(0, 8)),
  };
}
out["full/eco smoke-exit"] = {
  watched: { n: exit.watched.n, atkWin: rate(exit.watched.atkWin, exit.watched.n), flashCoveredShare: rate(exit.watched.flashCovered, exit.watched.n) },
  open: { n: exit.open.n, atkWin: rate(exit.open.atkWin, exit.open.n) },
  firstChoke: { n: choke.n, atkWin: rate(choke.atkWin, choke.n) },
};
console.log(JSON.stringify(out, null, 1));
