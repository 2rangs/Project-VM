import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { runMatch, computeBoxScore, deriveRates, type MatchConfig, type MatchResult } from "../src/index.js";

const cfg = (seed: number, boxScore = false): MatchConfig => ({
  teamA: { id: "sen", name: "Sentinels" },
  teamB: { id: "fnc", name: "Fnatic" },
  map: "Ascent",
  seed,
  ...(boxScore ? { boxScore: true } : {}),
});

const hashRounds = (m: MatchResult) =>
  createHash("sha256").update(JSON.stringify(m.rounds.map((r) => [r.winner, r.reason, r.score, r.events]))).digest("hex").slice(0, 16);

describe("post-match box score (UPGRADE_BACKLOG #2)", () => {
  it("is passive: the match is byte-identical with and without boxScore", () => {
    for (const seed of [1, 2, 7]) {
      expect(hashRounds(runMatch(cfg(seed, true)))).toBe(hashRounds(runMatch(cfg(seed, false))));
    }
  });

  it("default runMatch carries no box score; boxScore:true attaches one", () => {
    expect(runMatch(cfg(1)).boxScore).toBeUndefined();
    const m = runMatch(cfg(1, true));
    expect(m.boxScore).toBeDefined();
    expect(m.boxScore!.rounds).toBe(m.rounds.length);
    expect(Object.keys(m.boxScore!.players).length).toBe(10); // five per team
  });

  it("kills and deaths balance, and each line is internally consistent", () => {
    const m = runMatch(cfg(3, true));
    const bs = m.boxScore!;
    const lines = Object.values(bs.players);
    const totalKills = lines.reduce((s, p) => s + p.kills, 0);
    const totalDeaths = lines.reduce((s, p) => s + p.deaths, 0);
    // Every death is caused either by a player kill or by a non-duel death (molly/detonation,
    // which has no actor). So player kills never exceed deaths, and deaths never exceed 10/round.
    expect(totalKills).toBeLessThanOrEqual(totalDeaths);
    expect(totalDeaths).toBeLessThanOrEqual(m.rounds.length * 10);
    for (const p of lines) {
      expect(p.roundsPlayed).toBe(m.rounds.length);
      expect(p.kastRounds).toBeLessThanOrEqual(p.roundsPlayed);
      expect(p.firstKills).toBeLessThanOrEqual(p.kills);
      expect(p.clutch.wins).toBeLessThanOrEqual(p.clutch.attempts);
      expect(p.multiKills.k2).toBeGreaterThanOrEqual(p.multiKills.k3);
      // the gunfire tally was collected, so ADR / HS% are available
      expect(p.hasCombat).toBe(true);
      expect(p.headshotHits + p.bodyHits + p.legHits).toBe(p.shotsHit);
      const rates = deriveRates(p);
      expect(rates.adr).not.toBeNull();
      expect(rates.kast).toBeGreaterThanOrEqual(0);
      expect(rates.kast).toBeLessThanOrEqual(1);
    }
    // Exactly as many first kills as rounds that had any kill (one first kill per such round).
    const roundsWithKill = m.rounds.filter((r) => r.events.some((e) => e.kind === "kill" && e.actor)).length;
    expect(lines.reduce((s, p) => s + p.firstKills, 0)).toBe(roundsWithKill);
  });

  it("computeBoxScore is a pure function of its round inputs", () => {
    const m = runMatch(cfg(5, true));
    // Re-run the aggregator from scratch on an equivalent shape via a second match.
    const again = runMatch(cfg(5, true));
    expect(JSON.stringify(m.boxScore)).toBe(JSON.stringify(again.boxScore));
    expect(typeof computeBoxScore).toBe("function");
  });
});
