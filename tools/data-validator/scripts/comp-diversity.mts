// Comp-choice diversity (report-only): over every simulatable team × seeds, how concentrated the
// chosen comps are per map, next to the real international team-map distribution (map-comps.json).
//   npx tsx tools/data-validator/scripts/comp-diversity.mts [--seeds 4] [--tuning JSON]
import { getMapComps, normalizeAgentSlug } from "../../../packages/game-data/src/index.ts";
import { simulatableTeamRefs, teamCompOptions } from "../../../packages/match-runner/src/index.ts";

const a: Record<string, string> = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i]!.startsWith("--")) a[process.argv[i]!.slice(2)] = process.argv[i + 1] && !process.argv[i + 1]!.startsWith("--") ? process.argv[++i]! : "true";
const seeds = Number(a.seeds ?? 4);
const tuning = a.tuning ? JSON.parse(a.tuning) : undefined;
const teams = simulatableTeamRefs();
const key = (c: readonly string[]) => [...c].map(normalizeAgentSlug).sort().join(",");
for (const map of ["Ascent", "Lotus", "Split", "Haven", "Bind", "Sunset", "Abyss"]) {
  const counts = new Map<string, number>();
  let n = 0;
  for (const t of teams) for (let s = 1; s <= seeds; s++) {
    const c = teamCompOptions({ teamId: t.id, map, seed: s * 7919, salt: "A", ...(tuning ? { tuning } : {}) });
    if (!c) continue;
    const k = key(c.agents);
    counts.set(k, (counts.get(k) ?? 0) + 1);
    n++;
  }
  const sorted = [...counts.values()].sort((x, y) => y - x);
  const hhi = sorted.reduce((s, x) => s + (x / n) ** 2, 0);
  const real = getMapComps(map);
  const rTot = real?.teamMaps ?? 0;
  const rTop = real?.topComps?.[0]?.maps ?? 0;
  // Same-seed opponents: how often two different teams pick the same five (seed 1).
  let same = 0, pairs = 0;
  for (let i = 0; i + 1 < teams.length; i += 2) {
    const x = teamCompOptions({ teamId: teams[i]!.id, map, seed: 7919, salt: "A", ...(tuning ? { tuning } : {}) });
    const y = teamCompOptions({ teamId: teams[i + 1]!.id, map, seed: 7919, salt: "B", ...(tuning ? { tuning } : {}) });
    if (x && y) { pairs++; if (key(x.agents) === key(y.agents)) same++; }
  }
  console.log(`${map.padEnd(7)} sim: ${counts.size} comps, top share ${(sorted[0]! / n).toFixed(2)}, HHI ${hhi.toFixed(3)}, same-comp pairs ${same}/${pairs} | real: top share ${rTot ? (rTop / rTot).toFixed(2) : "-"} (${rTop}/${rTot})`);
}
