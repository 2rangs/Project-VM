// Compact, JSON-safe projections of a RoundRecord for the desktop (shared by the match, session and
// series scripts). Everything here is optional on the engine side: absent fields stay absent.
type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function compactEconomy(e: Obj) {
  return {
    credits: e.credits, ultPoints: e.ultPoints,
    ...(Array.isArray(e.players) ? { players: e.players.map((p: Obj) => ({ credits: p.credits, weapon: p.weapon ?? null, armor: p.armor ?? 0, ultPoints: p.ultPoints ?? 0 })) } : {}),
  };
}

export function compactBuy(b: Obj) {
  return {
    tier: b.tier, weapon: b.weapon,
    ...(b.plan !== undefined ? { plan: b.plan, cost: b.cost, loadoutValue: b.loadoutValue, vctTier: b.vctTier, drops: b.drops } : {}),
    ...(b.call ? { call: b.call } : {}),
    ...(Array.isArray(b.evaluation) ? { evaluation: b.evaluation.map((x: Obj) => ({ plan: x.plan, ultHold: !!x.ultHold, value: x.value, winNow: x.winNow })) } : {}),
    ...(Array.isArray(b.players) ? { players: b.players } : {}),
  };
}

/** Per-tick sight/gaze the sim decided (engine-truth), when the engine exposes it on the record. */
export function sightOf(r: Obj) {
  return r.sight ?? r.replay?.meta?.sight ?? null;
}

/** The engine's duel records of the round, when it exposes them on the record. */
export function engagementOf(r: Obj) {
  // match-runner RoundRecord.engagements (MatchConfig.traceEngagements); older spellings kept
  const e = r.engagements ?? r.engagementTrace ?? r.replay?.meta?.engagementTrace ?? null;
  return Array.isArray(e) ? e : null;
}

/** Per-player gunfire tally of the round (RoundRecord.combat with MatchConfig.boxScore), keyed by sim id. */
export function combatOf(r: Obj) {
  const c = r.combat;
  if (!c || typeof c !== 'object') return null;
  const out: Record<string, { damageDealt: number; headshotHits: number; bodyHits: number; legHits: number; shotsFired: number; shotsHit: number }> = {};
  for (const [id, x] of Object.entries(c as Record<string, Obj>)) {
    out[id] = { damageDealt: x.damageDealt ?? 0, headshotHits: x.headshotHits ?? 0, bodyHits: x.bodyHits ?? 0, legHits: x.legHits ?? 0, shotsFired: x.shotsFired ?? 0, shotsHit: x.shotsHit ?? 0 };
  }
  return out;
}
