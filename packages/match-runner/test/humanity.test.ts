// PROJECT V — player humanity (docs/handoff/player-humanity.md): the flag is inert by default
// (byte-identical), changes behaviour when on, stays deterministic, and emits legible humanity tags.
import { describe, expect, it } from "vitest";
import { runMatch, rosterHumanity, simulatableTeamRefs, type MatchConfig } from "../src/index.js";
import { ASCENT_COMP } from "../src/abilities.js";

const teams = simulatableTeamRefs();
// compSelection pinned off: this isolates the humanity flag on the fixed ASCENT_COMP baseline where
// the common cast-quality tags reliably appear (compSelection is ON by default since the PV9 re-gate).
const cfg = (over: Partial<MatchConfig> = {}): MatchConfig => ({ teamA: teams[0]!, teamB: teams[1]!, map: "Ascent", seed: 7, maxRounds: 12, compSelection: false, ...over });
const events = (m: ReturnType<typeof runMatch>) => m.rounds.map((r) => r.events);

describe("player humanity flag", () => {
  it("playerHumanity is on by default — identical to playerHumanity:true", () => {
    expect(events(runMatch(cfg({ enableAbilities: true, playerHumanity: true })))).toEqual(events(runMatch(cfg({ enableAbilities: true }))));
  });

  it("with abilities off and no pressure round, humanity changes nothing (mastery/shot need abilities)", () => {
    // Mastery acts only on casts; shot reliance only with abilities (gun-vs-utility needs utility).
    // Pressure acts only on match-point/OT rounds, which a 12-round match never reaches. So a short
    // abilities-off match is identical on/off — the default game is undisturbed.
    const off = events(runMatch(cfg({ playerHumanity: false })));
    const on = events(runMatch(cfg({ playerHumanity: true })));
    expect(on).toEqual(off);
  });

  it("off vs on differ with abilities on (mastery + shot reliance active)", () => {
    const off = events(runMatch(cfg({ enableAbilities: true, playerHumanity: false })));
    const on = events(runMatch(cfg({ enableAbilities: true, playerHumanity: true })));
    expect(on).not.toEqual(off);
  });

  it("is deterministic with humanity on (same seed → identical EventLog)", () => {
    const a = events(runMatch(cfg({ playerHumanity: true, enableAbilities: true })));
    const b = events(runMatch(cfg({ playerHumanity: true, enableAbilities: true })));
    expect(a).toEqual(b);
  });

  it("off vs on with abilities differ, and on emits humanity tags", () => {
    const off = events(runMatch(cfg({ enableAbilities: true, playerHumanity: false })));
    const onMatch = runMatch(cfg({ enableAbilities: true, playerHumanity: true }));
    expect(events(onMatch)).not.toEqual(off);
    const tags = new Set<string>();
    for (const r of onMatch.rounds) for (const e of r.events) if (e.kind === "humanity") tags.add((e.detail ?? "").split(":")[0]!);
    // Over 12 rounds of real rosters at least the common cast-quality tags appear.
    expect([...tags].some((t) => t === "castError" || t === "forgotCast")).toBe(true);
  });
});

describe("rosterHumanity derivation", () => {
  it("gives every rostered player a humanity in range, varying across players", () => {
    const hs = rosterHumanity(teams[0]!.id, 5, ASCENT_COMP);
    expect(hs).toHaveLength(5);
    for (const h of hs) {
      for (const v of [h.agentMastery, h.shotReliance, h.composure]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
    // real rosters are not all identical (data-driven spread)
    const masteries = new Set(hs.map((h) => h.agentMastery.toFixed(4)));
    expect(masteries.size).toBeGreaterThan(1);
  });

  it("an unknown team gets neutral humanity for all five", () => {
    const hs = rosterHumanity("no-such-team", 5, ASCENT_COMP);
    expect(hs.every((h) => h.agentMastery === 0.8 && h.shotReliance === 0.5 && h.composure === 0.6)).toBe(true);
  });
});
