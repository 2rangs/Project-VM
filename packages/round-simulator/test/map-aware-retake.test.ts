// Map-aware retake (SimConfig.mapAwareRetake): the post-plant pre-aim floor is a monotone function
// of the site's measured retake openness, clamped to a physical band, centred on the global
// PREAIM_PEEK_FLOOR_POST at the neutral mouth-openness. See docs/handoff/map-aware-retake.md.
import { describe, it, expect } from "vitest";
import { mapAwareRetakeFloor } from "../src/index.js";

describe("mapAwareRetakeFloor — floor as a function of retake openness", () => {
  it("is monotonically increasing in openness (opener mouth → weaker guard → stronger retake)", () => {
    const xs = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1];
    const ys = xs.map(mapAwareRetakeFloor);
    for (let i = 1; i < ys.length; i++) expect(ys[i]!).toBeGreaterThanOrEqual(ys[i - 1]! - 1e-9);
  });

  it("stays inside a physical band for every openness in [0,1]", () => {
    for (let o = 0; o <= 1.0001; o += 0.05) {
      const f = mapAwareRetakeFloor(o);
      // The band: never below a hard floor (a guard cannot negate the whole peek — the shoulder
      // clears first) and never above the pre-plant holder's floor (0.8-ish), whatever the constants.
      expect(f).toBeGreaterThanOrEqual(0.2 - 1e-9);
      expect(f).toBeLessThanOrEqual(0.85 + 1e-9);
    }
  });

  it("a tight mouth (openness 0) weakens the retake vs an open one (openness 1)", () => {
    // Floor = the share of the peeker's advantage the guard still pays; a LOWER floor is a STRONGER
    // guard. A tight single-corner mouth → low floor → strong guard → weak retake; a wide-open front
    // → high floor → weaker guard → stronger retake.
    expect(mapAwareRetakeFloor(0)).toBeLessThan(mapAwareRetakeFloor(1));
  });
});
