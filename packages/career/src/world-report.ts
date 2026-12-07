// World health over seasons (headless multi-season sims: tools/career/multi-season.mts and the
// career-depth test): roster turnover, the CA distribution of starters, and budget sanity.
import { wageBill } from "./club/finance.ts";
import type { World } from "./model.ts";
import { toScale200 } from "./scouting.ts";

export interface WorldSnapshot {
  readonly season: number;
  /** teamId → starting five (roster order). */
  readonly starters: Record<string, string[]>;
  /** teamId → whole main roster. */
  readonly rosters: Record<string, string[]>;
  /** Starters' true CA on the 1–200 scale: mean and percentiles. */
  readonly ca: { mean: number; p10: number; p50: number; p90: number; sd: number };
  readonly age: { meanStarter: number };
  readonly rosterSize: { min: number; mean: number; max: number; underFive: number };
  readonly money: { balanceMin: number; balanceMedian: number; balanceMax: number; inDebt: number; wageRatioMedian: number; wageRatioMax: number; overWageBudget: number; nonFinite: number };
  readonly freeAgents: number;
  /** The manager's club (excluded from the AI numbers above). */
  readonly user: { roster: number; balance: number } | null;
}

const pct = (xs: number[], q: number): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))]!;
};
const r1 = (v: number): number => Math.round(v * 10) / 10;

export function worldSnapshot(w: World): WorldSnapshot {
  const starters: Record<string, string[]> = {};
  const rosters: Record<string, string[]> = {};
  const cas: number[] = [];
  const ages: number[] = [];
  const sizes: number[] = [];
  const uid = w.club?.userTeamId ?? null;
  for (const t of Object.values(w.teams).sort((a, b) => a.teamId.localeCompare(b.teamId))) {
    if (t.teamId === uid) continue;
    rosters[t.teamId] = [...t.roster];
    starters[t.teamId] = t.roster.slice(0, 5);
    sizes.push(t.roster.length);
    for (const id of t.roster.slice(0, 5)) {
      const p = w.players[id];
      if (!p) continue;
      if (p.ca !== null) cas.push(toScale200(p.ca)!);
      ages.push(p.age);
    }
  }
  const mean = cas.reduce((s, v) => s + v, 0) / Math.max(1, cas.length);
  const sd = Math.sqrt(cas.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, cas.length));
  const club = w.club;
  const balances: number[] = [];
  const ratios: number[] = [];
  let nonFinite = 0;
  let over = 0;
  if (club) {
    for (const [id, f] of Object.entries(club.finances)) {
      if (id === uid) continue;
      if (!Number.isFinite(f.balance) || !Number.isFinite(f.wageBudget)) { nonFinite += 1; continue; }
      balances.push(f.balance);
      const bill = wageBill(w, id).total;
      const ratio = f.wageBudget > 0 ? bill / f.wageBudget : 0;
      ratios.push(ratio);
      if (ratio > 1.05) over += 1;
    }
  }
  return {
    season: w.season, starters, rosters,
    ca: { mean: r1(mean), p10: r1(pct(cas, 0.1)), p50: r1(pct(cas, 0.5)), p90: r1(pct(cas, 0.9)), sd: r1(sd) },
    age: { meanStarter: r1(ages.reduce((s, v) => s + v, 0) / Math.max(1, ages.length)) },
    rosterSize: { min: Math.min(...sizes), mean: r1(sizes.reduce((s, v) => s + v, 0) / Math.max(1, sizes.length)), max: Math.max(...sizes), underFive: sizes.filter((n) => n < 5).length },
    money: {
      balanceMin: Math.round(pct(balances, 0)), balanceMedian: Math.round(pct(balances, 0.5)), balanceMax: Math.round(pct(balances, 1)),
      inDebt: balances.filter((b) => b < 0).length, wageRatioMedian: Math.round(pct(ratios, 0.5) * 100) / 100, wageRatioMax: Math.round(pct(ratios, 1) * 100) / 100, overWageBudget: over, nonFinite,
    },
    freeAgents: Object.values(w.players).filter((p) => p.status === "free").length,
    user: uid ? { roster: w.teams[uid]?.roster.length ?? 0, balance: Math.round(club?.finances[uid]?.balance ?? 0) } : null,
  };
}

export interface Turnover {
  /** Mean share of each club's starting five that changed. */
  readonly starterTurnover: number;
  /** Mean share of each club's main roster that changed (left / roster size). */
  readonly rosterTurnover: number;
  /** Clubs whose whole five changed (a red flag). */
  readonly fullRebuilds: number;
}

export function turnover(a: WorldSnapshot, b: WorldSnapshot): Turnover {
  const ids = Object.keys(a.starters).filter((id) => b.starters[id]);
  let st = 0; let ro = 0; let full = 0;
  for (const id of ids) {
    const s0 = a.starters[id]!; const s1 = new Set(b.starters[id]!);
    const changed = s0.filter((x) => !s1.has(x)).length;
    st += changed / Math.max(1, s0.length);
    if (s0.length && changed === s0.length) full += 1;
    const r0 = a.rosters[id]!; const r1s = new Set(b.rosters[id]!);
    ro += r0.filter((x) => !r1s.has(x)).length / Math.max(1, r0.length);
  }
  const n = Math.max(1, ids.length);
  return { starterTurnover: Math.round((st / n) * 1000) / 1000, rosterTurnover: Math.round((ro / n) * 1000) / 1000, fullRebuilds: full };
}
