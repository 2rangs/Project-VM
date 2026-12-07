// Headless multi-season career sim (career depth gate): N seasons on the quick estimate with the
// manager's club run by a simple autopilot (answers every question with its first option, rejects
// bids for its players, plays its own matches by the quick estimate). Reports per season: roster
// turnover, the starters' CA distribution drift, budget sanity, the transfer market and the
// career-depth layer's activity (negotiations are the manager's, so this run has none; requests,
// promises and intakes do happen).
//   npx tsx tools/career/multi-season.mts [seasons=3] [seed=2026] [baseline]
//   baseline: AI clubs without intent (club/ai-intent.ts AI_INTENT_SWITCH off), for comparison.
// The AI numbers exclude the manager's club (reported apart as `user`).
// Heavy: run through /Users/yi-rang/ProjectV-assets/tools/heavy-run.sh.
import { worldFromGameData, mapRecordsFromGameData } from '../../packages/career/src/game-data.ts';
import {
  answerInbox, batchOf, continueCareer, newCareer, quickSeries, recordResult, regionTeams, seriesRequest, setMapRecords,
  AI_INTENT_SWITCH, turnover, worldSnapshot, type WorldSnapshot,
} from '../../packages/career/src/index.ts';

const seasons = Number(process.argv[2] ?? 3);
const seed = Number(process.argv[3] ?? 2026);
const baseline = process.argv[4] === 'baseline';
AI_INTENT_SWITCH.enabled = !baseline;
setMapRecords(mapRecordsFromGameData());
const w = worldFromGameData(seed);
const c = newCareer(w, { seed, manager: { name: 'autopilot', nationality: 'kr' }, userTeamId: regionTeams(w, 'pacific')[3]! });
const sim = batchOf(quickSeries);
const snaps: WorldSnapshot[] = [worldSnapshot(c.world)];
const perSeason: Array<Record<string, unknown>> = [];
const t0 = Date.now();
let stops = 0;
for (let s = 0; s < seasons; s++) {
  const startSeason = c.world.season;
  const ts = Date.now();
  for (;;) {
    const r = await continueCareer(c, sim);
    stops += 1;
    if (r.stop === 'seasonEnd') break;
    if (r.stop === 'message') for (const m of r.items!) answerInbox(c, m.id, m.ref?.offerId ? 'reject' : m.options![0]!.id);
    if (r.stop === 'matchDay') { const q = seriesRequest(c, r.fixture!); recordResult(c, q.fixtureId, { ...quickSeries(q, c), source: 'user', lineups: { home: q.home.lineup, away: q.away.lineup } }); }
  }
  // The season transition (development, intake, the next circuit); answer what it posts.
  while (c.world.season === startSeason) {
    const r = await continueCareer(c, sim);
    stops += 1;
    if (c.world.season > startSeason) { if (r.stop === 'message') for (const m of r.items!) answerInbox(c, m.id, m.ref?.offerId ? 'reject' : m.options![0]!.id); break; }
    if (r.stop === 'message') { for (const m of r.items!) answerInbox(c, m.id, m.ref?.offerId ? 'reject' : m.options![0]!.id); continue; }
    if (r.stop === 'matchDay') { const q = seriesRequest(c, r.fixture!); recordResult(c, q.fixtureId, { ...quickSeries(q, c), source: 'user', lineups: { home: q.home.lineup, away: q.away.lineup } }); continue; }
  }
  const snap = worldSnapshot(c.world);
  const prev = snaps[snaps.length - 1]!;
  snaps.push(snap);
  const tr = (c.world.club?.transfers ?? []).filter((x) => x.season === startSeason);
  const byKind: Record<string, number> = {};
  for (const x of tr) byKind[x.kind] = (byKind[x.kind] ?? 0) + 1;
  const depth = c.world.club?.depth;
  perSeason.push({
    season: startSeason,
    seconds: Number(((Date.now() - ts) / 1000).toFixed(1)),
    turnover: turnover(prev, snap),
    caStarters: snap.ca,
    caDrift: { mean: Number((snap.ca.mean - snaps[0]!.ca.mean).toFixed(1)), p90: Number((snap.ca.p90 - snaps[0]!.ca.p90).toFixed(1)), p10: Number((snap.ca.p10 - snaps[0]!.ca.p10).toFixed(1)) },
    starterAge: snap.age.meanStarter,
    rosterSize: snap.rosterSize,
    money: snap.money,
    freeAgents: snap.freeAgents,
    user: snap.user,
    market: { moves: tr.length, byKind, fees: tr.reduce((sum, x) => sum + x.fee, 0) },
    depth: { requests: depth?.requests.length ?? 0, promiseRecord: depth?.promiseRecord, intake: depth?.intake?.prospects.length ?? 0 },
  });
}
console.log(JSON.stringify({ seasons, seed, baseline, start: { ca: snaps[0]!.ca, money: snaps[0]!.money, rosterSize: snaps[0]!.rosterSize }, perSeason, totalSeconds: Number(((Date.now() - t0) / 1000).toFixed(1)), continueStops: stops }, null, 2));
