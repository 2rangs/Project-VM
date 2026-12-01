/**
 * Utility-intel hypothesis engine (PROJECT V, user request 2026-12-01).
 *
 * "얘네가 여기서 스킬 쓰는 걸 보아하니~" — the IGL gathers what the team has OBSERVED (heard ability
 * casts with their identity, footsteps, gunfire, sightings, the spike, and a cross-round read of the
 * opponent) and forms an EXPLICIT, structured hypothesis: how many enemies sit on each site, which
 * agents are located where, how confident the read is, and what attack plan it suggests — plus a
 * human-readable Korean sentence of the form "~보아하니 ~로 추정, ~로 간다".
 *
 * TYPE BOUNDARY (DECISION-004): this module takes an {@link ObservationState}, a {@link BeliefState}
 * and a {@link SpatialQuery} ONLY, never a WorldState. Every number below is an INFERENCE from what
 * the team perceived; nothing here can read ground truth. The hypothesis is rebuilt on demand (the
 * policy calls it when it re-decides on new information), so it updates, revises or is rejected as
 * fresh observations arrive — an old cue fades with recency and a contradicting sighting overrides it.
 */
import type {
  BeliefState,
  ObservationState,
  SoundObservation,
  SpatialQuery,
  TacticalHypothesis,
  TacticalIntent,
  Vector3,
  ZoneId,
} from "@pv/shared-types";

/** A map region the IGL reasons about: a site letter or the map's middle. */
export type Region = "A" | "B" | "C" | "mid";

/** One piece of evidence the hypothesis rests on (so the UI can highlight the source observation). */
export interface IntelEvidence {
  readonly kind: "sighting" | "abilityCast" | "footstep" | "gunfire" | "spike" | "prior";
  readonly region: Region | null;
  readonly zone: string;
  /** Korean phrase naming the cue, e.g. "B 메인 소바 정찰 소리". */
  readonly label: string;
  /** How much this cue weighs toward its region (0..~1, after recency × confidence). */
  readonly weight: number;
  readonly ageMs: number;
}

/** An agent (or at least a role) the team has located to a region from a heard / seen cast. */
export interface LocatedAgent {
  readonly agentId: string | null;
  readonly role: string | null;
  readonly abilityKind: string | null;
  readonly region: Region | null;
  readonly zone: string;
  readonly confidence: number;
}

/** Estimated enemy headcount on a region, as a range the evidence supports. */
export interface RegionHeadcount {
  readonly region: Region;
  readonly low: number;
  readonly high: number;
  /** Point estimate (low ≤ estimate ≤ high). */
  readonly estimate: number;
  readonly confidence: number;
}

/** The attack plan the hypothesis argues for (consumed by the IGL; see igl.ts integration). */
export type AttackPlanHint =
  | "executeA"
  | "executeB"
  | "executeC"
  | "split"
  | "fakeThenRotate"
  | "midControl"
  | "defaultLateExecute";

export interface UtilityIntelHypothesis {
  readonly atMs: number;
  readonly side: "attack" | "defense";
  readonly evidence: readonly IntelEvidence[];
  readonly headcounts: readonly RegionHeadcount[];
  readonly locatedAgents: readonly LocatedAgent[];
  readonly knownEnemyAlive: number | null;
  /** What the hypothesis concludes the ENEMY is doing / where they are thin. */
  readonly topIntent: TacticalIntent;
  readonly confidence: number;
  /** The attack plan it suggests (null on defence / when evidence is too thin to call). */
  readonly planHint: AttackPlanHint | null;
  /** The region the attack is steered toward (thin site), when a plan is called. */
  readonly targetRegion: Region | null;
  /** The region read as stacked (most defenders), when one stands out. */
  readonly stackedRegion: Region | null;
  /** Human-readable Korean: "~보아하니 ~로 추정, ~로 간다". */
  readonly narrativeKo: string;
}

export interface HypothesisPriors {
  /** Cross-round lean per region (0..1): where this opponent has set up before. */
  readonly regionLean?: Partial<Record<Region, number>>;
  /** A free-text opponent tendency, appended to the narrative when present. */
  readonly tendencyNoteKo?: string | null;
}

export interface BuildHypothesisInput {
  readonly observation: ObservationState;
  readonly belief: BeliefState;
  readonly side: "attack" | "defense";
  readonly spikePlanted?: boolean;
  /** Kill-feed certainty of how many enemies are alive; falls back to the belief's enemy count. */
  readonly knownEnemyAlive?: number | null;
  readonly priors?: HypothesisPriors;
  readonly roundNumber?: number;
}

// ---- tunables (manual-approx; the gate measures accuracy, see docs/handoff/utility-intel.md) ----

/** A cue fades to nothing as evidence over this long. */
const EVIDENCE_WINDOW_MS = 8000;
/** Evidence weight of each cue kind at full confidence and freshness (a seen body is the unit). */
const CUE_BASE_WEIGHT = {
  sighting: 1.0,
  agentCast: 0.9, // a cast heard clearly enough to name the agent ≈ a body here
  gunfire: 0.75,
  footstep: 0.8,
  roleCast: 0.5, // "an initiator's utility here", agent unknown
  faintCast: 0.3, // "someone cast something here"
  belief: 0.2, // diffuse position belief only breaks ties
} as const;
/** Prior mass for enemies making no noise this snapshot — keeps estimates from over-committing. */
const UNSEEN_PRIOR = 1.2;
/** Every map region gets this floor in the split of unaccounted enemies, so a silent site is not 0. */
const SILENT_FLOOR = 0.3;
/**
 * Share of the unaccounted-enemy split that follows the evidence; the rest is spread uniformly. The
 * loudest site should NOT soak up every silent enemy — those who made no noise are only softly
 * biased toward the activity, not certain to be there. (manual-approx; the gate measures accuracy.)
 */
const RESIDUAL_EVIDENCE_SHARE = 0.6;
/** A region must lead the thinnest by this many estimated bodies to be called "stacked". */
const STACK_MARGIN = 1.3;
/** Overall confidence needed before the hypothesis commits to a non-default attack plan. */
const PLAN_CONFIDENCE_FLOOR = 0.28;

const v2 = (v: Vector3) => ({ x: v.x, y: v.y });

/** Classify a zone into a region (site letter or mid), from the spatial meta then the id prefix. */
export function regionOfZone(zone: ZoneId | string, spatial: SpatialQuery): Region | null {
  const meta = spatial.getZoneMeta(zone as ZoneId);
  if (meta) {
    if (meta.zoneType === "mid") return "mid";
    if (meta.site && /^[A-C]$/.test(meta.site)) return meta.site as Region;
  }
  const s = String(zone);
  if (s.startsWith("mid")) return "mid";
  const m = /^([a-c])-/.exec(s);
  if (m) return m[1]!.toUpperCase() as Region;
  return null;
}

/** The regions that exist on this map: site letters of its site zones, plus mid when it has one. */
export function regionsOnMap(spatial: SpatialQuery): Region[] {
  const out = new Set<Region>();
  for (const z of spatial.zonesByType("site")) {
    const r = regionOfZone(z, spatial);
    if (r && r !== "mid") out.add(r);
  }
  if (spatial.zonesByType("mid").length > 0) out.add("mid");
  const order: Region[] = ["A", "B", "C", "mid"];
  return order.filter((r) => out.has(r));
}

// ---- Korean lexicon for the narrative (self-contained; agent names fall back to the slug) ----

const EFFECT_KO: Record<string, string> = {
  smoke: "연막", flash: "섬광", recon: "정찰", molly: "몰로토프", wall: "장벽",
  concuss: "진동", slow: "감속", trap: "함정/장치", decoy: "교란", heal: "회복",
  movement: "이동기", suppress: "무력화",
};
const ROLE_KO: Record<string, string> = {
  duelist: "타격대", initiator: "척후대", controller: "감시자", sentinel: "요새",
};
const AGENT_KO: Record<string, string> = {
  omen: "오멘", brimstone: "브림스톤", viper: "바이퍼", astra: "아스트라", harbor: "하버", clove: "클로브",
  sova: "소바", breach: "브리치", skye: "스카이", kayo: "케이오", fade: "페이드", gekko: "게코", "kay-o": "케이오",
  jett: "제트", raze: "레이즈", phoenix: "피닉스", reyna: "레이나", yoru: "요루", neon: "네온", iso: "이소",
  killjoy: "킬조이", cypher: "사이퍼", sage: "세이지", chamber: "체임버", deadlock: "데드록", vyse: "바이스",
};
const REGION_KO: Record<Region, string> = { A: "A", B: "B", C: "C", mid: "미드" };

function agentKo(agentId: string | null): string | null {
  if (!agentId) return null;
  return AGENT_KO[agentId.toLowerCase()] ?? agentId;
}
function effectKo(kind: string | null): string | null {
  return kind ? EFFECT_KO[kind] ?? kind : null;
}
function roleKo(role: string | null): string | null {
  return role ? ROLE_KO[role.toLowerCase()] ?? role : null;
}

// ---- evidence gathering --------------------------------------------------------------------

interface RegionAgg {
  score: number; // recency/confidence weighted evidence magnitude (for distribution + confidence)
  footstepRunners: number; // teamFootsteps emits one observation per distinct runner
  namedCasters: Set<string>; // agents named by a clearly-heard cast
  sightings: Set<string>; // enemies actually seen here
}
/** Distinct bodies HARD-located to a region: the max of the three sources (a caster may be a runner). */
function hardBodies(a: RegionAgg): number {
  return Math.max(a.footstepRunners, a.namedCasters.size, a.sightings.size);
}

function recency(ageMs: number): number {
  return Math.max(0, 1 - ageMs / EVIDENCE_WINDOW_MS);
}

/** Identity-aware Korean phrase for a heard / seen ability cast. */
function castLabel(region: Region | null, id: SoundObservation["identity"]): string {
  const where = region ? `${REGION_KO[region]} ` : "";
  const agent = agentKo(id?.agentId ?? null);
  const eff = effectKo(id?.abilityKind ?? null);
  const role = roleKo(id?.role ?? null);
  if (agent && eff) return `${where}${agent} ${eff} 소리`;
  if (role && eff) return `${where}${role} ${eff} 소리`;
  if (eff) return `${where}${eff} 소리`;
  return `${where}스킬 시전 소리`;
}

/**
 * Build the explicit hypothesis from the team's observation + belief. Pure and deterministic.
 */
export function buildUtilityIntelHypothesis(
  input: BuildHypothesisInput,
  spatial: SpatialQuery,
): UtilityIntelHypothesis {
  const { observation: obs, belief, side } = input;
  const now = obs.timestampMs;
  // Regions that exist on this map: the site letters of its site zones, plus mid when it has one.
  const mapRegions = regionsOnMap(spatial);
  const regions: Region[] = ["A", "B", "C", "mid"];
  const mk = (): RegionAgg => ({ score: 0, footstepRunners: 0, namedCasters: new Set(), sightings: new Set() });
  const agg: Record<Region, RegionAgg> = { A: mk(), B: mk(), C: mk(), mid: mk() };
  const evidence: IntelEvidence[] = [];
  const located: LocatedAgent[] = [];
  const addScore = (r: Region | null, score: number): void => { if (r) agg[r].score += score; };

  // Sightings — the firmest evidence: a located body, identity where seen.
  for (const e of obs.visibleEnemies) {
    const zone = spatial.nearestZone(v2(e.lastSeenPosition));
    const r = regionOfZone(zone, spatial);
    const age = Math.max(0, now - e.lastSeenAtMs);
    const w = CUE_BASE_WEIGHT.sighting * recency(age);
    addScore(r, w);
    if (r) agg[r].sightings.add(String(e.playerId));
    evidence.push({ kind: "sighting", region: r, zone: String(zone), ageMs: age, weight: Number(w.toFixed(3)), label: `${r ? REGION_KO[r] + " " : ""}${agentKo(e.agentId ?? null) ?? "적"} 포착` });
    if (e.agentId) located.push({ agentId: e.agentId, role: null, abilityKind: null, region: r, zone: String(zone), confidence: 0.9 });
  }

  // Audible events — casts (identity-tiered), footsteps, gunfire.
  for (const s of obs.audibleEvents) {
    const zone = spatial.nearestZone(v2(s.approxPosition));
    const r = regionOfZone(zone, spatial);
    const age = Math.max(0, now - s.heardAtMs);
    const rec = recency(age);
    if (rec <= 0) continue;
    if (s.kind === "abilityCast") {
      const id = s.identity;
      const named = Boolean(id?.agentId);
      const roled = Boolean(id?.role || id?.abilityKind);
      const base = named ? CUE_BASE_WEIGHT.agentCast : roled ? CUE_BASE_WEIGHT.roleCast : CUE_BASE_WEIGHT.faintCast;
      const w = base * s.confidence * rec;
      addScore(r, w);
      if (r && named && id?.agentId) agg[r].namedCasters.add(id.agentId);
      evidence.push({ kind: "abilityCast", region: r, zone: String(zone), ageMs: age, weight: Number(w.toFixed(3)), label: castLabel(r, id) });
      if (id && (id.agentId || id.role || id.abilityKind)) {
        located.push({ agentId: id.agentId ?? null, role: id.role ?? null, abilityKind: id.abilityKind ?? null, region: r, zone: String(zone), confidence: Number((s.confidence).toFixed(3)) });
      }
    } else if (s.kind === "footstep") {
      const w = CUE_BASE_WEIGHT.footstep * s.confidence * rec;
      addScore(r, w);
      if (r) agg[r].footstepRunners += 1; // teamFootsteps already emits one observation per distinct runner
      evidence.push({ kind: "footstep", region: r, zone: String(zone), ageMs: age, weight: Number(w.toFixed(3)), label: `${r ? REGION_KO[r] + " " : ""}발소리` });
    } else if (s.kind === "gunfire") {
      const w = CUE_BASE_WEIGHT.gunfire * s.confidence * rec;
      addScore(r, w);
      evidence.push({ kind: "gunfire", region: r, zone: String(zone), ageMs: age, weight: Number(w.toFixed(3)), label: `${r ? REGION_KO[r] + " " : ""}교전음` });
    }
  }

  // Diffuse position belief — only tilts the read, never a counted body.
  for (const b of belief.enemyPositionBeliefs) {
    for (const h of b.hypotheses) {
      const r = regionOfZone(spatial.nearestZone(v2(h.position)), spatial);
      addScore(r, CUE_BASE_WEIGHT.belief * h.weight);
    }
  }

  // Cross-round prior: where this opponent has set up before (soft).
  if (input.priors?.regionLean) {
    for (const r of regions) {
      const lean = input.priors.regionLean[r] ?? 0;
      if (lean > 0) {
        addScore(r, CUE_BASE_WEIGHT.belief * lean);
        evidence.push({ kind: "prior", region: r, zone: "", ageMs: 0, weight: Number((CUE_BASE_WEIGHT.belief * lean).toFixed(3)), label: `지난 라운드 ${REGION_KO[r]} 성향` });
      }
    }
  }

  // ---- headcount estimate ----
  // Hard-located bodies are placed first; the enemies left unaccounted are split across every map
  // region by its evidence score (each region keeps a small floor, so a silent site is not read as
  // empty — the unseen could be lurking there). N is the kill-feed-known alive count.
  const N = input.knownEnemyAlive ?? (belief.enemyPositionBeliefs.length || null);
  const bodies: Record<Region, number> = { A: hardBodies(agg.A), B: hardBodies(agg.B), C: hardBodies(agg.C), mid: hardBodies(agg.mid) };
  const totalBodies = regions.reduce((s, r) => s + bodies[r], 0);
  const remaining = N != null ? Math.max(0, N - Math.min(N, totalBodies)) : 0;
  const splitWeight = (r: Region) => agg[r].score + SILENT_FLOOR;
  const splitTotal = mapRegions.reduce((s, r) => s + splitWeight(r), 0) || 1;
  const uniform = mapRegions.length > 0 ? 1 / mapRegions.length : 0;
  // Blend the evidence-proportional split with a uniform spread so silent enemies are only softly
  // biased toward the activity, not all assumed to be on the loudest site.
  const shareOf = (r: Region) => RESIDUAL_EVIDENCE_SHARE * (splitWeight(r) / splitTotal) + (1 - RESIDUAL_EVIDENCE_SHARE) * uniform;
  const anyEvidence = evidence.length > 0;
  const headcounts: RegionHeadcount[] = [];
  for (const r of mapRegions) {
    const a = agg[r];
    const share = shareOf(r);
    const estimate = bodies[r] + remaining * share;
    // With any read at all, every map region is reported (a silent site shown thin is the point —
    // it is where the unaccounted enemies are NOT). With no read at all, nothing is reported.
    if (!anyEvidence) continue;
    const low = Math.max(bodies[r], Math.floor(estimate));
    const high = N != null ? Math.min(N, Math.max(low, Math.ceil(estimate))) : Math.max(low, Math.ceil(estimate));
    const confidence = Math.min(1, a.score / (a.score + UNSEEN_PRIOR));
    headcounts.push({ region: r, low, high, estimate: Number(estimate.toFixed(2)), confidence: Number(confidence.toFixed(3)) });
  }
  headcounts.sort((p, q) => q.estimate - p.estimate || (p.region < q.region ? -1 : 1));
  const present = regions.filter((r) => agg[r].score > 0);

  // ---- conclusion: stacked vs thin site, and the suggested attack plan ----
  const sites = headcounts.filter((h) => h.region !== "mid");
  const stacked = sites[0] ?? null;
  const thin = sites.length > 0 ? sites[sites.length - 1] : null;
  const midH = headcounts.find((h) => h.region === "mid") ?? null;
  const overall = Math.min(1, present.reduce((s, r) => s + agg[r].score, 0) / ((present.length || 1) + 1));

  let planHint: AttackPlanHint | null = null;
  let targetRegion: Region | null = null;
  let stackedRegion: Region | null = null;
  let topIntent: TacticalIntent = "unknown";

  if (side === "attack") {
    if (stacked && thin && overall >= PLAN_CONFIDENCE_FLOOR && stacked.estimate - thin.estimate >= STACK_MARGIN) {
      stackedRegion = stacked.region;
      targetRegion = thin.region;
      // A heavy stack we can pull off with a fake; a light lean we just hit the thin side.
      planHint = stacked.estimate - thin.estimate >= STACK_MARGIN * 1.8 ? "fakeThenRotate" : executeOf(thin.region);
      topIntent = intentForSite(thin.region);
    } else if (midH && midH.estimate >= 1 && overall >= PLAN_CONFIDENCE_FLOOR && (!stacked || midH.estimate >= stacked.estimate)) {
      planHint = "split";
      targetRegion = "mid";
      topIntent = "midControl";
    } else {
      planHint = "defaultLateExecute";
      topIntent = "unknown";
    }
  } else {
    // Defence: the mirror read — where the attack is massing, to rotate toward it.
    if (stacked && thin && stacked.estimate - thin.estimate >= STACK_MARGIN) {
      stackedRegion = stacked.region;
      targetRegion = stacked.region;
      topIntent = intentForSite(stacked.region);
    } else if (midH && midH.estimate >= 1) {
      topIntent = "midControl";
    }
  }

  const narrativeKo = narrate(side, headcounts, located, stackedRegion, targetRegion, planHint, input.priors?.tendencyNoteKo ?? null);

  return {
    atMs: now,
    side,
    evidence: evidence.sort((a, b) => b.weight - a.weight),
    headcounts,
    locatedAgents: located,
    knownEnemyAlive: N,
    topIntent,
    confidence: Number(overall.toFixed(3)),
    planHint,
    targetRegion,
    stackedRegion,
    narrativeKo,
  };
}

function executeOf(r: Region): AttackPlanHint {
  return r === "A" ? "executeA" : r === "B" ? "executeB" : r === "C" ? "executeC" : "split";
}
function intentForSite(r: Region): TacticalIntent {
  return r === "A" ? "aExecute" : r === "B" ? "bExecute" : r === "mid" ? "midControl" : "aExecute";
}

/** Compose the Korean "~보아하니 ~로 추정, ~로 간다" sentence from the structured read. */
function narrate(
  side: "attack" | "defense",
  headcounts: readonly RegionHeadcount[],
  located: readonly LocatedAgent[],
  stackedRegion: Region | null,
  targetRegion: Region | null,
  planHint: AttackPlanHint | null,
  tendencyNoteKo: string | null,
): string {
  if (headcounts.length === 0) {
    return side === "attack"
      ? "뚜렷한 단서 없음 — 기본(default)으로 정보 수집 후 늦게 실행."
      : "뚜렷한 단서 없음 — 기본 홀드.";
  }
  // Clause 1: what we heard/saw (top located agents or the loudest regions).
  const cues = located.slice(0, 3).map((l) => {
    const a = agentKo(l.agentId);
    const e = effectKo(l.abilityKind);
    const where = l.region ? `${REGION_KO[l.region]} ` : "";
    if (a && e) return `${where}${a} ${e}`;
    if (e) return `${where}${roleKo(l.role) ? roleKo(l.role) + " " : ""}${e}`;
    return `${where}스킬`;
  });
  const cueClause = cues.length > 0 ? `${cues.join(", ")} 소리` : headcounts.map((h) => `${REGION_KO[h.region]} 쪽 기척`).slice(0, 2).join(", ");

  // Clause 2: per-region headcount estimate.
  const counts = headcounts
    .map((h) => `${REGION_KO[h.region]}에 ${h.low === h.high ? `${h.low}명` : `${h.low}–${h.high}명`}`)
    .join(", ");

  // Clause 3: the call.
  let call: string;
  if (side === "attack") {
    if (planHint === "fakeThenRotate" && stackedRegion && targetRegion) call = `${REGION_KO[stackedRegion]} 페이크 후 ${REGION_KO[targetRegion]}로 로테이트`;
    else if ((planHint === "executeA" || planHint === "executeB" || planHint === "executeC") && targetRegion) call = `${REGION_KO[targetRegion]} 빠른 실행`;
    else if (planHint === "split") call = `미드 장악 후 스플릿`;
    else call = `기본(default) 후 늦은 실행`;
  } else {
    call = targetRegion ? `${REGION_KO[targetRegion]} 쪽으로 로테이트 대비` : `균형 홀드`;
  }

  const prefix = `${cueClause} 보아하니`;
  const tail = tendencyNoteKo ? ` (${tendencyNoteKo})` : "";
  return `${prefix} ${counts} 추정 → ${call}.${tail}`;
}

/**
 * Fold a hypothesis into the shared {@link TacticalHypothesis} set carried on BeliefState. The top
 * intent gets the hypothesis confidence; a thin residual keeps the set a distribution, not a spike.
 */
export function toTacticalHypotheses(h: UtilityIntelHypothesis): readonly TacticalHypothesis[] {
  if (h.topIntent === "unknown") return [{ intent: "unknown", probability: 1, rationale: h.narrativeKo }];
  const p = Math.max(0.5, Math.min(0.95, 0.5 + h.confidence / 2));
  return [
    { intent: h.topIntent, probability: Number(p.toFixed(3)), rationale: h.narrativeKo },
    { intent: "unknown", probability: Number((1 - p).toFixed(3)), rationale: "잔여 불확실성" },
  ];
}
