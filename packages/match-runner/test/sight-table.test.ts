// sim-perf part B: MatchConfig.sightTable selects the node-to-node sight table. "art" (default) is the
// committed <map>.vis.json; "pawn" is <map>.vis-pawn.json (three-mesh-bvh on the in-game collision mesh),
// falling back to the art table on maps without one.
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadSpatial } from "../src/setup.js";

// The pawn tables derive from game collision geometry and are local only (.gitignore).
const HAS_PAWN = existsSync(fileURLToPath(new URL("../../../datasets/spatial/lotus/lotus.vis-pawn.json", import.meta.url)));

function visibleCount(mapId: string, table?: "art" | "pawn"): number {
  const nav = loadSpatial(mapId, table).nav!;
  let c = 0;
  for (let i = 0; i < nav.nodeCount; i += 7) for (let j = i + 1; j < nav.nodeCount; j += 5) if (nav.nodesVisible(i, j)) c++;
  return c;
}

describe("sightTable", () => {
  it("default is the art table; 'art' is the same", () => {
    expect(visibleCount("ascent")).toBe(visibleCount("ascent", "art"));
  });
  it.skipIf(!HAS_PAWN)("'pawn' loads a different table on a map that has one (Lotus: half the art table's pairs pass walls)", () => {
    expect(visibleCount("lotus", "pawn")).toBeLessThan(visibleCount("lotus", "art") * 0.7);
  });
  it("'pawn' falls back to the art table on a map without one", () => {
    expect(visibleCount("breeze", "pawn")).toBe(visibleCount("breeze", "art"));
  });
});
