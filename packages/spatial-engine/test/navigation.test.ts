// Geometric navigation on the map roadmap (Phase 6 tests A–F, G/H, J, M, N at the navigation
// layer; the simulator-level ones live in packages/round-simulator/test).
//
// "Local geometry only" checks need the walk grid, which is never committed:
//   PV_MAPS_DERIVED=<dir with <map>/walkable.json> npx vitest run
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MAP_IDS, NavBlockers, loadMap, loadMapData, type MapId, type NavigationRequest, type NavigationResult, type Vec3 } from "../src/index.js";
import { createEngine } from "../src/loader.js";

const ascent = loadMap("ascent");
const nav = ascent.nav!;
const at = (zone: string): Vec3 => ascent.standPosition(zone);
const req = (from: Vec3, to: Vec3, extra: Partial<NavigationRequest> = {}): NavigationRequest =>
  ({ actorId: "t", start: from, destination: to, movementMode: "run", routePreference: "FASTEST", ...extra });
const ok = (r: NavigationResult) => {
  if (r.status !== "SUCCESS") throw new Error(`expected SUCCESS, got ${r.status}: ${r.reason}`);
  return r;
};
const straight = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** Every hop of a path is a real roadmap arc (walk / drop / link) — never an invented segment. */
function onlyRoadmapArcs(engine: ReturnType<typeof loadMap>, r: Extract<NavigationResult, { status: "SUCCESS" }>): boolean {
  const n = engine.nav!;
  const nodes = r.waypoints.filter((w) => w.node >= 0);
  for (let i = 1; i < nodes.length; i++) {
    const a = nodes[i - 1]!.node, b = nodes[i]!.node;
    if (a === b) continue;
    if (!n.arcsFrom(a).some((arc) => arc.to === b && arc.kind === nodes[i]!.via)) return false;
  }
  return true;
}

/** A map loaded with its roadmap but without its sight table (as a map that has none yet). */
function withoutSight(id: MapId): ReturnType<typeof loadMap> {
  const { data, transform, nav: road } = loadMapData(id);
  return createEngine(data, transform, road);
}

describe("navigation: Ascent", () => {
  it("A — simple move between neighbouring areas succeeds with a real path", () => {
    const r = ok(nav.findPath(req(at("a-main"), at("a-site"))));
    expect(r.waypoints[0]!.position).toEqual(at("a-main"));
    expect(straight(r.waypoints[r.waypoints.length - 1]!.position, at("a-site"))).toBeLessThan(1);
    expect(r.pathLength).toBeGreaterThanOrEqual(straight(at("a-main"), at("a-site")) - 1);
    expect(r.estimatedTravelMs).toBeCloseTo(r.pathLength / 0.675, -1);
    expect(onlyRoadmapArcs(ascent, r)).toBe(true);
  });

  it("B / F — a goal just behind a wall is reached the long way round, with the longer length and time", () => {
    // A Site -> A Rafters: 16 m apart, but there is no way up from the site
    const d = straight(at("a-site"), at("a-rafters"));
    const r = ok(nav.findPath(req(at("a-site"), at("a-rafters"))));
    expect(d).toBeLessThan(2000);
    expect(r.pathLength).toBeGreaterThan(4 * d);
    expect(r.estimatedTravelMs).toBeGreaterThan(4 * (d / 0.675));
    expect(r.waypoints.length).toBeGreaterThan(8);
    expect(onlyRoadmapArcs(ascent, r)).toBe(true);
  });

  it("C — a route through several corners turns with the corridors", () => {
    const r = ok(nav.findPath(req(at("attacker-spawn"), at("a-site"))));
    let turned = 0;
    for (let i = 2; i < r.waypoints.length; i++) {
      const a = r.waypoints[i - 2]!.position, b = r.waypoints[i - 1]!.position, c = r.waypoints[i]!.position;
      const h1 = Math.atan2(b.y - a.y, b.x - a.x), h2 = Math.atan2(c.y - b.y, c.x - b.x);
      let dh = Math.abs(h2 - h1);
      if (dh > Math.PI) dh = 2 * Math.PI - dh;
      if (Math.hypot(b.x - a.x, b.y - a.y) > 1 && Math.hypot(c.x - b.x, c.y - b.y) > 1) turned += dh;
    }
    expect(turned).toBeGreaterThan(Math.PI); // more than a half-turn in total
    expect(r.zones[0]).toBe("attacker-spawn");
    expect(r.zones[r.zones.length - 1]).toBe("a-site");
    expect(r.zones).toContain("a-main");
  });

  it("E — height changes go up real slopes and come down real drops", () => {
    const up = ok(nav.findPath(req(at("a-site"), at("a-rafters"))));
    expect(at("a-rafters").z - at("a-site").z).toBeGreaterThan(200);
    for (let i = 1; i < up.waypoints.length; i++) {
      const a = up.waypoints[i - 1]!.position, b = up.waypoints[i]!.position;
      // going UP is only ever a walkable slope (the grid links cells at <= ~50 degrees)
      if (b.z > a.z) expect(b.z - a.z, `step ${i}`).toBeLessThanOrEqual(1.3 * Math.hypot(b.x - a.x, b.y - a.y) + 35);
    }
    // any drop on the way only ever goes down
    for (let i = 1; i < up.waypoints.length; i++) {
      if (up.waypoints[i]!.via === "drop") expect(up.waypoints[i]!.position.z).toBeLessThan(up.waypoints[i - 1]!.position.z);
    }
    const down = ok(nav.findPath(req(at("a-rafters"), at("a-site"))));
    expect(down.waypoints.some((w) => w.via === "drop")).toBe(true);
    expect(down.pathLength).toBeLessThan(up.pathLength / 3);
  });

  it("G / H — a movement blocker forces a detour or blocks; removing it restores the route", () => {
    const from = at("mid-courtyard"), to = at("mid-bottom");
    const free = ok(nav.findPath(req(from, to)));
    const mid = free.waypoints[Math.floor(free.waypoints.length / 2)]!.position;
    const blockers = new NavBlockers(nav);
    const v0 = blockers.version;
    blockers.addDisc("wall-1", mid, 350);
    expect(blockers.version).toBeGreaterThan(v0);
    const blocked = nav.findPath(req(from, to, { blockers }));
    if (blocked.status === "SUCCESS") {
      expect(blocked.pathLength).toBeGreaterThan(free.pathLength);
      for (const w of blocked.waypoints) expect(Math.hypot(w.position.x - mid.x, w.position.y - mid.y)).toBeGreaterThan(350 - 1);
    } else {
      expect(blocked.status).toBe("UNREACHABLE");
      expect(blocked.reason).toMatch(/wall-1/);
    }
    expect(blockers.remove("wall-1")).toBe(true);
    expect(nav.findPath(req(from, to, { blockers }))).toEqual(free);
  });

  it("G — a blocker that seals the only way in reports UNREACHABLE and names the blocker", () => {
    const blockers = new NavBlockers(nav);
    blockers.addZone("seal", "b-main");
    blockers.addZone("seal-2", "mid-market");
    blockers.addZone("seal-3", "mid-link");
    blockers.addZone("seal-4", "defender-spawn");
    blockers.addZone("seal-5", "b-boathouse");
    const r = nav.findPath(req(at("attacker-spawn"), at("b-site"), { blockers }));
    expect(r.status).toBe("UNREACHABLE");
    if (r.status !== "SUCCESS") expect(r.reason).toMatch(/movement blocker/);
  });

  it("J — a start or goal off the floor is refused, not bridged with a straight line", () => {
    const off = { x: 99_000, y: 99_000, z: 0 };
    expect(nav.findPath(req(off, at("a-site"))).status).toBe("INVALID_START");
    expect(nav.findPath(req(at("a-site"), off)).status).toBe("INVALID_TARGET");
  });

  it("M — the same start and goal with a different danger picture takes a different route", () => {
    const from = at("a-site"), to = at("b-site");
    const fast = ok(nav.findPath(req(from, to)));
    const midIsHot = (z: string): number => (z.startsWith("mid-") ? 4 : 0);
    const safe = ok(nav.findPath(req(from, to, { routePreference: "SAFEST", zoneCost: midIsHot })));
    expect(safe.zones).not.toEqual(fast.zones);
    expect(safe.pathLength).toBeGreaterThan(fast.pathLength);
    expect(safe.zones.filter((z) => z.startsWith("mid-")).length).toBeLessThan(fast.zones.filter((z) => z.startsWith("mid-")).length);
    // FASTEST ignores the danger picture entirely
    expect(nav.findPath(req(from, to, { zoneCost: midIsHot }))).toEqual(fast);
    // STEALTH plans at walking speed
    const stealth = ok(nav.findPath(req(from, to, { routePreference: "STEALTH" })));
    expect(stealth.estimatedTravelMs).toBeGreaterThan(fast.estimatedTravelMs * 1.8);
  });

  it("N — the same request always gives the same path", () => {
    const a = nav.findPath(req(at("attacker-spawn"), at("b-site")));
    const b = nav.findPath(req(at("attacker-spawn"), at("b-site")));
    expect(a).toEqual(b);
  });

  it("a position belongs to the zone whose floor it is on", () => {
    for (const z of ascent.zones) {
      expect(ascent.nearestZone(z.position).id, z.id).toBe(z.id);
      expect(ascent.nearestZone({ x: z.position.x, y: z.position.y }).id, `${z.id} (2D)`).toBe(z.id);
      expect(ascent.nearestZone(ascent.standPosition(z.id)).id).toBe(z.id);
    }
    // half-way down the A Main -> A Site route the player is in one of the two, not a third zone
    const r = ok(nav.findPath(req(at("a-main"), at("a-site"))));
    for (const w of r.waypoints) expect(["a-main", "a-site"]).toContain(ascent.nearestZone(w.position).id);
  });

  it("L — sight is decided by where two bodies stand, not by their zones", () => {
    expect(nav.hasVisibility).toBe(true);
    // A Main and A Site have a zone sightline, yet their two anchor points do not see each other …
    const main = at("a-main"), site = at("a-site");
    expect(ascent.hasLineOfSight("a-main", "a-site")).toBe(true);
    expect(nav.sees(main, "a-main", site, "a-site")).toBe(false);
    // … while some point of A Main does see some point of A Site, and what one sees sees it back
    let pairs = 0;
    for (const i of nav.zoneNodes("a-main")) for (const j of nav.zoneNodes("a-site")) {
      if (!nav.nodesVisible(i, j)) continue;
      pairs++;
      expect(nav.nodesVisible(j, i)).toBe(true);
      expect(nav.sees(nav.nodePosition(i), "a-main", nav.nodePosition(j), "a-site")).toBe(true);
    }
    expect(pairs).toBeGreaterThan(0);
    // two bodies on the same spot see each other; beyond the measured range nobody does
    expect(nav.sees(main, "a-main", main, "a-main")).toBe(true);
    expect(nav.sees(at("attacker-spawn"), "attacker-spawn", at("defender-spawn"), "defender-spawn")).toBe(false);
    // a wall decides it: A Site and A Rafters are 16 m apart with a zone sightline, and the site's
    // floor under the rafters cannot see up onto them from everywhere
    const seen = [...nav.zoneNodes("a-site")].filter((i) => nav.zoneNodes("a-rafters").some((j) => nav.nodesVisible(i, j))).length;
    expect(seen).toBeGreaterThan(0);
    expect(seen).toBeLessThan(nav.zoneNodes("a-site").length);
  });

  it("exposure counts the standing points of other zones that see a point; the watched zone can be left out", () => {
    const nodes = nav.zoneNodes("a-site");
    for (const n of nodes.slice(0, 12)) {
      let all = 0, intoMain = 0;
      for (let j = 0; j < nav.nodeCount; j++) {
        if (j === n || !nav.nodesVisible(n, j)) continue;
        if (nav.nodeZone(j) !== "a-site") all++;
        if (nav.nodeZone(j) === "a-main") intoMain++;
      }
      expect(nav.exposure(n)).toBe(all);
      expect(nav.sightInto(n, "a-main")).toBe(intoMain);
      expect(nav.exposure(n, "a-main")).toBe(all - intoMain);
    }
    // an open site has both covered and exposed standing points
    const e = nodes.map((n) => nav.exposure(n));
    expect(Math.max(...e)).toBeGreaterThan(2 * Math.min(...e) + 5);
    // without measured sight there is nothing to count
    const bare = withoutSight("bind").nav!;
    expect(bare.exposure(bare.zoneNodes("a-site")[0]!)).toBe(0);
    expect(bare.sightInto(bare.zoneNodes("a-site")[0]!, "a-short")).toBe(0);
  });

  it("a map without measured line of sight answers null, and the caller keeps its zone rule", () => {
    const bind = withoutSight("bind");
    expect(bind.nav!.hasVisibility).toBe(false);
    expect(bind.nav!.sees(bind.standPosition("a-site"), "a-site", bind.standPosition("a-short"), "a-short")).toBeNull();
  });

  it("a sight table made for another roadmap is refused, not misread: the map loads and falls back to zone sight", () => {
    const { data, transform, nav: road, visibility } = loadMapData("ascent");
    const wrong = { ...visibility!, nodes: visibility!.nodes + 1 };
    const engine = createEngine(data, transform, road, wrong);
    expect(engine.nav).not.toBeNull();
    expect(engine.nav!.hasVisibility).toBe(false);
    expect(engine.nav!.sees(engine.standPosition("a-site"), "a-site", engine.standPosition("a-main"), "a-main")).toBeNull();
    expect(engine.hasLineOfSight("a-site", "a-main")).toBe(true); // the zone table still answers
  });

  it("roadmap travel times agree with the measured edge routes", () => {
    for (const [a, b] of [["a-main", "a-site"], ["b-main", "b-site"], ["mid-top", "mid-courtyard"], ["attacker-spawn", "b-lobby"]] as const) {
      const edge = ascent.edgeTraversal(a, b)!.runTimeMs;
      const road = nav.zoneTravelMs(a, b)!;
      expect(road / edge, `${a}->${b}`).toBeGreaterThan(0.85);
      expect(road / edge, `${a}->${b}`).toBeLessThan(1.2);
    }
    expect(nav.zoneTravelMs("a-site", "no-such-zone")).toBeNull();
  });
});

// ---- Phase 4: the tactical layer's travel times are navigation path costs ----

/** Zones the walk grid cannot reach on each map (NAVIGATION_ENGINE.md §1) — unreachable, never bridged. */
const ROADMAP_GAPS: Partial<Record<MapId, string[]>> = {};

describe("tactical travel time = navigation path cost", () => {
  // the attackers' spawn is no way through; the defenders' spawn floor is planned with (it joins the sites on most maps)
  const spawns = new Set(ascent.zones.filter((z) => z.transit === false && z.id !== "defender-spawn").map((z) => z.id));

  it("every Ascent zone pair: the query the policies make is the roadmap path's time, not a sum of graph edges", () => {
    let worst = 0, differ = 0, pairs = 0;
    const { data, transform } = loadMapData("ascent");
    const graphOnly = createEngine(data, transform);
    for (const a of ascent.zones) for (const b of ascent.zones) {
      if (a.id === b.id) continue;
      pairs++;
      const asked = ascent.shortestTravelTimeMs(a.id, b.id)!;
      expect(asked, `${a.id}->${b.id}`).not.toBeNull();
      expect(asked).toBe(Math.round(nav.zoneTravelMs(a.id, b.id, "run", spawns)!));
      expect(ascent.findPath(a.id, b.id)!.timeMs).toBe(asked);
      expect(ascent.isReachable(a.id, b.id)).toBe(true);
      // and it is the time of the path a mover gets between the two standing points
      const r = nav.findPath({ actorId: "t", start: ascent.standPosition(a.id), destination: ascent.standPosition(b.id), movementMode: "run", routePreference: "FASTEST", noTransitZones: spawns });
      expect(r.status).toBe("SUCCESS");
      if (r.status === "SUCCESS") worst = Math.max(worst, Math.abs(r.estimatedTravelMs - asked));
      if (graphOnly.shortestTravelTimeMs(a.id, b.id) !== asked) differ++;
    }
    expect(worst).toBeLessThan(900); // the free first/last step between a callout and its roadmap node
    expect(differ / pairs).toBeGreaterThan(0.9); // it really is another number than the zone graph's
  });

  it("walking takes longer than running, by the speed ratio", () => {
    const run = ascent.shortestTravelTimeMs("attacker-spawn", "b-site", "run")!;
    const walk = ascent.shortestTravelTimeMs("attacker-spawn", "b-site", "walk")!;
    expect(walk / run).toBeGreaterThan(1.5);
    expect(walk / run).toBeLessThan(2.2);
  });

  it("spawn floor is a way through only when there is no other: A Rafters is reachable, a rotation does not cut through spawn", () => {
    // the only stairs to A Rafters lie on floor the zone partition gives to defender spawn
    expect(ascent.shortestTravelTimeMs("a-site", "a-rafters")).not.toBeNull();
    expect(ascent.isReachable("b-site", "a-rafters")).toBe(true);
    const r = nav.findPath({ actorId: "t", start: ascent.standPosition("a-main"), destination: ascent.standPosition("b-main"), movementMode: "run", routePreference: "FASTEST", noTransitZones: spawns });
    expect(r.status).toBe("SUCCESS");
    if (r.status === "SUCCESS") expect(r.zones.some((z) => spawns.has(z))).toBe(false);
  });

  it("queries that carry hazards or blocked zones are priced on the zone graph", () => {
    const plain = ascent.findPath("a-site", "b-site")!;
    const blocked = ascent.findPath("a-site", "b-site", "run", { blockedZones: plain.path.slice(1, -1) });
    if (blocked) expect(blocked.path).not.toEqual(plain.path);
    expect(ascent.shortestTravelTimeMs("a-site", "b-site", "run", { hazardCosts: new Map([[plain.path[1]!, 60_000]]) })).toBeGreaterThan(0);
  });

  it.each(MAP_IDS.map((id) => [id] as const))("%s: zones the roadmap cannot reach answer unreachable to the tactical layer too", (id: MapId) => {
    const engine = loadMap(id);
    const gaps = new Set<string>();
    for (const z of engine.zones) {
      const t = engine.shortestTravelTimeMs("attacker-spawn", z.id);
      if (z.id !== "attacker-spawn" && t === null) { gaps.add(z.id); expect(engine.isReachable("attacker-spawn", z.id)).toBe(false); }
    }
    expect([...gaps].sort()).toEqual((ROADMAP_GAPS[id] ?? []).slice().sort());
  });
});

const summary: string[] = [];
const sightSummary: string[] = [];
/** Nearby zone sightlines that the measured point-to-point table does not confirm (see the test). */
const SIGHTLINE_DISAGREEMENTS: Partial<Record<MapId, string[]>> = {
  ascent: ["a-window~a-site"],                                        // hand-authored line; no standing point of A Window sees one of A Site
};

describe.each(MAP_IDS.map((id) => [id] as const))("navigation roadmap: %s", (id: MapId) => {
  const engine = loadMap(id);
  const { data, nav: raw } = loadMapData(id);
  const n = engine.nav!;

  it("has a roadmap whose recorded checks are clean", () => {
    expect(raw).toBeDefined();
    const stats = (raw as unknown as { stats: { edgesHittingGeometry: number; roadmapDisagreesWithGrid: string[]; zonePairsReachableOnGrid: number; zonePairsTotal: number } }).stats;
    expect(stats.edgesHittingGeometry).toBe(0);
    expect(stats.roadmapDisagreesWithGrid).toEqual([]);
    expect(n.nodeCount).toBeGreaterThan(500);
    summary.push(`${id.padEnd(9)} nodes ${String(n.nodeCount).padStart(4)}  edges ${String(n.edgeCount()).padStart(5)}  drops ${String(raw!.drops.length).padStart(3)}  links ${raw!.links.length}  zone pairs reachable ${stats.zonePairsReachableOnGrid}/${stats.zonePairsTotal}`);
  });

  it("D / J — every zone pair is either a real roadmap path or UNREACHABLE, never a made-up segment", () => {
    const stats = (raw as unknown as { stats: { zonePairsReachableOnGrid: number } }).stats;
    const hasLinks = raw!.links.length > 0;
    let reachable = 0;
    for (const a of data.zones) for (const b of data.zones) {
      if (a.id === b.id || n.anchorNode(a.id) === undefined || n.anchorNode(b.id) === undefined) continue;
      const stacked = n.anchorNode(a.id) === n.anchorNode(b.id); // two callouts on one spot (Pearl club / shops)
      const r = n.findPath({ actorId: "t", start: engine.standPosition(a.id), destination: engine.standPosition(b.id), movementMode: "run", routePreference: "FASTEST" });
      if (r.status === "SUCCESS") {
        reachable++;
        expect(onlyRoadmapArcs(engine, r), `${a.id}->${b.id}`).toBe(true);
        if (!stacked) expect(r.pathLength).toBeGreaterThan(0);
        expect(n.zoneTravelMs(a.id, b.id)).not.toBeNull();
      } else {
        expect(r.status, `${a.id}->${b.id}`).toBe("UNREACHABLE");
        expect(n.zoneTravelMs(a.id, b.id)).toBeNull();
      }
    }
    // exactly what the walk grid reaches (authored links can only add to it)
    if (hasLinks) expect(reachable).toBeGreaterThanOrEqual(stats.zonePairsReachableOnGrid);
    else expect(reachable).toBe(stats.zonePairsReachableOnGrid);
  });

  it("sight table: made for this roadmap, symmetric by construction, and consistent with the floor and the zone sightlines", () => {
    const vis = loadMapData(id).visibility;
    expect(vis, `${id}.vis.json`).toBeDefined();
    const count = raw!.nodes.length;
    // made for THIS roadmap: same node count, one bit per unordered pair
    expect(vis!.nodes).toBe(count);
    expect(n.hasVisibility).toBe(true);
    const bytes = Buffer.from(vis!.bitsBase64, "base64");
    expect(bytes.length).toBe(Math.ceil((count * (count - 1)) / 2 / 8));
    let ones = 0;
    for (const b of bytes) { let v = b; while (v) { ones += v & 1; v >>= 1; } }
    const meta = vis as unknown as { pairsVisible: number; pairsTested: number; rangeUnits: number };
    expect(ones).toBe(meta.pairsVisible);
    expect(meta.pairsVisible).toBeLessThan(meta.pairsTested); // walls exist
    expect(meta.pairsVisible / meta.pairsTested).toBeGreaterThan(0.05);
    expect(meta.pairsVisible / meta.pairsTested).toBeLessThan(0.6);
    // nothing is "visible" beyond the measured range, and the answer does not depend on the order asked
    const pos = raw!.nodes;
    const d = (i: number, j: number): number => Math.hypot(pos[i]![0]! - pos[j]![0]!, pos[i]![1]! - pos[j]![1]!, pos[i]![2]! - pos[j]![2]!);
    let beyond = 0;
    for (let i = 0; i < count; i += 7) for (let j = i + 1; j < count; j += 5) {
      expect(n.nodesVisible(i, j)).toBe(n.nodesVisible(j, i));
      if (d(i, j) > meta.rangeUnits + 1 && n.nodesVisible(i, j)) beyond++;
    }
    expect(beyond).toBe(0);
    // two points joined by a walkable segment see each other (the segment itself was ray-checked)
    let joined = 0, seen = 0;
    for (const e of raw!.edges) { joined++; if (n.nodesVisible(e[0]!, e[1]!)) seen++; }
    expect(seen / joined, "walk edges whose two ends see each other").toBeGreaterThan(0.97);
    // the zone sightline table was measured on the same geometry: where it says two nearby zones see
    // each other, some pair of their standing points does
    const anchor = (z: string): number | undefined => n.anchorNode(z);
    let lines = 0, confirmed = 0;
    const unconfirmed: string[] = [];
    for (const sl of data.sightlines) {
      const a = anchor(sl.a), b = anchor(sl.b);
      if (a === undefined || b === undefined || d(a, b) > 3000) continue;
      lines++;
      if (n.zoneNodes(sl.a).some((i) => n.zoneNodes(sl.b).some((j) => n.nodesVisible(i, j)))) confirmed++;
      else unconfirmed.push(`${sl.a}~${sl.b}`);
    }
    // Every map but two agrees completely. Ascent's zone table is hand-authored, not measured, and
    // Pearl's callout heights put several zones on the wrong floor (MAPS_DATA.md) — both are pinned
    // to exactly the lines they disagree on, so a change in either table shows up here.
    expect(unconfirmed, "zone sightlines no pair of standing points confirms").toEqual(SIGHTLINE_DISAGREEMENTS[id] ?? []);
    sightSummary.push(`${id.padEnd(9)} nodes ${String(count).padStart(4)}  pairs tested ${String(meta.pairsTested).padStart(7)}  visible ${(100 * meta.pairsVisible / meta.pairsTested).toFixed(1).padStart(4)} %  walk edges seen ${(100 * seen / joined).toFixed(1)} %  zone sightlines confirmed ${confirmed}/${lines}  ${(bytes.length / 1024).toFixed(0)} KB`);
  });

  const derived = process.env.PV_MAPS_DERIVED;
  const gridPath = derived ? resolve(derived, id, "walkable.json") : "";
  it.skipIf(!gridPath || !existsSync(gridPath))("every node and every walk edge lies on walkable grid cells (local geometry only)", () => {
    const g = JSON.parse(readFileSync(gridPath, "utf8")) as { originGameMeters: [number, number]; cellMeters: number; nx: number; ny: number; bitsBase64: string };
    const bits = Buffer.from(g.bitsBase64, "base64");
    const walkable = (x: number, y: number): boolean => {
      const ix = Math.floor((x / 100 - g.originGameMeters[0]) / g.cellMeters);
      const iy = Math.floor((y / 100 - g.originGameMeters[1]) / g.cellMeters);
      if (ix < 0 || iy < 0 || ix >= g.nx || iy >= g.ny) return false;
      const k = ix * g.ny + iy;
      return ((bits[k >> 3]! >> (7 - (k & 7))) & 1) === 1;
    };
    let samples = 0;
    for (let i = 0; i < n.edgeCount(); i++) {
      const [a, b] = n.walkEdge(i);
      const p = n.nodePosition(a), q = n.nodePosition(b);
      const steps = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 20));
      for (let k = 0; k <= steps; k++) {
        expect(walkable(p.x + ((q.x - p.x) * k) / steps, p.y + ((q.y - p.y) * k) / steps), `edge ${a}-${b}`).toBe(true);
        samples++;
      }
    }
    expect(samples).toBeGreaterThan(10_000);
  });
});

describe("roadmap summary", () => {
  it("prints nodes / edges / reachability per map", () => {
    // eslint-disable-next-line no-console
    console.log("\n" + summary.join("\n"));
    expect(summary).toHaveLength(MAP_IDS.length);
  });

  it("prints the sight tables", () => {
    // eslint-disable-next-line no-console
    console.log("\nline of sight between roadmap points\n" + sightSummary.join("\n"));
    expect(sightSummary).toHaveLength(MAP_IDS.length);
  });
});

// The wall-aware segment check (perception-engine wallSight): a positive sight is verified along the
// real eye-line instead of trusting the single node each body snaps to. These guard that it stays
// faithful to the committed node-to-node matrix — it must never report a measured-blocked pair as
// clear (the "sees through a wall" failure), and must keep the measured-clear pairs clear.
describe("Navigator.segmentClear — real-segment wall check vs the measured matrix", () => {
  function mulberry32(seed: number) {
    let a = seed >>> 0;
    return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  for (const mapId of ["ascent", "bind", "haven"] as const) {
    it(`${mapId}: never calls a measured-blocked node pair clear; keeps measured-clear pairs clear`, () => {
      const nv = loadMap(mapId).nav!;
      expect(nv.hasVisibility).toBe(true);
      const n = nv.nodeCount;
      const rng = mulberry32(99);
      let clearAgree = 0, clearTotal = 0, blockedSeenThrough = 0, blockedTotal = 0;
      for (let s = 0; s < 12000; s++) {
        const i = Math.floor(rng() * n), j = Math.floor(rng() * n);
        if (i === j) continue;
        const pi = nv.nodePosition(i), pj = nv.nodePosition(j);
        const d = Math.hypot(pi.x - pj.x, pi.y - pj.y, pi.z - pj.z);
        if (d > 4000) continue; // comfortably within the measured range (4600) so the bit is meaningful
        const truth = nv.nodesVisible(i, j);
        const pred = nv.segmentClear(i, j, pi, pj);
        if (truth) { clearTotal++; if (pred) clearAgree++; }
        else { blockedTotal++; if (pred) blockedSeenThrough++; }
      }
      // Hard guarantee: a measured-blocked pair is NEVER seen through.
      expect(blockedSeenThrough).toBe(0);
      // Soft: it does not over-block the measured-clear sightlines (a little conservatism is allowed).
      expect(clearAgree / Math.max(1, clearTotal)).toBeGreaterThan(0.9);
      expect(blockedTotal).toBeGreaterThan(50);
    });
  }

  it("ascent: a wall thinner than the node grid is caught between two offset samples", () => {
    const nv = loadMap("ascent").nav!;
    const n = nv.nodeCount;
    // Find a real node-snap false positive: two nodes the matrix sees, but moving one body ~150uu to
    // a neighbouring node the far one does NOT see (a body stepped behind the cover beside the node).
    let found = 0;
    for (let i = 0; i < n && found < 3; i++) {
      for (let j = i + 1; j < n; j++) {
        if (!nv.nodesVisible(i, j)) continue;
        const pi = nv.nodePosition(i), pj = nv.nodePosition(j);
        if (Math.hypot(pi.x - pj.x, pi.y - pj.y, pi.z - pj.z) > 3000) continue;
        // a neighbour of i that j cannot see
        let k = -1;
        for (let c = 0; c < n; c++) {
          if (c === i || c === j) continue;
          const pc = nv.nodePosition(c);
          if (Math.hypot(pc.x - pi.x, pc.y - pi.y) < 260 && Math.abs(pc.z - pi.z) < 120 && !nv.nodesVisible(c, j)) { k = c; break; }
        }
        if (k < 0) continue;
        const pk = nv.nodePosition(k);
        // A body standing near k (behind the cover) but whose nearest node is still i's area:
        const body = { x: (pi.x + pk.x) / 2, y: (pi.y + pk.y) / 2, z: pi.z };
        const nb = nv.locate(body);
        // node-snap (seesNodes) trusts whichever single node `body` snaps to; the segment check walks
        // the real line. Where they disagree, the segment check must side with "blocked".
        const snap = nv.seesNodes(nb, j, body, pj);
        const seg = nv.segmentClear(nb, j, body, pj);
        if (snap === true && seg === false) found++;
      }
    }
    expect(found).toBeGreaterThan(0);
  });
});

