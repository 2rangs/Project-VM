/**
 * Post-match player box score (HANDOFF §5 P2-13, UPGRADE_BACKLOG #2) — a VLR-style per-player
 * stat line computed ONCE after the match from each round's event log (and, when they were
 * collected, the per-round gunfire tallies). Nothing here runs inside the tick loop, so the tick
 * cost is zero and the simulation outcome is untouched.
 *
 * What comes from the event log alone (always available): K / D, first kills / first deaths,
 * multikills, trade kills and traded deaths, clutches (1vX win/loss), survival, and so KAST.
 * What needs the gunfire tally (config.collectBoxScore → RoundCombatTally): damage → ADR, and
 * headshot %. Assists are NOT modelled by the engine (it records no damage-assist), so `assists`
 * is always 0 and KAST is the K / S / T form (this pushes KAST slightly below VCT — see
 * docs/handoff/stats.md).
 */
import type { Side, SimEvent, RoundCombatTally } from "@pv/round-simulator";

/** A kill within this of a teammate's death counts as a trade (round-simulator convention, 3 s). */
export const TRADE_WINDOW_MS = 3000;

/** One of the ten players in a round, with the identity the box score is keyed by. */
export interface RoundPlayer {
  /** The side-named simulator id (atk1..atk5 / def1..def5). */
  readonly simId: string;
  readonly side: Side;
  /** Stable real identity the stats accumulate under (game-data id, or a slot:index fallback). */
  readonly playerId: string;
  readonly teamId: string;
  readonly teamSlot: "A" | "B";
  readonly agentId: string;
  /** Credits this player spent buying this round (PlayerBuy.spent), for economy efficiency. */
  readonly creditsSpent?: number;
}

/** One round as the box score reads it. */
export interface RoundInput {
  readonly events: readonly SimEvent[];
  readonly winnerSide: Side;
  /** The ten players with identity; the box score keys everything off this (handles the side swap). */
  readonly players: readonly RoundPlayer[];
  /** Per-player gunfire tally for the round (RoundResult.combat), when it was collected. */
  readonly combat?: RoundCombatTally;
}

/** Clutch (1vX) attempts and wins, broken down by the number of enemies X (1..5). */
export interface ClutchTally {
  attempts: number;
  wins: number;
  /** Index 1..5 → that many enemies alive when the 1vX began. */
  readonly byX: Record<number, { attempts: number; wins: number }>;
}

/** A player's accumulated raw counters across the match (derive ratios with {@link deriveRates}). */
export interface PlayerMatchStats {
  readonly playerId: string;
  teamId: string;
  teamSlot: "A" | "B";
  /** The agent the player's roster slot fielded (the fixed comp is per slot, so this is stable). */
  agentId: string;
  roundsPlayed: number;
  kills: number;
  deaths: number;
  /** Always 0 — the engine models no damage-assist. Kept for VLR-shape and future use. */
  assists: number;
  firstKills: number;
  firstDeaths: number;
  /** Own kills that avenged a teammate killed within TRADE_WINDOW_MS before. */
  tradeKills: number;
  /** Own deaths a teammate avenged within TRADE_WINDOW_MS after. */
  tradedDeaths: number;
  /** Rounds with at least n of the player's own kills (k2 = 2K rounds, …, k5 = aces). */
  readonly multiKills: { k2: number; k3: number; k4: number; k5: number };
  /** Rounds that count for KAST (a kill, survived, or a traded death — no assist term). */
  kastRounds: number;
  readonly clutch: ClutchTally;
  creditsSpent: number;
  /** True once any round carried a gunfire tally for this player (ADR / HS% are meaningful then). */
  hasCombat: boolean;
  damageDealt: number;
  headshotHits: number;
  bodyHits: number;
  legHits: number;
  shotsHit: number;
  shotsFired: number;
}

/** Match box score: per-player lines keyed by real player id, plus the round count. */
export interface MatchBoxScore {
  readonly rounds: number;
  readonly players: Readonly<Record<string, PlayerMatchStats>>;
}

/** Derived, display-ready ratios for a stat line. */
export interface PlayerRates {
  readonly kd: number;
  readonly kpr: number;
  readonly dpr: number;
  /** KAST as a fraction of rounds played (0..1). */
  readonly kast: number;
  /** Average damage per round, or null when no gunfire tally was collected. */
  readonly adr: number | null;
  /** Headshot share of landed shots (0..1), or null without a tally / with no hits. */
  readonly hsPct: number | null;
  /** Share of landed shots (0..1), or null without a tally / with no shots fired. */
  readonly accuracy: number | null;
  /** First-kill minus first-death count. */
  readonly fkDiff: number;
  /** Clutch win rate over attempts (0..1), or null with no attempts. */
  readonly clutchRate: number | null;
  /** Damage per 1000 credits spent, or null without a tally / with no spend (economy efficiency). */
  readonly damagePerCredit: number | null;
  /**
   * Approximate combat score per round (an ADR-anchored stand-in for VLR's ACS, NOT Riot's formula —
   * ADR + 25 per multikill-round credit + a first-kill nudge; null without a tally). Documented as
   * an approximation in docs/handoff/stats.md, never presented as the real ACS.
   */
  readonly acsApprox: number | null;
}

function emptyStats(p: RoundPlayer): PlayerMatchStats {
  return {
    playerId: p.playerId, teamId: p.teamId, teamSlot: p.teamSlot, agentId: p.agentId,
    roundsPlayed: 0, kills: 0, deaths: 0, assists: 0, firstKills: 0, firstDeaths: 0,
    tradeKills: 0, tradedDeaths: 0, multiKills: { k2: 0, k3: 0, k4: 0, k5: 0 }, kastRounds: 0,
    clutch: { attempts: 0, wins: 0, byX: {} }, creditsSpent: 0,
    hasCombat: false, damageDealt: 0, headshotHits: 0, bodyHits: 0, legHits: 0, shotsHit: 0, shotsFired: 0,
  };
}

/** A single kill event, narrowed and time-sorted for the round passes below. */
interface Kill {
  readonly actor: string | null;
  readonly target: string;
  readonly timeMs: number;
}

/** One round folded into the running per-player accumulators. */
function foldRound(acc: Map<string, PlayerMatchStats>, round: RoundInput): void {
  const bySim = new Map(round.players.map((p) => [p.simId, p]));
  const sideOf = (id: string | null | undefined): Side | null => (id ? bySim.get(id)?.side ?? null : null);
  const stat = (simId: string): PlayerMatchStats | null => {
    const p = bySim.get(simId);
    if (!p) return null;
    let s = acc.get(p.playerId);
    if (!s) acc.set(p.playerId, (s = emptyStats(p)));
    return s;
  };

  // Every player in the round played it.
  for (const p of round.players) {
    const s = stat(p.simId);
    if (s) { s.roundsPlayed += 1; s.creditsSpent += p.creditsSpent ?? 0; }
  }

  const kills: Kill[] = round.events
    .filter((e): e is SimEvent & { target: string } => e.kind === "kill" && typeof e.target === "string")
    .map((e) => ({ actor: (e.actor as string | undefined) ?? null, target: e.target, timeMs: e.elapsedMs }))
    .sort((a, b) => a.timeMs - b.timeMs);

  // --- Kills, deaths, first kill / first death ---
  const killCountBySim = new Map<string, number>();
  for (const k of kills) {
    if (k.actor) {
      const s = stat(k.actor);
      if (s) s.kills += 1;
      killCountBySim.set(k.actor, (killCountBySim.get(k.actor) ?? 0) + 1);
    }
    const d = stat(k.target);
    if (d) d.deaths += 1;
  }
  if (kills.length > 0) {
    const firstDeath = stat(kills[0]!.target);
    if (firstDeath) firstDeath.firstDeaths += 1;
    const firstWithActor = kills.find((k) => k.actor);
    if (firstWithActor?.actor) {
      const fk = stat(firstWithActor.actor);
      if (fk) fk.firstKills += 1;
    }
  }

  // --- Multikills (rounds with >= n of the player's own kills) ---
  for (const [simId, n] of killCountBySim) {
    const s = stat(simId);
    if (!s) continue;
    if (n >= 2) s.multiKills.k2 += 1;
    if (n >= 3) s.multiKills.k3 += 1;
    if (n >= 4) s.multiKills.k4 += 1;
    if (n >= 5) s.multiKills.k5 += 1;
  }

  // --- Trades: a kill avenges a teammate the victim killed within the window ---
  const tradedThisRound = new Set<string>(); // sim ids whose death was traded
  for (let i = 0; i < kills.length; i++) {
    const k = kills[i]!;
    if (!k.actor) continue;
    const avengerSide = sideOf(k.actor);
    // Look back for a kill where THIS kill's victim was the killer of a teammate of the avenger.
    for (let j = i - 1; j >= 0; j--) {
      const e = kills[j]!;
      if (k.timeMs - e.timeMs > TRADE_WINDOW_MS) break;
      if (e.actor === k.target && sideOf(e.target) === avengerSide) {
        const s = stat(k.actor);
        if (s) s.tradeKills += 1;
        tradedThisRound.add(e.target);
        break;
      }
    }
  }
  for (const simId of tradedThisRound) {
    const s = stat(simId);
    if (s) s.tradedDeaths += 1;
  }

  // --- Survival + KAST ---
  const died = new Set(kills.map((k) => k.target));
  for (const p of round.players) {
    const s = stat(p.simId);
    if (!s) continue;
    const gotKill = (killCountBySim.get(p.simId) ?? 0) > 0;
    const survived = !died.has(p.simId);
    const traded = tradedThisRound.has(p.simId);
    if (gotKill || survived || traded) s.kastRounds += 1;
  }

  // --- Clutch (1vX): the last player alive on a side, against X enemies ---
  foldClutch(round, kills, stat);

  // --- Gunfire tally (ADR / HS% inputs), when collected ---
  if (round.combat) {
    for (const p of round.players) {
      const t = round.combat[p.simId];
      if (!t) continue;
      const s = stat(p.simId);
      if (!s) continue;
      s.hasCombat = true;
      s.damageDealt += t.damageDealt;
      s.headshotHits += t.headshotHits;
      s.bodyHits += t.bodyHits;
      s.legHits += t.legHits;
      s.shotsHit += t.shotsHit;
      s.shotsFired += t.shotsFired;
    }
  }
}

/** Record the round's single 1vX clutch (if any) for the side that was reduced to one alive. */
function foldClutch(round: RoundInput, kills: readonly Kill[], stat: (simId: string) => PlayerMatchStats | null): void {
  const sides: Side[] = ["attack", "defense"];
  const aliveBy: Record<Side, Set<string>> = { attack: new Set(), defense: new Set() };
  for (const p of round.players) aliveBy[p.side].add(p.simId);
  const clutched = new Set<Side>();
  const sideOfSim = new Map(round.players.map((p) => [p.simId, p.side] as const));
  for (const k of kills) {
    const dSide = sideOfSim.get(k.target);
    if (!dSide) continue;
    aliveBy[dSide].delete(k.target);
    for (const side of sides) {
      const foe: Side = side === "attack" ? "defense" : "attack";
      if (clutched.has(side)) continue;
      if (aliveBy[side].size === 1 && aliveBy[foe].size >= 1) {
        clutched.add(side);
        const clutcherId = [...aliveBy[side]][0]!;
        const x = Math.min(5, Math.max(1, aliveBy[foe].size));
        const s = stat(clutcherId);
        if (s) {
          const won = round.winnerSide === side;
          s.clutch.attempts += 1;
          if (won) s.clutch.wins += 1;
          const bucket = (s.clutch.byX[x] ??= { attempts: 0, wins: 0 });
          bucket.attempts += 1;
          if (won) bucket.wins += 1;
        }
      }
    }
  }
}

/**
 * Add one player's stat line into a running accumulator (keyed by player id), for a season total or
 * a batch-wide per-player aggregate. Sums every counter; identity fields (team / agent) take the
 * latest line's value. Pure — returns nothing, mutates `into`.
 */
export function mergePlayerStats(into: Map<string, PlayerMatchStats>, line: PlayerMatchStats): void {
  const s = into.get(line.playerId);
  if (!s) { into.set(line.playerId, structuredCloneStats(line)); return; }
  s.teamId = line.teamId; s.teamSlot = line.teamSlot; s.agentId = line.agentId;
  s.roundsPlayed += line.roundsPlayed;
  s.kills += line.kills; s.deaths += line.deaths; s.assists += line.assists;
  s.firstKills += line.firstKills; s.firstDeaths += line.firstDeaths;
  s.tradeKills += line.tradeKills; s.tradedDeaths += line.tradedDeaths;
  s.multiKills.k2 += line.multiKills.k2; s.multiKills.k3 += line.multiKills.k3;
  s.multiKills.k4 += line.multiKills.k4; s.multiKills.k5 += line.multiKills.k5;
  s.kastRounds += line.kastRounds; s.creditsSpent += line.creditsSpent;
  s.clutch.attempts += line.clutch.attempts; s.clutch.wins += line.clutch.wins;
  for (const [x, v] of Object.entries(line.clutch.byX)) {
    const b = (s.clutch.byX[Number(x)] ??= { attempts: 0, wins: 0 });
    b.attempts += v.attempts; b.wins += v.wins;
  }
  s.hasCombat = s.hasCombat || line.hasCombat;
  s.damageDealt += line.damageDealt; s.headshotHits += line.headshotHits;
  s.bodyHits += line.bodyHits; s.legHits += line.legHits;
  s.shotsHit += line.shotsHit; s.shotsFired += line.shotsFired;
}

function structuredCloneStats(s: PlayerMatchStats): PlayerMatchStats {
  return { ...s, multiKills: { ...s.multiKills }, clutch: { attempts: s.clutch.attempts, wins: s.clutch.wins, byX: Object.fromEntries(Object.entries(s.clutch.byX).map(([x, v]) => [x, { ...v }])) } };
}

/** Compute the whole-match box score from its rounds. Pure; safe to call on any MatchResult. */
export function computeBoxScore(rounds: readonly RoundInput[]): MatchBoxScore {
  const acc = new Map<string, PlayerMatchStats>();
  for (const r of rounds) foldRound(acc, r);
  return { rounds: rounds.length, players: Object.fromEntries(acc) };
}

/** Display-ready ratios for one stat line (ADR / KAST / HS% / KD / clutch / economy efficiency). */
export function deriveRates(s: PlayerMatchStats): PlayerRates {
  const rp = Math.max(1, s.roundsPlayed);
  const landed = s.headshotHits + s.bodyHits + s.legHits;
  const multiRounds = s.multiKills.k2; // rounds with >= 2 kills
  return {
    kd: s.kills / Math.max(1, s.deaths),
    kpr: s.kills / rp,
    dpr: s.deaths / rp,
    kast: s.kastRounds / rp,
    adr: s.hasCombat ? s.damageDealt / rp : null,
    hsPct: s.hasCombat && landed > 0 ? s.headshotHits / landed : null,
    accuracy: s.hasCombat && s.shotsFired > 0 ? s.shotsHit / s.shotsFired : null,
    fkDiff: s.firstKills - s.firstDeaths,
    clutchRate: s.clutch.attempts > 0 ? s.clutch.wins / s.clutch.attempts : null,
    damagePerCredit: s.hasCombat && s.creditsSpent > 0 ? (s.damageDealt / s.creditsSpent) * 1000 : null,
    acsApprox: s.hasCombat ? s.damageDealt / rp + (25 * multiRounds) / rp + (15 * s.firstKills) / rp : null,
  };
}
