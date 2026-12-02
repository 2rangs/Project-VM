// comp-tactics (MatchConfig.compTactics, default OFF): the attack IGL's full-buy site choice is
// tilted by the map's cited plant-site prior (comp-tactics.ts mapSiteBias → MapTactics.siteBias →
// team-engine selectStrategy). The default path (flag off) is byte-identical to before, and a map
// with no cited prior is unaffected even with the flag on.
import { describe, it, expect } from "vitest";
import { runMatch, simulatableTeamRefs, type MatchConfig } from "../src/index.js";
import { mapSiteBias } from "../src/comp-tactics.js";

const teams = simulatableTeamRefs();
const base: MatchConfig = { teamA: teams[0]!, teamB: teams[1]!, map: "Ascent", seed: 11, maxRounds: 24 };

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
  it("off path is byte-identical to a map with no prior (flag makes no difference)", () => {
    const off = runMatch({ ...base, map: "Fracture", geometry: "own" });
    const on = runMatch({ ...base, map: "Fracture", geometry: "own", compTactics: true });
    // Fracture has no cited prior, so compTactics attaches no siteBias: identical rounds.
    expect(JSON.stringify(on.rounds)).toEqual(JSON.stringify(off.rounds));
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
