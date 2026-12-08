// Recal2 trace (report-only): timeline of rounds the attack won by elimination without planting.
//   npx tsx tools/data-validator/scripts/recal2-trace.mts --matches 4 [--config JSON] [--max 12]
import { runMatch, simulatableTeamRefs, type MatchConfig } from "../../../packages/match-runner/src/index.ts";

const a: Record<string, string> = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i]!.startsWith("--")) a[process.argv[i]!.slice(2)] = process.argv[i + 1] && !process.argv[i + 1]!.startsWith("--") ? process.argv[++i]! : "true";
const matches = Number(a.matches ?? 4), seed0 = Number(a["seed-start"] ?? 1), max = Number(a.max ?? 12);
const extra = a.config ? JSON.parse(a.config) as Partial<MatchConfig> : {};
const teams = simulatableTeamRefs();
let shown = 0;
const kinds = new Set(["kill", "plantStart", "planted", "spikePickup", "engage"]);
for (let i = 0; i < matches && shown < max; i++) {
  const cfg = { teamA: teams[(2 * i) % teams.length]!, teamB: teams[(2 * i + 1) % teams.length]!, map: "Ascent", seed: seed0 + i, traceEngagements: true, ...extra } as MatchConfig;
  for (const r of runMatch(cfg).rounds) {
    const defSlot = r.attacker === "A" ? "B" : "A";
    if (a.eco) { if (r.buys[defSlot].vctTier !== "eco" || r.phase === "pistol" || shown >= max) continue; }
    else if (r.planted || r.winnerSide !== "attack" || r.reason !== "elimination" || shown >= max) continue;
    shown++;
    const atk = r.attacker;
    const plan = r.decisions.plans[atk];
    const wpn = (id: string) => { const side = id.startsWith("atk") ? r.attacker : defSlot; return r.buys[side].players[Number(id.slice(3)) - 1]?.weapon ?? "?"; };
    console.log(`\n# winner=${r.winnerSide} ${r.reason} planted=${r.planted} atk=[${[1,2,3,4,5].map((i) => wpn("atk" + i)).join(",")}] def=[${[1,2,3,4,5].map((i) => wpn("def" + i)).join(",")}]`);
    console.log(`# seed ${cfg.seed} round ${r.roundNumber} ${r.buys[atk].vctTier}/${r.buys[atk === "A" ? "B" : "A"].vctTier} opening=${plan?.opening} strategy=${plan?.strategy} objective=${plan?.objective}`);
    for (const rv of plan?.revisions ?? []) console.log(`   rev @${rv.atMs} ${rv.from} -> ${rv.to}: ${rv.reason}`);
    const eng = (r.engagements ?? []) as any[];
    for (const e of r.events) {
      if (!kinds.has(e.kind as string)) continue;
      if (e.kind === "engage") continue;
      const en = e.kind === "kill" ? eng.find((x) => x.elapsedMs === e.elapsedMs && (x.attackerId === e.target || x.defenderId === e.target)) : null;
      const extraTxt = en ? ` [atk ${en.attackerId}@${en.attackerZone}${en.attackerMoving ? " moving" : " still"} vs def ${en.defenderId}@${en.defenderZone}${en.defenderMoving ? " moving" : " still"} ${en.distanceMeters.toFixed(0)}m first=${en.firstSight}]` : "";
      console.log(`   ${String(e.elapsedMs).padStart(6)} ${e.kind} ${e.actor ?? ""} -> ${e.target ?? ""} @${e.zoneId ?? ""}${extraTxt}`);
    }
  }
}
