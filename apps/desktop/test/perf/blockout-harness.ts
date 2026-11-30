// Renderer-side half of test/perf.blockout.mjs: renders the navgraph BLOCKOUT (the fallback every
// install without the optional map mesh shows) for any map, using the SHIPPING palette + daylight
// exports, so we can screenshot each map's fallback and measure its render cost in this container,
// where the real GLBs (user's disk, never committed) are not present.
//
// The mesh assembly below mirrors CamStage3D.buildBlockout; only the colours and lighting — the thing
// this harness exists to verify — come straight from map-visuals.ts (paletteFor / applyMapLighting /
// isIndoorZone), so a wrong value shows up here exactly as it would in the app.
import * as THREE from 'three';
import { buildNav, type NavData } from '../../src/renderer/matchday/nav.ts';
import { buildBlockout, toScene } from '../../src/renderer/matchday/world3d.ts';
import { applyMapLighting, isIndoorZone, paletteFor } from '../../src/renderer/screens/matchday/map-visuals.ts';
import { buildOperator, roleForSlot, setOperatorWeapon, poseOperator, selectAnimState, WEAPON_CLASSES } from '../../src/renderer/screens/matchday/models.ts';

declare global { interface Window { __perf?: unknown; __perfError?: string } }
const q = new URLSearchParams(location.search);
const map = q.get('map') ?? 'ascent';
const quality = q.get('q') ?? 'high';
// Tiers mirror settings/graphics.tsx PRESETS: low = no 3D, medium = low-res (1024) static shadow +
// no MSAA, high = full-res (4096) shadow + MSAA. `shadows=0` forces them off to isolate shadow cost.
const shadows = quality !== 'low' && q.get('shadows') !== '0';
const shadowSize = quality === 'high' ? 4096 : 1024;
const antialias = quality === 'high';
const frames = Number(q.get('frames') ?? 240);

async function run(): Promise<unknown> {
  const nav = buildNav(await fetch(`/nav/${map}.navgraph.json`).then((r) => { if (!r.ok) throw new Error(`no ${map}.navgraph.json`); return r.json(); }) as NavData);
  const plantZones = ((await fetch(`/nav/${map}.navgraph.json`).then((r) => r.json())) as { plantZones?: Array<{ zoneId: string; polygon: Array<{ x: number; y: number }> }> }).plantZones ?? [];
  const b = buildBlockout(nav, plantZones);
  const pal = paletteFor(map);

  const W = 1600, H = 900;
  const canvas = document.createElement('canvas'); document.body.appendChild(canvas); document.body.style.margin = '0';
  const renderer = new THREE.WebGLRenderer({ canvas, antialias, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1); renderer.setSize(W, H);
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = shadows; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;

  const scene = new THREE.Scene();
  const mapGroup = new THREE.Group(); scene.add(mapGroup);
  const hemi = new THREE.HemisphereLight(), sun = new THREE.DirectionalLight();
  scene.add(hemi, sun, sun.target);

  // ---- blockout assembly (mirrors CamStage3D.buildBlockout) ----
  const mats = {
    roomOut:  new THREE.MeshStandardMaterial({ color: pal.room,       roughness: 0.96, side: THREE.DoubleSide }),
    roomIn:   new THREE.MeshStandardMaterial({ color: pal.roomIndoor, roughness: 0.97, side: THREE.DoubleSide }),
    corridor: new THREE.MeshStandardMaterial({ color: pal.corridor,   roughness: 0.97, side: THREE.DoubleSide }),
    wall:     new THREE.MeshStandardMaterial({ color: pal.wall,       roughness: 0.9,  side: THREE.DoubleSide }),
    ground:   new THREE.MeshStandardMaterial({ color: pal.ground,     roughness: 1 }),
    site:     new THREE.MeshBasicMaterial({ color: pal.site, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false }),
    edge:     new THREE.LineBasicMaterial({ color: pal.edge, transparent: true, opacity: 0.6 }),
  };
  const indoor = new Set<string>();
  for (const l of b.labels) if (!l.site && isIndoorZone(l.name)) indoor.add(l.id);
  type Bucket = 'roomOut' | 'roomIn' | 'corridor' | 'site';
  const tri: Record<Bucket, number[]> = { roomOut: [], roomIn: [], corridor: [], site: [] };
  for (const f of b.floors) {
    const p = f.pts.map(toScene);
    const bucket: Bucket = f.kind === 'site' ? 'site' : f.kind === 'corridor' ? 'corridor' : (f.zoneId && indoor.has(f.zoneId) ? 'roomIn' : 'roomOut');
    for (let i = 1; i < p.length - 1; i++) tri[bucket].push(p[0].x, p[0].y, p[0].z, p[i + 1].x, p[i + 1].y, p[i + 1].z, p[i].x, p[i].y, p[i].z);
  }
  const mkMesh = (pos: number[], mat: THREE.Material, receive = false) => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.receiveShadow = receive && shadows; return m;
  };
  mapGroup.add(mkMesh(tri.roomOut, mats.roomOut, true), mkMesh(tri.roomIn, mats.roomIn, true), mkMesh(tri.corridor, mats.corridor, true), mkMesh(tri.site, mats.site));
  const wallPos: number[] = []; const edge: number[] = [];
  for (const w of b.walls) {
    const a = toScene(w.a), c = toScene(w.b); const h = w.height * 0.01;
    wallPos.push(a.x, a.y, a.z, c.x, c.y, c.z, c.x, c.y + h, c.z, a.x, a.y, a.z, c.x, c.y + h, c.z, a.x, a.y + h, a.z);
    edge.push(a.x, a.y + h, a.z, c.x, c.y + h, c.z, a.x, a.y, a.z, c.x, c.y, c.z);
  }
  const wall = mkMesh(wallPos, mats.wall, true); wall.castShadow = shadows; mapGroup.add(wall);
  const eg = new THREE.BufferGeometry(); eg.setAttribute('position', new THREE.Float32BufferAttribute(edge, 3)); mapGroup.add(new THREE.LineSegments(eg, mats.edge));
  const min = toScene(b.bounds.min), max = toScene(b.bounds.max);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(max.x - min.x + 80, max.z - min.z + 80), mats.ground);
  ground.rotation.x = -Math.PI / 2; ground.position.set((min.x + max.x) / 2, min.y - 0.6, (min.z + max.z) / 2); ground.receiveShadow = shadows; mapGroup.add(ground);

  const clear = applyMapLighting({ hemi, sun, scene }, mapGroup, map, shadows ? shadowSize : 1024);
  sun.castShadow = shadows;
  renderer.setClearColor(clear, 1);
  // The app's fog is tuned for first-person sightlines (tens of metres); an overview sees the whole
  // map at once, well past fogFar, so drop fog for the screenshot — the palette, not the haze, is what
  // this shot checks. (Haze colour/range is in MAP_LIGHTING and read first-person in test/perf.maps.mjs.)
  scene.fog = null;

  // a few operators standing on zone centres, for scale and to see them against the palette
  const group = new THREE.Group(); scene.add(group);
  const zs = nav.zones.slice(0, 10);
  zs.forEach((z, i) => {
    const accent = i % 2 ? 0xff4655 : 0x4be3c9;
    const op = buildOperator(roleForSlot((i % 5) + 1), accent);
    setOperatorWeapon(op, WEAPON_CLASSES[i % WEAPON_CLASSES.length]!, accent);
    const s = toScene(z.position); op.root.position.set(s.x, s.y, s.z); op.root.rotation.y = i;
    poseOperator(op, selectAnimState({ tMs: 10_000, alive: true, moving: i % 3 === 0, moveMode: 'run' }), 10_000, i * 1.3);
    if (shadows) op.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
    group.add(op.root);
  });

  // angled overview camera framing the zone footprint (not the oversized ground plane)
  const cx = (min.x + max.x) / 2, cy = (min.y + max.y) / 2, cz = (min.z + max.z) / 2;
  const span = Math.max(max.x - min.x, max.z - min.z) + 8;
  const cam = new THREE.PerspectiveCamera(40, W / H, 0.5, span * 8);
  cam.position.set(cx + span * 0.02, cy + span * 0.95, cz + span * 0.82);
  cam.lookAt(cx, cy, cz);

  renderer.shadowMap.needsUpdate = true;
  await renderer.compileAsync(scene, cam).catch(() => undefined);
  const draw = () => { renderer.clear(); renderer.render(scene, cam); };
  draw(); renderer.getContext().finish();

  const cpu: number[] = [];
  for (let i = 0; i < frames; i++) { const a = performance.now(); draw(); cpu.push(performance.now() - a); }
  renderer.getContext().finish();
  const sorted = [...cpu].sort((x, y) => x - y);
  const pc = (p: number) => +sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!.toFixed(2);
  return {
    map, quality, shadows, indoorZones: indoor.size, zones: nav.zones.length, walls: b.walls.length,
    drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
    cpuP50: pc(0.5), cpuP95: pc(0.95), cpuMax: +Math.max(...cpu).toFixed(2),
    palette: { room: pal.room.toString(16), site: pal.site.toString(16) },
  };
}
run().then((r) => { window.__perf = r; }, (e) => { window.__perfError = String(e?.stack ?? e); });
