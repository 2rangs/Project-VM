// Per-map comp choice (comp-select.ts, MatchConfig.compSelection). Off → the fixed ASCENT_COMP
// (byte-identical); on → each team's pick is deterministic per seed, a manager's `comps` wins,
// and the chosen agents reach the round roster, the box score and the session state.
import { describe, expect, it } from "vitest";
import { runMatch } from "../src/match.js";
import { createMatchSession } from "../src/session.js";
import { ASCENT_COMP } from "../src/abilities.js";
import { assignSeats, chooseComp, scoreComps, spikeCarrierSeat, teamCompOptions, validateComp, fieldableAgent } from "../src/comp-select.js";
import { simulatableTeamRefs } from "../src/teams.js";

const teams = simulatableTeamRefs();
const base = { teamA: teams[0]!, teamB: teams[1]!, map: "Ascent", seed: 7, maxRounds: 3 } as const;

describe("comp choice formula", () => {
  it("seats each agent with the player who plays it best", () => {
    const mastery = [0, 1, 2, 3, 4].map((seat) => (a: string) => (a === ["c", "d", "e", "a", "b"][seat] ? 0.9 : 0.5));
    const r = assignSeats(["a", "b", "c", "d", "e"], mastery);
    expect(r.agents).toEqual(["c", "d", "e", "a", "b"]);
    expect(r.fit).toBeCloseTo(0.9);
  });

  it("is deterministic per seed and salt, probabilities sum to 1", () => {
    const req = { map: "Bind", mastery: Array.from({ length: 5 }, () => () => 0.7), decisionMaking: 0.6, seed: 3, salt: "A" };
    const a = chooseComp(req)!;
    expect(chooseComp(req)!.agents).toEqual(a.agents);
    expect(a.candidates!.reduce((s, c) => s + c.probability, 0)).toBeCloseTo(1);
    expect(a.candidates!.every((c) => c.agents.every(fieldableAgent))).toBe(true);
  });

  it("neutral players on Ascent most likely field the map's most played comp", () => {
    const { candidates } = scoreComps({ map: "Ascent", mastery: Array.from({ length: 5 }, () => () => 0.7), decisionMaking: 0.6 });
    expect([...candidates[0]!.agents].sort()).toEqual(["jett", "kay-o", "killjoy", "omen", "sova"]);
  });

  it("a team whose players all play Bind's built comp prefers it over unknown agents", () => {
    const own = ["brimstone", "viper", "raze", "skye", "chamber"];
    const mastery = own.map((agent) => (a: string) => (a === agent ? 0.9 : 0.3));
    const { candidates } = scoreComps({ map: "Bind", mastery, decisionMaking: 0.6 });
    expect(candidates[0]!.agents).toEqual(own);
  });

  it("a sharper IGL (higher decisionMaking) concentrates on the best comp", () => {
    const mastery = Array.from({ length: 5 }, () => () => 0.7);
    const sharp = scoreComps({ map: "Haven", mastery, decisionMaking: 1 }).candidates[0]!.probability;
    const weak = scoreComps({ map: "Haven", mastery, decisionMaking: 0 }).candidates[0]!.probability;
    expect(sharp).toBeGreaterThan(weak);
  });

  it("team taste: identical players on two teams rank comps differently, and each team keeps its own order", () => {
    const req = { map: "Ascent", mastery: Array.from({ length: 5 }, () => () => 0.7), decisionMaking: 0.6 };
    const order = (teamId?: string) => scoreComps({ ...req, ...(teamId ? { teamId } : {}) }).candidates.map((c) => [...c.agents].sort().join(","));
    expect(order("t1")).toEqual(order("t1"));
    expect(order("t1")).not.toEqual(order("t2"));
    // no team → no taste term (the formula as before)
    expect(order()[0]).toBe(["jett", "kay-o", "killjoy", "omen", "sova"].join(","));
    // σ = 0 switches it off
    expect(scoreComps({ ...req, teamId: "t1", tuning: { compTasteSpread: 0 } }).candidates.map((c) => [...c.agents].sort().join(","))).toEqual(order());
  });

  it("real teams differ on a map: across the simulatable teams no one comp takes more than half", () => {
    const counts = new Map<string, number>();
    for (const t of teams) {
      const c = teamCompOptions({ teamId: t.id, map: "Ascent", seed: 1, salt: "A" })!;
      const k = [...c.agents].sort().join(",");
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    expect(Math.max(...counts.values()) / teams.length).toBeLessThan(0.5);
    expect(counts.size).toBeGreaterThan(3);
  });

  it("maps without comp data still get a fieldable comp (league picks, standard template)", () => {
    const c = teamCompOptions({ teamId: teams[0]!.id, map: "Icebox", seed: 1, salt: "A" })!;
    expect(c.agents).toHaveLength(5);
    expect(new Set(c.agents).size).toBe(5);
  });

  it("spike carrier: the sentinel's seat (atk4 on the fixed comp), else a doubled role", () => {
    expect(spikeCarrierSeat(ASCENT_COMP)).toBe(3);
    expect(spikeCarrierSeat(["killjoy", "omen", "sova", "kay-o", "jett"])).toBe(0);
    // Bind 2 controllers + 2 initiators, no sentinel: the last seat of a doubled role (fade) carries
    expect(spikeCarrierSeat(["raze", "brimstone", "skye", "viper", "fade"])).toBe(4);
    expect(spikeCarrierSeat(["raze", "brimstone", "skye", "viper", "jett"])).toBe(4);
  });

  it("validateComp normalizes slugs and rejects bad comps", () => {
    expect(validateComp(["omen", "sova", "kayo", "killjoy", "jett"])).toContain("kay-o");
    expect(() => validateComp(["omen", "omen", "sova", "jett", "killjoy"])).toThrow();
    expect(() => validateComp(["omen", "sova"])).toThrow();
    expect(() => validateComp(["omen", "sova", "jett", "killjoy", "nobody"])).toThrow();
  });
});

describe("MatchConfig.compSelection", () => {
  it("off (explicit false): both teams field ASCENT_COMP and the result records it as default", () => {
    const r = runMatch({ ...base, compSelection: false });
    expect(r.comps.A).toEqual({ agents: ASCENT_COMP, source: "default" });
    expect(r.comps.B.source).toBe("default");
  });

  it("default (no field): compSelection is ON — teams field a selected comp", () => {
    const r = runMatch(base);
    expect(r.comps.A.source).toBe("selected");
    expect(r.comps.B.source).toBe("selected");
  });

  it("on: deterministic per seed, recorded, and the agents reach the round roster and box score", () => {
    const cfg = { ...base, compSelection: true, boxScore: true };
    const r1 = runMatch(cfg);
    const r2 = runMatch(cfg);
    expect(r1.comps.A.agents).toEqual(r2.comps.A.agents);
    expect(r1.score).toEqual(r2.score);
    expect(r1.comps.A.source).toBe("selected");
    const lines = Object.values(r1.boxScore!.players);
    expect(lines.filter((p) => p.teamSlot === "A").map((p) => p.agentId).sort()).toEqual([...r1.comps.A.agents].sort());
    expect(lines.filter((p) => p.teamSlot === "B").map((p) => p.agentId).sort()).toEqual([...r1.comps.B.agents].sort());
  });

  it("a manager's comps entry wins over the selection for its slot", () => {
    const mine = ["viper", "brimstone", "raze", "skye", "chamber"];
    const r = runMatch({ ...base, compSelection: true, comps: { A: mine } });
    expect(r.comps.A).toEqual({ agents: mine, source: "manager" });
    expect(r.comps.B.source).toBe("selected");
  });

  it("abilities on with selected comps: the catalog covers both teams' agents (no crash)", () => {
    const r = runMatch({ ...base, compSelection: true, enableAbilities: true, comps: { B: ["viper", "brimstone", "raze", "skye", "chamber"] } });
    expect(r.rounds.length).toBeGreaterThan(0);
  });

  it("the session state exposes each team's agents before the first round", () => {
    const s = createMatchSession({ ...base, compSelection: true });
    const st = s.state();
    expect(st.comps.A).toHaveLength(5);
    expect(st.comps.B).toHaveLength(5);
  });
});
