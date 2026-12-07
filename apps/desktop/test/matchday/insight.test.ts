// Match insight (stats tab, assistant, round review, post-match report): pure derivations in
// src/renderer/matchday/insight.ts. A real match-runner fixture for the box score, and small
// hand-built rounds for the assistant's rules (each rule fires on its pattern and only then).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mergeMatch, type RawMatch } from '../../src/shared/match-merge.ts';
import { fromSimEventLog } from '../../../../packages/replay-engine/src/index.ts';
import { buildNav, type NavData } from '../../src/renderer/matchday/nav.ts';
import { buildTimeline, type RoundTimeline, type TeamSlot } from '../../src/renderer/matchday/timeline.ts';
import type { EngagementInfo, MatchRoundSummary, MatchSummary } from '../../src/shared/ipc.ts';
import {
  assistantInsights, boxScore, clutchLog, duelTerms, economyRounds, keyDuels, keyMoments, openingDuels, playerRatings,
  ratesOf, roundWhy, sideSite, siteOfZone, trainingTips, type InsightInput,
} from '../../src/renderer/matchday/insight.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const readJson = (p: string) => JSON.parse(readFileSync(path.resolve(here, p), 'utf8'));
const nav = buildNav(readJson('../../src/data/sim/ascent.navgraph.json') as NavData);
const raw = readJson('../fixtures/matchday/match-sample.json') as RawMatch;

// ── a real match (fixture) ───────────────────────────────────────────────────────────────────
const { events, summary, perception } = mergeMatch(raw);
const replay = fromSimEventLog(events, { mapId: 'ascent', perception });
const real: InsightInput = { match: summary, rounds: buildTimeline(replay, summary, nav).rounds, replay, our: 'A' };

test('box score: kills and deaths add up to the kill feed; first kills one per round', () => {
  const box = boxScore(real);
  const kills = real.rounds.reduce((a, r) => a + r.kills.length, 0);
  assert.equal(box.rounds, real.rounds.length);
  assert.equal(box.lines.length, 10);
  assert.equal(box.lines.reduce((a, l) => a + l.deaths, 0), kills);
  assert.equal(box.lines.reduce((a, l) => a + l.firstDeaths, 0), real.rounds.filter((r) => r.kills.length).length);
  for (const l of box.lines) {
    const r = ratesOf(l);
    assert.ok(r.kast >= 0 && r.kast <= 1);
    assert.equal(r.acs === null, !box.hasCombat, 'ACS only with a gunfire tally');
  }
});

test('box score: live scope stops at the watched round', () => {
  const first = real.rounds[0]!.roundNum;
  assert.equal(boxScore({ ...real, upTo: first }).rounds, 1);
  assert.equal(boxScore({ ...real, upTo: first - 1 }).rounds, 0);
});

test('economy, sides, openings and ratings are well-formed on a real match', () => {
  assert.equal(economyRounds(real).length, real.rounds.length);
  const ss = sideSite(real);
  const played = ss.sides.A.attack.played + ss.sides.A.defense.played;
  assert.equal(played, real.rounds.length);
  for (const d of openingDuels(real)) assert.equal(d.ourWin, !d.victim.startsWith('A'));
  const ratings = playerRatings(boxScore(real));
  assert.equal(ratings.length, 10);
  for (const r of ratings) assert.ok(r.rating >= 1 && r.rating <= 10);
  assert.ok(Array.isArray(keyMoments(real)));
});

// ── hand-built rounds ─────────────────────────────────────────────────────────────────────────
type K = [killer: string | null, victim: string, atS: number, zone: string];
interface Spec { n: number; attacker: TeamSlot; winner: TeamSlot; kills: K[]; plant?: 'A' | 'B'; tierA?: string; engagement?: EngagementInfo[] }
const ROUND_MS = 140000;
function mkRound(s: Spec): RoundTimeline {
  const startMs = s.n * ROUND_MS;
  const teamOf = (id: string): TeamSlot => (id.startsWith('atk') ? s.attacker : s.attacker === 'A' ? 'B' : 'A');
  const sum = {
    roundNumber: s.n, phase: s.n === 1 || s.n === 13 ? 'pistol' : 'regulation', attacker: s.attacker, winner: s.winner, winnerSide: s.winner === s.attacker ? 'attack' : 'defense',
    reason: 'elimination', planted: !!s.plant, score: { A: 0, B: 0 }, kills: { A: 0, B: 0 },
    economy: { A: { credits: 9000, ultPoints: 0 }, B: { credits: 9000, ultPoints: 0 } },
    buys: { A: { tier: s.tierA ?? 'full', weapon: 'vandal' }, B: { tier: 'full', weapon: 'vandal' } },
    ...(s.engagement ? { engagement: s.engagement } : {}),
  } as unknown as MatchRoundSummary;
  return {
    roundNum: s.n, startMs, buyStartMs: startMs - 30000, endMs: startMs + 100000, attacker: s.attacker, players: [],
    kills: s.kills.map(([k, v, at, zone]) => ({ tMs: startMs + at * 1000, killerId: k, victimId: v, killerTeam: k ? teamOf(k) : null, victimTeam: teamOf(v), pos: null, zone })),
    plant: s.plant ? { tMs: startMs + 60000, startMs: startMs + 56000, playerId: 'atk1', pos: null, zone: `${s.plant.toLowerCase()}-site`, site: s.plant } : null,
    defuse: null, abilities: [], endReason: 'elimination', summary: sum, hasTracks: false,
  };
}
function mkMatch(specs: Spec[]): InsightInput {
  const rounds = specs.map(mkRound);
  const match = { teams: { A: { id: 'a', name: 'Us' }, B: { id: 'b', name: 'Them' } }, map: 'ascent', seed: 1, winner: 'A', score: { A: 0, B: 0 }, wentToOvertime: false, rounds: rounds.map((r) => r.summary!) } as MatchSummary;
  return { match, rounds, replay: { events: [] }, our: 'A' };
}

test('assistant: our entry dying first round after round → timeout that moves the entry', () => {
  const m = mkMatch([2, 3, 4, 5].map((n) => ({ n, attacker: 'A' as const, winner: 'B' as const, kills: [['def2', 'atk5', 12, 'a-main'] as K, ['def1', 'atk1', 30, 'a-site'] as K] })));
  const ins = assistantInsights(m);
  const e = ins.find((x) => x.rule === 'entryDies');
  assert.ok(e, 'entryDies fires');
  assert.equal(e.vars.player, 'A5');
  assert.equal(e.vars.n, 4);
  assert.equal(e.severity, 'high');
  assert.equal(e.action.kind, 'timeout');
  if (e.action.kind === 'timeout') {
    assert.equal(e.action.order.roles?.lurker, 'atk5', 'the dying entry is moved off the point');
    assert.notEqual(e.action.order.roles?.entry, 'atk5');
  }
  assert.equal(e.source, 'killfeed');
});

test('assistant: their attack keeps hitting one site → stack it', () => {
  const m = mkMatch([14, 15, 16, 17].map((n) => ({ n, attacker: 'B' as const, winner: 'B' as const, plant: 'B' as const, kills: [['atk2', 'def3', 25, 'b-site'] as K] })));
  const ins = assistantInsights(m);
  const a = ins.find((x) => x.rule === 'atkSite');
  assert.ok(a);
  assert.equal(a.vars.site, 'B');
  assert.deepEqual(a.action, { kind: 'strategy', defense: 'stackB', rounds: 2 });
});

test('assistant: their defence seen stacking B early → execute A (fog: only our sightings / kills)', () => {
  const specs: Spec[] = [3, 4, 5, 6].map((n) => ({ n, attacker: 'A', winner: 'B', kills: [['atk1', 'def1', 10, 'b-site'], ['atk2', 'def2', 14, 'b-main'], ['def3', 'atk3', 40, 'a-site']] }));
  const ins = assistantInsights(mkMatch(specs));
  const d = ins.find((x) => x.rule === 'defStack');
  assert.ok(d, 'defStack fires');
  assert.equal(d.vars.site, 'B');
  assert.deepEqual(d.action, { kind: 'strategy', attack: 'aExecute', rounds: 2 });
  // kills after the opening window (40 s) are not "early sightings"
  const late: Spec[] = [3, 4, 5, 6].map((n) => ({ n, attacker: 'A', winner: 'B', kills: [['atk1', 'def1', 60, 'b-site'], ['atk2', 'def2', 70, 'b-main']] }));
  assert.equal(assistantInsights(mkMatch(late)).some((x) => x.rule === 'defStack'), false);
});

test('assistant: losing force buys → save; nothing to say on an even match', () => {
  const m = mkMatch([
    { n: 2, attacker: 'A', winner: 'A', kills: [['atk1', 'def1', 20, 'a-main']] },
    { n: 3, attacker: 'A', winner: 'B', tierA: 'force', kills: [['atk1', 'def1', 20, 'a-main']] },
    { n: 4, attacker: 'A', winner: 'B', tierA: 'force', kills: [['def1', 'atk2', 20, 'a-main']] },
  ]);
  const f = assistantInsights(m).find((x) => x.rule === 'forceLost');
  assert.ok(f);
  assert.deepEqual(f.action, { kind: 'timeout', order: { economy: 'save' } });
  const even = mkMatch([2, 3, 4].map((n) => ({ n, attacker: 'A' as const, winner: (n % 2 ? 'A' : 'B') as TeamSlot, kills: [[n % 2 ? 'atk1' : 'def1', n % 2 ? 'def1' : 'atk1', 20, 'mid-courtyard'] as K] })));
  assert.deepEqual(assistantInsights(even), []);
});

test('assistant never reads the opponent buy (fog)', () => {
  const base: Spec[] = [3, 4, 5, 6].map((n) => ({ n, attacker: 'A', winner: 'B', kills: [['def2', 'atk5', 12, 'a-main']] }));
  const a = assistantInsights(mkMatch(base));
  const m2 = mkMatch(base);
  for (const r of m2.rounds) (r.summary!.buys.B as { tier: string }).tier = 'eco';
  assert.deepEqual(assistantInsights(m2), a);
});

test('clutch log: last one alive vs X, result from the round winner', () => {
  const m = mkMatch([{ n: 2, attacker: 'A', winner: 'A', kills: [
    ['def1', 'atk1', 10, 'a-main'], ['def1', 'atk2', 12, 'a-main'], ['def1', 'atk3', 14, 'a-main'], ['def1', 'atk4', 16, 'a-main'],
    ['atk5', 'def1', 30, 'a-site'], ['atk5', 'def2', 34, 'a-site'],
  ] }]);
  const log = clutchLog(m);
  assert.equal(log.length, 1);
  assert.equal(log[0]!.player, 'A5');
  assert.equal(log[0]!.vs, 5);
  assert.equal(log[0]!.won, true);
  assert.equal(log[0]!.kills, 2);
  assert.equal(boxScore(m).lines.find((l) => l.key === 'A5')!.clutchWins, 1);
});

const eng = (over: Partial<EngagementInfo>): EngagementInfo => ({
  elapsedMs: 15000, attackerId: 'atk1', defenderId: 'def1', attackerZone: 'a-main', defenderZone: 'a-site', distanceMeters: 20,
  firstSight: 'mutual', attackerPreAim: false, defenderPreAim: false, attackerMoving: true, defenderMoving: false,
  attackerFlashedMs: 0, defenderFlashedMs: 0, winnerSide: 'defense', ...over,
});

test('duel terms: who the recorded edges favoured, the attribute behind each, biggest first', () => {
  const terms = duelTerms(eng({ readyMs: { attacker: 400, defender: 250 }, aimOffsetDeg: { attacker: 20, defender: 4 }, defenderPreAim: true }), true);
  assert.deepEqual(terms.map((x) => x.id), ['ready', 'aim', 'preAim', 'moving']);
  assert.ok(terms.every((x) => x.favours === 'theirs'));
  assert.equal(terms.find((x) => x.id === 'aim')!.attr, 'crosshairPlacement');
  assert.equal(terms.find((x) => x.id === 'ready')!.ms, 150);
  const mirrored = duelTerms(eng({ readyMs: { attacker: 400, defender: 250 } }), false);
  assert.equal(mirrored.find((x) => x.id === 'ready')!.favours, 'ours');
});

test('round why: duels from our side, IGL choice absent without the flag', () => {
  const m = mkMatch([{ n: 2, attacker: 'B', winner: 'A', kills: [['def1', 'atk1', 15, 'a-site']], engagement: [eng({ winnerSide: 'defense' })] }]);
  const why = roundWhy(m.rounds[0]!, m)!;
  assert.equal(why.ourSide, 'defense');
  assert.equal(why.igl.A, null);
  assert.equal(why.duels.length, 1);
  assert.equal(why.duels[0]!.ours, 'A1');
  assert.equal(why.duels[0]!.won, true);
  assert.equal(keyDuels(m.rounds[0]!, 'B')[0]!.won, false);
});

test('training tips map weaknesses onto the career foci', () => {
  const specs: Spec[] = [];
  for (let n = 2; n <= 9; n++) specs.push({ n, attacker: 'A', winner: 'B', kills: [['def1', 'atk2', 10, 'a-main']], engagement: [eng({ attackerId: 'atk2', readyMs: { attacker: 420, defender: 230 }, aimOffsetDeg: { attacker: 18, defender: 3 } })] });
  const m = mkMatch(specs);
  const tips = trainingTips(m, boxScore(m));
  assert.ok(tips.some((x) => x.who === 'A2' && x.focus === 'mechanics'), JSON.stringify(tips));
  assert.ok(tips.some((x) => x.who === 'team' && x.focus === 'tactics'));
});

test('siteOfZone reads the site letter of a zone id', () => {
  assert.equal(siteOfZone('b-main'), 'B');
  assert.equal(siteOfZone('a-site'), 'A');
  assert.equal(siteOfZone('mid-courtyard'), null);
  assert.equal(siteOfZone(null), null);
});
