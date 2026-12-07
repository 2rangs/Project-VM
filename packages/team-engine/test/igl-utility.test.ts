// IGL utility (igl-utility.ts, MatchConfig.iglUtility): the opening call as softmax(U/T) over
// playbook prior + belief expected win − predictability − risk + mastery × familiarity.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  OpponentModel, StyleMemory, TeamDecisionPolicy, chooseStrategyByUtility, iglReadWeight, newScout, observeScout, viewFromTeamContext, DEFAULT_IGL_TUNING,
  type ChoiceContext, type IglRead, type StrategyChoice,
} from "@pv/team-engine";
import { loadDecisionContext } from "@pv/world-state";
import { SeededRng } from "@pv/simulation-core";
import type { PolicyView, TeamStrategy } from "@pv/shared-types";
import { AscentSpatialStub } from "./fixtures/ascent-stub.js";

const here = dirname(fileURLToPath(import.meta.url));
const spatial = new AscentSpatialStub();
const loadView = (s: string): PolicyView =>
  viewFromTeamContext(loadDecisionContext(JSON.parse(readFileSync(join(here, "fixtures", "scenarios", `scenario_${s}.json`), "utf8"))));
const rng = (seed: number | string) => new SeededRng(seed).stream("policy");

function blank(scenario: string, buyCall = "full"): PolicyView {
  const v = loadView(scenario);
  return {
    ...v,
    roundNumber: 5,
    economy: { ...v.economy, credits: buyCall === "eco" ? 1000 : 4500, buyCall },
    observation: { ...v.observation, visibleEnemies: [], audibleEvents: [] },
    belief: { ...v.belief, enemyPositionBeliefs: [] },
  };
}

const SHARP: IglRead = { playerId: "p1", decisionMaking: 0.95, callQuality: 0.95, awareness: 0.95 };
const WEAK: IglRead = { playerId: "p1", decisionMaking: 0.05, callQuality: 0.05, awareness: 0.05 };

function ctx(view: PolicyView, over: Partial<ChoiceContext> = {}): ChoiceContext {
  return {
    view, sites: ["A", "B"], bias: {}, memory: new StyleMemory(), igl: SHARP, inputs: {}, tuning: DEFAULT_IGL_TUNING,
    eco: view.economy.buyCall === "eco", partial: view.economy.buyCall === "force", ...over,
  };
}
const prob = (c: StrategyChoice, s: TeamStrategy) => c.candidates.find((x) => x.strategy === s)?.probability ?? 0;

describe("IGL utility — the read and the temperature", () => {
  it("ρ rises with the IGL's decisionMaking / callQuality / awareness and the manager's tactical", () => {
    expect(iglReadWeight(SHARP, 0.9)).toBeGreaterThan(iglReadWeight(SHARP, 0.1));
    expect(iglReadWeight(SHARP)).toBeGreaterThan(iglReadWeight(WEAK));
    expect(iglReadWeight(WEAK, 0)).toBeLessThan(0.1);
  });

  it("a weak IGL plays its habits: probabilities ≈ the playbook prior, whatever the read", () => {
    const view = blank("01");
    const m = new OpponentModel();
    for (let i = 0; i < 8; i++) m.observeRound({ opponentSide: "defense", defendersMet: { A: 3 } });
    const c = chooseStrategyByUtility(ctx(view, { igl: WEAK, inputs: { managerTactical: 0 }, read: m.read() }), rng(1));
    // habit: aExecute 1, bExecute 1 → nearly even despite the read
    expect(Math.abs(prob(c, "aExecute") - prob(c, "bExecute"))).toBeLessThan(0.06);
  });

  it("a sharp IGL reads the belief: defenders repeatedly met on A → B's execute is favoured", () => {
    const view = blank("01");
    const m = new OpponentModel();
    for (let i = 0; i < 8; i++) m.observeRound({ opponentSide: "defense", defendersMet: { A: 3 } });
    const c = chooseStrategyByUtility(ctx(view, { read: m.read() }), rng(1));
    expect(prob(c, "bExecute")).toBeGreaterThan(prob(c, "aExecute") + 0.15);
    expect(prob(c, "aExecute")).toBeGreaterThan(0); // never fully predictable
    expect(c.reason).toMatch(/bExecute|aExecute|midControl|fake/);
    expect(c.candidates[0]!.probability).toBeGreaterThanOrEqual(c.candidates[1]!.probability);
  });
});

describe("IGL utility — eco and force rounds choose by utility", () => {
  it("eco attack: pick play and stack-rush are both candidates (the legacy call was always default)", () => {
    const c = chooseStrategyByUtility(ctx(blank("01", "eco")), rng(2));
    expect(c.situation).toBe("attackEco");
    expect(prob(c, "default")).toBeGreaterThan(0.1);
    expect(prob(c, "aExecute") + prob(c, "bExecute")).toBeGreaterThan(0.1);
    // close fights level cheap guns: the rush is worth more to an eco than to a full buy, relative to the pick play
    const rushEdge = (x: StrategyChoice) => (x.candidates.find((k) => k.strategy === "aExecute")!.expectedWin - x.candidates.find((k) => k.strategy === "default")!.expectedWin);
    const force = chooseStrategyByUtility(ctx(blank("01", "force")), rng(2));
    expect(rushEdge(c)).toBeGreaterThan(rushEdge(force));
  });

  it("eco defence: hold / stack / forward push are candidates", () => {
    const c = chooseStrategyByUtility(ctx(blank("03", "eco")), rng(3));
    expect(c.situation).toBe("defenseEco");
    expect(c.candidates.map((x) => x.strategy).sort()).toEqual(["aggroPush", "defaultHold", "stackA", "stackB"]);
  });
});

describe("IGL utility — manager inputs", () => {
  it("a playbook weight of 0 removes a call; 10 doubles its habit", () => {
    const view = blank("01");
    const banned = chooseStrategyByUtility(ctx(view, { inputs: { playbook: { attack: { midControl: 0 } } } }), rng(4));
    expect(banned.candidates.some((x) => x.strategy === "midControl")).toBe(false);
    const loved = chooseStrategyByUtility(ctx(view, { igl: WEAK, inputs: { playbook: { attack: { fakeAtoB: 10 } } } }), rng(4));
    const plain = chooseStrategyByUtility(ctx(view, { igl: WEAK }), rng(4));
    expect(prob(loved, "fakeAtoB")).toBeGreaterThan(prob(plain, "fakeAtoB") * 1.5);
  });

  it("map mastery at the league median adds nothing; above it the drilled calls gain", () => {
    const view = blank("01");
    const median = chooseStrategyByUtility(ctx(view), rng(5));
    for (const c of median.candidates) expect(c.terms.mastery).toBeCloseTo(0, 6);
    const master = chooseStrategyByUtility(ctx(view, { inputs: { mapMastery: 1 } }), rng(5));
    const t = (s: TeamStrategy) => master.candidates.find((x) => x.strategy === s)!.terms.mastery;
    expect(t("aExecute")).toBeGreaterThan(t("fakeAtoB")); // executes are the habit (familiar), fakes are not
  });
});

describe("IGL utility — anti-strat and mixing", () => {
  it("defence: an attack seen rushing every round makes the forward push worse (style learned from sightings)", () => {
    const view = blank("03");
    const rushing = new StyleMemory();
    const slow = new StyleMemory();
    for (let i = 0; i < 6; i++) {
      const r = newScout("defense", 100_000); r.massShownMs = 12_000; r.lastElapsedMs = 40_000; rushing.fold(r);
      const s = newScout("defense", 100_000); s.massShownMs = 60_000; s.lastElapsedMs = 70_000; slow.fold(s);
    }
    const vsRush = chooseStrategyByUtility(ctx(view, { memory: rushing }), rng(6));
    const vsSlow = chooseStrategyByUtility(ctx(view, { memory: slow }), rng(6));
    expect(prob(vsSlow, "aggroPush")).toBeGreaterThan(prob(vsRush, "aggroPush") + 0.05);
    expect(vsRush.belief.style.slowRate).toBeLessThan(0.3);
  });

  it("a sharp IGL mixes: repeating one call lowers its own probability", () => {
    const view = blank("01");
    const mem = new StyleMemory();
    const first = chooseStrategyByUtility(ctx(view, { memory: mem }), rng(7));
    for (let i = 0; i < 6; i++) mem.recordCall("attackBuy", first.candidates.map((c) => c.strategy), "aExecute");
    const after = chooseStrategyByUtility(ctx(view, { memory: mem }), rng(7));
    expect(prob(after, "aExecute")).toBeLessThan(prob(first, "aExecute"));
    expect(after.candidates.find((c) => c.strategy === "aExecute")!.terms.predictability).toBeLessThan(0);
  });

  it("fog: only enemies the team actually sees are scouted — a belief hypothesis is not a sighting", () => {
    const v = blank("01");
    const scout = newScout("attack", 100_000);
    const hidden: PolicyView = { ...v, timeRemainingMs: 90_000 }; // belief may hold guesses; nothing visible
    observeScout(scout, hidden, spatial);
    expect(scout.firstSeen.size).toBe(0);
    const seen: PolicyView = {
      ...v, timeRemainingMs: 85_000,
      observation: { ...v.observation, visibleEnemies: [
        { playerId: "def1" as never, agentId: null, lastSeenPosition: v.teammates[0]!.position, lastSeenAtMs: 0, healthBand: "full", observedWeaponId: null, currentlyVisible: true },
        { playerId: "def2" as never, agentId: null, lastSeenPosition: v.teammates[0]!.position, lastSeenAtMs: 0, healthBand: "full", observedWeaponId: null, currentlyVisible: false },
      ] },
    };
    observeScout(scout, seen, spatial);
    expect([...scout.firstSeen.keys()]).toEqual(["def1"]);
    expect(scout.firstSeen.get("def1")!.elapsedMs).toBe(15_000);
  });
});

describe("IGL utility — in the policy", () => {
  it("off (no strategy inputs): no choice on the plan summary — the legacy call", () => {
    const p = new TeamDecisionPolicy(spatial);
    p.decide(blank("01"), rng(8));
    expect(p.planSummary()?.choice).toBeUndefined();
  });

  it("on: the opening call is the utility choice and the plan summary carries it with its alternatives", () => {
    const p = new TeamDecisionPolicy(spatial);
    p.setStrategyInputs({ managerTactical: 0.8 });
    p.decide(blank("01"), rng(8));
    const s = p.planSummary()!;
    expect(s.choice).toBeDefined();
    expect(s.opening).toBe(s.choice!.chosen);
    expect(s.choice!.candidates.length).toBeGreaterThanOrEqual(4);
    expect(s.choice!.temperature).toBeGreaterThan(0);
  });

  it("on: deterministic for a seed", () => {
    const run = () => { const p = new TeamDecisionPolicy(spatial); p.setStrategyInputs({}); p.decide(blank("01", "eco"), rng(9)); return p.planSummary()!.choice; };
    expect(run()).toEqual(run());
  });
});
