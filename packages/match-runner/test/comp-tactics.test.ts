// comp-tactics (MatchConfig.compTactics, default OFF):
//   gap #1 — the attack IGL's full-buy SITE choice is tilted by the map's cited plant-site prior
//            (mapSiteBias → MapTactics.siteBias → selectStrategy siteWeight).
//   gap #2 — each team's comp UTILITY budget tilts its midControl/split + fake weights
//            (compUtilityBudget → attackPlanWeights → selectStrategy utilityWeight).
// The default path (flag off) is byte-identical to before; the comp is the fixed ASCENT_COMP unless
// MatchConfig.comps overrides it.
import { describe, it, expect } from "vitest";
import { runMatch, simulatableTeamRefs, type MatchConfig } from "../src/index.js";
import { mapSiteBias, compUtilityBudget, attackPlanWeights } from "../src/comp-tactics.js";
import { effectFamiliesOf, ASCENT_COMP } from "../src/abilities.js";

const teams = simulatableTeamRefs();
// compSelection pinned off: these tests isolate compTactics on the fixed ASCENT_COMP baseline
// (compSelection is ON by default since the PV9 re-gate; comp-select.test.ts covers that path).
const base: MatchConfig = { teamA: teams[0]!, teamB: teams[1]!, map: "Ascent", seed: 11, maxRounds: 24, compSelection: false };

/** The attack's committed site each round (A/B/C), from the plan objective zone. */
function attackSites(m: ReturnType<typeof runMatch>): string[] {
  const out: string[] = [];
  for (const r of m.rounds) {
    const obj = r.decisions.plans[r.attacker]?.objective;
    if (!obj) continue;
    const s = String(obj);
    if (s.startsWith("a-")) out.push("A");
    else if (s.startsWith("b-")) out.push("B");
    else if (s.startsWith("c-")) out.push("C");
  }
  return out;
}

describe("mapSiteBias (cited prior → normalised per-site weight)", () => {
  it("gives a mean weight of 1 over the map's sites, tilted to the cited site", () => {
    const w = mapSiteBias("Ascent", ["A", "B"]);
    expect(w).not.toBeNull();
    // Ascent cited A-share 0.5702 ⇒ A weight ≈ 1.14, B ≈ 0.86, mean exactly 1.
    expect((w!.A + w!.B) / 2).toBeCloseTo(1, 6);
    expect(w!.A).toBeGreaterThan(w!.B);
    expect(w!.A).toBeCloseTo(0.5702 / 0.5, 3);
  });

  it("splits the remainder over the other sites on a 3-site map (Haven, cited C)", () => {
    const w = mapSiteBias("Haven", ["A", "B", "C"]);
    expect(w).not.toBeNull();
    expect((w!.A + w!.B + w!.C) / 3).toBeCloseTo(1, 6);
    expect(w!.C).toBeGreaterThan(w!.A);
    expect(w!.A).toBeCloseTo(w!.B, 6); // remainder split evenly
  });

  it("returns null for a map with no cited prior (no invented bias)", () => {
    expect(mapSiteBias("Fracture", ["A", "B"])).toBeNull();
    expect(mapSiteBias("Lotus", ["A", "B", "C"])).toBeNull();
  });
});

describe("compTactics flag plumbing", () => {
  it("default path (flag off) is byte-identical whether comps are given explicitly or omitted", () => {
    const implicit = runMatch({ ...base });
    const explicitDefault = runMatch({ ...base, comps: { A: ASCENT_COMP, B: ASCENT_COMP } });
    // Fielding the fixed comp explicitly must equal omitting comps, and neither tilts anything.
    expect(JSON.stringify(explicitDefault.rounds)).toEqual(JSON.stringify(implicit.rounds));
  });

  it("shifts the Ascent attack-site distribution toward the cited site (A) when on", () => {
    const share = (sites: string[], s: string) => sites.filter((x) => x === s).length / Math.max(1, sites.length);
    // Aggregate several seeds for a stable share.
    const offSites: string[] = [];
    const onSites: string[] = [];
    for (let seed = 1; seed <= 12; seed++) {
      offSites.push(...attackSites(runMatch({ ...base, seed })));
      onSites.push(...attackSites(runMatch({ ...base, seed, compTactics: true })));
    }
    const offA = share(offSites, "A");
    const onA = share(onSites, "A");
    // The prior is A-favoured (0.57); turning it on must raise A's share, not lower it.
    expect(onA).toBeGreaterThan(offA);
  }, 60000);
});

/** Share of the attack's full-ish-buy openings that are mid-control or a fake (the comp-utility knobs). */
function midFakeShare(m: ReturnType<typeof runMatch>): number {
  let mf = 0, n = 0;
  for (const r of m.rounds) {
    const op = r.decisions.plans[r.attacker]?.opening;
    const buy = r.buys[r.attacker]?.tier;
    if (!op || buy === "eco" || buy === "pistol") continue; // eco/pistol don't sample mid/fake
    n++;
    if (op === "midControl" || op === "fakeAtoB" || op === "fakeBtoA") mf++;
  }
  return n ? mf / n : 0;
}

describe("gap #2 — comp utility budget → plan weights", () => {
  it("counts the comp's effect families (smoke/flash+concuss/info/wall/molly)", () => {
    const b = compUtilityBudget(ASCENT_COMP, effectFamiliesOf);
    expect(b.smoke).toBeGreaterThan(0); // omen carries smokes
    expect(b.info).toBeGreaterThan(0); // sova/kayo recon
    for (const v of Object.values(b)) expect(v).toBeGreaterThanOrEqual(0);
  });

  it("attackPlanWeights: league-average comp ≈1; utility-rich raises, utility-poor lowers; bounded", () => {
    const ascent = attackPlanWeights(compUtilityBudget(ASCENT_COMP, effectFamiliesOf));
    expect(ascent.mid).toBeGreaterThan(0.9);
    expect(ascent.mid).toBeLessThan(1.15);
    const rich = attackPlanWeights(compUtilityBudget(["omen", "astra", "sova", "fade", "kayo"], effectFamiliesOf));
    const poor = attackPlanWeights(compUtilityBudget(["jett", "raze", "reyna", "phoenix", "neon"], effectFamiliesOf));
    expect(rich.mid).toBeGreaterThan(poor.mid);
    // Bounds [0.7, 1.4] are never crossed.
    for (const w of [ascent, rich, poor]) for (const v of [w.mid, w.fake]) {
      expect(v).toBeGreaterThanOrEqual(0.7);
      expect(v).toBeLessThanOrEqual(1.4);
    }
  });

  it("a utility-rich comp mids/fakes more than a utility-poor one at the same seeds (compTactics on)", () => {
    const rich = { A: ["omen", "astra", "sova", "fade", "kayo"], B: ["omen", "astra", "sova", "fade", "kayo"] };
    const poor = { A: ["jett", "raze", "reyna", "phoenix", "neon"], B: ["jett", "raze", "reyna", "phoenix", "neon"] };
    let richMF = 0, poorMF = 0;
    for (let seed = 1; seed <= 10; seed++) {
      richMF += midFakeShare(runMatch({ ...base, seed, compTactics: true, comps: rich }));
      poorMF += midFakeShare(runMatch({ ...base, seed, compTactics: true, comps: poor }));
    }
    // Same seeds, only the comp differs: the utility-rich comp calls mid/fake more often.
    expect(richMF).toBeGreaterThan(poorMF);
  }, 60000);
});
