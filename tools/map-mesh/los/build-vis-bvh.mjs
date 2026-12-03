#!/usr/bin/env node
// PROJECT V — roadmap node-to-node line of sight measured with three-mesh-bvh (sim-perf, part B).
//
// Same table as tools/map-mesh/pipeline/vis_map.py (<map>.vis.json: one bit per unordered node pair,
// upper triangle, MSB first; pairs beyond rangeUnits are 0; a pair is visible when the eye of either
// node sees the eye or the chest of the other), but the occluder is the IN-GAME solid collision mesh
// (open-aim `<code>.collision.json`, set "pawn": the walls and floors that stop bodies and bot sight)
// instead of the art mesh, and the ray test is three-mesh-bvh's `raycastFirst` (MIT) instead of a
// hand-rolled triangle grid. docs/research/OPEN_AIM_DEEP.md §1 measured the art-mesh table against
// that mesh: lotus 51 %, icebox 37 %, bind 20 %, split 16 % of "visible" pairs actually pass a wall.
//
// The collision mesh is game-derived and is NEVER committed: its path is an argument. The output is
// one bit per node pair (no geometry), written as <map>.vis-pawn.json next to the map's other data;
// the engine reads it only when MatchConfig.sightTable === "pawn" (default: the art-mesh table).
//
//   node tools/map-mesh/los/build-vis-bvh.mjs --map lotus \
//     --collision ~/ProjectV-assets/open-aim/repo/app/site/aim-maps/jam.collision.json [--set pawn] \
//     [--three-dir <dir with node_modules/three and three-mesh-bvh>] [--out <path>] [--compare]
//
// three / three-mesh-bvh resolve from apps/desktop/node_modules by default (desktop deps, both MIT).
//
// Coordinate bridge (OPEN_AIM_ANALYSIS.md, tools/open-aim-import/collision_oracle.py): open-aim world
// metres → our uu is uu = (-Z·100, X·100, Y·100).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
/** open-aim's code names for our maps (OPEN_AIM_DEEP.md §1). */
const CODE = { ascent: "ascent", split: "bonsai", sunset: "juliett", haven: "triad", lotus: "jam", icebox: "port", bind: "duality", pearl: "pitt" }; // abyss, breeze, fracture: no collision file in open-aim

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const k = argv[i].slice(2), v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) o[k] = true; else { o[k] = v; i++; }
  }
  return o;
}
const a = args(process.argv.slice(2));
const map = String(a.map ?? "");
if (!map) { console.error("--map required"); process.exit(2); }
const collisionPath = String(a.collision ?? join(process.env.HOME ?? "", "ProjectV-assets/open-aim/repo/app/site/aim-maps", `${CODE[map] ?? map}.collision.json`));
if (!existsSync(collisionPath)) { console.error(`no collision file at ${collisionPath}`); process.exit(2); }
const setName = String(a.set ?? "pawn");
const threeDir = resolve(String(a["three-dir"] ?? join(ROOT, "apps", "desktop")));
const req = createRequire(join(threeDir, "package.json"));
const THREE = await import(req.resolve("three"));
const { MeshBVH } = await import(req.resolve("three-mesh-bvh"));

const EYE = 160, CHEST = 110;          // uu above the node's floor (vis_map.py: 1.6 m / 1.1 m)
const SKIP_END = Number(a["skip-end"] ?? 50); // ignore hits this close to either end (standing geometry; collision_oracle.py)

const dataDir = join(ROOT, "datasets", "spatial", map);
const nav = JSON.parse(readFileSync(join(dataDir, `${map}.nav.json`), "utf8"));
const artVis = JSON.parse(readFileSync(join(dataDir, `${map}.vis.json`), "utf8"));
const range = artVis.rangeUnits;
const nodes = nav.nodes; // [x, y, z, clearance, zone]
const n = nodes.length;

// --- collision triangles in uu -> one BufferGeometry -> MeshBVH
const col = JSON.parse(readFileSync(collisionPath, "utf8"));
const set = col.sets[setName];
if (!set) { console.error(`collision has no set "${setName}" (has ${Object.keys(col.sets).join(", ")})`); process.exit(2); }
let triCount = 0;
for (const pi of set.prim) triCount += col.prims[pi].idx.length / 3;
const pos = new Float32Array(triCount * 9);
let w = 0;
for (let inst = 0; inst < set.prim.length; inst++) {
  const prim = col.prims[set.prim[inst]];
  const m = set.m.slice(inst * 12, inst * 12 + 12); // 3x4 row-major
  const P = prim.pos, I = prim.idx;
  for (let t = 0; t < I.length; t++) {
    const v = I[t] * 3, lx = P[v], ly = P[v + 1], lz = P[v + 2];
    const X = m[0] * lx + m[1] * ly + m[2] * lz + m[3];
    const Y = m[4] * lx + m[5] * ly + m[6] * lz + m[7];
    const Z = m[8] * lx + m[9] * ly + m[10] * lz + m[11];
    pos[w++] = -Z * 100; pos[w++] = X * 100; pos[w++] = Y * 100;
  }
}
const geom = new THREE.BufferGeometry();
geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
const t0 = Date.now();
const bvh = new MeshBVH(geom);
console.error(`[vis-bvh] ${map}: ${triCount} ${setName} triangles, BVH built in ${Date.now() - t0} ms; ${n} nodes, range ${range} uu`);

const ray = new THREE.Ray(), o = new THREE.Vector3(), d = new THREE.Vector3();
/** Is the segment p→q blocked (ignoring SKIP_END at each end)? */
function blocked(px, py, pz, qx, qy, qz) {
  o.set(px, py, pz); d.set(qx - px, qy - py, qz - pz);
  const len = d.length();
  if (len <= 2 * SKIP_END) return false;
  d.multiplyScalar(1 / len);
  ray.set(o, d);
  return bvh.raycastFirst(ray, THREE.DoubleSide, SKIP_END, len - SKIP_END) !== null;
}

const pairs = (n * (n - 1)) / 2;
const bits = new Uint8Array(Math.ceil(pairs / 8));
let tested = 0, visible = 0;
const t1 = Date.now();
for (let i = 0; i < n; i++) {
  const [xi, yi, zi] = nodes[i];
  for (let j = i + 1; j < n; j++) {
    const [xj, yj, zj] = nodes[j];
    const dx = xi - xj, dy = yi - yj, dz = zi - zj;
    if (dx * dx + dy * dy + dz * dz > range * range) continue;
    tested++;
    const vis = !blocked(xi, yi, zi + EYE, xj, yj, zj + EYE) || !blocked(xi, yi, zi + EYE, xj, yj, zj + CHEST) || !blocked(xj, yj, zj + EYE, xi, yi, zi + CHEST);
    if (vis) {
      visible++;
      const k = i * n - (i * (i + 1)) / 2 + (j - i - 1);
      bits[k >> 3] |= 1 << (7 - (k & 7));
    }
  }
}
console.error(`[vis-bvh] ${map}: tested ${tested} pairs, visible ${visible} (${(100 * visible / Math.max(1, tested)).toFixed(1)} %) in ${((Date.now() - t1) / 1000).toFixed(1)} s`);

if (a.compare) {
  const art = Buffer.from(artVis.bitsBase64, "base64");
  let artVisible = 0, artOnly = 0, pawnOnly = 0;
  for (let k = 0; k < pairs; k++) {
    const x = (art[k >> 3] >> (7 - (k & 7))) & 1, y = (bits[k >> 3] >> (7 - (k & 7))) & 1;
    artVisible += x; if (x && !y) artOnly++; if (y && !x) pawnOnly++;
  }
  console.error(`[vis-bvh] ${map}: art table visible ${artVisible}; art-visible but pawn-blocked ${artOnly} (${(100 * artOnly / Math.max(1, artVisible)).toFixed(1)} % of art-visible = wall passes); pawn-visible but art-blocked ${pawnOnly}`);
}

const out = {
  mapId: map, schemaVersion: "1.0.0",
  note: "Line of sight between navigation-roadmap nodes (indices as in <map>.nav.json), measured with three-mesh-bvh raycasts against the in-game solid collision mesh (open-aim pawn set; the mesh itself is not in this repository). Same encoding and visibility rule as <map>.vis.json: one bit per unordered pair (i < j), upper triangle row-major, MSB first; 1 = visible (eye of either node sees the eye or chest of the other). Pairs beyond rangeUnits were not tested and are 0.",
  provenance: "measured-on-collision-bvh",
  params: { eyeUnits: EYE, chestUnits: CHEST, skipEndUnits: SKIP_END, occluders: `open-aim collision set "${setName}"`, tool: "tools/map-mesh/los/build-vis-bvh.mjs (three-mesh-bvh raycastFirst, DoubleSide)" },
  nodes: n, rangeUnits: range, pairsTested: tested, pairsVisible: visible,
  bitsBase64: Buffer.from(bits).toString("base64"),
};
const outPath = String(a.out ?? join(dataDir, `${map}.vis-pawn.json`));
writeFileSync(outPath, JSON.stringify(out));
console.error(`[vis-bvh] wrote ${outPath}`);
