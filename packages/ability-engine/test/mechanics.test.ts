import { describe, it, expect } from "vitest";
import {
  AbilityEngine, deviceDestroyChance, gaussianOffset, lineupKnownProbability, pickLineup, pulseTimes, throwDispersionUnits,
  utilitySkill, visionOccluders, toPerceptionAbilityStates, wallOccluderCenters, type Lineup,
} from "../src/index.js";
import { loadSpatial, ability } from "./fixtures/abilities.js";

describe("mechanics formulas", () => {
  it("Rasch: half at the difficulty, rising with skill, harder lineups need more", () => {
    expect(lineupKnownProbability(0.45, "medium")).toBeCloseTo(0.5, 6);
    expect(lineupKnownProbability(0.8, "medium")).toBeGreaterThan(0.95);
    expect(lineupKnownProbability(0.5, "hard")).toBeLessThan(lineupKnownProbability(0.5, "easy"));
  });
  it("dispersion: a known lineup is tighter than an improvised throw; distance and low skill widen it; map-placed shrinks it", () => {
    expect(throwDispersionUnits(0.6, 2000, true, false)).toBeLessThan(throwDispersionUnits(0.6, 2000, false, false));
    expect(throwDispersionUnits(0.6, 4000, false, false)).toBeGreaterThan(throwDispersionUnits(0.6, 1000, false, false));
    expect(throwDispersionUnits(0.2, 2000, false, false)).toBeGreaterThan(throwDispersionUnits(0.9, 2000, false, false));
    expect(throwDispersionUnits(0.6, 2000, false, true)).toBeLessThan(throwDispersionUnits(0.6, 2000, false, false));
    expect(throwDispersionUnits(1, 2000, true, false)).toBe(0);
  });
  it("Box–Muller offset has the requested spread", () => {
    let s2 = 0; const n = 4000;
    for (let i = 0; i < n; i++) { const o = gaussianOffset((i * 0.618034) % 1, (i * 0.414214) % 1, 100); s2 += o.dx * o.dx + o.dy * o.dy; }
    expect(Math.sqrt(s2 / (2 * n))).toBeGreaterThan(80);
    expect(Math.sqrt(s2 / (2 * n))).toBeLessThan(120);
  });
  it("destroy hazard grows with time and game sense", () => {
    expect(deviceDestroyChance(0.6, 1000)).toBeGreaterThan(deviceDestroyChance(0.6, 100));
    expect(deviceDestroyChance(0.9, 500)).toBeGreaterThan(deviceDestroyChance(0.3, 500));
    expect(deviceDestroyChance(0.6, 0)).toBe(0);
  });
  it("pulse schedule and utility skill", () => {
    expect(pulseTimes({ kind: "pulse", armMs: 500, pulses: 2, pulseIntervalMs: 1600, revealMs: 750, radiusUnits: 3000, needsSight: true, destroyable: true, hp: 20 })).toEqual([500, 2100]);
    expect(utilitySkill(0.8, 0.4)).toBeCloseTo(0.6, 6);
  });
});

describe("lineup selection", () => {
  const mk = (id: string, standX: number, purpose: Lineup["purpose"] = "entry-info", abilityId = "kay-o:Ability2"): Lineup => ({
    id, map: "ascent", agent: "kayo", abilityId, side: "attack", site: "A", purpose, roundPhase: "execute",
    stand: { zone: "a-main", position: { x: standX, y: 0, z: 0 } }, target: { zone: "a-site", position: { x: 0, y: 0, z: 0 } },
    difficulty: "easy", covers: ["a-site"], confidence: "med",
  });
  it("same ability (kayo/kay-o spelling), same side, aimed at the zone; nearest stand first; post-plant only after the plant", () => {
    const lib = [mk("far", 3000), mk("near", 500), mk("pp", 100, "post-plant-deny")];
    const q = { abilityId: "kayo:Ability2", side: "attack" as const, targetZone: "a-site", from: { x: 0, y: 0, z: 0 }, fromZone: "a-main" };
    expect(pickLineup(lib, q)?.lineup.id).toBe("near");
    expect(pickLineup(lib, { ...q, purposes: ["post-plant-deny"] })?.lineup.id).toBe("pp");
    expect(pickLineup(lib, { ...q, side: "defense" })).toBeNull();
    expect(pickLineup(lib, { ...q, targetZone: "b-site" })).toBeNull();
  });
});

describe("walls along a line", () => {
  it("a segment wall occludes along its whole length (a chain of spheres), not one sphere", () => {
    const spatial = loadSpatial();
    const eng = new AbilityEngine(spatial);
    const a = { x: 0, y: 0, z: 0 }, b = { x: 3000, y: 0, z: 0 };
    eng.use({ ...ability("omen:Ability2"), effectType: "wall", effectTypes: ["wall"], radiusUnits: null, durationMs: 12000 },
      { instanceId: "w", abilityId: "viper:Ability2", ownerId: "v", teamId: "attackers", origin: a, startedAtMs: 0, segment: { a, b } });
    const occ = visionOccluders(eng);
    expect(occ.length).toBe(wallOccluderCenters(a, b, 150).length);
    expect(occ.length).toBeGreaterThan(10);
    expect(toPerceptionAbilityStates(eng).length).toBe(occ.length);
    eng.advance(12001);
    expect(visionOccluders(eng)).toEqual([]);
  });
});
