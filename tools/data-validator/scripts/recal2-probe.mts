// Recal2 probe (report-only diagnostics): plant reach, eco-defence duels and round-3 buys.
// Real rosters, Ascent, the sim-batch MatchConfig defaults.
//   npx tsx tools/data-validator/scripts/recal2-probe.mts --matches 20 [--seed-start 1] [--config JSON] [--json OUT]
import { writeFileSync } from "node:fs";
import { runMatch, simulatableTeamRefs, type MatchConfig } from "../../../packages/match-runner/src/index.ts";

const a: Record<string, string> = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i]!.startsWith("--")) a[process.argv[i]!.slice(2)] = process.argv[i + 1] && !process.argv[i + 1]!.startsWith("--") ? process.argv[++i]! : "true";
const matches = Number(a.matches ?? 20), seed0 = Number(a["seed-start"] ?? 1);
const extra = a.config ? JSON.parse(a.config) as Partial<MatchConfig> : {};
const teams = simulatableTeamRefs();

type Acc = Record<string, number>;
const acc = new Map<string, Acc>();
const add = (k: string, f: Acc) => { const g = acc.get(k) ?? {}; for (const [x, v] of Object.entries(f)) g[x] = (g[x] ?? 0) + v; acc.set(k, g); };
const out: unknown[] = [];

for (let i = 0; i < matches; i++) {
  const cfg = { teamA: teams[(2 * i) % teams.length]!, teamB: teams[(2 * i + 1) % teams.length]!, map: "Ascent", seed: seed0 + i, collectStats: true, boxScore: true, traceEngagements: true, ...extra } as MatchConfig;
  const m = runMatch(cfg);
  let prev: typeof m.rounds[number] | null = null, prev2: typeof m.rounds[number] | null = null;
  for (const r of m.rounds) {
    const atk = r.attacker, def = atk === "A" ? "B" : "A";
    const kills = r.events.filter((e) => e.kind === "kill");
    const plantAt = r.plant?.atMs ?? null;
    const pre = kills.filter((e) => plantAt === null || e.elapsedMs < plantAt);
    const atkDeadPre = pre.filter((e) => String(e.target).startsWith("atk")).length;
    const defDeadPre = pre.filter((e) => String(e.target).startsWith("def")).length;
    const tA = r.buys[atk].vctTier, tD = r.buys[def].vctTier;
    const key = r.phase === "pistol" ? "pistol" : `${tA}/${tD}`;
    const firstKill = kills[0]?.elapsedMs ?? null;
    add(`plant ${key}`, { n: 1, planted: r.planted ? 1 : 0, atkWin: r.winnerSide === "attack" ? 1 : 0, plantMs: plantAt ?? 0, atkDeadPre, defDeadPre, preKills: pre.length, elim: r.reason === "elimination" ? 1 : 0, fk: firstKill ?? 0, fkN: firstKill === null ? 0 : 1 });
    add("plant all", { n: 1, planted: r.planted ? 1 : 0, atkWin: r.winnerSide === "attack" ? 1 : 0, plantMs: plantAt ?? 0, atkDeadPre, defDeadPre, preKills: pre.length, elim: r.reason === "elimination" ? 1 : 0, fk: firstKill ?? 0, fkN: firstKill === null ? 0 : 1 });
    if (!r.planted) {
      const how = r.reason === "elimination" ? (r.winnerSide === "attack" ? "noplant atk-elim-win" : "noplant def-elim-win") : `noplant ${r.reason}`;
      add(how, { n: 1, atkDeadPre, defDeadPre, lastKill: kills.at(-1)?.elapsedMs ?? 0 });
      if (r.winnerSide === "attack") {
        // Where the defenders died, and when, in rounds the attack won without planting.
        for (const e of kills) if (String(e.target).startsWith("def")) {
          const z = String(e.zoneId ?? "?");
          const cat = z.includes("site") ? "site" : z.startsWith("mid") || z.includes("market") || z.includes("link") ? "mid" : z.includes("attacker") || z.includes("lobby") ? "atkSide" : z.includes("main") ? "main" : z.includes("defender") || z.includes("heaven") || z.includes("rafters") || z.includes("ct") ? "defSide" : `z:${z}`;
          add(`atkElimWin defDeath ${cat}`, { n: 1, t: e.elapsedMs });
        }
      }
    }
    // Execute timing: first kill of a defender on a site zone → first plantStart → plant complete.
    const siteKill = kills.find((e) => String(e.target).startsWith("def") && String(e.zoneId ?? "").includes("site"));
    const starts = r.events.filter((e) => e.kind === "plantStart");
    if (siteKill && r.phase !== "pistol") {
      const st0 = starts.find((e) => e.elapsedMs >= siteKill.elapsedMs - 4000);
      add("exec siteKill", { n: 1, startedAfter: st0 ? 1 : 0, gapMs: st0 ? st0.elapsedMs - siteKill.elapsedMs : 0, planted: r.planted ? 1 : 0, starts: starts.length, atkWin: r.winnerSide === "attack" ? 1 : 0 });
      if (st0) add("exec gap " + (st0.elapsedMs - siteKill.elapsedMs < 2000 ? "<2s" : st0.elapsedMs - siteKill.elapsedMs < 5000 ? "2-5s" : st0.elapsedMs - siteKill.elapsedMs < 10000 ? "5-10s" : "10s+"), { n: 1, planted: r.planted ? 1 : 0 });
    }
    if (r.phase !== "pistol") add("plantStarts", { n: 1, any: starts.length > 0 ? 1 : 0, starts: starts.length, planted: r.planted ? 1 : 0, interrupted: starts.length > 0 && !r.planted ? 1 : 0, multi: starts.length > 1 ? 1 : 0 });
    const dw = (r as any).drawnWeapon;
    if (dw) add("drawn tally", { n: 1, caughtAttack: dw.caughtAttack, caughtDefense: dw.caughtDefense, caughtKnifeOut: dw.caughtKnifeOut, debtMs: dw.debtMs, draws: dw.draws });
    // Pre-plant duel details by side-economy.
    for (const e of (r.engagements ?? []) as any[]) {
      if (e.spikePhase === "planted" || e.spikePhase === "defusing") continue;
      const dk = r.phase === "pistol" ? "pistol" : `${tA}/${tD}`;
      const aW = r.buys[atk].players[Number(String(e.attackerId).slice(3)) - 1]?.weapon ?? "?";
      const dW = r.buys[def].players[Number(String(e.defenderId).slice(3)) - 1]?.weapon ?? "?";
      const dist = e.distanceMeters < 8 ? "<8" : e.distanceMeters < 15 ? "8-15" : e.distanceMeters < 25 ? "15-25" : "25+";
      const win = e.winnerSide === "attack" ? 1 : 0, dec = e.winnerSide === null ? 0 : 1;
      const mv = `${e.attackerMoving ? "Amove" : "Ahold"}/${e.defenderMoving ? "Dmove" : "Dhold"}`;
      const tb = e.elapsedMs < 20000 ? "t<20" : e.elapsedMs < 40000 ? "t20-40" : e.elapsedMs < 60000 ? "t40-60" : "t60+";
      add(`mv ${mv}`, { n: 1, dec, atk: win });
      add(`tb ${tb}`, { n: 1, dec, atk: win });
      add(`duel ${dk} all`,{ n: 1, dec, atk: win, dist: e.distanceMeters, defPre: e.defenderPreAim ? 1 : 0, defMov: e.defenderMoving ? 1 : 0, atkMov: e.attackerMoving ? 1 : 0, defFirst: e.firstSight === "defender" ? 1 : 0, xA: e.crossfire?.attacker ? 1 : 0, xD: e.crossfire?.defender ? 1 : 0 });
      if (tD === "eco" && r.phase !== "pistol") {
        add(`ecoD ${dk} dist ${dist}`, { n: 1, dec, atk: win });
        add(`ecoD ${dk} dW ${dW}`, { n: 1, dec, atk: win, dist: e.distanceMeters });
        add(`ecoD ${dk} aW ${aW}`, { n: 1, dec, atk: win, dist: e.distanceMeters });
        add(`ecoD ${dk} first=${e.firstSight} dmov=${e.defenderMoving ? 1 : 0}`, { n: 1, dec, atk: win });
      }
    }
    // Round 3 (and 15) of a team that lost rounds 1 and 2 (13 and 14).
    if ((r.roundNumber === 3 || r.roundNumber === 15) && prev && prev2) {
      for (const t of ["A", "B"] as const) {
        if (prev.winner !== t && prev2.winner !== t) {
          const b = r.buys[t];
          const tier = b.vctTier;
          const side = r.attacker === t ? "atk" : "def";
          const row = { n: 1, eco: tier === "eco" ? 1 : 0, semi: tier === "semi" ? 1 : 0, full: tier === "full" ? 1 : 0, value: b.loadoutValue, bank: b.players.reduce((s, p) => s + p.creditsAfter, 0), win: r.winner === t ? 1 : 0, before: b.players.reduce((s, p) => s + p.creditsBefore, 0), r2bank: prev.buys[t].players.reduce((s, p) => s + p.creditsAfter, 0), r2value: prev.buys[t].loadoutValue };
          add(`r3 loser`, row);
          add(`r3 loser ${side}`, row);
          // tier win-rate by side: eco/semi/full × atk/def
          add(`r3 ${side} ${tier}`, { n: 1, win: r.winner === t ? 1 : 0, value: b.loadoutValue });
          add(`r3 loser plan ${b.plan} ${tier}`, { n: 1, value: b.loadoutValue, before: b.players.reduce((s, p) => s + p.creditsBefore, 0) });
          out.push({ seed: cfg.seed, round: r.roundNumber, team: t, plan: b.plan, tier, value: b.loadoutValue, players: b.players.map((p) => [p.creditsBefore, p.weapon, p.armor, p.utility, p.creditsAfter]), r2: prev.buys[t].players.map((p) => [p.creditsBefore, p.weapon, p.creditsAfter]), eval: b.evaluation });
        }
      }
    }
    // Round 2 / 14: the pistol loser's eco.
    if ((r.roundNumber === 2 || r.roundNumber === 14) && prev) {
      const loser = prev.winner === "A" ? "B" : "A";
      const side = r.attacker === loser ? "atk" : "def";
      out.push({ r2: true, seed: cfg.seed, round: r.roundNumber, side, plan: r.buys[loser].plan, credits: r.buys[loser].players.map((p) => p.creditsBefore), opp: r.buys[prev.winner].players.map((p) => [p.creditsBefore, p.weapon, p.armor]), oppValue: r.buys[prev.winner].loadoutValue, eval: r.buys[loser].evaluation });
      add(`r2 loser ${side} ${r.buys[loser].vctTier}`,{ n: 1, win: r.winner === loser ? 1 : 0, value: r.buys[loser].loadoutValue, bank: r.buys[loser].players.reduce((s, p) => s + p.creditsAfter, 0), oppValue: r.buys[prev.winner].loadoutValue, planted: r.planted ? 1 : 0 });
    }
    prev2 = prev; prev = r;
  }
}
const rows = [...acc.entries()].sort(([x], [y]) => (x < y ? -1 : 1));
for (const [k, g] of rows) {
  const n = g.n ?? 1;
  const cells = Object.entries(g).filter(([x]) => x !== "n").map(([x, v]) => {
    if (x === "plantMs") return `plantMs=${g.planted ? (v / g.planted).toFixed(0) : "-"}`;
    if (x === "fk") return `fk=${g.fkN ? (v / g.fkN).toFixed(0) : "-"}`;
    if (x === "atk") return `atkWin=${g.dec ? (v / g.dec).toFixed(3) : "-"}`;
    return `${x}=${(v / n).toFixed(3)}`;
  });
  console.log(`${k.padEnd(40)} n=${String(n).padStart(5)} ${cells.join(" ")}`);
}
if (a.json) writeFileSync(a.json, JSON.stringify(out));
