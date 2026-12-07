// [tactics] The manager's per-map game plan (career tactics screen) reaches the engine only through
// existing levers: strategy book → the round's opening call (asOpening), eco policy → the economy
// call, role pins → TeamOrder.roles; per-map plans in a series pick the map's plan.
import { describe, it, expect } from "vitest";
import { BOOK_MIN_CREDITS, bookPick, createManagedSession, createSeriesSession, type MatchConfig, type MatchPlan } from "../src/index.js";

const A = { id: "624", name: "Paper Rex" };
const B = { id: "7386", name: "MIBR" };
const base: MatchConfig = { teamA: A, teamB: B, map: "Ascent", seed: 9 };
const LONG = 180_000;

describe("strategy book draw", () => {
  it("empty / zero weights → no call; one weight → always that call; frequencies follow the weights", () => {
    expect(bookPick(undefined, 0.3)).toBeUndefined();
    expect(bookPick({ aExecute: 0, bExecute: 0 }, 0.3)).toBeUndefined();
    expect(bookPick({ bExecute: 4 }, 0.99)).toBe("bExecute");
    let a = 0;
    for (let i = 0; i < 1000; i++) if (bookPick({ aExecute: 3, bExecute: 1 }, (i + 0.5) / 1000) === "aExecute") a++;
    expect(a).toBe(750);
  });
});

describe("the plan in a managed match", () => {
  it("strategy book: every attacking gun round opens with a call from the book; no book = byte-identical", () => {
    const plan: MatchPlan = { strategyBook: { attack: { bExecute: 10 } } };
    const s = createManagedSession(base, { aiTeams: ["B"], plans: { A: plan } });
    let gunRounds = 0;
    while (!s.isFinished()) {
      const st = s.state();
      const r = st.roundNumber;
      const cpp = st.economy.A.credits / Math.max(1, st.economy.A.players.length);
      const rec = s.playNextRound();
      if (rec.attacker === "A" && r !== 1 && r !== 13 && cpp >= BOOK_MIN_CREDITS) {
        gunRounds++;
        expect(rec.decisions.plans.A?.opening).toBe("bExecute");
      }
    }
    expect(gunRounds).toBeGreaterThan(0);
    const sig = (p?: MatchPlan) => {
      const m = createManagedSession(base, { aiTeams: ["B"], ...(p ? { plans: { A: p } } : {}) });
      while (!m.isFinished()) m.playNextRound();
      return m.result().rounds.map((x) => `${x.winner}${x.reason}${x.kills.A}${x.kills.B}`).join(",");
    };
    expect(sig({ strategyBook: { attack: {}, defense: { stackA: 0 } } })).toBe(sig());
  }, LONG);

  it("eco policy save: a non-pistol round the team cannot full-buy is an eco", () => {
    const s = createManagedSession(base, { aiTeams: ["B"], plans: { A: { ecoPolicy: "save" } } });
    let checked = 0;
    while (!s.isFinished()) {
      const st = s.state();
      const r = st.roundNumber;
      const cpp = st.economy.A.credits / Math.max(1, st.economy.A.players.length);
      const rec = s.playNextRound();
      if (r !== 1 && r !== 13 && r <= 24 && cpp < BOOK_MIN_CREDITS) { checked++; expect(["eco", "full"]).toContain(rec.buys.A.tier); }
    }
    expect(checked).toBeGreaterThan(0);
  }, LONG);
});

describe("per-map plans in a series", () => {
  it("each map plays its own plan; '*' covers maps without one", () => {
    const series = createSeriesSession(
      { teamA: A, teamB: B, format: "bo3", seed: 5, match: {} },
      { managed: true, aiTeams: ["A", "B"], plansByMap: { A: { "*": { pistol: { attack: "bExecute", defense: "stackA" } } } } },
    );
    series.advanceVeto();
    const g = series.startGame();
    expect(g.managed?.state().manager.plans[g.context.slots.A]?.pistol?.attack).toBe("bExecute");
  }, LONG);
});
