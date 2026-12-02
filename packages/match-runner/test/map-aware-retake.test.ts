// Map-aware retake (MatchConfig.mapAwareRetake, docs/handoff/map-aware-retake.md): the post-plant
// retake scales with the site's retake OPENNESS, strengthen-open-only. It runs only under the gaze
// model, so the default game is byte-identical; on covered-only geometry (every Ascent plant) it is a
// no-op; on own geometry with open sites it strengthens those retakes and changes outcomes.
import { describe, it, expect } from "vitest";
import { runMatch, simulatableTeamRefs, type MatchConfig } from "../src/index.js";

const teams = simulatableTeamRefs();
const base: MatchConfig = { teamA: teams[0]!, teamB: teams[1]!, map: "Ascent", seed: 7, maxRounds: 24 };

const sig = (m: ReturnType<typeof runMatch>): string =>
  m.rounds.map((r) => `${r.winner}:${r.reason}:${r.planted ? 1 : 0}`).join("|");
const seedsSig = (seeds: number[], cfg: Partial<MatchConfig>): string =>
  seeds.map((seed) => sig(runMatch({ ...base, ...cfg, seed }))).join("#");

describe("mapAwareRetake flag", () => {
  it("leaves the default (gaze-off) game byte-identical", () => {
    const off = runMatch(base);
    const on = runMatch({ ...base, mapAwareRetake: true });
    expect(sig(on)).toBe(sig(off));
  }, 60000);

  it("is byte-identical on Ascent under the bundle (covered-only geometry → no open site to strengthen)", () => {
    const seeds = [3, 7, 11, 19, 23];
    const off = seedsSig(seeds, { gaze: true, plantTactics: true });
    const on = seedsSig(seeds, { gaze: true, plantTactics: true, mapAwareRetake: true });
    expect(off.includes(":1")).toBe(true); // planted rounds exist
    expect(on).toBe(off);
  }, 120000);

  it("changes planted-round outcomes on own geometry with open sites (Split) under the bundle", () => {
    const seeds = [3, 7, 11, 19, 23];
    const own = { geometry: "own" as const, map: "Split", gaze: true, plantTactics: true };
    const off = seedsSig(seeds, own);
    const on = seedsSig(seeds, { ...own, mapAwareRetake: true });
    expect(off.includes(":1")).toBe(true);
    expect(on).not.toBe(off);
  }, 120000);
});
