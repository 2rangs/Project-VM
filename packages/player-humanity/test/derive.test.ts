import { describe, it, expect } from "vitest";
import {
  deriveHumanity,
  deriveAgentMastery,
  experienceFactor,
  normName,
  NEUTRAL_HUMANITY,
  type HumanityInput,
} from "../src/index.js";

const base: HumanityInput = {
  assignedAgent: "kayo",
  assignedAgentRole: "Initiator",
  playerRole: "initiator",
  agentPool: ["sova", "kay-o", "breach"],
  maps: 150,
  hasRatings: true,
  attrs: { aim: 0.7, firstBulletAccuracy: 0.65, gameSense: 0.7, aggression: 0.5, clutch: 0.6, consistency: 0.6 },
};

describe("normName", () => {
  it("normalises agent spellings", () => {
    expect(normName("KAY/O")).toBe("kayo");
    expect(normName("kay-o")).toBe("kayo");
    expect(normName("kayo")).toBe("kayo");
  });
});

describe("experienceFactor", () => {
  it("rises from 0.6 to 1.0 with maps and caps for lowSample", () => {
    expect(experienceFactor(0)).toBeCloseTo(0.6, 5);
    expect(experienceFactor(120)).toBeCloseTo(1.0, 5);
    expect(experienceFactor(240)).toBeCloseTo(1.0, 5); // clamped
    expect(experienceFactor(200, true)).toBeLessThanOrEqual(0.8);
  });
});

describe("deriveAgentMastery", () => {
  it("in-pool + role match + experience → high", () => {
    const m = deriveAgentMastery(base);
    expect(m).toBeGreaterThan(0.85);
  });

  it("off-pool is markedly lower than in-pool", () => {
    const off = deriveAgentMastery({ ...base, agentPool: ["jett", "raze"] });
    const on = deriveAgentMastery(base);
    expect(off).toBeLessThan(on - 0.2);
  });

  it("off-pool but right role beats off-pool wrong role", () => {
    const rightRole = deriveAgentMastery({ ...base, agentPool: ["jett"], assignedAgentRole: "Initiator", playerRole: "initiator" });
    const wrongRole = deriveAgentMastery({ ...base, agentPool: ["jett"], assignedAgentRole: "Duelist", playerRole: "controller" });
    expect(rightRole).toBeGreaterThan(wrongRole);
  });

  it("recognises the agent across spellings (kay-o in pool, assigned kayo)", () => {
    const m = deriveAgentMastery({ ...base, assignedAgent: "kayo", agentPool: ["kay-o"] });
    expect(m).toBeGreaterThan(0.85); // treated as in-pool
  });

  it("career override wins over the derived prior", () => {
    const m = deriveAgentMastery({ ...base, agentPool: ["jett"], agentMasteryOverride: { kayo: 0.95 } });
    expect(m).toBeCloseTo(0.95, 5);
  });

  it("no ratings → neutral", () => {
    expect(deriveAgentMastery({ ...base, hasRatings: false })).toBe(NEUTRAL_HUMANITY.agentMastery);
  });

  it("stays within [0,1]", () => {
    for (const maps of [0, 10, 300]) {
      for (const pool of [[], ["kayo"], ["a", "b", "c", "d", "e", "f", "g", "h"]]) {
        const m = deriveAgentMastery({ ...base, maps, agentPool: pool });
        expect(m).toBeGreaterThanOrEqual(0);
        expect(m).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("deriveShotReliance", () => {
  it("high aim vs low game-sense → above neutral", () => {
    const h = deriveHumanity({ ...base, attrs: { aim: 0.85, firstBulletAccuracy: 0.85, gameSense: 0.45, aggression: 0.7 } });
    expect(h.shotReliance).toBeGreaterThan(0.6);
  });
  it("utility player (high game-sense, low aim) → below neutral", () => {
    const h = deriveHumanity({ ...base, attrs: { aim: 0.5, firstBulletAccuracy: 0.5, gameSense: 0.8, aggression: 0.4 } });
    expect(h.shotReliance).toBeLessThan(0.5);
  });
  it("neutral stats → ~0.5", () => {
    const h = deriveHumanity({ ...base, attrs: { aim: 0.6, firstBulletAccuracy: 0.6, gameSense: 0.6, aggression: 0.5 } });
    expect(h.shotReliance).toBeCloseTo(0.5, 2);
  });
});

describe("deriveComposure", () => {
  it("high clutch/consistency/experience → high", () => {
    const h = deriveHumanity({ ...base, maps: 200, attrs: { ...base.attrs, clutch: 0.9, consistency: 0.8 } });
    expect(h.composure).toBeGreaterThan(0.75);
  });
  it("low clutch → low", () => {
    const h = deriveHumanity({ ...base, maps: 20, attrs: { ...base.attrs, clutch: 0.2, consistency: 0.3 } });
    expect(h.composure).toBeLessThan(0.5);
  });
});
