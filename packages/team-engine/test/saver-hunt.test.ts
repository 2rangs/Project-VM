/**
 * Saver hunt (docs/handoff/maps-own-geometry.md, HANDOFF §5 P0-4). Counterfactual tests: the same
 * post-plant state, one condition changed, must change whether the attack leaves the spike to dig
 * out a hidden saver. Reads observation + belief only (DECISION-004); deterministic (no RNG).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { TeamDecisionPolicy, viewFromTeamContext, type TeamPolicyOptions } from "@pv/team-engine";
import { loadDecisionContext } from "@pv/world-state";
import { SeededRng } from "@pv/simulation-core";
import { asZoneId, type PolicyView, type Vector3 } from "@pv/shared-types";
import { GraphStub, type GraphZone } from "./fixtures/graph-stub.js";

const here = dirname(fileURLToPath(import.meta.url));
const rng = (seed: number | string) => new SeededRng(seed).stream("policy");
const loadView = (s: string): PolicyView =>
  viewFromTeamContext(loadDecisionContext(JSON.parse(readFileSync(join(here, "fixtures", "scenarios", `scenario_${s}.json`), "utf8"))));
const z = asZoneId;

// A tiny B-site map: the plant sits on b-site; ct lies between the site and the defender spawn,
// out of the spike's sight (a natural saver hide — a saving defender breaks LOS with the spike,
// so a hide is a blind corner, not an overlook); mid is the attack's own ground.
const zones: GraphZone[] = [
  { id: "b-site", zoneType: "site", site: "B", at: { x: 0, y: 0 } },
  { id: "ct", zoneType: "connector", at: { x: 0, y: 10 } },
  { id: "defender-spawn", zoneType: "spawn", at: { x: 0, y: 20 } },
  { id: "mid", zoneType: "mid", at: { x: 20, y: 0 } },
];
const edges = [["b-site", "ct", 4000], ["ct", "defender-spawn", 3000], ["b-site", "mid", 3000]] as const;
// No LOS pair: ct does not see the spike (it is a blind hide), mirroring where saveZone sends savers.
const map = () => new GraphStub(zones, edges, []);

const SPIKE: Vector3 = { x: 0, y: 0, z: 0 };
const CT: Vector3 = { x: 0, y: 10, z: 0 };

/** Attack post-plant view: `alive` attackers standing on the spike, `enemies` believed alive. */
function postPlantView(alive: number, enemies: number, over: Partial<PolicyView["observation"]> = {}): PolicyView {
  const base = loadView("01");
  return {
    ...base,
    roundNumber: 5,
    timeRemainingMs: 30_000,
    knownEnemyAliveCount: enemies,
    teammates: base.teammates.map((p, i) => ({ ...p, alive: i < alive, position: SPIKE })),
    spike: { phase: "planted", position: SPIKE, holderId: null, detonationInMs: 30_000 },
    observation: { ...base.observation, visibleEnemies: [], audibleEvents: [], ...over },
  };
}

const lastSeenAt = (pos: Vector3) => ({
  playerId: "def1" as never, agentId: null, lastSeenPosition: pos, lastSeenAtMs: 20_000,
  healthBand: "unknown" as const, observedWeaponId: null, currentlyVisible: false,
});

const huntMoves = (view: PolicyView, options: TeamPolicyOptions, seed = 1) =>
  new TeamDecisionPolicy(map(), options).decide(view, rng(seed)).commands
    .filter((c) => c.sourceActionId?.startsWith("attack-postplant-hunt"));

describe("saver hunt: man-up + no retake → dig the saver out", () => {
  it("4v1, saver last seen toward ct: a gun leaves the spike to hunt (belief-driven target)", () => {
    const view = postPlantView(4, 1, { visibleEnemies: [lastSeenAt(CT)] });
    const moves = huntMoves(view, { saverHunt: true });
    expect(moves.length).toBeGreaterThanOrEqual(1);
    expect(moves.length).toBeLessThanOrEqual(2); // 1–2 hunters, never the whole site
    expect(moves.every((c) => c.targetZone === "ct" || c.aimZone === "ct")).toBe(true);
  });

  it("counterfactual — flag off: the same state books the detonation, nobody leaves the spike", () => {
    const view = postPlantView(4, 1, { visibleEnemies: [lastSeenAt(CT)] });
    expect(huntMoves(view, {})).toHaveLength(0);
  });

  it("counterfactual — not man-up (4v4): a retake is live, the attack holds the spike", () => {
    const view = postPlantView(4, 4, { visibleEnemies: [lastSeenAt(CT)] });
    expect(huntMoves(view, { saverHunt: true })).toHaveLength(0);
  });

  it("counterfactual — a defender in sight (contact): a retake is happening, hold — do not wander", () => {
    const seen = { ...lastSeenAt(CT), currentlyVisible: true };
    const view = postPlantView(4, 1, { visibleEnemies: [seen] });
    expect(huntMoves(view, { saverHunt: true })).toHaveLength(0);
  });

  it("no sighting at all: the map's cached saver hide (a zone that watches the spike) is hunted", () => {
    const view = postPlantView(4, 1); // nothing observed → fall back to the cached saver zones
    const moves = huntMoves(view, { saverHunt: true });
    expect(moves.length).toBeGreaterThanOrEqual(1);
    expect(moves.every((c) => c.targetZone === "ct" || c.aimZone === "ct")).toBe(true);
  });

  it("deterministic: the same seed picks the same hunter", () => {
    const view = postPlantView(4, 1, { visibleEnemies: [lastSeenAt(CT)] });
    const a = huntMoves(view, { saverHunt: true }, 7).map((c) => c.playerId);
    const b = huntMoves(view, { saverHunt: true }, 7).map((c) => c.playerId);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThanOrEqual(1);
  });
});
