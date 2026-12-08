import { describe, it, expect } from "vitest";
import {
  AbilityEngine, boughtCharges, concussPenaltyMs, experiencedBlindMs, flashTurnAwayProbability, smokeWatchConeRad,
  DEFAULT_MECHANICS_TUNING as T,
} from "../src/index.js";
import { loadSpatial } from "./fixtures/abilities.js";

describe("ability mechanics v2 formulas (docs/handoff/abilities2.md)", () => {
  it("FT: a long telegraph is turned from more often; quick reactions and game sense help", () => {
    const short = flashTurnAwayProbability(300, 200, 0.6);
    const long = flashTurnAwayProbability(625, 200, 0.6);
    expect(long).toBeGreaterThan(short);
    expect(flashTurnAwayProbability(300, 160, 0.6)).toBeGreaterThan(flashTurnAwayProbability(300, 260, 0.6));
    expect(flashTurnAwayProbability(300, 200, 0.9)).toBeGreaterThan(flashTurnAwayProbability(300, 200, 0.3));
    expect(flashTurnAwayProbability(0, 200, 0.6)).toBe(0);
    expect(short).toBeGreaterThan(0);
    expect(short).toBeLessThan(1);
  });

  it("FB: turned away → only the short turn-back; caught → nominal plus half the fade", () => {
    expect(experiencedBlindMs(2000, true)).toBe(T.flashTurnedBlindMs);
    expect(experiencedBlindMs(100, true)).toBe(100);
    expect(experiencedBlindMs(2000, false)).toBe(2000 + T.flashFadeMs * T.flashFadeBlindShare);
  });

  it("CZ: concuss costs reaction time scaled by what is left and by composure", () => {
    expect(concussPenaltyMs(2500, 0.6)).toBeCloseTo(T.concussReactionMs * (1.3 - 0.3), 6);
    expect(concussPenaltyMs(500, 0.6)).toBeCloseTo(T.concussReactionMs * 0.5 * 1.0, 6);
    expect(concussPenaltyMs(0, 0.6)).toBe(0);
    expect(concussPenaltyMs(2500, 0.9)).toBeLessThan(concussPenaltyMs(2500, 0.3));
  });

  it("CB: free charges always; credits buy one of each (flash first), then the second charges", () => {
    const kit = [
      { abilityId: "kay-o:Ability1", maxCharges: 2, costPerCharge: 250, freeCharges: 0, rank: 0 },
      { abilityId: "kay-o:Grenade", maxCharges: 1, costPerCharge: 200, freeCharges: 0, rank: 2 },
      { abilityId: "kay-o:Ability2", maxCharges: 1, costPerCharge: 0, freeCharges: 1, rank: 9 },
    ];
    const pistol = boughtCharges(kit, 400);
    expect(pistol.get("kay-o:Ability2")).toBe(1);
    expect(pistol.get("kay-o:Ability1")).toBe(1);
    expect(pistol.get("kay-o:Grenade")).toBe(0);
    const full = boughtCharges(kit, 700);
    expect(full.get("kay-o:Ability1")).toBe(2);
    expect(full.get("kay-o:Grenade")).toBe(1);
    expect(boughtCharges(kit, 0).get("kay-o:Ability1")).toBe(0);
    // a signature with a paid second charge: one free, the second bought
    const omen = boughtCharges([{ abilityId: "omen:Ability2", maxCharges: 2, costPerCharge: 150, freeCharges: 1 }], 150);
    expect(omen.get("omen:Ability2")).toBe(2);
  });

  it("SW: a better crosshair covers a wider slice of a smoke's edge", () => {
    expect(smokeWatchConeRad(0.5)).toBeCloseTo((T.smokeWatchConeDeg * Math.PI) / 180, 9);
    expect(smokeWatchConeRad(0.9)).toBeGreaterThan(smokeWatchConeRad(0.3));
  });

  it("engine: a concuss is tracked separately from a blind and runs out", () => {
    const e = new AbilityEngine(loadSpatial());
    e.applyConcuss("p1", 1000, 2500, { instanceId: "t", abilityId: "breach:Ability2", effectType: "concuss" });
    expect(e.concussRemainingMs("p1", 1000)).toBe(2500);
    expect(e.concussRemainingMs("p1", 3000)).toBe(500);
    expect(e.concussRemainingMs("p1", 4000)).toBe(0);
    expect(e.blindRemainingMs("p1", 1000)).toBe(0);
  });
});
