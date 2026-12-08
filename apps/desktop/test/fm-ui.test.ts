// FM-grade management UI (pure parts): the career's per-map game plan (saved, cleaned, sent with
// the series), my squad rows and the player profile's attribute groups (every attribute present,
// estimates flagged with a range), and the call record that replaced the fixture decision cards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildDesktopWorld, deserializeCareer, newCareer, serializeCareer, type CareerState, type DesktopFixtures } from '../src/renderer/career/world.ts';
import { ALL_MAPS, cleanPlan, mapCompOf, planForMap, seriesComps, seriesPlans, setMapCompMut, setMapPlanMut } from '../src/renderer/career/tactics.ts';
import { PROFILE_GROUPS, mySquad, profileGroups, roleFits } from '../src/renderer/career/squad.ts';
import { seriesSetup } from '../src/renderer/career/view.ts';
import { todos, winChance } from '../src/renderer/career/dashboard.ts';
import { nextUserFixture } from '../src/renderer/career/world.ts';
import { ko } from '../src/renderer/i18n/ko.ts';

const json = (f: string) => JSON.parse(readFileSync(new URL(`../src/data/${f}`, import.meta.url), 'utf8'));
const FIX: DesktopFixtures = {
  ratings: json('player_ratings.json'), names: json('player_names.json'), teams: json('team_names.json'),
  rosters: json('rosters.json'), reservedHandles: json('reserved_handles.json'),
};
function career(seed = 77): CareerState {
  const w = buildDesktopWorld(FIX, seed);
  const team = Object.values(w.teams).find((t) => t.name === 'T1')!;
  return newCareer(w, { seed, manager: { name: 'Tester', nationality: 'kr' }, userTeamId: team.teamId });
}

test('game plan: per map, "*" fallback, survives a save, empty settings are not sent', () => {
  const c = career();
  assert.deepEqual(seriesPlans(c), {}, 'no plan → nothing sent (the IGL plays as before)');
  const entry = c.world.teams[c.userTeamId]!.roster[0]!;
  setMapPlanMut(c, ALL_MAPS, { tempo: 'fast', strategyBook: { attack: { aExecute: 0 } } });
  setMapPlanMut(c, 'Lotus', { strategyBook: { attack: { bExecute: 7, aExecute: 3 } }, ecoPolicy: 'save', roles: { entry, lurker: 'not-in-squad' } });
  assert.equal(planForMap(c, 'lotus').source, 'map');
  assert.equal(planForMap(c, 'Ascent').source, 'all');
  const back = deserializeCareer(serializeCareer(c));
  const sent = seriesPlans(back);
  assert.deepEqual(sent['*'], { tempo: 'fast' }, 'all-zero book dropped');
  assert.deepEqual(sent.Lotus, { ecoPolicy: 'save', strategyBook: { attack: { bExecute: 7, aExecute: 3 } }, roles: { entry } }, 'pins to players outside the squad dropped');
  assert.deepEqual(seriesSetup(back, back.season.fixtures.find((f) => f.home === back.userTeamId || f.away === back.userTeamId)!).plans, sent);
  setMapPlanMut(c, 'Lotus', null);
  assert.equal(planForMap(c, 'Lotus').source, 'all');
  assert.deepEqual(cleanPlan({ tempo: 'normal', risk: 'normal', defense: 'normal' }, null), {});
});

test('my squad: own players + academy, starters first, every column filled', () => {
  const c = career();
  const rows = mySquad(c);
  const team = c.world.teams[c.userTeamId]!;
  assert.equal(rows.length, team.roster.length + team.academy.length);
  assert.ok(rows.slice(0, 5).every((r) => r.inLineup), 'the starting five lead');
  for (const r of rows) {
    for (const v of [r.condition, r.sharpness, r.morale, r.readiness]) assert.ok(v >= 0 && v <= 1, `${r.handle} 0..1`);
    assert.ok(r.fit >= 0 && r.fit <= 5);
    assert.ok(!r.academy ? r.contractEnd !== null && r.wage !== null : true, `${r.handle} has a contract`);
  }
});

test('profile: every attribute of every group, estimates flagged with a range, labels in Korean', () => {
  const c = career();
  const p = c.world.players[c.world.teams[c.userTeamId]!.roster[0]!]!;
  const g = profileGroups(c.world, p, true);
  for (const [group, keys] of Object.entries(PROFILE_GROUPS)) {
    assert.deepEqual(g[group]!.map((a) => a.key), [...keys], `${group}: full group`);
    for (const a of g[group]!) {
      assert.ok(a.v >= 1 && a.v <= 20 && a.lo <= a.v && a.v <= a.hi, `${a.key} in 1..20`);
      assert.ok(ko[`attr.${a.key}`], `ko label for ${a.key}`);
    }
  }
  const est = g.teamwork!.find((a) => a.key === 'communication')!;
  assert.equal(est.estimated, true, 'communication is estimated (no comms data)');
  assert.ok(est.hi > est.lo, 'an estimate is a range');
  assert.equal(g.technical!.find((a) => a.key === 'aim')!.estimated, false, 'aim is measured');
  const fits = roleFits(c.world, p);
  assert.equal(Object.keys(fits).length, 4);
});

test('home dashboard: win chance in 0..1 and deterministic, to-dos point at a screen, keys exist', () => {
  const c = career();
  const f = nextUserFixture(c);
  if (f && f.home && f.away) {
    const p = winChance(c, f, 40)!;
    assert.ok(p >= 0 && p <= 1);
    assert.equal(winChance(c, f, 40), p, 'same career, same estimate');
  }
  const list = todos(c, 2, f ?? null);
  assert.equal(list[0]!.kind, 'answer', 'unanswered messages first');
  assert.ok(list.some((x) => x.kind === 'noPlan') || !f, 'no game plan yet → a to-do');
  for (const x of list) { assert.ok(x.route); assert.ok(ko[`home.todo.${x.kind}`], x.kind); }
});

test('comps: per-map comp is saved with the plans, survives a save, and is sent with every series', () => {
  const c = career();
  assert.deepEqual(seriesComps(c), {}, 'no comp → the engine picks');
  setMapPlanMut(c, 'Lotus', { tempo: 'fast' });
  setMapCompMut(c, 'Lotus', ['viper', 'fade', 'kay-o', 'killjoy', 'raze']);
  setMapCompMut(c, ALL_MAPS, ['omen', 'sova', 'kay-o', 'killjoy', 'jett']);
  setMapPlanMut(c, 'Split', { risk: 'more' }); // writing a plan keeps the comps
  assert.deepEqual(mapCompOf(c, 'lotus'), ['viper', 'fade', 'kay-o', 'killjoy', 'raze']);
  assert.equal(mapCompOf(c, ALL_MAPS), null, 'no "*" comp');
  const back = deserializeCareer(serializeCareer(c));
  assert.deepEqual(seriesComps(back), { Lotus: ['viper', 'fade', 'kay-o', 'killjoy', 'raze'] });
  const f = back.season.fixtures.find((x) => x.home === back.userTeamId || x.away === back.userTeamId)!;
  const setup = seriesSetup(back, f);
  assert.deepEqual(setup.comps, seriesComps(back));
  assert.equal(setup.options.compSelection, undefined, 'per-map comp choice follows the engine default (opt-in); our own comps still go in');
  assert.deepEqual(planForMap(back, 'Lotus').plan, { tempo: 'fast' });
  setMapCompMut(c, 'Lotus', null);
  assert.equal(mapCompOf(c, 'Lotus'), null);
  assert.deepEqual(planForMap(c, 'Lotus').plan, { tempo: 'fast' }, 'clearing the comp keeps the plan');
});
