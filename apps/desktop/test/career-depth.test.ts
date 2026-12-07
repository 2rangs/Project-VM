// Desktop career depth: the negotiation panel's actions (talks open → counter → accept / walk
// away), AI-bid haggling, the transfer list, the dynamics view (hierarchy, cliques, requests),
// youth (intake rows with potential ranges, tryouts), and that the career save keeps it all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildDesktopWorld, deserializeCareer, negotiationUtility, newCareer, serializeCareer, suggestedTerms, type DesktopFixtures } from '../src/renderer/career/world.ts';
import {
  acceptCounter, academyRows, answerRequest, dynamicsView, intakeView, isListed, openingFor, personalityView, propose, startTalks, startTryout,
  talksFor, toggleListed, tryoutCandidates, tryouts, walkAway,
} from '../src/renderer/career/depth.ts';

const json = (f: string) => JSON.parse(readFileSync(new URL(`../src/data/${f}`, import.meta.url), 'utf8'));
const FIX: DesktopFixtures = {
  ratings: json('player_ratings.json'), names: json('player_names.json'), teams: json('team_names.json'),
  rosters: json('rosters.json'), reservedHandles: json('reserved_handles.json'),
};
const newGame = () => {
  const w = buildDesktopWorld(FIX, 2026);
  const team = Object.values(w.teams).find((t) => t.name === 'NRG')!;
  return newCareer(w, { seed: 2026, manager: { name: 'T', nationality: 'us' }, userTeamId: team.teamId });
};

test('talks with a free agent: a low opening gets a counter package, accepting it signs him', () => {
  const c = newGame();
  const uid = c.userTeamId;
  while (c.world.teams[uid]!.roster.length >= 7) c.world.teams[uid]!.roster.pop();
  const p = Object.values(c.world.players).filter((x) => x.status === 'free' && x.hasRatings && x.region === c.world.teams[uid]!.region).sort((a, b) => (b.ca ?? 0) - (a.ca ?? 0))[0]!;
  const open = openingFor(c.world, p.playerId, 'free');
  let lo = 1000; let hi = 5_000_000;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; const u = negotiationUtility(c.world, p, 'free', uid, { ...open, wage: mid }); if (u.total >= u.need) hi = mid; else lo = mid; }
  const r = startTalks(c.world, p.playerId, 'free', { ...open, wage: Math.round(0.85 * hi / 1000) * 1000 });
  assert.equal(r.error, null);
  const n = talksFor(r.world, p.playerId)!;
  assert.equal(n.status, 'open');
  assert.ok(n.counter, 'the agent counters');
  const a = acceptCounter(r.world, n.id);
  assert.equal(talksFor(a.world, p.playerId)!.status, 'completed');
  assert.equal(a.world.players[p.playerId]!.teamId, uid);
  const pv = personalityView(a.world, p);
  for (const v of [pv.ambition, pv.loyalty, pv.greed]) assert.ok(v >= 1 && v <= 20);
});

test('walking away and proposing on closed talks', () => {
  const c = newGame();
  const p = Object.values(c.world.players).find((x) => x.status === 'free' && x.hasRatings)!;
  const r = startTalks(c.world, p.playerId, 'free', { fee: 0, wage: 1000, years: 2 });
  const n = talksFor(r.world, p.playerId)!;
  if (n.status !== 'open') return;
  const w2 = walkAway(r.world, n.id);
  assert.equal(talksFor(w2, p.playerId)!.status, 'withdrawn');
  assert.equal(propose(w2, n.id, { fee: 0, wage: 900_000, years: 2 }).error, 'notOpen');
});

test('transfer list toggle, dynamics view and a request answered from it', () => {
  const c = newGame();
  const id = c.world.teams[c.userTeamId]!.roster[0]!;
  c.world = toggleListed(c.world, id);
  assert.ok(isListed(c.world, id));
  const v = dynamicsView(c)!;
  assert.equal(v.rows.length, c.world.teams[c.userTeamId]!.roster.length);
  assert.ok(v.rows.find((r) => r.player.playerId === id)!.listed);
  assert.ok(v.cohesion.cohesion >= 0 && v.cohesion.cohesion <= 1);
  c.world.club!.depth!.requests.push({ id: 'rq-x', playerId: id, kind: 'playingTime', date: c.date, status: 'open' });
  c.world = answerRequest(c.world, 'rq-x', 'promise');
  assert.equal(c.world.club!.depth!.requests.find((r) => r.id === 'rq-x')!.status, 'promised');
  assert.equal(c.world.club!.contracts[id]!.promise?.status, 'open');
});

test('youth: a new career has an intake with potential ranges; a tryout starts; the save keeps it', () => {
  const c = newGame();
  const iv = intakeView(c.world);
  assert.ok(iv.rows.length > 0, 'intake at career start');
  for (const r of iv.rows) assert.ok(r.pa[1] >= r.pa[0]);
  const cand = tryoutCandidates(c.world)[0]!;
  const t = startTryout(c.world, cand.player.playerId);
  assert.equal(t.error, null);
  c.world = t.world;
  assert.equal(tryouts(c.world).length, 1);
  assert.ok(Array.isArray(academyRows(c.world)));
  const back = deserializeCareer(serializeCareer(c));
  assert.equal(back.world.club!.depth!.tryouts.length, 1);
  assert.deepEqual(back.world.club!.depth!.intake, c.world.club!.depth!.intake);
  assert.ok(suggestedTerms(back.world, cand.player.playerId, c.userTeamId, 'free').wage > 0);
});
