// IGL utility (MatchConfig.iglUtility; team-engine igl-utility.ts): off is the legacy call; on, every
// round's plan carries the IGL's choice and its alternatives (RoundRecord.decisions.plans[slot].choice)
// and the per-team inputs (manager tactical, playbook, map mastery) reach it.
import { describe, it, expect } from "vitest";
import { runMatch, simulatableTeamRefs, type MatchConfig } from "../src/index.js";

const teams = simulatableTeamRefs();
const base: MatchConfig = { teamA: teams[0]!, teamB: teams[1]!, map: "Ascent", seed: 11, maxRounds: 24 };
const sig = (m: ReturnType<typeof runMatch>): string => m.rounds.map((r) => `${r.winner}:${r.reason}:${r.planted ? 1 : 0}`).join("|");

describe("iglUtility flag", () => {
  it("on by default (the default equals iglUtility:true); off records no choice", () => {
    expect(sig(runMatch(base))).toBe(sig(runMatch({ ...base, iglUtility: true })));
    const off = runMatch({ ...base, iglUtility: false });
    for (const r of off.rounds) for (const p of Object.values(r.decisions.plans)) expect(p?.choice).toBeUndefined();
  }, 120000);

  it("on: each round records the opening choice (with alternatives) for both teams; deterministic per seed", () => {
    const a = runMatch({ ...base, iglUtility: true });
    const b = runMatch({ ...base, iglUtility: true });
    expect(sig(a)).toBe(sig(b));
    let recorded = 0;
    for (const r of a.rounds) {
      for (const p of Object.values(r.decisions.plans)) {
        if (!p?.choice) continue;
        recorded++;
        expect(p.opening).toBe(p.choice.chosen);
        expect(p.choice.candidates.length).toBeGreaterThanOrEqual(3);
        expect(p.choice.reason.length).toBeGreaterThan(0);
      }
    }
    expect(recorded).toBeGreaterThanOrEqual(a.rounds.length * 2 - 2);
  }, 120000);

  it("on: a playbook that bans every attack call but bExecute makes every full-buy attack open on B", () => {
    const ban = { aExecute: 0, midControl: 0, fakeAtoB: 0, fakeBtoA: 0 };
    const m = runMatch({ ...base, iglUtility: true, teamInputs: { A: { playbook: { attack: ban } }, B: { playbook: { attack: ban } } } });
    const buyAttacks = m.rounds.map((r) => r.decisions.plans[r.attacker]?.choice).filter((c) => c?.situation === "attackBuy");
    expect(buyAttacks.length).toBeGreaterThan(0);
    for (const c of buyAttacks) expect(c!.chosen).toBe("bExecute");
  }, 120000);
});
