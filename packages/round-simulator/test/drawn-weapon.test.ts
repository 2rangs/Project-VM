// Drawn weapon (SimConfig.drawnWeapon, drawn-weapon.ts): the knife is a bet on time — faster on the
// move, paid for with the gun's equip time if an enemy arrives first. See docs/ENGINE_TRUTH.md §13.
import { describe, it, expect } from "vitest";
import {
  RoundSimulator, ScriptedPolicy, makeSyntheticRound, SYNTHETIC_DEFENSE_ANCHORS,
  DrawnWeapons, DEFAULT_DRAWN_WEAPON, firstSightMs, perceivedContactMs, knifeWorthIt, hashUnit,
} from "../src/index.js";
import { loadSpatial, loadWeapons, NO_ABILITIES, spatialQuery } from "./fixtures/setup.js";

describe("drawn weapon — the formulas", () => {
  it("first sight: a race to a place the enemy has not reached, my own run to a place it may already hold", () => {
    expect(firstSightMs(3000, 5000)).toBe(5000);  // it cannot be there before 5 s, whatever I do
    expect(firstSightMs(3000, -2000)).toBe(3000); // it may be holding already: my run to its sightline
    expect(firstSightMs(0, -2000)).toBe(0);       // I am standing in what it sees
  });

  it("break-even: the knife is worth it only while contact is further off than equip + margin", () => {
    expect(knifeWorthIt(2000, 1000, 600)).toBe(true);
    expect(knifeWorthIt(1600, 1000, 600)).toBe(false);
    expect(knifeWorthIt(900, 1000, 600)).toBe(false);
  });

  it("game sense: the estimate's error shrinks to nothing as game sense rises", () => {
    const spread = (sense: number) => perceivedContactMs(4000, sense, 0.999, 0.5) - perceivedContactMs(4000, sense, 0, 0.5);
    expect(spread(1)).toBeCloseTo(0, 6);
    expect(spread(0.9)).toBeLessThan(spread(0.6));
    expect(spread(0.6)).toBeLessThan(spread(0.2));
    expect(perceivedContactMs(4000, 0.6, 0.5, 0.5)).toBeCloseTo(4000, 6); // unbiased
  });

  it("the misjudgement hash is deterministic and spread over [0, 1)", () => {
    expect(hashUnit(1, 2, 3)).toBe(hashUnit(1, 2, 3));
    const us = Array.from({ length: 2000 }, (_, i) => hashUnit(7, 11, i));
    expect(Math.min(...us)).toBeGreaterThanOrEqual(0); expect(Math.max(...us)).toBeLessThan(1);
    const mean = us.reduce((a, b) => a + b, 0) / us.length;
    expect(mean).toBeGreaterThan(0.45); expect(mean).toBeLessThan(0.55);
  });
});

describe("drawn weapon — what a player holds", () => {
  const far = { running: true, contactMs: 10_000, equipMs: 1000, gameSense: 1, u: 0.5 };

  it("a runner with no enemy near draws the knife and runs at full speed; a gun up is slower by its class", () => {
    const d = new DrawnWeapons();
    const k = DEFAULT_DRAWN_WEAPON.knifeSpeed;
    expect(d.speedScale("p", "Rifles")).toBeCloseTo(k * DEFAULT_DRAWN_WEAPON.carrySpeed.Rifles, 9);
    expect(d.decide("p", { ...far, nowMs: 0 })).toBe(true);
    expect(d.speedScale("p", "Rifles")).toBe(k);
    expect(DEFAULT_DRAWN_WEAPON.carrySpeed.Snipers).toBeLessThan(DEFAULT_DRAWN_WEAPON.carrySpeed.Rifles);
    expect(DEFAULT_DRAWN_WEAPON.carrySpeed.Rifles).toBeLessThan(DEFAULT_DRAWN_WEAPON.carrySpeed.Sidearms);
  });

  it("stopping, walking, or an enemy that can arrive in time puts the gun back up", () => {
    for (const change of [{ running: false }, { contactMs: 1200 }]) {
      const d = new DrawnWeapons();
      d.decide("p", { ...far, nowMs: 0 });
      expect(d.decide("p", { ...far, ...change, nowMs: 100 })).toBe(false);
    }
  });

  it("caught with the knife out owes the whole equip time; mid-draw owes the rest; gun ready owes nothing", () => {
    const d = new DrawnWeapons();
    d.decide("p", { ...far, nowMs: 0 });
    expect(d.contactDebtMs("p", 1000, 500)).toBe(1000);
    expect(d.isKnifeOut("p")).toBe(false);
    expect(d.contactDebtMs("p", 1000, 900)).toBe(600);
    expect(d.contactDebtMs("p", 1000, 1500)).toBe(0);
    expect(d.contactDebtMs("never-drew", 1000, 0)).toBe(0);
    expect(d.tally.caught).toBe(2);
  });

  it("the knife does not come straight back out: not during the draw, and only past the hysteresis bar", () => {
    const d = new DrawnWeapons();
    d.decide("p", { ...far, nowMs: 0 });
    d.decide("p", { ...far, contactMs: 1000, nowMs: 100 }); // gun coming up, ready at 1100
    expect(d.decide("p", { ...far, nowMs: 600 })).toBe(false);
    const bar = (1000 + DEFAULT_DRAWN_WEAPON.marginMs);
    expect(d.decide("p", { ...far, contactMs: bar * 1.1, nowMs: 2000 })).toBe(false);
    expect(d.decide("p", { ...far, contactMs: bar * DEFAULT_DRAWN_WEAPON.hysteresis + 1, nowMs: 2100 })).toBe(true);
  });
});

describe("drawn weapon — in a round", () => {
  const spatial = loadSpatial();
  const sq = spatialQuery(spatial);
  const weapons = loadWeapons();
  const run = (seed: number, drawnWeapon?: boolean) => new RoundSimulator({
    spatial, weapons, abilities: NO_ABILITIES,
    policies: { attack: new ScriptedPolicy(sq, { attackSite: "a-site" }), defense: new ScriptedPolicy(sq, { defenseAnchors: SYNTHETIC_DEFENSE_ANCHORS }) },
    config: { seed, recordTracks: true, ...(drawnWeapon === undefined ? {} : { drawnWeapon }) },
  }).runRound(makeSyntheticRound(spatial));

  it("off (absent or false): nothing is recorded and the round is the default one, byte for byte", () => {
    const base = run(5);
    expect(base.drawnWeapon).toBeUndefined();
    expect(JSON.stringify(base)).not.toContain('"knife"');
    expect(JSON.stringify(run(5, false))).toEqual(JSON.stringify(base));
  });

  it("on: deterministic; knives come out early in the round and are away by first contact", () => {
    const a = run(5, true), b = run(5, true);
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
    expect(a.drawnWeapon!.draws).toBeGreaterThan(0);
    expect(a.drawnWeapon!.knifeTicks).toBeGreaterThan(0);
    const frames = a.tracks!;
    const knifeFrames = frames.filter((f) => f.players.some((p) => p.knife));
    expect(knifeFrames.length).toBeGreaterThan(0);
    // nobody holds a knife while seeing an enemy for more than the tick the sight opens on
    for (let i = 1; i < frames.length; i++) for (const p of frames[i]!.players) {
      const before = frames[i - 1]!.players.find((q) => q.id === p.id);
      if (p.knife && p.sees?.length && before?.sees?.length) throw new Error(`knife still out while seeing an enemy at ${frames[i]!.elapsedMs}ms (${p.id})`);
    }
  });

  it("on: a runner with a gun up covers less ground per tick than one with the knife out", () => {
    const frames = run(5, true).tracks!;
    const steps = { knife: [] as number[], gun: [] as number[] };
    for (let i = 1; i < frames.length; i++) for (const p of frames[i]!.players) {
      const q = frames[i - 1]!.players.find((x) => x.id === p.id);
      if (!q || !p.alive || !q.alive) continue;
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d < 20) continue; // standing, queued or turning a corner
      (p.knife && q.knife ? steps.knife : !p.knife && !q.knife ? steps.gun : []).push(d);
    }
    const top = (xs: number[]) => xs.sort((x, y) => y - x)[Math.floor(xs.length * 0.1)] ?? 0; // a clean full-speed step
    expect(steps.knife.length).toBeGreaterThan(10);
    expect(top(steps.knife)).toBeGreaterThan(top(steps.gun) * 1.02);
    // 675 uu/s × 100 ms × knifeSpeed, and never more
    expect(top(steps.knife)).toBeLessThanOrEqual(67.5 * DEFAULT_DRAWN_WEAPON.knifeSpeed + 0.1);
  });
});
