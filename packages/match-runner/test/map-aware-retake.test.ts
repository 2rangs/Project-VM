// Map-aware retake (MatchConfig.mapAwareRetake): the post-plant guard's pre-aim advantage scales
// with the site's retake geometry. It runs ONLY under the gaze model (the floor it scales is the
// gaze-only crosshair-placement floor), so the default game is byte-identical with the flag on or
// off; under gaze + plantTactics it changes planted-round outcomes. See
// docs/handoff/map-aware-retake.md.
import { describe, it, expect } from "vitest";
import { runMatch, simulatableTeamRefs, type MatchConfig } from "../src/index.js";

const teams = simulatableTeamRefs();
const base: MatchConfig = { teamA: teams[0]!, teamB: teams[1]!, map: "Ascent", seed: 7, maxRounds: 24 };

const sig = (m: ReturnType<typeof runMatch>): string =>
  m.rounds.map((r) => `${r.winner}:${r.reason}:${r.planted ? 1 : 0}`).join("|");

describe("mapAwareRetake flag", () => {
  it("leaves the default (gaze-off) game byte-identical", () => {
    const off = runMatch(base);
    const on = runMatch({ ...base, mapAwareRetake: true });
    expect(sig(on)).toBe(sig(off));
  }, 60000);

  it("leaves a gaze+plantTactics run that it is not set on unchanged from omitting the field", () => {
    const a = runMatch({ ...base, gaze: true, plantTactics: true });
    const b = runMatch({ ...base, gaze: true, plantTactics: true, mapAwareRetake: false });
    expect(sig(b)).toBe(sig(a));
  }, 60000);

  it("changes planted-round outcomes under the gaze + plantTactics bundle", () => {
    // Aggregate several seeds: the floor shifts every post-plant guard duel, so across a few hundred
    // rounds at least one round-outcome flips (a single seed can wash out).
    const seeds = [3, 7, 11, 19, 23];
    const off = seeds.map((seed) => sig(runMatch({ ...base, seed, gaze: true, plantTactics: true }))).join("#");
    const on = seeds.map((seed) => sig(runMatch({ ...base, seed, gaze: true, plantTactics: true, mapAwareRetake: true }))).join("#");
    expect(off.includes(":1")).toBe(true); // planted rounds exist
    expect(on).not.toBe(off);
  }, 120000);
});
