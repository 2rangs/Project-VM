/**
 * Utility-intel: the IGL's hypothesis steers the pre-plant attack call (behind MatchConfig
 * .utilityIntel / TeamPolicyOptions.utilityIntel, default OFF). Counterfactuals: one condition
 * changed at a time, and the flag OFF leaves the call byte-identical to the pooled engine.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { TeamDecisionPolicy, viewFromTeamContext, type TeamPolicyOptions } from "@pv/team-engine";
import { loadDecisionContext } from "@pv/world-state";
import { SeededRng } from "@pv/simulation-core";
import { asAgentId, asAbilityId, type PolicyView, type SoundObservation, type TeamStrategy, type Vector3 } from "@pv/shared-types";
import { AscentSpatialStub } from "./fixtures/ascent-stub.js";

const here = dirname(fileURLToPath(import.meta.url));
const spatial = new AscentSpatialStub();
const rng = (seed: number | string) => new SeededRng(seed).stream("policy");
const loadView = (s: string): PolicyView =>
  viewFromTeamContext(loadDecisionContext(JSON.parse(readFileSync(join(here, "fixtures", "scenarios", `scenario_${s}.json`), "utf8"))));

const AT: Record<string, Vector3> = {
  "a-main": { x: 720, y: 615, z: 0 }, "a-site": { x: 780, y: 360, z: 0 },
  "b-main": { x: 280, y: 615, z: 0 }, "b-site": { x: 230, y: 360, z: 0 }, "mid-courtyard": { x: 500, y: 505, z: 0 },
};
type RawIdentity = { abilityKind: string | null; role: string | null; agentId: string | null; abilityId: string | null };
const cast = (zone: string, now: number, id: RawIdentity): SoundObservation => ({
  kind: "abilityCast", approxPosition: AT[zone]!, heardAtMs: now, confidence: 0.4,
  identity: { abilityKind: id.abilityKind, role: id.role, agentId: id.agentId === null ? null : asAgentId(id.agentId), abilityId: id.abilityId === null ? null : asAbilityId(id.abilityId) },
});
const step = (zone: string, now: number): SoundObservation => ({ kind: "footstep", approxPosition: AT[zone]!, heardAtMs: now, confidence: 0.6 });

/** Full-buy attack view with the given heard sounds. */
function attackView(audible: SoundObservation[], now = 95_000): PolicyView {
  const v = loadView("01");
  const teammates = v.teammates.map((p) => ({ ...p, alive: true }));
  return {
    ...v, roundNumber: 5, timeRemainingMs: now, knownEnemyAliveCount: 5,
    economy: { ...v.economy, credits: 4500 }, teammates,
    spike: { phase: "carried", position: null, holderId: teammates[0]!.id, detonationInMs: null },
    observation: { ...v.observation, timestampMs: now, visibleEnemies: [], audibleEvents: audible },
    belief: { ...v.belief, enemyPositionBeliefs: [] },
  };
}

/** How often, over `n` seeds, the opening call equals `want`. */
function openingCount(view: PolicyView, options: TeamPolicyOptions, want: TeamStrategy, n = 200): number {
  let count = 0;
  for (let seed = 0; seed < n; seed++) {
    const opening = new TeamDecisionPolicy(spatial, options).decideWithTrace(view, rng(seed)).trace.plan.opening as TeamStrategy;
    if (opening === want) count++;
  }
  return count;
}

const bStack: SoundObservation[] = [
  cast("b-main", 95_000, { abilityKind: "recon", role: "initiator", agentId: "sova", abilityId: "sova:Ability2" }),
  cast("b-site", 95_000, { abilityKind: "trap", role: "sentinel", agentId: "killjoy", abilityId: "killjoy:Ability1" }),
  step("b-main", 95_000), step("b-site", 95_000),
];

describe("utility-intel steers the attack call (flag on), and is inert (flag off)", () => {
  it("B skill sounds + footsteps → the read calls B stacked, A thin, in Korean", () => {
    const policy = new TeamDecisionPolicy(spatial, { utilityIntel: true });
    policy.decideWithTrace(attackView(bStack), rng(1));
    const h = policy.utilityHypothesis()!;
    expect(h).not.toBeNull();
    expect(h.stackedRegion).toBe("B");
    expect(h.targetRegion).toBe("A");
    expect(h.narrativeKo).toContain("보아하니");
    expect(h.narrativeKo).toContain("소바");
  });

  it("counterfactual — the flag shifts the call toward the read's plan (fake B → hit A)", () => {
    const view = attackView(bStack);
    // the hypothesis calls a heavy B stack → fake B, rotate to A: the fakeBtoA call becomes far
    // more common than in the pooled engine (which already hits A directly, but rarely via a fake).
    const off = openingCount(view, {}, "fakeBtoA");
    const on = openingCount(view, { utilityIntel: true }, "fakeBtoA");
    expect(on).toBeGreaterThan(off + 40);
  });

  it("flag OFF builds no hypothesis and leaves the opening unchanged from no-flag", () => {
    const view = attackView(bStack);
    const policy = new TeamDecisionPolicy(spatial, { utilityIntel: false });
    policy.decideWithTrace(view, rng(3));
    expect(policy.utilityHypothesis()).toBeNull();
    // the per-seed opening is identical with the flag absent vs explicitly false
    for (let seed = 0; seed < 50; seed++) {
      const a = new TeamDecisionPolicy(spatial, {}).decideWithTrace(view, rng(seed)).trace.plan.opening;
      const b = new TeamDecisionPolicy(spatial, { utilityIntel: false }).decideWithTrace(view, rng(seed)).trace.plan.opening;
      expect(a).toBe(b);
    }
  });

  it("no cues: with the flag on the opening is still unchanged (no boost without a read)", () => {
    const view = attackView([]);
    for (let seed = 0; seed < 60; seed++) {
      const off = new TeamDecisionPolicy(spatial, {}).decideWithTrace(view, rng(seed)).trace.plan.opening;
      const on = new TeamDecisionPolicy(spatial, { utilityIntel: true }).decideWithTrace(view, rng(seed)).trace.plan.opening;
      expect(on).toBe(off);
    }
  });
});
