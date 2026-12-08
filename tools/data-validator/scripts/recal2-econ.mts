// Recal2 scratch: score the round-2 buy of a pistol loser (report-only).
import { decideTeamBuy, newTeamEconomy } from "../../../packages/match-runner/src/economy.ts";
const ctx = (agent: string) => ({ agent, priority: 0.6 });
const players = ["jett", "sova", "omen", "killjoy", "kayo"].map(ctx);
const mk = (credits: number[], weapons: (string | null)[], armor: number[], losses: number) => {
  const base = newTeamEconomy();
  const ps = credits.map((c, i) => ({ credits: c, weapon: weapons[i] ?? null, armor: armor[i] ?? 0, ultPoints: 0 }));
  return { ...base, credits: credits.reduce((s, x) => s + x, 0), consecutiveLosses: losses, players: ps };
};
const cases = [
  ["r2 loser 2200", mk([2200, 2200, 2400, 2400, 2400], [], [], 1), mk([3400, 3600, 3200, 3400, 3000], ["Ghost", null, "Sheriff", null, null], [25, 0, 50, 0, 0], 0)],
  ["r2 loser 1900", mk([1900, 1900, 1900, 2100, 1900], [], [], 1), mk([3600, 3600, 3400, 3400, 3200], ["Ghost", "Classic", "Sheriff", null, null], [25, 25, 50, 0, 0], 0)],
] as const;
for (const [label, own, opp] of cases) {
  for (const side of ["attack", "defense"] as const) {
    const d = decideTeamBuy({ roundNumber: 2, score: [0, 1], own, opp, ownPlayers: players, oppPlayers: players, pistol: false, side, wonLastRound: false });
    console.log(label, side, d.plan, d.vctTier, d.loadoutValue, JSON.stringify(d.evaluation));
  }
}
