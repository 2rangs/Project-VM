// Match insight (FM-grade "why"): the in-match stats tab, the assistant's analysis, the round
// review and the post-match report — every number derived from what the app already receives
// (the round timeline built from the replay + the MatchSummary rounds: kills, plants, economy,
// buys, decisions, engagements, gunfire tallies, ability events, our team's perception track).
//
// Fog rules (docs/INFORMATION_LAYER.md): the box score, economy, side/site and clutch views are a
// scoreboard (the kill feed, the round results and the spike are public; the opponent's buys are
// shown for completed rounds only). The ASSISTANT works strictly from what OUR team could know:
// the kill feed, the spike, round results, our own economy, and what our players saw (our
// perception track) — never the opponent's buys, plans or positions.
//
// Pure module: type-only imports (plus winprob for the key moments), so it runs under `node --test`.
import type { Replay } from '@pv/replay-engine';
import type { CombatTallyInfo, EngagementInfo, IglChoice, MatchRoundSummary, MatchSummary, TeamOrder } from '../../shared/ipc.ts';
import type { AttackStrategy, DefenseStrategy, Shouts } from '../../shared/manager.ts';
import { slotOfId, teamOfId, type RoundTimeline, type TeamSlot } from './timeline.ts';
import type { Vec3 } from './nav.ts';
import { swingMoments } from './winprob.ts';

export type { TeamSlot };
const other = (t: TeamSlot): TeamSlot => (t === 'A' ? 'B' : 'A');
/** Stable key of a real player across side swaps: team slot + roster slot ("A3"). */
export const keyOf = (team: TeamSlot, slot: number): string => `${team}${slot}`;
const keyOfSim = (simId: string, attacker: TeamSlot): string => keyOf(teamOfId(simId, attacker), slotOfId(simId));
export const teamOfKey = (key: string): TeamSlot => (key[0] === 'B' ? 'B' : 'A');
export const slotOfKey = (key: string): number => Number(key.slice(1)) || 1;

/** A kill within this of a teammate's death avenges it (round-simulator convention). */
export const TRADE_WINDOW_MS = 3000;
/** VALORANT combat score per kill by the number of enemies alive before it (5 → 150 … 1 → 70). */
const KILL_POINTS = [0, 70, 90, 110, 130, 150] as const;
const MULTI_BONUS = 50;
const ASSIST_POINTS = 25;

export interface InsightInput {
  match: MatchSummary;
  /** Timeline rounds (kills with zone/pos, players, plants, abilities). */
  rounds: readonly RoundTimeline[];
  /** The merged replay: ability events (lineups) and our team's perception track. */
  replay?: Pick<Replay, 'events'> & { perception?: Replay['perception'] } | null;
  /** The team the user manages (default A). */
  our?: TeamSlot;
  /** Only rounds up to this number (the live view: what has been watched). */
  upTo?: number;
}

/** The completed rounds in scope, oldest first. */
export function scopedRounds(inp: InsightInput): RoundTimeline[] {
  return inp.rounds.filter((r) => r.summary && (inp.upTo == null || r.roundNum <= inp.upTo));
}

// ── ability events (replay abilitySpawn) ──────────────────────────────────────────────────────
export interface AbilityNote {
  readonly round: number;
  readonly tMs: number;
  readonly caster: string;
  readonly abilityId: string;
  /** Enemy players (keys) it flashed / concussed, and allies caught in it. */
  readonly blinded: string[];
  readonly selfBlinded: string[];
  readonly blindMs: number;
  /** Enemy players (keys) it revealed. */
  readonly revealed: string[];
  readonly revealMs: number;
  /** Thrown from a lineup (ability mechanics): known = the thrower knew it. */
  readonly lineup: { id: string | null; known: boolean; errorUnits: number } | null;
}

export function abilityNotes(round: RoundTimeline, replay: InsightInput['replay']): AbilityNote[] {
  const out: AbilityNote[] = [];
  const evs = (replay?.events ?? []).filter((e) => e.kind === 'abilitySpawn' && e.actorId && e.roundNum === round.roundNum);
  for (const e of evs) {
    const d = (e.data ?? {}) as Record<string, unknown>;
    const caster = keyOfSim(e.actorId!, round.attacker);
    const team = teamOfKey(caster);
    const keys = (v: unknown) => (Array.isArray(v) ? v.map((x) => keyOfSim(String(x), round.attacker)) : []);
    const blindedAll = keys(d.blinded);
    const lu = d.lineup as { id?: string | null; known?: boolean; errorUnits?: number } | undefined;
    out.push({
      round: round.roundNum, tMs: e.tMs, caster, abilityId: String(d.abilityId ?? ''),
      blinded: blindedAll.filter((k) => teamOfKey(k) !== team), selfBlinded: blindedAll.filter((k) => teamOfKey(k) === team),
      blindMs: typeof d.blindMs === 'number' ? d.blindMs : 0,
      revealed: keys(d.revealed).filter((k) => teamOfKey(k) !== team),
      revealMs: typeof d.revealMs === 'number' ? d.revealMs : 0,
      lineup: lu ? { id: lu.id ?? null, known: !!lu.known, errorUnits: Math.round(lu.errorUnits ?? 0) } : null,
    });
  }
  // the timeline's own ability list (no lineup detail) when the replay events are not at hand
  if (out.length === 0 && !replay) {
    for (const a of round.abilities ?? []) {
      const caster = keyOfSim(a.playerId, round.attacker);
      const team = teamOfKey(caster);
      const bl = (a.blinded ?? []).map((x) => keyOfSim(x, round.attacker));
      out.push({
        round: round.roundNum, tMs: a.tMs, caster, abilityId: a.abilityId,
        blinded: bl.filter((k) => teamOfKey(k) !== team), selfBlinded: bl.filter((k) => teamOfKey(k) === team), blindMs: a.blindMs ?? 0,
        revealed: (a.revealed ?? []).map((x) => keyOfSim(x, round.attacker)).filter((k) => teamOfKey(k) !== team), revealMs: a.revealMs ?? 0,
        lineup: null,
      });
    }
  }
  return out.sort((a, b) => a.tMs - b.tMs);
}

// ── box score ─────────────────────────────────────────────────────────────────────────────────
export interface PlayerLine {
  readonly key: string;
  readonly team: TeamSlot;
  readonly slot: number;
  rounds: number;
  kills: number;
  deaths: number;
  /** Utility assists only (a flash / reveal on the victim shortly before a teammate's kill) — the engine models no damage assist. */
  assists: number;
  firstKills: number;
  firstDeaths: number;
  kastRounds: number;
  tradeKills: number;
  tradedDeaths: number;
  /** Rounds with ≥2 / ≥3 / ≥4 / 5 kills. */
  multi: { k2: number; k3: number; k4: number; k5: number };
  clutchAttempts: number;
  clutchWins: number;
  /** Damage from the gunfire tally; null when no round in scope carried one. */
  damage: number | null;
  headshots: number;
  hits: number;
  /** Combat score (VALORANT rule: damage + kill points by enemies alive + multikill + assists); null without damage. */
  combatScore: number | null;
  creditsSpent: number;
  util: { casts: number; blinds: number; reveals: number; lineups: number };
}
export interface PlayerRates {
  readonly acs: number | null;
  readonly adr: number | null;
  readonly kast: number;
  readonly kd: number;
  readonly hsPct: number | null;
  /** Damage per 1000 credits spent (VLR econ rating); null without damage / spend. */
  readonly econ: number | null;
  readonly fkDiff: number;
}
export function ratesOf(p: PlayerLine): PlayerRates {
  const rp = Math.max(1, p.rounds);
  return {
    acs: p.combatScore === null ? null : p.combatScore / rp,
    adr: p.damage === null ? null : p.damage / rp,
    kast: p.kastRounds / rp,
    kd: p.kills / Math.max(1, p.deaths),
    hsPct: p.damage !== null && p.hits > 0 ? p.headshots / p.hits : null,
    econ: p.damage !== null && p.creditsSpent > 0 ? (p.damage / p.creditsSpent) * 1000 : null,
    fkDiff: p.firstKills - p.firstDeaths,
  };
}

export interface BoxScore {
  readonly lines: PlayerLine[];
  readonly rounds: number;
  /** A gunfire tally was present (ADR / ACS / econ are real). */
  readonly hasCombat: boolean;
  /** Ability events were present (utility columns are real). */
  readonly hasUtility: boolean;
}

function emptyLine(team: TeamSlot, slot: number): PlayerLine {
  return {
    key: keyOf(team, slot), team, slot, rounds: 0, kills: 0, deaths: 0, assists: 0, firstKills: 0, firstDeaths: 0,
    kastRounds: 0, tradeKills: 0, tradedDeaths: 0, multi: { k2: 0, k3: 0, k4: 0, k5: 0 }, clutchAttempts: 0, clutchWins: 0,
    damage: null, headshots: 0, hits: 0, combatScore: null, creditsSpent: 0, util: { casts: 0, blinds: 0, reveals: 0, lineups: 0 },
  };
}

/** Utility assists of a round: victim key → the teammates whose flash / reveal on the victim preceded the kill. */
function utilityAssists(round: RoundTimeline, notes: readonly AbilityNote[]): Map<number, Set<string>> {
  const out = new Map<number, Set<string>>(); // kill index → assisting keys
  round.kills.forEach((k, i) => {
    const victim = keyOfSim(k.victimId, round.attacker);
    const killer = k.killerId ? keyOfSim(k.killerId, round.attacker) : null;
    for (const n of notes) {
      if (n.tMs > k.tMs || n.caster === killer || teamOfKey(n.caster) === teamOfKey(victim)) continue;
      const flash = n.blinded.includes(victim) && k.tMs - n.tMs <= n.blindMs + 1000;
      const reveal = n.revealed.includes(victim) && k.tMs - n.tMs <= Math.max(n.revealMs, 2000) + 1000;
      if (flash || reveal) { const s = out.get(i) ?? new Set<string>(); s.add(n.caster); out.set(i, s); }
    }
  });
  return out;
}

export interface ClutchEntry { readonly round: number; readonly tMs: number; readonly player: string; readonly team: TeamSlot; readonly vs: number; readonly won: boolean; readonly kills: number }

/** The single 1vX of each side in a round (the last player alive against X ≥ 1). */
export function roundClutches(round: RoundTimeline): ClutchEntry[] {
  const alive: Record<TeamSlot, Set<string>> = { A: new Set(), B: new Set() };
  for (const p of round.players) alive[p.team].add(keyOf(p.team, p.slot));
  if (alive.A.size === 0) for (let s = 1; s <= 5; s++) alive.A.add(keyOf('A', s));
  if (alive.B.size === 0) for (let s = 1; s <= 5; s++) alive.B.add(keyOf('B', s));
  const out: ClutchEntry[] = [];
  const started = new Map<TeamSlot, { tMs: number; player: string; vs: number }>();
  const killsAfter = (player: string, from: number) => round.kills.filter((k) => k.tMs >= from && k.killerId && keyOfSim(k.killerId, round.attacker) === player).length;
  for (const k of round.kills) {
    alive[k.victimTeam].delete(keyOfSim(k.victimId, round.attacker));
    for (const team of ['A', 'B'] as const) {
      if (started.has(team) || alive[team].size !== 1 || alive[other(team)].size < 1) continue;
      started.set(team, { tMs: k.tMs, player: [...alive[team]][0]!, vs: Math.min(5, alive[other(team)].size) });
    }
  }
  for (const [team, c] of started) {
    out.push({ round: round.roundNum, tMs: c.tMs, player: c.player, team, vs: c.vs, won: round.summary?.winner === team, kills: killsAfter(c.player, c.tMs) });
  }
  return out.sort((a, b) => a.tMs - b.tMs);
}

export function boxScore(inp: InsightInput): BoxScore {
  const rounds = scopedRounds(inp);
  const lines = new Map<string, PlayerLine>();
  for (const team of ['A', 'B'] as const) for (let s = 1; s <= 5; s++) lines.set(keyOf(team, s), emptyLine(team, s));
  const L = (key: string) => lines.get(key)!;
  let hasCombat = false; let hasUtility = false;
  const points = new Map<string, number>();
  for (const round of rounds) {
    const sum = round.summary!;
    const notes = abilityNotes(round, inp.replay);
    if (notes.length) hasUtility = true;
    for (const l of lines.values()) l.rounds += 1;
    // utility
    for (const n of notes) {
      const l = lines.get(n.caster); if (!l) continue;
      l.util.casts += 1; l.util.blinds += n.blinded.length; l.util.reveals += n.revealed.length; if (n.lineup?.known) l.util.lineups += 1;
    }
    const assists = utilityAssists(round, notes);
    // kills, deaths, first kill, kill points
    const alive: Record<TeamSlot, number> = { A: 5, B: 5 };
    const killsBy = new Map<string, number>();
    const roundPoints = new Map<string, number>();
    const died = new Set<string>();
    round.kills.forEach((k, i) => {
      const victim = keyOfSim(k.victimId, round.attacker);
      const killer = k.killerId ? keyOfSim(k.killerId, round.attacker) : null;
      L(victim).deaths += 1; died.add(victim);
      if (killer && teamOfKey(killer) !== teamOfKey(victim)) {
        L(killer).kills += 1;
        killsBy.set(killer, (killsBy.get(killer) ?? 0) + 1);
        roundPoints.set(killer, (roundPoints.get(killer) ?? 0) + KILL_POINTS[Math.max(1, Math.min(5, alive[teamOfKey(victim)]))]);
      }
      for (const a of assists.get(i) ?? []) { L(a).assists += 1; roundPoints.set(a, (roundPoints.get(a) ?? 0) + ASSIST_POINTS); }
      alive[teamOfKey(victim)] -= 1;
    });
    if (round.kills.length) {
      L(keyOfSim(round.kills[0]!.victimId, round.attacker)).firstDeaths += 1;
      const fk = round.kills.find((k) => k.killerId);
      if (fk) L(keyOfSim(fk.killerId!, round.attacker)).firstKills += 1;
    }
    for (const [key, n] of killsBy) {
      const m = L(key).multi;
      if (n >= 2) m.k2++; if (n >= 3) m.k3++; if (n >= 4) m.k4++; if (n >= 5) m.k5++;
      if (n >= 2) roundPoints.set(key, (roundPoints.get(key) ?? 0) + MULTI_BONUS * (n - 1));
    }
    // trades
    const traded = new Set<string>();
    for (let i = 0; i < round.kills.length; i++) {
      const k = round.kills[i]!;
      if (!k.killerId) continue;
      for (let j = i - 1; j >= 0; j--) {
        const e = round.kills[j]!;
        if (k.tMs - e.tMs > TRADE_WINDOW_MS) break;
        if (e.killerId === k.victimId && e.victimTeam === k.killerTeam) {
          L(keyOfSim(k.killerId, round.attacker)).tradeKills += 1;
          traded.add(keyOfSim(e.victimId, round.attacker));
          break;
        }
      }
    }
    for (const key of traded) L(key).tradedDeaths += 1;
    // KAST (kill, assist, survived, traded)
    const assisted = new Set<string>(); for (const s of assists.values()) for (const a of s) assisted.add(a);
    for (const l of lines.values()) if ((killsBy.get(l.key) ?? 0) > 0 || assisted.has(l.key) || !died.has(l.key) || traded.has(l.key)) l.kastRounds += 1;
    // clutches
    for (const c of roundClutches(round)) { const l = L(c.player); l.clutchAttempts += 1; if (c.won) l.clutchWins += 1; }
    // gunfire tally + combat score
    const combat: Record<string, CombatTallyInfo> | null | undefined = sum.combat;
    if (combat && Object.keys(combat).length) {
      hasCombat = true;
      for (const [sim, tly] of Object.entries(combat)) {
        const l = lines.get(keyOfSim(sim, round.attacker)); if (!l) continue;
        l.damage = (l.damage ?? 0) + tly.damageDealt;
        l.headshots += tly.headshotHits; l.hits += tly.headshotHits + tly.bodyHits + tly.legHits;
      }
    }
    for (const [key, pts] of roundPoints) points.set(key, (points.get(key) ?? 0) + pts);
    // credits spent (per-player economy)
    for (const team of ['A', 'B'] as const) {
      for (const p of sum.buys[team].players ?? []) { const l = lines.get(keyOf(team, p.index + 1)); if (l) l.creditsSpent += p.spent; }
    }
  }
  if (hasCombat) for (const l of lines.values()) { l.damage = l.damage ?? 0; l.combatScore = (points.get(l.key) ?? 0) + l.damage; }
  else for (const l of lines.values()) { l.damage = null; l.combatScore = null; }
  const sorted = [...lines.values()].sort((a, b) => (ratesOf(b).acs ?? b.kills * 100) - (ratesOf(a).acs ?? a.kills * 100) || b.kills - a.kills);
  return { lines: sorted, rounds: rounds.length, hasCombat, hasUtility };
}

// ── economy, sides, sites, openings, clutches ────────────────────────────────────────────────
export interface EconomyPoint {
  readonly round: number;
  readonly winner: TeamSlot;
  readonly loadout: Record<TeamSlot, number | null>;
  readonly bank: Record<TeamSlot, number>;
  readonly tier: Record<TeamSlot, string>;
  readonly pistol: boolean;
}
export function economyRounds(inp: InsightInput): EconomyPoint[] {
  return scopedRounds(inp).map((r) => {
    const s = r.summary!;
    return {
      round: r.roundNum, winner: s.winner, pistol: s.phase === 'pistol',
      loadout: { A: s.buys.A.loadoutValue ?? null, B: s.buys.B.loadoutValue ?? null },
      bank: { A: s.economy.A.credits, B: s.economy.B.credits },
      tier: { A: s.buys.A.tier, B: s.buys.B.tier },
    };
  });
}

export interface Rate { won: number; played: number }
const rate = (): Rate => ({ won: 0, played: 0 });
const bump = (r: Rate, won: boolean) => { r.played += 1; if (won) r.won += 1; };
export interface SideSiteView {
  readonly sides: Record<TeamSlot, { attack: Rate; defense: Rate; pistol: Rate }>;
  /** Per site letter: OUR attack rounds that planted there, and THEIR plants there (our retake / post-plant defence). */
  readonly sites: Array<{ site: string; ourPlants: Rate; theirPlants: Rate }>;
  /** Our attack rounds with no plant. */
  readonly ourNoPlant: Rate;
  readonly theirNoPlant: Rate;
}
export function sideSite(inp: InsightInput): SideSiteView {
  const our = inp.our ?? 'A';
  const sides = { A: { attack: rate(), defense: rate(), pistol: rate() }, B: { attack: rate(), defense: rate(), pistol: rate() } };
  const sites = new Map<string, { site: string; ourPlants: Rate; theirPlants: Rate }>();
  const ourNoPlant = rate(); const theirNoPlant = rate();
  for (const r of scopedRounds(inp)) {
    const s = r.summary!;
    for (const team of ['A', 'B'] as const) {
      bump(team === r.attacker ? sides[team].attack : sides[team].defense, s.winner === team);
      if (s.phase === 'pistol') bump(sides[team].pistol, s.winner === team);
    }
    const site = r.plant?.site ?? null;
    if (s.planted && site) {
      const e = sites.get(site) ?? { site, ourPlants: rate(), theirPlants: rate() };
      bump(r.attacker === our ? e.ourPlants : e.theirPlants, s.winner === our);
      sites.set(site, e);
    } else bump(r.attacker === our ? ourNoPlant : theirNoPlant, s.winner === our);
  }
  return { sides, sites: [...sites.values()].sort((a, b) => a.site.localeCompare(b.site)), ourNoPlant, theirNoPlant };
}

export interface OpeningDuel {
  readonly round: number;
  readonly tMs: number;
  /** ms after the barrier dropped. */
  readonly clockMs: number;
  readonly killer: string | null;
  readonly victim: string;
  readonly ourWin: boolean;
  readonly ourSide: 'attack' | 'defense';
  readonly zone: string | null;
  readonly pos: Vec3 | null;
  readonly roundWon: boolean;
}
export function openingDuels(inp: InsightInput): OpeningDuel[] {
  const our = inp.our ?? 'A';
  const out: OpeningDuel[] = [];
  for (const r of scopedRounds(inp)) {
    const k = r.kills[0];
    if (!k) continue;
    out.push({
      round: r.roundNum, tMs: k.tMs, clockMs: k.tMs - r.startMs,
      killer: k.killerId ? keyOfSim(k.killerId, r.attacker) : null, victim: keyOfSim(k.victimId, r.attacker),
      ourWin: k.victimTeam !== our, ourSide: r.attacker === our ? 'attack' : 'defense',
      zone: k.zone, pos: k.pos, roundWon: r.summary!.winner === our,
    });
  }
  return out;
}
/** Opening duels per zone (our wins / losses), busiest first. */
export function openingByZone(duels: readonly OpeningDuel[]): Array<{ zone: string; won: number; lost: number; roundsWon: number }> {
  const m = new Map<string, { zone: string; won: number; lost: number; roundsWon: number }>();
  for (const d of duels) {
    const z = d.zone ?? '?';
    const e = m.get(z) ?? { zone: z, won: 0, lost: 0, roundsWon: 0 };
    if (d.ourWin) e.won++; else e.lost++;
    if (d.roundWon) e.roundsWon++;
    m.set(z, e);
  }
  return [...m.values()].sort((a, b) => b.won + b.lost - (a.won + a.lost) || a.zone.localeCompare(b.zone));
}

export function clutchLog(inp: InsightInput): ClutchEntry[] {
  return scopedRounds(inp).flatMap((r) => roundClutches(r));
}

// ── assistant (fog-limited) ──────────────────────────────────────────────────────────────────
/** What the assistant suggests, mapped onto an existing lever of the match screen. */
export type SuggestedAction =
  | { kind: 'strategy'; attack?: AttackStrategy; defense?: DefenseStrategy; rounds: number }
  | { kind: 'shout'; shouts: Partial<Shouts> }
  | { kind: 'timeout'; order: TeamOrder };
export interface Insight {
  /** Stable id (rule + subject), used for i18n (`ins.a.<rule>`) and de-duplication. */
  readonly id: string;
  readonly rule: 'defStack' | 'atkSite' | 'entryDies' | 'openingLoss' | 'rushed' | 'forceLost' | 'lossRun' | 'slump' | 'theirEco';
  readonly severity: 'high' | 'medium' | 'low';
  readonly vars: Record<string, string | number>;
  /** The rounds the evidence came from. */
  readonly rounds: number[];
  /** How the assistant knows (i18n key `ins.src.<source>`): only things our team could know. */
  readonly source: 'killfeed' | 'sightings' | 'spike' | 'results' | 'ourEconomy';
  readonly action: SuggestedAction;
}

const SITE_RE = /^([a-c])[-_]/i;
/** The site letter of a zone id ("b-main" → B), or null for mid / spawn zones. */
export function siteOfZone(zone: string | null | undefined): string | null {
  const m = zone ? SITE_RE.exec(zone) : null;
  return m ? m[1]!.toUpperCase() : null;
}
const ATTACK_EXEC: Record<string, AttackStrategy> = { A: 'aExecute', B: 'bExecute' };
const DEFENSE_STACK: Record<string, DefenseStrategy> = { A: 'stackA', B: 'stackB' };

/** Enemies OUR team saw (or killed) per site in the opening of a round where we attacked. */
function enemySightingsBySite(r: RoundTimeline, inp: InsightInput, our: TeamSlot, windowMs = 35000): Record<string, number> {
  const seen = new Map<string, string>(); // enemy id (or contact) → site letter
  const track = inp.replay?.perception?.find((p) => p.teamIdx === (our === 'A' ? 0 : 1));
  for (const s of track?.snapshots ?? []) {
    if (s.tMs < r.startMs || s.tMs > r.startMs + windowMs || s.tMs > r.endMs) continue;
    for (const o of s.observedEnemies) {
      if (!o.currentlyVisible) continue;
      const site = siteOfZone(o.zone);
      if (site) seen.set(o.enemyId ?? `${o.zone}@${s.tMs}`, site);
    }
  }
  // kills our attackers made inside the window (the kill feed + where our player stood)
  for (const k of r.kills) {
    if (k.tMs > r.startMs + windowMs || k.victimTeam === our) continue;
    const site = siteOfZone(k.zone);
    if (site && !seen.has(k.victimId)) seen.set(k.victimId, site);
  }
  const out: Record<string, number> = {};
  for (const site of seen.values()) out[site] = (out[site] ?? 0) + 1;
  return out;
}

function leanOf(counts: Array<Record<string, number>>): { site: string; share: number; n: number } | null {
  const tot: Record<string, number> = {};
  for (const c of counts) for (const [k, v] of Object.entries(c)) tot[k] = (tot[k] ?? 0) + v;
  const n = Object.values(tot).reduce((a, b) => a + b, 0);
  if (n === 0) return null;
  const [site, v] = Object.entries(tot).sort((a, b) => b[1] - a[1])[0]!;
  return { site, share: v / n, n };
}

/**
 * The assistant's read of the match so far (FM's assistant manager): rule-based, from what our
 * team could know, each with the lever it would pull. Most severe first; at most `limit`.
 */
export function assistantInsights(inp: InsightInput, limit = 6): Insight[] {
  const our = inp.our ?? 'A';
  const them = other(our);
  const rounds = scopedRounds(inp);
  const out: Insight[] = [];
  if (rounds.length === 0) return out;
  const last = rounds[rounds.length - 1]!;
  const nextAttacking = nextAttacker(last, inp.match) === our;

  // 1. their defence stacks a site (our attack rounds: what we saw / killed early), with a condition when it sharpens one
  const ourAtk = rounds.filter((r) => r.attacker === our).slice(-6);
  if (ourAtk.length >= 3) {
    const per = ourAtk.map((r) => ({ r, c: enemySightingsBySite(r, inp, our), afterTheirLoss: prevWinner(rounds, r) === our }));
    const lean = leanOf(per.map((p) => p.c));
    const cond = per.filter((p) => p.afterTheirLoss);
    const condLean = cond.length >= 2 ? leanOf(cond.map((p) => p.c)) : null;
    const use = condLean && condLean.share >= 0.7 && condLean.n >= 4 && (!lean || condLean.share > lean.share + 0.1) ? { ...condLean, cond: true } : lean ? { ...lean, cond: false } : null;
    if (use && use.share >= 0.62 && use.n >= 5) {
      const away = use.site === 'A' ? 'B' : 'A';
      out.push({
        id: `defStack:${use.site}`, rule: 'defStack', severity: use.share >= 0.75 ? 'high' : 'medium', source: 'sightings',
        vars: { site: use.site, pct: Math.round(use.share * 100), n: use.n, rounds: (use.cond ? cond : per).length, cond: use.cond ? 1 : 0, away },
        rounds: (use.cond ? cond : per).map((p) => p.r.roundNum),
        action: { kind: 'strategy', attack: ATTACK_EXEC[away] ?? 'default', rounds: 2 },
      });
    }
  }

  // 2. their attack keeps hitting one site (the spike is announced; first-blood zones are in the kill feed)
  const theirAtk = rounds.filter((r) => r.attacker === them).slice(-4);
  if (theirAtk.length >= 3) {
    const hits = theirAtk.map((r) => r.plant?.site ?? siteOfZone(r.kills[0]?.zone ?? null)).filter((x): x is string => !!x);
    const tally: Record<string, number> = {};
    for (const h of hits) tally[h] = (tally[h] ?? 0) + 1;
    const top = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] >= 3 && DEFENSE_STACK[top[0]]) {
      out.push({
        id: `atkSite:${top[0]}`, rule: 'atkSite', severity: top[1] >= 4 ? 'high' : 'medium', source: 'spike',
        vars: { site: top[0], n: top[1], of: theirAtk.length },
        rounds: theirAtk.map((r) => r.roundNum),
        action: { kind: 'strategy', defense: DEFENSE_STACK[top[0]]!, rounds: 2 },
      });
    }
  }

  // 3. the same player of ours dies first round after round (kill feed)
  let streak = 0; let who: string | null = null; const streakRounds: number[] = [];
  for (let i = rounds.length - 1; i >= 0; i--) {
    const k = rounds[i]!.kills[0];
    if (!k || k.victimTeam !== our) break;
    const v = keyOfSim(k.victimId, rounds[i]!.attacker);
    if (who === null) who = v;
    if (v !== who) break;
    streak++; streakRounds.unshift(rounds[i]!.roundNum);
  }
  if (who && streak >= 3) {
    const bx = boxScore({ ...inp, upTo: last.roundNum });
    const best = bx.lines.filter((l) => l.team === our && l.key !== who).sort((a, b) => (b.firstKills - b.firstDeaths) - (a.firstKills - a.firstDeaths) || b.kills - a.kills)[0];
    const bestSlot = best ? best.slot : slotOfKey(who) === 5 ? 1 : 5;
    const sideId = (slot: number) => `${nextAttacking ? 'atk' : 'def'}${slot}`;
    out.push({
      id: `entryDies:${who}`, rule: 'entryDies', severity: streak >= 4 ? 'high' : 'medium', source: 'killfeed',
      vars: { player: who, n: streak, alt: keyOf(our, bestSlot) },
      rounds: streakRounds,
      action: { kind: 'timeout', order: nextAttacking ? { tempo: 'slow', roles: { entry: sideId(bestSlot), lurker: sideId(slotOfKey(who)) } } : { tempo: 'slow' } },
    });
  } else {
    // 4. we keep losing the opening duel (whoever dies)
    const recent = rounds.slice(-5).filter((r) => r.kills.length > 0);
    const lost = recent.filter((r) => r.kills[0]!.victimTeam === our);
    if (recent.length >= 4 && lost.length >= 4) {
      out.push({
        id: 'openingLoss', rule: 'openingLoss', severity: lost.length >= 5 ? 'high' : 'medium', source: 'killfeed',
        vars: { n: lost.length, of: recent.length },
        rounds: lost.map((r) => r.roundNum),
        action: { kind: 'shout', shouts: { risk: 'less', tempo: 'slow' } },
      });
    }
  }

  // 5. they hit us early on defence (first contact in the first 20 s)
  const defRounds = rounds.filter((r) => r.attacker === them).slice(-4);
  const early = defRounds.filter((r) => r.kills[0] && r.kills[0].tMs - r.startMs < 20000);
  if (defRounds.length >= 3 && early.length >= 3) {
    const lostEarly = early.filter((r) => r.summary!.winner !== our).length;
    if (lostEarly >= 2) {
      out.push({
        id: 'rushed', rule: 'rushed', severity: lostEarly >= 3 ? 'high' : 'medium', source: 'killfeed',
        vars: { n: early.length, of: defRounds.length, lost: lostEarly, sec: Math.round(early.reduce((a, r) => a + (r.kills[0]!.tMs - r.startMs), 0) / early.length / 1000) },
        rounds: early.map((r) => r.roundNum),
        action: { kind: 'shout', shouts: { risk: 'less', defense: 'stack' } },
      });
    }
  }

  // 6. our own economy: forced buys keep losing (our buy is ours to know)
  let forced = 0; const forcedRounds: number[] = [];
  for (let i = rounds.length - 1; i >= 0; i--) {
    const s = rounds[i]!.summary!;
    if (s.phase === 'pistol' || s.winner === our || !/force|half/i.test(s.buys[our].tier)) break;
    forced++; forcedRounds.unshift(rounds[i]!.roundNum);
  }
  if (forced >= 2) {
    out.push({
      id: 'forceLost', rule: 'forceLost', severity: 'high', source: 'ourEconomy',
      vars: { n: forced, bank: last.summary!.economy[our].credits },
      rounds: forcedRounds,
      action: { kind: 'timeout', order: { economy: 'save' } },
    });
  }

  // 7. a losing run (results)
  let run = 0;
  for (let i = rounds.length - 1; i >= 0 && rounds[i]!.summary!.winner === them; i--) run++;
  if (run >= 3 && !out.some((x) => x.rule === 'entryDies' || x.rule === 'forceLost')) {
    const lastCall = last.summary!.decisions?.plans?.[our]?.opening;
    const fresh: TeamOrder['strategy'] = nextAttacking ? (lastCall === 'aExecute' || lastCall === 'A_EXECUTE' ? 'bExecute' : 'aExecute') : 'defaultHold';
    out.push({
      id: 'lossRun', rule: 'lossRun', severity: run >= 4 ? 'high' : 'medium', source: 'results',
      vars: { n: run },
      rounds: rounds.slice(-run).map((r) => r.roundNum),
      action: { kind: 'timeout', order: { strategy: fresh, tempo: 'normal' } },
    });
  }

  // 8. a player of ours in a slump (kill feed)
  const window = rounds.slice(-5);
  if (window.length >= 4) {
    for (let slot = 1; slot <= 5; slot++) {
      const key = keyOf(our, slot);
      let k = 0; let d = 0;
      for (const r of window) for (const x of r.kills) {
        if (x.killerId && keyOfSim(x.killerId, r.attacker) === key && x.victimTeam !== our) k++;
        if (keyOfSim(x.victimId, r.attacker) === key) d++;
      }
      if (k <= 1 && d >= 4 && !out.some((x) => x.rule === 'entryDies' && x.vars.player === key)) {
        const sid = `${nextAttacking ? 'atk' : 'def'}${slot}`;
        out.push({
          id: `slump:${key}`, rule: 'slump', severity: 'low', source: 'killfeed',
          vars: { player: key, k, d, n: window.length },
          rounds: window.map((r) => r.roundNum),
          action: nextAttacking ? { kind: 'timeout', order: { roles: { lurker: sid } } } : { kind: 'shout', shouts: { risk: 'less' } },
        });
        break;
      }
    }
  }

  // 9. they should be broke (public: they lost the last rounds without a plant / with few kills)
  let theirLosses = 0; let quiet = true;
  for (let i = rounds.length - 1; i >= 0 && rounds[i]!.summary!.winner === our; i--) {
    theirLosses++;
    const r = rounds[i]!;
    if (r.attacker === them && r.summary!.planted) quiet = false;
  }
  if (theirLosses >= 2 && quiet && last.summary!.phase !== 'overtime') {
    out.push({
      id: 'theirEco', rule: 'theirEco', severity: 'low', source: 'results',
      vars: { n: theirLosses },
      rounds: rounds.slice(-theirLosses).map((r) => r.roundNum),
      action: { kind: 'shout', shouts: { risk: 'less' } },
    });
  }

  const sev = { high: 0, medium: 1, low: 2 } as const;
  return out.sort((a, b) => sev[a.severity] - sev[b.severity]).slice(0, limit);
}

function prevWinner(rounds: readonly RoundTimeline[], r: RoundTimeline): TeamSlot | null {
  const i = rounds.indexOf(r);
  return i > 0 ? rounds[i - 1]!.summary!.winner : null;
}
/** Who attacks the round after `last` (VCT order: swap after 12, overtime alternates). */
function nextAttacker(last: RoundTimeline, match: MatchSummary): TeamSlot {
  const n = last.roundNum + 1;
  const first = match.rounds[0]?.attacker ?? 'A';
  if (n <= 12) return first;
  if (n <= 24) return other(first);
  return (n - 25) % 2 === 0 ? first : other(first);
}

// ── round review: why ────────────────────────────────────────────────────────────────────────
/** A term of a duel the engine recorded, and who it favoured. `attr` names the attribute behind it. */
export interface DuelTerm {
  readonly id: 'firstSight' | 'preAim' | 'angle' | 'ready' | 'aim' | 'crossfire' | 'info' | 'flash' | 'moving' | 'smoke';
  readonly favours: 'ours' | 'theirs';
  readonly attr: 'awareness' | 'positioning' | 'reaction' | 'crosshairPlacement' | 'teamplay' | 'communication' | 'utility' | 'movement';
  /** Size of the edge: ms (timing terms) or degrees (aim). */
  readonly ms?: number;
  readonly deg?: number;
  /** Rough weight used to rank the terms (ms-equivalent; aim error ≈ 8 ms per degree — model assumption). */
  readonly weight: number;
}
export interface KeyDuel {
  readonly tMs: number;
  readonly ours: string;
  readonly theirs: string;
  readonly zone: string;
  readonly distanceM: number;
  readonly won: boolean | null;
  readonly first: boolean;
  readonly terms: DuelTerm[];
}
export const AIM_MS_PER_DEG = 8;

export function duelTerms(e: EngagementInfo, weAreAttacker: boolean): DuelTerm[] {
  const us = weAreAttacker ? 'attacker' : 'defender';
  const th = weAreAttacker ? 'defender' : 'attacker';
  const fav = (oursBetter: boolean): 'ours' | 'theirs' => (oursBetter ? 'ours' : 'theirs');
  const out: DuelTerm[] = [];
  if (e.firstSight !== 'mutual') out.push({ id: 'firstSight', favours: fav(e.firstSight === us), attr: 'awareness', weight: 120 });
  const preU = weAreAttacker ? e.attackerPreAim : e.defenderPreAim; const preT = weAreAttacker ? e.defenderPreAim : e.attackerPreAim;
  if (preU !== preT) out.push({ id: 'preAim', favours: fav(preU), attr: 'positioning', weight: 100 });
  if (e.angleDelayMs) {
    const d = e.angleDelayMs[th] - e.angleDelayMs[us];
    if (Math.abs(d) >= 15) out.push({ id: 'angle', favours: fav(d > 0), attr: 'positioning', ms: Math.round(Math.abs(d)), weight: Math.abs(d) });
  }
  if (e.readyMs) {
    const d = e.readyMs[th] - e.readyMs[us];
    if (Math.abs(d) >= 20) out.push({ id: 'ready', favours: fav(d > 0), attr: 'reaction', ms: Math.round(Math.abs(d)), weight: Math.abs(d) });
  }
  if (e.aimOffsetDeg) {
    const d = e.aimOffsetDeg[th] - e.aimOffsetDeg[us];
    if (Math.abs(d) >= 2) out.push({ id: 'aim', favours: fav(d > 0), attr: 'crosshairPlacement', deg: Math.round(Math.abs(d)), weight: Math.abs(d) * AIM_MS_PER_DEG });
  }
  if (e.crossfire && e.crossfire.attacker !== e.crossfire.defender) out.push({ id: 'crossfire', favours: fav(!e.crossfire[us]), attr: 'teamplay', weight: 90 });
  if (e.info && e.info.attacker !== e.info.defender) out.push({ id: 'info', favours: fav(e.info[us]), attr: 'communication', weight: 80 });
  const flU = weAreAttacker ? e.attackerFlashedMs : e.defenderFlashedMs; const flT = weAreAttacker ? e.defenderFlashedMs : e.attackerFlashedMs;
  if (flU !== flT) out.push({ id: 'flash', favours: fav(flT > flU), attr: 'utility', ms: Math.round(Math.abs(flT - flU)), weight: Math.abs(flT - flU) });
  const mvU = weAreAttacker ? e.attackerMoving : e.defenderMoving; const mvT = weAreAttacker ? e.defenderMoving : e.attackerMoving;
  if (mvU !== mvT) out.push({ id: 'moving', favours: fav(!mvU), attr: 'movement', weight: 40 });
  if (e.smokeExit && e.smokeExit.attacker !== e.smokeExit.defender) out.push({ id: 'smoke', favours: fav(!e.smokeExit[us]), attr: 'positioning', weight: e.smokeExit.watched ? 110 : 50 });
  return out.sort((a, b) => b.weight - a.weight);
}

export function keyDuels(round: RoundTimeline, our: TeamSlot, limit = 6): KeyDuel[] {
  const engs = round.summary?.engagement ?? [];
  const out: KeyDuel[] = engs.map((e, i) => {
    const weAreAttacker = teamOfId(e.attackerId, round.attacker) === our;
    const won = e.winnerSide == null ? null : (e.winnerSide === 'attack') === weAreAttacker;
    return {
      tMs: round.startMs + e.elapsedMs,
      ours: keyOfSim(weAreAttacker ? e.attackerId : e.defenderId, round.attacker),
      theirs: keyOfSim(weAreAttacker ? e.defenderId : e.attackerId, round.attacker),
      zone: weAreAttacker ? e.attackerZone : e.defenderZone,
      distanceM: Math.round(e.distanceMeters), won, first: i === 0, terms: duelTerms(e, weAreAttacker),
    };
  }).filter((d) => d.won !== null).sort((a, b) => a.tMs - b.tMs);
  if (out.length) (out[0] as { first: boolean }).first = true;
  return out.slice(0, limit);
}

export interface EconDecision {
  readonly tier: string;
  readonly weapon: string;
  readonly plan: string | null;
  readonly call: string | null;
  readonly loadout: number | null;
  readonly bankBefore: number | null;
  /** The alternatives the buy evaluated (best first). */
  readonly options: Array<{ plan: string; value: number; winNow: number; ultHold: boolean }>;
}
export function econDecision(s: MatchRoundSummary, prev: MatchRoundSummary | null, team: TeamSlot): EconDecision {
  const b = s.buys[team];
  return {
    tier: b.tier, weapon: b.weapon, plan: b.plan ?? null, call: b.call ?? null, loadout: b.loadoutValue ?? null,
    bankBefore: prev ? prev.economy[team].credits : null,
    options: [...(b.evaluation ?? [])].sort((x, y) => y.value - x.value).slice(0, 4),
  };
}

export interface RoundWhy {
  readonly round: number;
  readonly ourSide: 'attack' | 'defense';
  readonly won: boolean;
  /** The IGL's call with its alternatives (igl-utility flag), per team; null when the engine did not record it. */
  readonly igl: Record<TeamSlot, IglChoice | null>;
  readonly calls: Record<TeamSlot, { opening: string; final: string; revisions: number } | null>;
  readonly duels: KeyDuel[];
  readonly abilities: AbilityNote[];
  readonly economy: Record<TeamSlot, EconDecision>;
}
export function roundWhy(round: RoundTimeline, inp: InsightInput): RoundWhy | null {
  const s = round.summary;
  if (!s) return null;
  const our = inp.our ?? 'A';
  const plan = (t: TeamSlot) => s.decisions?.plans?.[t] ?? null;
  return {
    round: round.roundNum, ourSide: round.attacker === our ? 'attack' : 'defense', won: s.winner === our,
    igl: { A: plan('A')?.choice ?? null, B: plan('B')?.choice ?? null },
    calls: {
      A: plan('A') ? { opening: plan('A')!.opening, final: plan('A')!.strategy, revisions: plan('A')!.revisions.length } : null,
      B: plan('B') ? { opening: plan('B')!.opening, final: plan('B')!.strategy, revisions: plan('B')!.revisions.length } : null,
    },
    duels: keyDuels(round, our),
    abilities: abilityNotes(round, inp.replay),
    economy: { A: econDecision(s, round.prevSummary ?? null, 'A'), B: econDecision(s, round.prevSummary ?? null, 'B') },
  };
}

// ── post-match report ────────────────────────────────────────────────────────────────────────
export interface RatingReason { readonly id: string; readonly vars: Record<string, string | number>; readonly sign: 1 | -1; readonly weight: number }
export interface PlayerRating { readonly key: string; readonly team: TeamSlot; readonly rating: number; readonly reasons: RatingReason[] }

/** FM-style 1–10 match rating (6.0 = an average outing) with the factors that moved it. */
export function playerRatings(box: BoxScore): PlayerRating[] {
  return box.lines.map((l) => {
    const r = ratesOf(l);
    const f: RatingReason[] = [];
    const add = (id: string, w: number, vars: Record<string, string | number>) => { if (Math.abs(w) >= 0.05) f.push({ id, vars, sign: w > 0 ? 1 : -1, weight: w }); };
    add('kast', (r.kast - 0.7) * 5, { pct: Math.round(r.kast * 100) });
    if (r.adr !== null) add('adr', (r.adr - 135) / 45, { n: Math.round(r.adr) });
    else add('kd', (l.kills - l.deaths) / Math.max(4, l.rounds / 3), { k: l.kills, d: l.deaths });
    add('opening', r.fkDiff * 0.22, { fk: l.firstKills, fd: l.firstDeaths });
    add('clutch', l.clutchWins * 0.45 - Math.max(0, l.clutchAttempts - l.clutchWins - 1) * 0.05, { w: l.clutchWins, n: l.clutchAttempts });
    add('multi', l.multi.k3 * 0.3 + (l.multi.k2 - l.multi.k3) * 0.08 + l.multi.k5 * 0.5, { k2: l.multi.k2, k3: l.multi.k3 });
    add('trades', (l.tradeKills - Math.max(0, l.deaths - l.tradedDeaths - l.rounds * 0.45)) * 0.06, { t: l.tradeKills, u: l.deaths - l.tradedDeaths });
    if (l.util.casts > 0) add('utility', (l.util.blinds + l.util.reveals + l.assists) * 0.04, { b: l.util.blinds, r: l.util.reveals, a: l.assists });
    const raw = 6 + f.reduce((a, x) => a + x.weight, 0);
    const rating = Math.round(Math.min(10, Math.max(1, raw)) * 10) / 10;
    return { key: l.key, team: l.team, rating, reasons: f.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)).slice(0, 3) };
  }).sort((a, b) => b.rating - a.rating);
}

export interface KeyMoment {
  readonly round: number;
  /** Replay time to jump to (a little before the event). */
  readonly tMs: number;
  readonly kind: 'swing' | 'clutch' | 'ace' | 'multi';
  readonly good: boolean;
  readonly vars: Record<string, string | number>;
  readonly weight: number;
}
export const MOMENT_LEAD_MS = 3000;
export function keyMoments(inp: InsightInput, limit = 8): KeyMoment[] {
  const our = inp.our ?? 'A';
  const out: KeyMoment[] = [];
  for (const r of scopedRounds(inp)) {
    const ev = (r.endMs - r.startMs) > 0;
    if (ev) for (const m of swingMoments(r, our, 1)) {
      out.push({ round: r.roundNum, tMs: Math.max(r.startMs, m.tMs - MOMENT_LEAD_MS), kind: 'swing', good: m.delta > 0, vars: { pct: Math.round(Math.abs(m.delta) * 100), what: m.kind }, weight: Math.abs(m.delta) });
    }
    for (const c of roundClutches(r)) {
      if (c.vs < 2 && !c.won) continue;
      out.push({ round: r.roundNum, tMs: Math.max(r.startMs, c.tMs - 1000), kind: 'clutch', good: c.team === our ? c.won : !c.won, vars: { player: c.player, x: c.vs, won: c.won ? 1 : 0 }, weight: 0.3 + 0.1 * c.vs + (c.won ? 0.3 : 0) });
    }
    const by = new Map<string, number[]>();
    for (const k of r.kills) if (k.killerId && k.killerTeam !== k.victimTeam) { const key = keyOfSim(k.killerId, r.attacker); by.set(key, [...(by.get(key) ?? []), k.tMs]); }
    for (const [key, ts] of by) if (ts.length >= 4) out.push({ round: r.roundNum, tMs: Math.max(r.startMs, ts[0]! - 1000), kind: ts.length >= 5 ? 'ace' : 'multi', good: teamOfKey(key) === our, vars: { player: key, n: ts.length }, weight: 0.5 + 0.1 * ts.length });
  }
  // one moment per round (the biggest), then the biggest overall, shown in match order
  const best = new Map<number, KeyMoment>();
  for (const m of out) { const b = best.get(m.round); if (!b || m.weight > b.weight) best.set(m.round, m); }
  return [...best.values()].sort((a, b) => b.weight - a.weight).slice(0, limit).sort((a, b) => a.tMs - b.tMs);
}

export interface TrainTip {
  /** A player key, or "team". */
  readonly who: string;
  /** Career training focus (packages/career FocusGroup, or the team's tactics focus). */
  readonly focus: 'mechanics' | 'utility' | 'teamplay' | 'tactics';
  readonly reason: string;
  readonly vars: Record<string, string | number>;
}
/** What to train after this match: one tip per player who showed a clear weakness, plus team tips. */
export function trainingTips(inp: InsightInput, box: BoxScore): TrainTip[] {
  const our = inp.our ?? 'A';
  const rounds = scopedRounds(inp);
  const tips: TrainTip[] = [];
  // duel terms that went against each of our players
  const against = new Map<string, Record<string, number>>();
  const duelsOf = new Map<string, { won: number; n: number }>();
  for (const r of rounds) for (const d of keyDuels(r, our, 99)) {
    const s = duelsOf.get(d.ours) ?? { won: 0, n: 0 }; s.n++; if (d.won) s.won++; duelsOf.set(d.ours, s);
    if (d.won) continue;
    const a = against.get(d.ours) ?? {};
    for (const t of d.terms) if (t.favours === 'theirs') a[t.attr] = (a[t.attr] ?? 0) + 1;
    against.set(d.ours, a);
  }
  for (const l of box.lines.filter((x) => x.team === our)) {
    const r = ratesOf(l);
    const ds = duelsOf.get(l.key);
    const a = against.get(l.key) ?? {};
    const mech = (a.crosshairPlacement ?? 0) + (a.reaction ?? 0);
    if (ds && ds.n >= 4 && ds.won / ds.n < 0.45 && mech >= 2) {
      tips.push({ who: l.key, focus: 'mechanics', reason: 'duels', vars: { w: ds.won, n: ds.n, m: mech } });
    } else if (box.hasUtility && l.util.casts > 0 && l.util.blinds + l.util.reveals === 0 && l.util.casts >= 4) {
      tips.push({ who: l.key, focus: 'utility', reason: 'utilityNoHits', vars: { n: l.util.casts } });
    } else if (l.deaths >= 8 && l.deaths - l.tradedDeaths >= l.deaths * 0.8) {
      tips.push({ who: l.key, focus: 'teamplay', reason: 'untraded', vars: { u: l.deaths - l.tradedDeaths, d: l.deaths } });
    } else if (r.kast < 0.6 && l.rounds >= 8) {
      tips.push({ who: l.key, focus: 'teamplay', reason: 'kast', vars: { pct: Math.round(r.kast * 100) } });
    }
  }
  const openings = openingDuels(inp);
  const lost = openings.filter((o) => !o.ourWin).length;
  if (openings.length >= 6 && lost / openings.length >= 0.6) tips.push({ who: 'team', focus: 'tactics', reason: 'openings', vars: { l: lost, n: openings.length } });
  const ss = sideSite(inp);
  const retake = ss.sites.reduce((acc, s) => ({ won: acc.won + s.theirPlants.won, played: acc.played + s.theirPlants.played }), { won: 0, played: 0 });
  if (retake.played >= 4 && retake.won / retake.played < 0.3) tips.push({ who: 'team', focus: 'tactics', reason: 'retakes', vars: { w: retake.won, n: retake.played } });
  return tips;
}
