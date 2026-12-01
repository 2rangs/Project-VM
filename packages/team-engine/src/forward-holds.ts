// PROJECT V — forward defensive hold selection (pre-plant placement).
//
// open-aim's measured holds sit 61-92% OFF the site, on forward angles (main / mix / cover), yet
// our derived `defenderStarts` stack on the sites, so the defence never contests the attack's entry
// and loses the opening duel it should win pre-aimed (eco-defence.md §2: the gap from 0.6 is being
// outnumbered at contact, not the gun). This picks, per round, which site-stacked defenders start
// instead on a forward hold (MapTactics.forwardHolds, derived from open-aim), so they set up on the
// angle during the buy phase and hold it pre-aimed when the barrier drops.
//
// The choice is PRINCIPLED, not a constant table:
//   economy   how many go forward — one controlled lurk pick on an eco (eco-defence.md §6's
//             "aggressive eco pick": turn the 2-v-5 site hold into a pick that evens the numbers),
//             two on a full buy that can afford forward duelists on more than one site
//   opponent  which site is served first — the one the opponent attacks most (its forward angle is
//             the one most worth holding), then the site the attack reaches soonest
//   role      who goes — the most aggressive defender on the site (the duelist takes the angle; the
//             disciplined anchor holds the site)
//   count     a deep anchor is always left on the site — a forward hold never empties a site
//
// Pure and O(defenders); the candidates themselves are precomputed once per match (tactics.ts).
import type { ForwardHold, MapTactics } from "@pv/shared-types";

/** The defence's buy this round (match-runner BuyTier). */
export type DefenseBuy = "pistol" | "full" | "half" | "force" | "eco" | "bonus";

export interface ForwardHoldInputs {
  /** Per roster index, the player's aggression (0..1); index i pairs with starts[i]. */
  readonly aggression: readonly number[];
  /** The defence's buy this round. */
  readonly buy: DefenseBuy;
  /** The opponent's attack-site tendency (site letter → probability), or null when unknown. */
  readonly attackSite?: Readonly<Record<string, number>> | null;
}

/** How many defenders push to a forward hold, by the defence's buy. */
export function forwardBudget(buy: DefenseBuy): number {
  // Forward holds are the aggressive ECO pick (eco-defence.md §6): one controlled forward angle
  // to even the numbers with an early pick when the defence cannot win the site hold 2-v-5.
  // On a buy the defence is better off anchoring the site — a forward trade just hands the attack
  // a man advantage (measured: Ascent attack 0.515→0.565, detonation 0.087→0.150 with forward
  // holds on every buy). So only an eco (and pistol, both-eco) commits one forward pick.
  return buy === "eco" || buy === "pistol" ? 1 : 0;
}

/**
 * Replace a principled subset of the site-stacked defender starts with forward holds. Returns a
 * new array (the input is not mutated); maps with no `forwardHolds` data are returned unchanged.
 */
export function forwardHoldStarts(tactics: MapTactics, starts: readonly string[], inp: ForwardHoldInputs): string[] {
  const holds = tactics.forwardHolds ?? [];
  const out = [...starts];
  if (holds.length === 0) return out;

  const bySite = new Map<string, ForwardHold[]>();
  for (const h of holds) {
    const list = bySite.get(h.site) ?? [];
    list.push(h);
    bySite.set(h.site, list);
  }
  const siteZone = new Map(tactics.sites.map((s) => [s.site, s.zone]));
  const reach = (site: string): number => tactics.sites.find((s) => s.site === site)?.attackTravelMs ?? Infinity;
  const prob = (site: string): number => inp.attackSite?.[site] ?? 0;
  // the opponent's favoured site first, then the site the attack reaches soonest
  const siteOrder = [...bySite.keys()].sort((a, b) => prob(b) - prob(a) || reach(a) - reach(b) || (a < b ? -1 : 1));

  let budget = forwardBudget(inp.buy);
  const usedZones = new Set<string>();
  // round-robin passes so the budget spreads across sites before a second angle on one site
  for (let progressed = true; budget > 0 && progressed; ) {
    progressed = false;
    for (const site of siteOrder) {
      if (budget <= 0) break;
      const z = siteZone.get(site);
      if (z === undefined) continue;
      const onSite = out.map((zone, i) => ({ zone, i })).filter((e) => e.zone === z);
      if (onSite.length < 2) continue; // keep at least one deep anchor on the site
      const cand = (bySite.get(site) ?? []).find((h) => !usedZones.has(h.zone));
      if (cand === undefined) continue;
      // the most aggressive defender on the site takes the forward angle
      const pick = onSite.sort((a, b) => (inp.aggression[b.i] ?? 0.5) - (inp.aggression[a.i] ?? 0.5) || a.i - b.i)[0]!;
      out[pick.i] = cand.zone;
      usedZones.add(cand.zone);
      budget--;
      progressed = true;
    }
  }
  return out;
}
