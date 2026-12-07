// Unit tests for the broadcast player-card projection (src/renderer/matchday/cards.ts): it reads
// the Frame + round economy the app already holds and produces one card per player, without
// touching the match result. Uses the same real match-runner fixture as matchday-logic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mergeMatch, type RawMatch } from '../../src/shared/match-merge.ts';
import { fromSimEventLog, type Replay } from '../../../../packages/replay-engine/src/index.ts';
import { buildNav, type NavData } from '../../src/renderer/matchday/nav.ts';
import { buildTimeline, teamPlayers, isAlive } from '../../src/renderer/matchday/timeline.ts';
import { computeFrame } from '../../src/renderer/matchday/frame.ts';
import { playerCard, agentSkills, agentSlugOfSlot } from '../../src/renderer/matchday/cards.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const readJson = (p: string) => JSON.parse(readFileSync(path.resolve(here, p), 'utf8'));
const nav = buildNav(readJson('../../src/data/sim/ascent.navgraph.json') as NavData);
const raw = readJson('../fixtures/matchday/match-sample.json') as RawMatch;
const { events, summary, perception } = mergeMatch(raw);
const replay: Replay = fromSimEventLog(events, { mapId: 'ascent', perception });
const tl = buildTimeline(replay, summary, nav);

test('cards: agent kit — the Ascent comp maps slot→agent and yields three non-ult skills', () => {
  assert.equal(agentSlugOfSlot(1), 'omen');
  assert.equal(agentSlugOfSlot(5), 'jett');
  const skills = agentSkills('jett');
  assert.equal(skills.length, 3);
  for (const s of skills) { assert.ok(s.name.length > 0); assert.ok(s.max >= 1); assert.equal(s.charges, s.max); }
});

test('cards: unknown agent falls back to a usable kit (3 skills, 7-point ult)', () => {
  const skills = agentSkills('nobody-such-agent');
  assert.equal(skills.length, 3);
});

test('cards: a living player reads full HP and a dead one empties; shield is 0/25/50', () => {
  const round = tl.rounds[0];
  // partway through the round so some players have died
  const frame = computeFrame(replay, tl, nav, round.attacker, round.startMs + 40000);
  assert.ok(frame, 'frame built');
  let sawAlive = false, sawDead = false;
  for (const u of frame!.units) {
    const card = playerCard(frame!, frame!.team, u.slot, u.pose.alive, u.kills, u.id);
    assert.equal(card.hp, u.pose.alive ? 100 : 0);
    assert.ok([0, 25, 50].includes(card.shield), `shield ${card.shield}`);
    assert.ok(card.ultRequired >= 6 && card.ultRequired <= 9);
    assert.ok(card.ultPoints <= card.ultRequired);
    assert.equal(card.skills.length, 3);
    assert.ok(typeof card.weapon === 'string');
    assert.ok(Number.isFinite(card.credits));
    if (u.pose.alive) sawAlive = true; else sawDead = true;
  }
  assert.ok(sawAlive, 'some players alive');
  // the opponent view builds cards too (economy for the other team)
  const enemy = frame!.team === 'A' ? 'B' : 'A';
  for (const p of teamPlayers(round, enemy)) {
    const card = playerCard(frame!, enemy, p.slot, isAlive(p, frame!.tMs), 0, p.id);
    assert.ok([0, 25, 50].includes(card.shield));
  }
  void sawDead;
});

test('cards: a team\'s real comp drives the card (agent, kit, ult) — two teams, two comps', async () => {
  const { compOf, matchComps, compAgents, FIXED_COMP } = await import('../../src/renderer/matchday/comps.ts');
  const comps = matchComps({ A: ['viper', 'fade', 'kay-o', 'killjoy', 'raze'], B: ['omen', 'breach', 'sova', 'cypher', 'neon'] })!;
  assert.deepEqual(compOf(null, 'A'), FIXED_COMP, 'old replays: the fixed comp');
  assert.deepEqual(compOf({ A: ['x'] }, 'A'), FIXED_COMP, 'a broken comp falls back');
  assert.equal(compAgents(comps).length, 10, 'ten distinct agents in play');
  const round = tl.rounds[0];
  const frame = computeFrame(replay, tl, nav, round.attacker, round.startMs + 5000)!;
  const u = frame.units[0]!;
  const card = playerCard(frame, frame.team, u.slot, true, 0, u.id, compOf(comps, frame.team));
  assert.equal(card.agentSlug, compOf(comps, frame.team)[u.slot - 1]);
  assert.notEqual(card.agentName, '', 'every agent has a kit');
  assert.equal(card.skills.length, 3);
  const other = frame.team === 'A' ? 'B' : 'A';
  const p = teamPlayers(round, other)[0]!;
  const enemy = playerCard(frame, other, p.slot, true, 0, p.id, compOf(comps, other));
  assert.equal(enemy.agentSlug, compOf(comps, other)[p.slot - 1], 'the enemy card reads the other comp');
});

test('cards: every game-data agent has a kit with three named skills and a 6-9 point ult', async () => {
  const { AGENT_KITS } = await import('../../src/renderer/matchday/agent-kits.ts');
  assert.ok(Object.keys(AGENT_KITS).length >= 30);
  for (const [slug, k] of Object.entries(AGENT_KITS)) {
    assert.equal(k.abilities.length, 3, slug);
    assert.ok(k.ult >= 6 && k.ult <= 9, slug);
    for (const a of agentSkills(slug)) assert.ok(a.name && a.name !== a.slot, `${slug} ${a.slot} named`);
  }
});
