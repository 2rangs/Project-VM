// Attribute hooks (attr-hooks.ts): each term is zero for a league-average (0.6) player and moves
// with its own attribute; the parameters resolve from SimConfig.attrHooks.
import { describe, it, expect } from "vitest";
import {
  DEFAULT_ATTR_HOOKS, resolveAttrHooks, withAttrCombat, coverOf, offAngleMs, lurkQuietUnits,
  utilityRadiusScale, masteryWindupScale,
} from "../src/attr-hooks.js";
import { AVERAGE_TRAITS, type TacticalTraits } from "../src/types.js";

const H = DEFAULT_ATTR_HOOKS;
const t = (over: Partial<TacticalTraits>): TacticalTraits => ({ ...AVERAGE_TRAITS, ...over });

describe("resolveAttrHooks", () => {
  it("off → null; true → defaults; an object overrides coefficients and keeps the rest", () => {
    expect(resolveAttrHooks(undefined)).toBeNull();
    expect(resolveAttrHooks(false)).toBeNull();
    expect(resolveAttrHooks(true)).toBe(DEFAULT_ATTR_HOOKS);
    const r = resolveAttrHooks({ coverPerPoint: 0.2 })!;
    expect(r.coverPerPoint).toBe(0.2);
    expect(r.offAngleMsPerPoint).toBe(H.offAngleMsPerPoint);
    expect(r.combat.spray).toEqual(H.combat.spray);
  });
  it("withAttrCombat leaves the calibration untouched when off and adds the duel terms when on", () => {
    const cal = { hitChanceScale: 0.9 };
    expect(withAttrCombat(cal, null)).toBe(cal);
    expect(withAttrCombat(undefined, null)).toBeUndefined();
    expect(withAttrCombat(cal, H)).toEqual({ hitChanceScale: 0.9, attr: H.combat });
  });
});

describe("terms are zero at 0.6 and move with their attribute", () => {
  it("positioning → cover", () => {
    expect(coverOf(AVERAGE_TRAITS, H)).toBe(0);
    expect(coverOf(t({ positioning: 0.8 }), H)).toBeCloseTo(0.1, 9);
    expect(coverOf(t({ positioning: 0.4 }), H)).toBeCloseTo(-0.1, 9);
  });
  it("positioning → off-angle: exactly one side pays", () => {
    expect(offAngleMs(AVERAGE_TRAITS, H)).toEqual({ peekerMs: 0, holderMs: 0 });
    const good = offAngleMs(t({ positioning: 0.8 }), H);
    expect(good.peekerMs).toBeCloseTo(50, 9);
    expect(good.holderMs).toBe(0);
    const bad = offAngleMs(t({ positioning: 0.4 }), H);
    expect(bad.peekerMs).toBe(0);
    expect(bad.holderMs).toBeCloseTo(50, 9);
  });
  it("lurking → quiet approach length", () => {
    expect(lurkQuietUnits(1500, AVERAGE_TRAITS, H)).toBe(1500);
    expect(lurkQuietUnits(1500, t({ lurking: 0.8 }), H)).toBeCloseTo(2100, 6);
    expect(lurkQuietUnits(1500, t({ lurking: 0.4 }), H)).toBeCloseTo(900, 6);
  });
  it("utilityUsage → radius, agentMastery → windup", () => {
    expect(utilityRadiusScale(AVERAGE_TRAITS, H)).toBe(1);
    expect(utilityRadiusScale(t({ utilityUsage: 0.8 }), H)).toBeCloseTo(1.1, 9);
    expect(masteryWindupScale(AVERAGE_TRAITS, H)).toBe(1);
    expect(masteryWindupScale(t({ agentMastery: 0.8 }), H)).toBeCloseTo(0.85, 9);
    expect(masteryWindupScale(t({ agentMastery: 0.2 }), H)).toBeCloseTo(1.3, 9);
  });
});
