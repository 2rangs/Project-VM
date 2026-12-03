// Attribute duel terms (CombatCalibration.attr; round-simulator attrHooks): weaponControl → spray
// decay, crosshairPlacement + vertical angle → leg share, movement → counter-strafe, and the
// widened cover range (positioning). Each is zero for a league-average (0.6) player, so an
// all-average duel is identical with and without them.
import { describe, it, expect } from "vitest";
import { DEFAULT_PARAMS, type AttrCombatTerms, type CombatCalibration } from "../src/params.js";
import { hitChance, legChance, LEG_SHARE, sprayFactor, stoppedAtMs } from "../src/skills.js";
import { resolveDuel } from "../src/engine.js";
import { monteCarloDuel } from "../src/montecarlo.js";
import { mkCombatant } from "./fixtures/weapons.js";

const P = DEFAULT_PARAMS;
const TERMS: AttrCombatTerms = {
  spray: { perPoint: 0.6, freeShots: 3, rampShots: 5, minFireRate: 6 },
  legs: { base: 0.15, perPoint: 0.25, perPitchDeg: 0.002 },
  counterStrafe: { decelMps2: 34, runMps: 5.4, walkMps: 2.97, perPoint: 1.5 },
};
const CAL: CombatCalibration = { attr: TERMS };

describe("weaponControl → spray decay", () => {
  const vandal = (weaponControl: number) => mkCombatant({ id: "s", weapon: "Vandal", skills: { weaponControl } });
  it("leaves the first bullets, an average player and slow single-shot guns alone", () => {
    expect(sprayFactor(vandal(0.9), 3, CAL)).toBe(1);
    expect(sprayFactor(vandal(0.6), 12, CAL)).toBe(1);
    expect(sprayFactor(mkCombatant({ id: "s", weapon: "Operator", skills: { weaponControl: 0.9 } }), 12, CAL)).toBe(1);
    expect(sprayFactor(vandal(0.9), 12)).toBe(1); // term off
  });
  it("ramps in after the free shots: high control holds the spray, low control loses it", () => {
    expect(sprayFactor(vandal(0.8), 4, CAL)).toBeCloseTo(1 + 0.6 * 0.2 * (1 / 5), 9);
    expect(sprayFactor(vandal(0.8), 20, CAL)).toBeCloseTo(1.12, 9);
    expect(sprayFactor(vandal(0.4), 20, CAL)).toBeCloseTo(0.88, 9);
    const target = mkCombatant({ id: "t", weapon: "Vandal" });
    expect(hitChance(vandal(0.8), target, 10, false, P, CAL, 0, 20)).toBeGreaterThan(hitChance(vandal(0.4), target, 10, false, P, CAL, 0, 20));
  });
});

describe("leg share (was a flat 0.15)", () => {
  const shooter = (crosshairPlacement: number) => mkCombatant({ id: "s", weapon: "Vandal", skills: { crosshairPlacement } });
  it("is 0.15 without the term and for an average crosshair on a flat fight", () => {
    expect(legChance(shooter(0.2), 30)).toBe(LEG_SHARE);
    expect(legChance(shooter(0.6), 0, CAL)).toBeCloseTo(0.15, 12);
  });
  it("grows with a low crosshair and a steep angle", () => {
    expect(legChance(shooter(0.3), 0, CAL)).toBeCloseTo(0.225, 9);
    expect(legChance(shooter(0.9), 0, CAL)).toBeCloseTo(0.075, 9);
    expect(legChance(shooter(0.6), 20, CAL)).toBeCloseTo(0.19, 9);
  });
});

describe("movement → counter-strafe", () => {
  const mover = (movement: number, pace: "run" | "walk" = "run") =>
    mkCombatant({ id: "m", weapon: "Vandal", posture: { moving: true, pace }, skills: { movement } });
  it("an average mover stops exactly when it did", () => {
    expect(stoppedAtMs(mover(0.6), P, CAL)).toBeCloseTo(stoppedAtMs(mover(0.6), P), 9);
    expect(stoppedAtMs(mover(0.6, "walk"), P, CAL)).toBeCloseTo(stoppedAtMs(mover(0.6, "walk"), P), 9);
  });
  it("the skill moves the physical brake time (v / 34 m/s²), not the whole stop", () => {
    const brakeRun = (5.4 / 34) * 1000;
    expect(stoppedAtMs(mover(1), P, CAL) - stoppedAtMs(mover(0.6), P, CAL)).toBeCloseTo(-brakeRun * 1.5 * 0.4, 6);
    expect(stoppedAtMs(mover(0.2), P, CAL)).toBeGreaterThan(stoppedAtMs(mover(0.6), P, CAL));
  });
});

describe("cover (positioning) may be negative: a bad, open spot", () => {
  it("negative behindCover raises incoming hit chance, positive lowers it", () => {
    const s = mkCombatant({ id: "s", weapon: "Vandal" });
    const at = (behindCover: number) => hitChance(s, mkCombatant({ id: "t", weapon: "Vandal", posture: { behindCover } }), 15, false, P);
    expect(at(-0.05)).toBeGreaterThan(at(0));
    expect(at(0.05)).toBeLessThan(at(0));
  });
});

describe("an all-average duel is identical with and without the terms", () => {
  it("same event log", () => {
    const a = mkCombatant({ id: "a", weapon: "Vandal", posture: { moving: true } });
    const b = mkCombatant({ id: "b", weapon: "Phantom" });
    for (const seed of [1, 2, 3, 4, 5]) {
      const off = resolveDuel({ a, b, distanceMeters: 18 }, seed);
      const on = resolveDuel({ a, b, distanceMeters: 18, pitchDeg: 0 }, seed, { calibration: CAL });
      expect(on).toEqual(off);
    }
  });
  it("weaponControl changes a long spray fight", () => {
    const shooter = (weaponControl: number) => mkCombatant({ id: "a", weapon: "Spectre", skills: { weaponControl, aim: 0.3 } });
    const b = mkCombatant({ id: "b", weapon: "Spectre", skills: { aim: 0.3 } });
    const hi = monteCarloDuel({ a: shooter(0.9), b, distanceMeters: 20 }, 400, 7, { calibration: CAL });
    const lo = monteCarloDuel({ a: shooter(0.3), b, distanceMeters: 20 }, 400, 7, { calibration: CAL });
    expect(hi.winRateA).toBeGreaterThan(lo.winRateA);
  });
});
