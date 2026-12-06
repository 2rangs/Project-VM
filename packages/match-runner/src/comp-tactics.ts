/**
 * Comp- and map-aware tactics (MatchConfig.compTactics; default OFF).
 *
 * The IGL's site choice (team-engine/src/igl.ts selectStrategy) weights every site the same on the
 * default path, so the simulated plant-site distribution is ~50/50 on a two-site map regardless of
 * which map it is. Real pro play has a strong, map-specific site preference. This module supplies
 * that preference as a per-site multiplicative weight (`MapTactics.siteBias`), normalised so the
 * mean over the map's sites is 1 — a flat prior leaves the choice unchanged.
 *
 * SOURCE (repo data only; no vlr.gg): per-map "share of plants on the most-used site" from
 * `datasets/community/vct_community_stats.json` (metric_category `site_plant_timing_detonation`,
 * id `plant-site-*`), originally Upcomer / Masters Berlin 2021 (data rib.gg). Confidence is LOW and
 * the figures are a 2021 map-version prior, not the current build — see COMP_TACTICS_DIVERSITY.md.
 * Maps with no cited figure get NO bias (the default flat choice) rather than an invented one.
 *
 * The share names one site; the remainder is split evenly over the map's other sites (the source
 * gives only the top share). For Haven (3 sites) the cited C share leaves A+B to share the rest.
 */

/** Cited most-used-site plant share per map: { site: share }. Two-site maps give the top site only. */
const CITED_SITE_SHARE: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  // metric "share of plants on the most-used site (X)" — datasets/community/vct_community_stats.json
  Ascent: { A: 0.5702 },
  Bind: { A: 0.5122 },
  Breeze: { A: 0.662 },
  Haven: { C: 0.4611 }, // 3-site: A+B share the remaining 0.5389
  Icebox: { B: 0.5025 },
  Split: { A: 0.5345 },
};

/**
 * The per-site multiplicative weight for a map's full-buy site choice, or null when the map has no
 * cited prior (then the IGL keeps its flat choice). `siteLetters` are the map's actual sites
 * (A/B, or A/B/C), from the derived tactics. The weight is the site's plant share divided by the
 * mean share, so the mean weight is exactly 1 and a flat prior is a no-op.
 */
export function mapSiteBias(mapName: string, siteLetters: readonly string[]): Readonly<Record<string, number>> | null {
  const cited = CITED_SITE_SHARE[mapName];
  if (!cited || siteLetters.length === 0) return null;
  const named = Object.keys(cited).filter((s) => siteLetters.includes(s));
  if (named.length === 0) return null;
  // Share per site: the cited sites keep their figure; the rest split what is left over, evenly.
  const namedTotal = named.reduce((s, k) => s + cited[k]!, 0);
  const others = siteLetters.filter((s) => !named.includes(s));
  const perOther = others.length > 0 ? Math.max(0, 1 - namedTotal) / others.length : 0;
  const share: Record<string, number> = {};
  for (const s of siteLetters) share[s] = named.includes(s) ? cited[s]! : perOther;
  const mean = siteLetters.reduce((a, s) => a + share[s]!, 0) / siteLetters.length;
  if (mean <= 0) return null;
  const weight: Record<string, number> = {};
  for (const s of siteLetters) weight[s] = share[s]! / mean;
  return weight;
}

// =================================================================================================
// Gap #2 — comp utility budget → attack plan weights (compTactics only)
// =================================================================================================
//
// The IGL's full-buy site plan (selectStrategy) weights mid-control / splits and fakes by fixed
// constants, so a smoke- and flash-rich comp plans the same as a utility-poor one. Real teams split
// mid and fake only when they carry the utility to do it: mid control / a split needs SMOKES (to
// cut the many angles mid opens) and INFO (to know when mid is clear); a fake needs FLASHES / recon
// to show convincing presence on the off-site (MID_CONTROL.md, ASCENT_TACTICS.md utilityRequirements).
//
// So the comp's utility budget scales two attack-plan weights: `mid` (midControl option) and `fake`
// (fakeAtoB/fakeBtoA). Direct execute is the residual — a utility-poor comp therefore hits straight
// more often, a utility-rich comp splits/fakes more. The budget is counted from the comp's agents'
// `ability-effects.json` effect families (the join already used by loadAbilityCatalog).

/** Per-comp utility inventory: how many of the five agents' abilities fall in each effect family. */
export interface CompUtilityBudget {
  readonly smoke: number;
  /** Blind/disorient: flash + concuss. */
  readonly flash: number;
  /** Recon / reveal. */
  readonly info: number;
  readonly wall: number;
  readonly molly: number;
}

/**
 * League reference budget scores, the DENOMINATOR the comp's scores are measured against. Derived
 * (not fitted): the count-weighted mean utility budget over the real Ascent top comps
 * (`ascent-comps.json` topComps, 175 team-maps), counted with the SAME `compUtilityBudget` /
 * `effectFamiliesOf` join used below — smoke 1.806, flash 2.377, info 5.080. A typical pro comp
 * therefore scores ≈1 on both and the multiplier is ≈1 (the fixed ASCENT_COMP lands at mid 1.02,
 * fake 0.96 — a near no-op). Computation is reproduced in COMP_TACTICS_DIVERSITY.md §3.2.
 */
const MID_REF = 1.806 + 0.5 * 5.08; // ≈ 4.346  (smoke + ½·info)
const FAKE_REF = 2.377 + 0.5 * 5.08; // ≈ 4.917  (flash + ½·info)
/** Multiplier bounds: utility tilts the plan but never silences an option (§ design: stays a sample). */
const PLAN_MULT_MIN = 0.7;
const PLAN_MULT_MAX = 1.4;

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** Count a comp's abilities by effect family. `effectsOf` returns each agent's effectType list. */
export function compUtilityBudget(agents: readonly string[], effectsOf: (agent: string) => readonly string[]): CompUtilityBudget {
  const b = { smoke: 0, flash: 0, info: 0, wall: 0, molly: 0 };
  for (const agent of agents) {
    for (const fx of effectsOf(agent)) {
      if (fx === "smoke") b.smoke++;
      else if (fx === "flash" || fx === "concuss") b.flash++;
      else if (fx === "recon") b.info++;
      else if (fx === "wall") b.wall++;
      else if (fx === "molly") b.molly++;
    }
  }
  return b;
}

/**
 * The comp's multiplicative weights for the attack IGL's `midControl` and `fake` options. A comp
 * carrying the league-average utility scores ≈1 on both (no change); a smoke/info-rich comp mids and
 * splits more, a flash/info-rich comp fakes more, a utility-poor comp does neither (and so executes
 * directly more). `sqrt` gives diminishing returns on extra utility; bounds keep it a tilt, not a veto.
 */
export function attackPlanWeights(b: CompUtilityBudget): { readonly mid: number; readonly fake: number } {
  const midScore = b.smoke + 0.5 * b.info;
  const fakeScore = b.flash + 0.5 * b.info;
  return {
    mid: clamp(Math.sqrt(midScore / MID_REF), PLAN_MULT_MIN, PLAN_MULT_MAX),
    fake: clamp(Math.sqrt(fakeScore / FAKE_REF), PLAN_MULT_MIN, PLAN_MULT_MAX),
  };
}
