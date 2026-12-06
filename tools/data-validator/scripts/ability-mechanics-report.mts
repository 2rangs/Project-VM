// Ability-mechanics usage report (docs/handoff/ability-mechanics.md): casts per round by side and
// phase, reveals per info cast, devices shot off, lineups known vs improvised, clear calls.
//   npx tsx tools/data-validator/scripts/ability-mechanics-report.mts --matches 20 [--seed-start 1] [--no-mechanics]
// Heavy for many matches: wrap in ProjectV-assets/tools/heavy-run.sh.
import { runMatch, simulatableTeamRefs, type MatchConfig } from "../../../packages/match-runner/src/index.ts";

const argv = process.argv.slice(2);
const arg = (k: string, d: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1]! : d; };
const matches = Number(arg("matches", "20"));
const seedStart = Number(arg("seed-start", "1"));
const mechanics = !argv.includes("--no-mechanics");
const teams = simulatableTeamRefs();

const tot = { rounds: 0, casts: { attack: 0, defense: 0 }, prePlant: 0, postPlant: 0, reveals: 0, outline: 0, deviceSight: 0, feedback: 0, destroyed: 0, known: 0, improvised: 0, clears: 0, attackWins: 0 };
for (let i = 0; i < matches; i++) {
  const a = teams[(2 * i) % teams.length]!, b = teams[(2 * i + 1) % teams.length]!;
  const cfg: MatchConfig = { teamA: a, teamB: b, map: "ascent", seed: seedStart + i, enableAbilities: true, ...(mechanics ? { abilityMechanics: true } : {}) };
  const m = runMatch(cfg);
  for (const r of m.rounds) {
    tot.rounds++;
    if (r.winnerSide === "attack") tot.attackWins++;
    const plantAt = r.events.find((e) => e.kind === "planted")?.elapsedMs ?? Infinity;
    for (const e of r.events) {
      if (e.kind !== "abilityUsed") continue;
      const side = String(e.actor).startsWith("atk") ? "attack" : "defense";
      tot.casts[side]++;
      if (e.elapsedMs >= plantAt) tot.postPlant++; else tot.prePlant++;
    }
    const s = r.abilityMechanics;
    if (s) {
      tot.reveals += s.reveals; tot.outline += s.outline; tot.deviceSight += s.deviceSight; tot.feedback += s.feedback;
      tot.destroyed += s.destroyed; tot.known += s.lineupsKnown; tot.improvised += s.lineupsImprovised; tot.clears += s.clears;
    }
  }
}
const per = (x: number) => +(x / Math.max(1, tot.rounds)).toFixed(3);
console.log(JSON.stringify({
  matches, seedStart, mechanics, rounds: tot.rounds, attackWinRate: per(tot.attackWins),
  castsPerRound: { attack: per(tot.casts.attack), defense: per(tot.casts.defense), prePlant: per(tot.prePlant), postPlant: per(tot.postPlant) },
  revealsPerRound: per(tot.reveals), byChannel: { outline: tot.outline, deviceSight: tot.deviceSight, feedback: tot.feedback },
  devicesShotOff: tot.destroyed, lineups: { known: tot.known, improvised: tot.improvised, knownShare: +(tot.known / Math.max(1, tot.known + tot.improvised)).toFixed(3) },
  clearCalls: tot.clears,
}, null, 1));
