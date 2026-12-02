// Map-aware retake (SimConfig.mapAwareRetake): the post-plant pre-aim floor is a monotone function
// of the site's measured retake openness, clamped to a physical band, centred on the global
// PREAIM_PEEK_FLOOR_POST at the neutral mouth-openness. See docs/handoff/map-aware-retake.md.
import { describe, it, expect } from "vitest";
import { mapAwareRetakeFloor } from "../src/index.js";

describe("mapAwareRetakeFloor — floor as a function of retake openness", () => {
  it("is monotonically decreasing in openness (tighter mouth → stronger guard → weaker retake)", () => {
    const xs = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1];
    const ys = xs.map(mapAwareRetakeFloor);
    for (let i = 1; i < ys.length; i++) expect(ys[i]!).toBeLessThanOrEqual(ys[i - 1]! + 1e-9);
  });

  it("stays inside a physical band for every openness in [0,1]", () => {
    for (let o = 0; o <= 1.0001; o += 0.05) {
      const f = mapAwareRetakeFloor(o);
      expect(f).toBeGreaterThanOrEqual(0.4 - 1e-9);
      expect(f).toBeLessThanOrEqual(0.82 + 1e-9);
    }
  });

  it("a fully closed mouth (openness 0) weakens the retake vs an open one (openness 1)", () => {
    // A tight single-corner mouth: the guard negates more of the peeker's advantage than on a wide
    // front, so the retaker is at a bigger disadvantage — a higher floor.
    expect(mapAwareRetakeFloor(0)).toBeGreaterThan(mapAwareRetakeFloor(1));
  });
});
