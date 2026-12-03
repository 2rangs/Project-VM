// PROJECT V — mechanism decomposition of the wallSight ON attack collapse (0.51 -> 0.33 on Ascent).
// Runs real-roster matches OFF vs ON with engagement tracing, and breaks the opening-duel / round
// outcome down by first-contact ownership, distance, pre-aim, info/trade, peeker advantage, and
// spike phase — to locate WHERE and WHY attack loses, without touching any constant.
//
//   npx tsx tools/map-mesh/los/decompose-wall-sight.mts <Map> <matches> [own] [seedStart]
import { runMatch, simulatableTeamRefs, type MatchConfig, type TeamRef } from "../../../packages/match-runner/src/index.js";

const mapArg = process.argv[2] ?? "Ascent";
const matches = Number(process.argv[3] ?? 30);
const own = process.argv[4] === "own";
const seedStart = Number(process.argv[5] ?? 1);
const T = simulatableTeamRefs();
const pairFor = (i: number): [TeamRef, TeamRef] => [T[(2*i)%T.length]!, T[(2*i+1)%T.length]!];

interface Agg {
  rounds: number; attackWins: number;
  duels: number;
  first: { attacker: number; defender: number; mutual: number };
  firstWin: { attacker: number; defender: number; mutual: number }; // duels won by attack given firstSight owner
  atkPreAim: number; defPreAim: number; atkMoving: number; defMoving: number;
  atkInfo: number; atkCross: number; defCross: number;
  distSum: number; distN: number; distBucket: Record<string, number>;
  phase: Record<string, number>; phaseAtkWin: Record<string, number>;
  openingAtkWin: number; openingN: number; // first duel of each round
}
function mkAgg(): Agg { return { rounds:0, attackWins:0, duels:0, first:{attacker:0,defender:0,mutual:0}, firstWin:{attacker:0,defender:0,mutual:0}, atkPreAim:0, defPreAim:0, atkMoving:0, defMoving:0, atkInfo:0, atkCross:0, defCross:0, distSum:0, distN:0, distBucket:{}, phase:{}, phaseAtkWin:{}, openingAtkWin:0, openingN:0 }; }

function run(wallSight: boolean, attackPreaim = false, entryTrade = false): Agg {
  const g = mkAgg();
  for (let i = 0; i < matches; i++) {
    const [teamA, teamB] = pairFor(i);
    const cfg: MatchConfig = { teamA, teamB, map: mapArg, seed: seedStart + i, traceEngagements: true, ...(own ? { geometry: "own" as const } : {}), ...(wallSight ? { wallSight: true } : {}), ...(attackPreaim ? { attackPreaim: true } : {}), ...(entryTrade ? { entryTrade: true } : {}) };
    const m = runMatch(cfg);
    for (const r of m.rounds) {
      g.rounds++;
      if (r.winnerSide === "attack") g.attackWins++;
      const engs = (r as any).engagements as any[] | undefined;
      if (!engs || !engs.length) continue;
      engs.forEach((e, idx) => {
        g.duels++;
        g.first[e.firstSight as "attacker"|"defender"|"mutual"]++;
        if (e.winnerSide === "attack") g.firstWin[e.firstSight as "attacker"|"defender"|"mutual"]++;
        if (e.attackerPreAim) g.atkPreAim++;
        if (e.defenderPreAim) g.defPreAim++;
        if (e.attackerMoving) g.atkMoving++;
        if (e.defenderMoving) g.defMoving++;
        if (e.info?.attacker) g.atkInfo++;
        if (e.crossfire?.attacker) g.atkCross++;
        if (e.crossfire?.defender) g.defCross++;
        const d = e.distanceMeters ?? 0; g.distSum += d; g.distN++;
        const db = d < 8 ? "<8m" : d < 15 ? "8-15m" : d < 25 ? "15-25m" : ">25m";
        g.distBucket[db] = (g.distBucket[db] ?? 0) + 1;
        const ph = e.spikePhase ?? "none"; g.phase[ph] = (g.phase[ph] ?? 0) + 1;
        if (e.winnerSide === "attack") g.phaseAtkWin[ph] = (g.phaseAtkWin[ph] ?? 0) + 1;
        if (idx === 0) { g.openingN++; if (e.winnerSide === "attack") g.openingAtkWin++; }
      });
    }
  }
  return g;
}

function pct(a: number, b: number) { return (a / Math.max(1, b) * 100).toFixed(1) + "%"; }
function report(label: string, g: Agg) {
  console.log(`\n### ${label}  (rounds=${g.rounds}, duels=${g.duels})`);
  console.log(`attack round win: ${pct(g.attackWins, g.rounds)}   opening-duel attack win: ${pct(g.openingAtkWin, g.openingN)} (n=${g.openingN})`);
  console.log(`duels/round: ${(g.duels/Math.max(1,g.rounds)).toFixed(1)}   mean first-contact dist: ${(g.distSum/Math.max(1,g.distN)).toFixed(1)}m`);
  console.log(`first-sight owner: attacker ${pct(g.first.attacker,g.duels)} | defender ${pct(g.first.defender,g.duels)} | mutual ${pct(g.first.mutual,g.duels)}`);
  console.log(`  attack-win | given attacker-first ${pct(g.firstWin.attacker,g.first.attacker)} | defender-first ${pct(g.firstWin.defender,g.first.defender)} | mutual ${pct(g.firstWin.mutual,g.first.mutual)}`);
  console.log(`attacker preAim ${pct(g.atkPreAim,g.duels)} | defender preAim ${pct(g.defPreAim,g.duels)} | attacker moving ${pct(g.atkMoving,g.duels)} | defender moving ${pct(g.defMoving,g.duels)}`);
  console.log(`attacker info(called) ${pct(g.atkInfo,g.duels)} | attacker crossfired ${pct(g.atkCross,g.duels)} | defender crossfired ${pct(g.defCross,g.duels)}`);
  console.log(`dist buckets: ${JSON.stringify(g.distBucket)}`);
  const phs = Object.keys(g.phase).sort((a,b)=>g.phase[b]!-g.phase[a]!);
  console.log(`spike phase (duels, attack-win%): ${phs.map(p=>`${p}=${g.phase[p]}(${pct(g.phaseAtkWin[p]??0,g.phase[p]!)})`).join(" | ")}`);
}

console.log(`=== ${mapArg}${own?" own":""}  ${matches} matches, seeds ${seedStart}.. ===`);
const off = run(false); report("wallSight OFF", off);
const on = run(true); report("wallSight ON", on);
const lv = process.argv.includes("--levers");
const onPre = process.argv.includes("--preaim") ? run(true, true) : null;
if (onPre) report("wallSight ON + attackPreaim", onPre);
const onTrade = lv ? run(true, false, true) : null;
if (onTrade) report("wallSight ON + entryTrade", onTrade);
const onBoth = lv ? run(true, true, true) : null;
if (onBoth) report("wallSight ON + attackPreaim + entryTrade", onBoth);
const aw = (g: Agg) => g.attackWins/g.rounds, ow = (g: Agg) => g.openingAtkWin/g.openingN;
const rec = (g: Agg|null, metric: (x:Agg)=>number) => g ? `${(metric(g)-metric(on))/(metric(off)-metric(on))*100>=0?"recovers ":""}${((metric(g)-metric(on))/(metric(off)-metric(on))*100).toFixed(0)}%` : "";
console.log(`\n### summary — attack round win / opening-duel win  (gap recovery vs OFF baseline)`);
console.log(`OFF                        ${(aw(off)*100).toFixed(1)}% / ${(ow(off)*100).toFixed(1)}%`);
console.log(`ON (wallSight)             ${(aw(on)*100).toFixed(1)}% / ${(ow(on)*100).toFixed(1)}%   (Δ ${((aw(on)-aw(off))*100).toFixed(1)}pp / ${((ow(on)-ow(off))*100).toFixed(1)}pp)`);
if (onPre) console.log(`ON + attackPreaim          ${(aw(onPre)*100).toFixed(1)}% / ${(ow(onPre)*100).toFixed(1)}%   (attack ${rec(onPre,aw)}, opening ${rec(onPre,ow)})`);
if (onTrade) console.log(`ON + entryTrade            ${(aw(onTrade)*100).toFixed(1)}% / ${(ow(onTrade)*100).toFixed(1)}%   (attack ${rec(onTrade,aw)}, opening ${rec(onTrade,ow)})`);
if (onBoth) console.log(`ON + attackPreaim+trade    ${(aw(onBoth)*100).toFixed(1)}% / ${(ow(onBoth)*100).toFixed(1)}%   (attack ${rec(onBoth,aw)}, opening ${rec(onBoth,ow)})`);
