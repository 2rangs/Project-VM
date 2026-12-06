import { describe, it, expect } from "vitest";
import {
  castPositionErrorUnits,
  lineupErrorUnits,
  forgetsCast,
  flashCatchesTeammate,
  castWindupPenaltyMs,
  shotProfileShift,
  pressureClutchPenalty,
  MAX_CAST_ERROR_UNITS,
  MAX_FRIENDLY_FLASH_PROB,
  SHOT_AGGRESSION_SHIFT,
  MAX_PRESSURE_CLUTCH_PENALTY,
  type PlayerHumanity,
} from "../src/index.js";

const skilled: PlayerHumanity = { agentMastery: 1, shotReliance: 0.5, composure: 1 };
const weak: PlayerHumanity = { agentMastery: 0.2, shotReliance: 1, composure: 0 };

describe("agent mastery → cast quality", () => {
  it("perfect mastery perturbs nothing", () => {
    for (const u of [0, 0.3, 0.9]) {
      expect(castPositionErrorUnits(skilled, u)).toBe(0);
      expect(lineupErrorUnits(skilled, u)).toBe(0);
      expect(castWindupPenaltyMs(skilled)).toBe(0);
      expect(forgetsCast(skilled, 0)).toBe(false);
      expect(flashCatchesTeammate(skilled, 0)).toBe(false);
    }
  });

  it("position error is bounded by the cap and scales with deficiency", () => {
    expect(castPositionErrorUnits(weak, 1)).toBeLessThanOrEqual(MAX_CAST_ERROR_UNITS);
    const mid: PlayerHumanity = { ...weak, agentMastery: 0.6 };
    expect(castPositionErrorUnits(weak, 1)).toBeGreaterThan(castPositionErrorUnits(mid, 1));
  });

  it("friendly flash probability stays low even at low mastery", () => {
    // threshold = cap * d^2; weak d=0.8 → 0.1*0.64 = 0.064, always <= cap(0.1)
    expect(flashCatchesTeammate(weak, 0.05)).toBe(true);
    expect(flashCatchesTeammate(weak, 0.08)).toBe(false);
    expect(MAX_FRIENDLY_FLASH_PROB).toBeLessThanOrEqual(0.1);
  });

  it("forgetsCast fires only for small u and low mastery", () => {
    expect(forgetsCast(weak, 0)).toBe(true);
    expect(forgetsCast(weak, 0.5)).toBe(false);
  });

  it("is deterministic in u", () => {
    expect(castPositionErrorUnits(weak, 0.42)).toBe(castPositionErrorUnits(weak, 0.42));
  });
});

describe("shot reliance → profile shift", () => {
  it("neutral reliance (0.5) shifts nothing", () => {
    const neutral: PlayerHumanity = { agentMastery: 0.8, shotReliance: 0.5, composure: 0.6 };
    const s = shotProfileShift(neutral);
    expect(s.aggression).toBeCloseTo(0, 10);
    expect(s.discipline).toBeCloseTo(0, 10);
  });
  it("fully shot-reliant player gets +aggression / −discipline, bounded", () => {
    const s = shotProfileShift(weak);
    expect(s.aggression).toBeCloseTo(SHOT_AGGRESSION_SHIFT, 5);
    expect(s.discipline).toBeLessThan(0);
  });
  it("utility player (below neutral reliance) shifts nothing (clamped)", () => {
    const util: PlayerHumanity = { agentMastery: 0.8, shotReliance: 0.2, composure: 0.6 };
    expect(shotProfileShift(util).aggression).toBe(0);
  });
});

describe("composure → pressure-round clutch penalty", () => {
  it("composed player (>=0.8) takes no penalty", () => {
    expect(pressureClutchPenalty(skilled)).toBe(0);
    expect(pressureClutchPenalty({ ...skilled, composure: 0.8 })).toBe(0);
  });
  it("zero composure takes the max penalty", () => {
    expect(pressureClutchPenalty(weak)).toBeCloseTo(MAX_PRESSURE_CLUTCH_PENALTY, 5);
  });
  it("is monotone decreasing in composure and bounded", () => {
    const lo = pressureClutchPenalty({ ...weak, composure: 0.3 });
    const hi = pressureClutchPenalty({ ...weak, composure: 0.6 });
    expect(lo).toBeGreaterThan(hi);
    expect(lo).toBeLessThanOrEqual(MAX_PRESSURE_CLUTCH_PENALTY);
    expect(hi).toBeGreaterThanOrEqual(0);
  });
});
