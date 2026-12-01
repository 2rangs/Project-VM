import { describe, it, expect } from "vitest";
import {
  asPlayerId,
  asTeamId,
  asAgentId,
  asAbilityId,
  type BeliefState,
  type ObservationState,
  type SoundObservation,
  type Vector3,
} from "@pv/shared-types";

/** Plain-string identity for a test cast; branded ids are minted here so call sites stay readable. */
type RawIdentity = { abilityKind: string | null; role: string | null; agentId: string | null; abilityId: string | null };
const ident = (r: RawIdentity): NonNullable<SoundObservation["identity"]> => ({
  abilityKind: r.abilityKind, role: r.role,
  agentId: r.agentId === null ? null : asAgentId(r.agentId),
  abilityId: r.abilityId === null ? null : asAbilityId(r.abilityId),
});
import { buildUtilityIntelHypothesis, toTacticalHypotheses } from "../src/hypothesis.js";
import { AscentSpatialStub } from "./fixtures/ascent-stub.js";

const spatial = new AscentSpatialStub();
const at = (zone: string): Vector3 => {
  // the stub's anchors are minimapUnits; nearestZone round-trips them, which is all we need.
  const map: Record<string, Vector3> = {
    "b-main": { x: 280, y: 615, z: 0 }, "b-site": { x: 230, y: 360, z: 0 },
    "a-main": { x: 720, y: 615, z: 0 }, "a-site": { x: 780, y: 360, z: 0 },
    "mid-courtyard": { x: 500, y: 505, z: 0 },
  };
  return map[zone]!;
};

function cast(zone: string, now: number, identity: RawIdentity, confidence = 0.4): SoundObservation {
  return { kind: "abilityCast", approxPosition: at(zone), heardAtMs: now, confidence, identity: ident(identity) };
}
function footstep(zone: string, now: number, confidence = 0.6): SoundObservation {
  return { kind: "footstep", approxPosition: at(zone), heardAtMs: now, confidence };
}

function obs(now: number, audible: SoundObservation[]): ObservationState {
  return {
    observerId: asPlayerId("attackers"),
    teamId: asTeamId("attackers"),
    timestampMs: now,
    visibleEnemies: [],
    audibleEvents: audible,
    teammateReports: [],
    knownMapChanges: [],
  };
}
const emptyBelief = (now: number): BeliefState => ({
  playerId: asPlayerId("attackers"), timestampMs: now,
  enemyPositionBeliefs: [], tacticalHypotheses: [], threatZones: [], confidence: 0.3,
});

describe("utility-intel hypothesis: the IGL reads skill sounds into a plan", () => {
  it("B skill sounds + footsteps → B read as stacked, A thin, attack steered to A", () => {
    const now = 90_000;
    const h = buildUtilityIntelHypothesis({
      observation: obs(now, [
        cast("b-main", now, { abilityKind: "recon", role: "initiator", agentId: "sova", abilityId: "sova:Ability2" }),
        cast("b-site", now, { abilityKind: "trap", role: "sentinel", agentId: "killjoy", abilityId: "killjoy:Ability1" }),
        footstep("b-main", now),
        footstep("b-site", now),
      ]),
      belief: emptyBelief(now),
      side: "attack",
      knownEnemyAlive: 5,
    }, spatial);

    const b = h.headcounts.find((x) => x.region === "B")!;
    const a = h.headcounts.find((x) => x.region === "A");
    expect(b.estimate).toBeGreaterThan(a?.estimate ?? 0);
    expect(h.stackedRegion).toBe("B");
    expect(h.targetRegion).toBe("A");
    expect(["executeA", "fakeThenRotate"]).toContain(h.planHint);
    // the located agents carry the identity the casts revealed
    expect(h.locatedAgents.some((l) => l.agentId === "sova")).toBe(true);
    expect(h.locatedAgents.some((l) => l.agentId === "killjoy")).toBe(true);
    // Korean narrative is of the "~보아하니 ~추정 → ~간다" shape and names the agents/effect
    expect(h.narrativeKo).toContain("보아하니");
    expect(h.narrativeKo).toContain("소바");
    expect(h.narrativeKo).toMatch(/A|B/);
  });

  it("a faint far cast reveals only 'someone cast something' — no agent, low weight", () => {
    const now = 60_000;
    const h = buildUtilityIntelHypothesis({
      observation: obs(now, [cast("b-site", now, { abilityKind: null, role: null, agentId: null, abilityId: null }, 0.18)]),
      belief: emptyBelief(now),
      side: "attack",
      knownEnemyAlive: 5,
    }, spatial);
    expect(h.locatedAgents.every((l) => l.agentId === null)).toBe(true);
    // one faint cue is not enough to call a non-default plan
    expect(h.planHint).toBe("defaultLateExecute");
  });

  it("no cues → default plan and an explicit 'no read' narrative", () => {
    const now = 100_000;
    const h = buildUtilityIntelHypothesis({ observation: obs(now, []), belief: emptyBelief(now), side: "attack", knownEnemyAlive: 5 }, spatial);
    expect(h.planHint).toBe("defaultLateExecute");
    expect(h.headcounts).toHaveLength(0);
    expect(h.narrativeKo).toContain("단서 없음");
  });

  it("stale cues fade: an 8s-old cast carries no weight", () => {
    const now = 50_000;
    const fresh = buildUtilityIntelHypothesis({ observation: obs(now, [cast("b-main", now, { abilityKind: "smoke", role: "controller", agentId: "omen", abilityId: "omen:Ability2" })]), belief: emptyBelief(now), side: "attack", knownEnemyAlive: 5 }, spatial);
    const old = buildUtilityIntelHypothesis({ observation: obs(now, [cast("b-main", now - 9000, { abilityKind: "smoke", role: "controller", agentId: "omen", abilityId: "omen:Ability2" })]), belief: emptyBelief(now), side: "attack", knownEnemyAlive: 5 }, spatial);
    expect(fresh.evidence.length).toBeGreaterThan(0);
    expect(old.evidence).toHaveLength(0);
  });

  it("deterministic: same input → identical hypothesis", () => {
    const now = 77_000;
    const input = { observation: obs(now, [cast("a-main", now, { abilityKind: "flash", role: "initiator", agentId: "kayo", abilityId: "kayo:Ability1" }), footstep("a-main", now)]), belief: emptyBelief(now), side: "attack" as const, knownEnemyAlive: 5 };
    expect(buildUtilityIntelHypothesis(input, spatial)).toEqual(buildUtilityIntelHypothesis(input, spatial));
  });

  it("toTacticalHypotheses yields a normalised distribution tagged with the narrative", () => {
    const now = 90_000;
    const h = buildUtilityIntelHypothesis({ observation: obs(now, [cast("b-main", now, { abilityKind: "recon", role: "initiator", agentId: "sova", abilityId: "sova:Ability2" }), footstep("b-main", now), footstep("b-site", now)]), belief: emptyBelief(now), side: "attack", knownEnemyAlive: 5 }, spatial);
    const th = toTacticalHypotheses(h);
    const total = th.reduce((s, x) => s + x.probability, 0);
    expect(total).toBeCloseTo(1, 3);
    expect(th[0]!.rationale).toBe(h.narrativeKo);
  });
});
