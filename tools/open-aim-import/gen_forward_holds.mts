// PROJECT V — generate the authored `forwardHolds` override for each map's tactics.json from the
// open-aim derivation (session U, pv6-forward-holds).
//
// A forward-hold candidate for site S is an OFF-site zone real defenders held (open-aim attacker
// drills) whose DERIVED aim — the zone it is reached through from the attacker spawn — is a genuine
// way IN (not S's own plant zone, not another site, not the attacker spawn itself). Candidates are
// ordered: those that contest S's OWN way in first (aim shares S's letter, or the engine's
// approachSide maps aim to S), then by how many drills held the zone. Top 2 per site are kept.
//
// Writes `forwardHolds` into datasets/spatial/<map>/<map>.tactics.json (other keys preserved).
// Ascent + own-geometry maps with open-aim data; Breeze/Fracture have no data and are untouched.
//
// Run:  npx tsx tools/open-aim-import/gen_forward_holds.mts
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadSpatial } from "../../packages/match-runner/src/setup.ts";
import { deriveMapTactics } from "../../packages/spatial-engine/src/index.ts";

const root = resolve(import.meta.dirname, "../..");
const fh = JSON.parse(readFileSync(resolve(root, "datasets/external/open-aim/forward-holds.json"), "utf8"));
const MAPS = ["ascent", "abyss", "bind", "haven", "icebox", "lotus", "pearl", "split", "sunset"];
const KEEP_PER_SITE = 2;

for (const mid of MAPS) {
  const spatial = loadSpatial(mid);
  const t = deriveMapTactics(spatial);
  const before = (z: string): string | null => {
    const p = spatial.findPath("attacker-spawn", z)?.path;
    return p && p.length >= 2 ? p[p.length - 2]! : null;
  };
  const siteZones = new Set(t.sites.map((s) => s.zone));
  const siteOfLetter = new Map(t.sites.map((s) => [s.site, s]));
  const fm = fh.maps[mid];
  const forwardHolds: Record<string, string[]> = {};
  for (const [site, rows] of Object.entries<any>(fm.sites)) {
    const s = siteOfLetter.get(site);
    if (!s) continue;
    const cands = rows
      .filter((r: any) => r.forward && spatial.getZone(r.zone) !== undefined && r.zone !== s.zone)
      .map((r: any) => ({ zone: r.zone, drills: r.drills, aim: before(r.zone) }))
      // aim must be a genuine way IN: exists, not a site plant zone, not the attacker spawn
      .filter((r: any) => r.aim && !siteZones.has(r.aim) && r.aim !== "attacker-spawn" && r.aim !== r.zone);
    const contestsOwn = (r: any): number => {
      const m = /^([a-z])-/.exec(r.aim)?.[1]?.toUpperCase();
      if (m === site) return 2; // aim is on this site's side
      if ((t.approachSide ?? {})[r.aim] === site || (s.entries ?? []).includes(r.aim)) return 2;
      return m && siteOfLetter.has(m) ? 0 : 1; // another site's side ranks last; neutral (mid) between
    };
    const isEntry = (r: any): number => ((s.entries ?? []).includes(r.zone) ? 1 : 0);
    cands.sort((a: any, b: any) => contestsOwn(b) - contestsOwn(a) || b.drills - a.drills || isEntry(b) - isEntry(a) || (a.zone < b.zone ? -1 : 1));
    const picked = cands.slice(0, KEEP_PER_SITE).map((r: any) => r.zone);
    if (picked.length) forwardHolds[site] = picked;
  }

  const file = resolve(root, "datasets/spatial", mid, `${mid}.tactics.json`);
  const cur = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { mapId: mid, schemaVersion: "1.0.0" };
  cur.forwardHolds = forwardHolds;
  cur.forwardHoldsNote =
    "Forward defensive hold candidates per site (open-aim attacker drills), ordered best-first. " +
    "Engine derives each zone's aim (the way in it is reached through); selection in team-engine " +
    "(forwardHoldStarts) picks per round by role/economy/count/opponent. tools/open-aim-import/gen_forward_holds.mts.";
  writeFileSync(file, JSON.stringify(cur, null, 2) + "\n");
  console.log(`${mid}: ${JSON.stringify(forwardHolds)}`);
}
