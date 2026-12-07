/**
 * Attribute hooks in the team layer (MatchTuning.attrHooks fills `lurking` / `anchoring` on the
 * profiles): lurking → lurker designation, anchoring → hold persistence (throw hazard). Absent
 * ratings = the pre-hook behaviour; a 0.6 rating = no change.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { assignRoles, throwChance, viewFromTeamContext } from "@pv/team-engine";
import { loadDecisionContext } from "@pv/world-state";
import { SeededRng } from "@pv/simulation-core";
import type { PlayerProfile, PolicyView } from "@pv/shared-types";

const here = dirname(fileURLToPath(import.meta.url));
const rng = (seed: number | string) => new SeededRng(seed).stream("policy");
const view: PolicyView = viewFromTeamContext(loadDecisionContext(JSON.parse(readFileSync(join(here, "fixtures", "scenarios", "scenario_01.json"), "utf8"))));
const ids = view.teammates.map((p) => p.id);
const prof = (id: PlayerProfile["playerId"], aggression: number, extra: Partial<PlayerProfile> = {}): PlayerProfile =>
  ({ playerId: id, aggression, discipline: 0.5, decisionMaking: 0.5, teamwork: 0.5, ...extra });
const lurkers = (profiles: Map<string, PlayerProfile>) =>
  assignRoles({ ...view, teammates: view.teammates.map((p) => ({ ...p, alive: true })) }, "default", profiles, rng(1))
    .filter((r) => r.role === "lurker").map((r) => String(r.playerId));

describe("lurking → lurker designation", () => {
  // aggression 0.9, 0.75, 0.6, 0.45, 0.30: the last player is the least aggressive
  const base = (i: number) => 0.9 - i * 0.15;
  it("without lurking ratings: the least aggressive lurks (unchanged)", () => {
    expect(lurkers(new Map(ids.map((id, i) => [String(id), prof(id, base(i))])))).toEqual([String(ids[4])]);
  });
  it("all at 0.6: the same player", () => {
    expect(lurkers(new Map(ids.map((id, i) => [String(id), prof(id, base(i), { lurking: 0.6 })])))).toEqual([String(ids[4])]);
  });
  it("counterfactual — a born lurker one step more aggressive is picked over the merely passive player", () => {
    const m = new Map(ids.map((id, i) => [String(id), prof(id, base(i), { lurking: i === 3 ? 0.85 : 0.55 })]));
    expect(lurkers(m)).toEqual([String(ids[3])]);
  });
});

describe("anchoring → hold persistence (throw hazard)", () => {
  const p = { aggression: 0.6, discipline: 0.5, decisionMaking: 0.5 };
  it("absent or 0.6: the throw chance is unchanged", () => {
    expect(throwChance({ ...p, anchoring: 0.6 }, 0.5)).toBe(throwChance(p, 0.5));
  });
  it("a strong anchor throws less, a weak one more", () => {
    expect(throwChance({ ...p, anchoring: 0.85 }, 0.5)).toBeLessThan(throwChance(p, 0.5));
    expect(throwChance({ ...p, anchoring: 0.35 }, 0.5)).toBeGreaterThan(throwChance(p, 0.5));
  });
});
