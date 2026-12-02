// PROJECT V — quantify "sees through a wall" in real matches, FAITHFULLY.
//
// Installs a SightProbe so we read the engine's own positive line-of-sight decisions (with the real
// zoneId a body carries along its nav path — not a reconstructed nearestZone), classify each by the
// branch that decided it, and ask Navigator.segmentClear (the committed-geometry wall check) whether
// the real eye-line actually crosses a wall. Reports the wall-shot rate and its cause breakdown.
//
//   npx tsx tools/map-mesh/los/_quantify_wallshots.mts <Map> <matches> [own] [seedStart]
import { rosterSkills, runMatch, simulatableTeamRefs, type MatchConfig, type TeamRef } from "../../../packages/match-runner/src/index.js";
import { loadMap } from "../../../packages/spatial-engine/src/index.js";
import { setSightProbe, type SightDecision } from "../../../packages/perception-engine/src/index.js";

const mapArg = process.argv[2] ?? "Ascent";
const matches = Number(process.argv[3] ?? 20);
const own = process.argv[4] === "own";
const seedStart = Number(process.argv[5] ?? 1);

const geomId = (own ? mapArg : "ascent").toLowerCase();
const eng = loadMap(geomId as any);
const nav: any = eng.nav;

const T = simulatableTeamRefs();
const pairFor = (i: number): [TeamRef, TeamRef] => [T[(2*i)%T.length]!, T[(2*i+1)%T.length]!];

// Faithful wall test on the engine's own decision: snap each endpoint with ITS real zoneId, then
// segmentClear. (Probe fires inside the same spatial engine `eng` we loaded.)
function wallBlocked(d: SightDecision): { blocked: boolean; off: number } {
  const a = d.a.position, b = d.b.position;
  let na = nav.locateInZone(a, d.za), nb = nav.locateInZone(b, d.zb);
  if (na === null) na = nav.locate(a);
  if (nb === null) nb = nav.locate(b);
  const sc = nav.segmentClear(na, nb, a, b);
  const offA = na === null ? Infinity : Math.hypot(nav.nodePosition(na).x-a.x, nav.nodePosition(na).y-a.y);
  const offB = nb === null ? Infinity : Math.hypot(nav.nodePosition(nb).x-b.x, nav.nodePosition(nb).y-b.y);
  return { blocked: sc === false, off: Math.max(isFinite(offA)?offA:0, isFinite(offB)?offB:0) };
}

const byBranch: Record<string, {sees:number; wall:number}> = {};
let totalClear = 0, wall = 0;
let offSum = 0, offN = 0;
const offHist: Record<string,number> = { "<150":0, "150-300":0, "300-500":0, ">500":0 };
// wall% stratified by how close both endpoints are to their node: at off<40uu the real line ~ the
// node-pair line (mesh bit=1 => truly clear), so any "wall" there is a segmentClear false break.
const strat: Record<string,{n:number;wall:number}> = { "<40":{n:0,wall:0}, "40-100":{n:0,wall:0}, "100-200":{n:0,wall:0}, ">200":{n:0,wall:0} };

setSightProbe((d) => {
  if (!d.clear) return; // only positive sights can be "through a wall"
  totalClear++;
  const { blocked, off } = wallBlocked(d);
  byBranch[d.branch] ??= { sees: 0, wall: 0 };
  byBranch[d.branch]!.sees++;
  offSum += off; offN++;
  if (off < 150) offHist["<150"]++; else if (off < 300) offHist["150-300"]++; else if (off < 500) offHist["300-500"]++; else offHist[">500"]++;
  const sk = off < 40 ? "<40" : off < 100 ? "40-100" : off < 200 ? "100-200" : ">200";
  strat[sk]!.n++; if (blocked) strat[sk]!.wall++;
  if (blocked) { wall++; byBranch[d.branch]!.wall++; }
});

for (let i = 0; i < matches; i++) {
  const [teamA, teamB] = pairFor(i);
  const config: MatchConfig = { teamA, teamB, map: mapArg, seed: seedStart + i, ...(own ? { geometry: "own" as const } : {}) };
  runMatch(config);
}
setSightProbe(null);

console.log(`\n=== ${mapArg}${own?" (own geometry)":" (ascent geometry)"}  matches=${matches} seeds ${seedStart}..${seedStart+matches-1} ===`);
console.log(`positive line-of-sight decisions: ${totalClear}`);
console.log(`WALL SHOTS (real eye-line crosses a wall): ${wall}  (${(wall/Math.max(1,totalClear)*100).toFixed(2)}% of positive sights)`);
console.log(`mean endpoint off-roadmap dist: ${(offSum/Math.max(1,offN)).toFixed(0)}uu   hist: ${JSON.stringify(offHist)}`);
console.log(`cause breakdown (branch :: positive-sights, wall-shots, wall%, share-of-wall):`);
for (const [br, v] of Object.entries(byBranch).sort((a,b)=>b[1].wall-a[1].wall)) {
  console.log(`  ${br.padEnd(14)} sights=${String(v.sees).padStart(8)}  wall=${String(v.wall).padStart(7)}  (${(v.wall/Math.max(1,v.sees)*100).toFixed(2)}%)  share=${(v.wall/Math.max(1,wall)*100).toFixed(1)}%`);
}
console.log(`wall% by endpoint-off-roadmap closeness (at <40uu the line ~ the clear node-pair line):`);
for (const [k,v] of Object.entries(strat)) console.log(`  off ${k.padEnd(8)} n=${String(v.n).padStart(7)}  wall=${String(v.wall).padStart(6)}  (${(v.wall/Math.max(1,v.n)*100).toFixed(2)}%)`);
