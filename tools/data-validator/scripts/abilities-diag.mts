// Abilities diagnostic (docs/handoff/abilities2.md): what abilities do to the round, per ability and side.
//   npx tsx tools/data-validator/scripts/abilities-diag.mts --matches 20 [--seed-start 1] [--comp-select] [--no-mechanics] [--off]
// Heavy for many matches: wrap in ProjectV-assets/tools/heavy-run.sh.
//
// Prints JSON: casts per ability (by side, pre/post plant), duel win rate when a side is blinded,
// opening duel (first kill) split by utility involvement, kills by detail (molly …), and the
// per-side win rate. Report-only — never judged.
import { runMatch, simulatableTeamRefs, type MatchConfig } from "../../../packages/match-runner/src/index.ts";

const argv = process.argv.slice(2);
const arg = (k: string, d: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1]! : d; };
const matches = Number(arg("matches", "20"));
const seedStart = Number(arg("seed-start", "1"));
const off = argv.includes("--off");
const mechanics = !argv.includes("--no-mechanics");
const compSelect = argv.includes("--comp-select");
const tuning = argv.includes("--tuning") ? JSON.parse(arg("tuning", "{}")) : null;
const teams = simulatableTeamRefs();

type Side = "attack" | "defense";
const sideOf = (id: string | undefined): Side => (String(id).startsWith("atk") ? "attack" : "defense");
const casts = new Map<string, { attack: number; defense: number; post: number; firstKillAfter: number }>();
const duel = { atkBlind: { n: 0, atkWin: 0 }, defBlind: { n: 0, atkWin: 0 }, none: { n: 0, atkWin: 0 } };
const ecoRounds = new Map<string, { n: number; ecoWin: number; reasons: Record<string, number>; ecoCasts: Record<string, number> }>();
const openTags = new Map<string, { n: number; atkWin: number }>();
const prePost = { pre: { n: 0, atkWin: 0 }, post: { n: 0, atkWin: 0 } };
const opening = { n: 0, atkWin: 0, defBlinded: { n: 0, atkWin: 0 }, atkBlinded: { n: 0, atkWin: 0 } };
const killDetail = new Map<string, number>();
const tot = { rounds: 0, attackWins: 0, planted: 0, reasons: new Map<string, number>() };
const comps = new Map<string, number>();
const util = new Map<string, number>(); // sourceActionId-free: humanity/ability event details
for (let i = 0; i < matches; i++) {
  const a = teams[(2 * i) % teams.length]!, b = teams[(2 * i + 1) % teams.length]!;
  const cfg: MatchConfig = {
    teamA: a, teamB: b, map: "Ascent", seed: seedStart + i, traceEngagements: true,
    ...(off ? {} : { enableAbilities: true, ...(mechanics ? { abilityMechanics: true } : {}) }),
    ...(compSelect ? { compSelection: true } : {}),
    ...(tuning ? { tuning } : {}),
  };
  const m = runMatch(cfg);
  for (const slot of ["A", "B"] as const) {
    const c = m.comps?.[slot]?.agents?.join(",");
    if (c) comps.set(c, (comps.get(c) ?? 0) + 1);
  }
  for (const r of m.rounds) {
    tot.rounds++;
    const defSlot = r.attacker === "A" ? "B" : "A";
    const ta = r.buys[r.attacker].tier, td = r.buys[defSlot].tier;
    const ecoSide = ta === "eco" && td === "full" ? "attack" : td === "eco" && ta === "full" ? "defense" : null;
    if (ecoSide && r.phase !== "pistol") {
      const k = `ecoVsFull:${ecoSide}`;
      const o = ecoRounds.get(k) ?? { n: 0, ecoWin: 0, reasons: {} as Record<string, number>, ecoCasts: {} as Record<string, number> };
      o.n++;
      if (r.winnerSide === ecoSide) { o.ecoWin++; o.reasons[r.reason] = (o.reasons[r.reason] ?? 0) + 1; }
      for (const e of r.events) if (e.kind === "abilityUsed" && sideOf(e.actor) === ecoSide) o.ecoCasts[String(e.detail)] = (o.ecoCasts[String(e.detail)] ?? 0) + 1;
      ecoRounds.set(k, o);
    }
    if (r.winnerSide === "attack") tot.attackWins++;
    if (r.planted) tot.planted++;
    tot.reasons.set(r.reason, (tot.reasons.get(r.reason) ?? 0) + 1);
    const plantAt = r.events.find((e) => e.kind === "planted")?.elapsedMs ?? Infinity;
    const firstKill = r.events.find((e) => e.kind === "kill");
    for (const e of r.events) {
      if (e.kind === "abilityUsed") {
        const id = String(e.detail);
        const c = casts.get(id) ?? { attack: 0, defense: 0, post: 0, firstKillAfter: 0 };
        c[sideOf(e.actor)]++;
        if (e.elapsedMs >= plantAt) c.post++;
        if (firstKill && e.elapsedMs <= firstKill.elapsedMs && firstKill.elapsedMs - e.elapsedMs < 3000 && sideOf(firstKill.actor) === sideOf(e.actor)) c.firstKillAfter++;
        casts.set(id, c);
      } else if (e.kind === "kill" && e.detail) {
        killDetail.set(String(e.detail), (killDetail.get(String(e.detail)) ?? 0) + 1);
      } else if (e.kind === "humanity" && e.detail) {
        const k = String(e.detail).split(":")[0]!;
        util.set(k, (util.get(k) ?? 0) + 1);
      }
    }
    let first = true;
    for (const g of r.engagements ?? []) {
      if (!g.winnerSide) continue;
      const aw = g.winnerSide === "attack" ? 1 : 0;
      const bucket = g.attackerFlashedMs > 0 ? duel.atkBlind : g.defenderFlashedMs > 0 ? duel.defBlind : duel.none;
      bucket.n++; bucket.atkWin += aw;
      const pp = g.spikePhase === "planted" || g.spikePhase === "defusing" ? prePost.post : prePost.pre;
      pp.n++; pp.atkWin += aw;
      if (first) {
        first = false;
        opening.n++; opening.atkWin += aw;
        if (g.defenderFlashedMs > 0) { opening.defBlinded.n++; opening.defBlinded.atkWin += aw; }
        if (g.attackerFlashedMs > 0) { opening.atkBlinded.n++; opening.atkBlinded.atkWin += aw; }
        const tag = (k: string) => { const o = openTags.get(k) ?? { n: 0, atkWin: 0 }; o.n++; o.atkWin += aw; openTags.set(k, o); };
        tag("first:" + g.firstSight);
        if (g.smokeExit?.attacker) tag("smokeExit:atk:" + (g.smokeExit.watched ? "watched" : "open")); if (g.smokeExit?.defender) tag("smokeExit:def");
        if (g.info?.defender) tag("info:def"); if (g.info?.attacker) tag("info:atk");
        if (g.defenderPreAim) tag("preAim:def"); if (g.attackerPreAim) tag("preAim:atk");
        if (g.attackerMoving) tag("moving:atk"); if (g.defenderMoving) tag("moving:def");
        if (g.crossfire?.defender) tag("xfire:def"); if (g.crossfire?.attacker) tag("xfire:atk");
        tag("dist:" + (g.distanceMeters < 10 ? "<10" : g.distanceMeters < 20 ? "<20" : "20+"));
        tag("t:" + (g.elapsedMs < 20000 ? "<20s" : g.elapsedMs < 40000 ? "<40s" : "40s+"));
      }
    }
  }
}
const per = (x: number) => +(x / Math.max(1, tot.rounds)).toFixed(3);
const rate = (o: { n: number; atkWin: number }) => ({ n: o.n, atkWin: +(o.atkWin / Math.max(1, o.n)).toFixed(3) });
console.log(JSON.stringify({
  matches, seedStart, off, mechanics, compSelect, rounds: tot.rounds, attackWinRate: per(tot.attackWins), plantRate: per(tot.planted),
  reasons: Object.fromEntries([...tot.reasons].map(([k, v]) => [k, per(v)])),
  opening: { ...rate(opening), defBlinded: rate(opening.defBlinded), atkBlinded: rate(opening.atkBlinded), tags: Object.fromEntries([...openTags].sort().map(([k, v]) => [k, rate(v)])) },
  duels: { atkBlind: rate(duel.atkBlind), defBlind: rate(duel.defBlind), none: rate(duel.none), prePlant: rate(prePost.pre), postPlant: rate(prePost.post) },
  killDetail: Object.fromEntries(killDetail), humanity: Object.fromEntries(util),
  castsPerRound: Object.fromEntries([...casts].sort((x, y) => (y[1].attack + y[1].defense) - (x[1].attack + x[1].defense)).map(([k, v]) => [k, { atk: per(v.attack), def: per(v.defense), post: per(v.post), fk3s: v.firstKillAfter }])),
  ecoVsFull: Object.fromEntries(ecoRounds),
  comps: Object.fromEntries([...comps].sort((x, y) => y[1] - x[1]).slice(0, 12)),
}, null, 1));
