// In-world ability effects for the 3D team cams: smokes, walls, fire / acid / nano fields, flash pops,
// recon pulses, devices and the projectile that carries a throw — plus the per-monitor blind white-out.
// Shapes, sizes and timing come from ability-visual.ts (game-data first); this file only draws them.
//
// Look: our own shaders (no game texture is loaded or reproduced). The ideas follow how the game reads
// and how open-aim (github.com/unkwsr/open-aim, MIT code) draws its fallback smoke and flash wash —
// re-implemented here, with attribution:
//  - smoke: a lumpy, two-sided sphere at the agent's tint; fresnel rim (open-aim `pow(1-|N·V|,2)`)
//    lightens the silhouette, value-noise swirls drift through it, and it is near-opaque from inside
//    (you cannot see through a smoke in game). It blooms, holds, then contracts as it dissipates.
//  - flash wash: a full-screen quad, white held for the blind, rays toward the pop that fade over the
//    last quarter of it (open-aim `uSource`), a hot core where the pop is on screen, agent-tinted rim.
//
// Cost: unit geometries are shared across uses (one buffer each); every use gets its own small material
// (same program — three compiles each shader once). A smoke is 1 draw, a wall 1–2, a field 1–2, a flash
// 1, a recon pulse 2, a device 1–2. Nothing is allocated per frame.
import * as THREE from 'three';
import { easeOut, envelope, flashTint, type AbilityVisual, type FxLook, type V3 } from './ability-visual.ts';
import type { BlindState } from '../../matchday/blind.ts';

// ── shared GLSL ────────────────────────────────────────────────────────────────────────────────

const NOISE = /* glsl */ `
float h31(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int k = 0; k < 3; k++) { s += a * vnoise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; } return s / 0.875; }
`;
const OUT = /* glsl */ `
#include <tonemapping_fragment>
#include <colorspace_fragment>
`;

/** Look → shader mode index (shared by the smoke / wall / field shaders). */
const LOOK_ID: Readonly<Record<FxLook, number>> = { smoke: 0, gas: 1, water: 2, fire: 3, ice: 4, electric: 5, cosmic: 6, metal: 7, acid: 8, nano: 9, shock: 10, plain: 0 };

// ── smoke ──────────────────────────────────────────────────────────────────────────────────────

const SMOKE_VS = /* glsl */ `
uniform float uTime; uniform float uSeed;
varying vec3 vW; varying vec3 vN; varying vec3 vL;
${NOISE}
void main(){
  vec3 p = position;
  // lumpy silhouette: billow the surface outwards by a slow noise (no two smokes alike)
  float b = vnoise(p * 1.6 + vec3(uSeed, uTime * 0.12, uSeed * 0.7));
  p *= 0.95 + 0.1 * b;
  vL = position;
  vec4 w = modelMatrix * vec4(p, 1.0);
  vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const SMOKE_FS = /* glsl */ `
uniform vec3 uColor; uniform vec3 uEdge; uniform float uOpacity; uniform float uTime; uniform float uSeed; uniform int uLook;
varying vec3 vW; varying vec3 vN; varying vec3 vL;
${NOISE}
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = normalize(vN);
  float ndv = abs(dot(N, V));
  float rim = pow(1.0 - ndv, 2.0);
  vec3 q = vW * 0.42 + vec3(uSeed, -uTime * 0.06, uTime * 0.04);
  float n = fbm(q);
  float n2 = fbm(q * 2.7 + 4.0);
  float lit = 0.72 + 0.34 * clamp(vL.y, -1.0, 1.0);          // sky-lit top, shaded underside
  vec3 col = mix(uColor, uEdge, clamp(rim * 0.55 + (n - 0.5) * 0.5, 0.0, 1.0)) * lit;
  col *= 0.86 + 0.28 * n2;
  if (uLook == 6) { // Astra nebula: star specks and a violet glow
    float s = step(0.986, h31(floor(vW * 7.0))) * (0.6 + 0.4 * sin(uTime * 3.0 + h31(floor(vW * 7.0)) * 40.0));
    col += uEdge * s * 1.6;
  } else if (uLook == 1) { // Viper gas: darker toxic swirls
    col = mix(col, uColor * 0.45, smoothstep(0.55, 0.8, n2) * 0.6);
  } else if (uLook == 2) { // Harbor cove: a water shell with moving caustic bands
    col += uEdge * 0.25 * smoothstep(0.75, 1.0, sin(vW.y * 5.0 + n * 9.0 - uTime * 2.0));
  } else if (uLook == 5) { // Cypher cage: a ring of light bands
    col += uEdge * 0.4 * smoothstep(0.92, 1.0, sin(vL.y * 18.0 - uTime * 1.5));
  }
  // near-opaque inside and through the middle, softer at the rim (a ball of smoke, not a bubble)
  float a = mix(0.97, 0.45, rim) * (0.88 + 0.24 * n);
  if (!gl_FrontFacing) { a = max(a, 0.95); col *= 0.82; }
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0) * uOpacity);
  ${OUT}
}`;

// ── walls ──────────────────────────────────────────────────────────────────────────────────────

const WALL_VS = /* glsl */ `
varying vec2 vUv; varying vec3 vW;
void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const WALL_FS = /* glsl */ `
uniform vec3 uColor; uniform vec3 uEdge; uniform float uOpacity; uniform float uTime; uniform float uLen; uniform float uReveal; uniform int uLook;
varying vec2 vUv; varying vec3 vW;
${NOISE}
void main(){
  if (vUv.x > uReveal) discard;
  float x = vUv.x * uLen; float y = vUv.y;
  float lead = smoothstep(uReveal - 0.04, uReveal, vUv.x) * step(uReveal, 0.999);
  vec3 col = uColor; float a = 0.85;
  if (uLook == 1) {        // Viper toxic screen: churning green gas, ragged top
    float n = fbm(vec3(x * 0.32, y * 2.4 - uTime * 0.35, uTime * 0.12));
    col = mix(uColor * 0.55, uEdge, n);
    a = 0.9 * smoothstep(1.0, 0.72 - 0.2 * n, y) * (0.8 + 0.3 * n);
  } else if (uLook == 2) { // Harbor high tide: a sheet of water, rolling foam on top
    float n = fbm(vec3(x * 0.5 - uTime * 0.6, y * 3.0, uTime * 0.3));
    float band = smoothstep(0.6, 1.0, sin(x * 1.4 - uTime * 4.0 + y * 6.0 + n * 5.0));
    col = mix(uColor * 0.7, uEdge, 0.25 * band + 0.35 * n);
    col = mix(col, vec3(0.92, 0.97, 1.0), smoothstep(0.85, 0.98, y + 0.08 * n));
    a = 0.82 * smoothstep(1.0, 0.9, y - 0.05 * n);
  } else if (uLook == 3) { // Phoenix blaze: flames licking up from the floor
    float n = fbm(vec3(x * 0.9, y * 3.2 - uTime * 1.8, uTime * 0.5));
    float f = clamp(n * 1.7 - y * 1.1, 0.0, 1.0);
    col = mix(vec3(0.9, 0.12, 0.02), mix(vec3(1.0, 0.55, 0.08), vec3(1.0, 0.92, 0.55), f), f) * 1.6;
    a = smoothstep(0.05, 0.4, f) * 0.95;
  } else if (uLook == 4) { // Sage barrier: thick ice, faceted crystal shading
    float c = fbm(vW * 1.3);
    col = mix(uColor, uEdge, smoothstep(0.35, 0.75, c)) * (0.85 + 0.3 * step(0.55, fract(c * 5.0)));
    a = 0.93;
  } else if (uLook == 5) { // Neon fast lane / Iso: electric sheet with crawling arcs
    float n = fbm(vec3(x * 0.6, y * 2.0, uTime * 2.0));
    float arc = 1.0 - smoothstep(0.0, 0.05, abs(fract(y * 3.0 + n * 1.5 + sin(x * 2.0 + uTime * 9.0) * 0.15) - 0.5));
    col = uColor * 0.9 + uEdge * arc * 1.8;
    a = 0.6 + 0.35 * arc;
  } else if (uLook == 6) { // Astra cosmic divide: a starry violet curtain
    float s = step(0.985, h31(floor(vW * 3.0)));
    col = mix(uColor * 0.7, uEdge, fbm(vec3(x * 0.08, y * 1.5, uTime * 0.2))) + uEdge * s * 1.4;
    a = 0.85;
  } else if (uLook == 7) { // Vyse shear / Deadlock mesh: steel panels
    col = mix(uColor, uEdge, step(0.9, fract(x * 0.7))) * (0.8 + 0.2 * y);
    a = 0.97;
  }
  col += uEdge * lead * 1.5;                         // bright leading edge while it runs out
  col += uEdge * smoothstep(0.96, 1.0, y) * 0.5;     // lit crest
  gl_FragColor = vec4(col, a * uOpacity);
  ${OUT}
}`;

// ── fields (molly / acid / nano / shock) ───────────────────────────────────────────────────────

const FIELD_VS = /* glsl */ `
varying vec2 vUv; varying vec3 vW;
void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FIELD_FS = /* glsl */ `
uniform vec3 uColor; uniform vec3 uEdge; uniform float uOpacity; uniform float uTime; uniform float uRadius; uniform int uLook; uniform int uSkirt;
varying vec2 vUv; varying vec3 vW;
${NOISE}
vec3 fireCol(float h){ return mix(vec3(0.55, 0.05, 0.0), mix(vec3(1.0, 0.42, 0.05), vec3(1.0, 0.9, 0.5), clamp(h * 1.6 - 0.6, 0.0, 1.0)), clamp(h * 1.6, 0.0, 1.0)); }
void main(){
  float r; float n; float h; vec3 col; float a;
  if (uSkirt == 1) { // short flame / vapour curtain round the rim
    float ang = vUv.x * 6.2831 * uRadius;
    n = fbm(vec3(ang * 0.5, vUv.y * 2.5 - uTime * 2.0, uTime * 0.6));
    h = clamp(n * 1.6 - vUv.y * 1.2, 0.0, 1.0);
    col = (uLook == 3 ? fireCol(h) : mix(uColor, uEdge, h)) * 1.5;
    gl_FragColor = vec4(col, smoothstep(0.1, 0.5, h) * 0.85 * uOpacity);
    ${OUT}
    return;
  }
  vec2 p = vUv * 2.0 - 1.0; r = length(p);
  n = fbm(vec3(p * uRadius * 0.55, uTime * 0.7));
  float rim = smoothstep(0.84, 0.97, r) * smoothstep(1.02, 0.97, r);
  if (uLook == 3) {           // fire: burning floor, hotter in the middle, flickering
    h = (1.0 - r * r) * 0.45 + n * 0.75;
    col = fireCol(h) * 1.7; a = 0.55 + 0.45 * h;
  } else if (uLook == 8) {    // acid: bubbling green with a bright rim
    float bub = smoothstep(0.78, 0.95, fbm(vec3(p * uRadius * 1.6, uTime * 1.4)));
    col = mix(uColor * 0.6, uEdge, n * 0.6 + bub); a = 0.7 + 0.25 * bub;
  } else if (uLook == 9) {    // nanoswarm: teal haze with yellow sparks
    float sp = step(0.93, h31(floor(vec3(p * uRadius * 4.0, floor(uTime * 12.0)))));
    col = mix(uColor * 0.7, uEdge, n) + vec3(1.0, 0.9, 0.3) * sp * 2.0; a = 0.6 + 0.3 * sp;
  } else if (uLook == 10) {   // shock: expanding rings
    float ring = smoothstep(0.85, 1.0, sin((r * uRadius * 1.4) * 3.0 - uTime * 9.0));
    col = mix(uColor * 0.6, uEdge, ring); a = 0.45 + 0.45 * ring;
  } else {
    col = mix(uColor, uEdge, n); a = 0.6;
  }
  col += uEdge * rim * 1.4; a = max(a, rim * 0.95);
  a *= smoothstep(1.0, 0.95, r);
  gl_FragColor = vec4(col, a * uOpacity);
  ${OUT}
}`;

// ── pulse (recon) ──────────────────────────────────────────────────────────────────────────────

const PULSE_FS = /* glsl */ `
uniform vec3 uEdge; uniform float uOpacity;
varying vec3 vW; varying vec3 vN;
void main(){
  vec3 V = normalize(cameraPosition - vW);
  float rim = pow(1.0 - abs(dot(normalize(vN), V)), 3.0);
  float lines = smoothstep(0.85, 1.0, sin(vW.y * 6.0));
  gl_FragColor = vec4(uEdge * (1.2 + lines), (rim * 0.9 + lines * 0.15) * uOpacity);
  ${OUT}
}`;
const PULSE_VS = /* glsl */ `
varying vec3 vW; varying vec3 vN;
void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`;

// ── shared geometry & textures ─────────────────────────────────────────────────────────────────

const GEO = new Map<string, THREE.BufferGeometry>();
const geo = (k: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry => { let g = GEO.get(k); if (!g) { g = make(); GEO.set(k, g); } return g; };
let glowTex: THREE.Texture | null = null;
/** A soft radial glow with faint star rays (one 128² canvas, shared by every pop / projectile). */
function glowTexture(): THREE.Texture {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.18, 'rgba(255,255,255,0.85)'); g.addColorStop(0.45, 'rgba(255,255,255,0.25)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  x.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 6; i++) { // star rays
    x.save(); x.translate(64, 64); x.rotate((i / 6) * Math.PI);
    const r = x.createLinearGradient(-64, 0, 64, 0);
    r.addColorStop(0, 'rgba(255,255,255,0)'); r.addColorStop(0.5, 'rgba(255,255,255,0.55)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = r; x.fillRect(-64, -1.5, 128, 3); x.restore();
  }
  glowTex = new THREE.CanvasTexture(c); glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

const col = (hex: number): THREE.Color => new THREE.Color().setHex(hex);
const mkShader = (vs: string, fs: string, uniforms: Record<string, THREE.IUniform>, extra: Partial<THREE.ShaderMaterialParameters> = {}): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, ...extra });

/** Ground height lookup the cam stage provides (scene metres under a game position). */
export type GroundFn = (p: V3) => number;
const toS = (p: V3): { x: number; y: number; z: number } => ({ x: p.x * 0.01, y: p.z * 0.01, z: p.y * 0.01 });

export interface FxOptions {
  readonly detail: 'low' | 'medium' | 'high';
  readonly groundY: GroundFn;
  /** The user's pack model for this ability's device / canister / projectile, when it has one. */
  readonly device?: THREE.Object3D | null;
  /** An icon billboard over the effect (the caster's skill icon). */
  readonly badge?: THREE.Sprite | null;
}

/**
 * One drawn ability use. `update(ageMs, tSec)` poses it for the time since the cast event; returns
 * false once it is over. `group` is added to the scene by the caller; `dispose` frees the materials.
 */
export class AbilityFx {
  readonly group = new THREE.Group();
  private readonly mats: THREE.Material[] = [];
  private body: THREE.Mesh | null = null;
  private body2: THREE.Mesh | null = null;
  private skirt: THREE.Mesh | null = null;
  private proj: THREE.Object3D | null = null;
  private readonly device: THREE.Object3D | null;
  private readonly badge: THREE.Sprite | null;
  private readonly pulses: THREE.Mesh[] = [];
  private readonly landY: number;
  private readonly fromS: { x: number; y: number; z: number } | null;
  private readonly atS: { x: number; y: number; z: number };
  private wallLen = 0;
  private wallH = 0;
  private wallBase = 0;

  constructor(readonly vis: AbilityVisual, opts: FxOptions) {
    const high = opts.detail === 'high';
    const v = vis;
    this.atS = toS(v.at);
    this.landY = opts.groundY(v.at);
    this.fromS = v.from ? { ...toS(v.from), y: opts.groundY(v.from) + 1.45 } : null;
    this.device = opts.device ?? null;
    this.badge = opts.badge ?? null;
    const seed = (Math.abs(v.at.x * 0.013 + v.at.y * 0.007) % 50);
    switch (v.shape) {
      case 'smoke': {
        const m = mkShader(SMOKE_VS, SMOKE_FS, {
          uColor: { value: col(v.color) }, uEdge: { value: col(v.edge) }, uOpacity: { value: 0 }, uTime: { value: 0 }, uSeed: { value: seed }, uLook: { value: LOOK_ID[v.look] },
        });
        this.body = this.add(new THREE.Mesh(geo(high ? 'sph3' : 'sph2', () => new THREE.IcosahedronGeometry(1, high ? 4 : 3)), m));
        this.body.renderOrder = 2;
        this.group.position.set(this.atS.x, this.landY + v.liftM, this.atS.z);
        break;
      }
      case 'wall': {
        const w = v.wall!;
        const a = toS(w.a), b = toS(w.b);
        const ya = opts.groundY(w.a), yb = opts.groundY(w.b), ym = opts.groundY(v.at);
        this.wallBase = Math.min(ya, yb, ym) - 0.4; // run through dips; the top follows the highest floor
        this.wallH = w.heightM + (Math.max(ya, yb, ym) - Math.min(ya, yb, ym));
        this.wallLen = Math.hypot(b.x - a.x, b.z - a.z);
        const ice = v.look === 'ice' || v.look === 'metal';
        const mk = () => mkShader(WALL_VS, WALL_FS, {
          uColor: { value: col(v.color) }, uEdge: { value: col(v.edge) }, uOpacity: { value: 0 }, uTime: { value: 0 }, uLen: { value: this.wallLen }, uReveal: { value: 0 }, uLook: { value: LOOK_ID[v.look] },
        }, v.look === 'fire' || v.look === 'electric' ? { blending: THREE.AdditiveBlending } : {});
        const g = ice ? geo('box', () => { const bg = new THREE.BoxGeometry(1, 1, 1); bg.translate(0, 0.5, 0); return bg; }) : geo('plane', () => { const pg = new THREE.PlaneGeometry(1, 1, 1, 1); pg.translate(0.5, 0.5, 0); return pg; });
        this.body = this.add(new THREE.Mesh(g, mk()));
        if (w.pairGapM) this.body2 = this.add(new THREE.Mesh(g, mk()));
        this.group.position.set(a.x, this.wallBase, a.z);
        this.group.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
        for (const bd of [this.body, this.body2]) if (bd) {
          bd.scale.set(this.wallLen, this.wallH, ice ? w.thickM : 1);
          if (ice) bd.position.x = this.wallLen / 2; // the box is centred on x
          if (w.pairGapM) bd.position.z = (bd === this.body ? -1 : 1) * w.pairGapM / 2;
          bd.renderOrder = 2;
        }
        break;
      }
      case 'area': {
        const m = mkShader(FIELD_VS, FIELD_FS, {
          uColor: { value: col(v.color) }, uEdge: { value: col(v.edge) }, uOpacity: { value: 0 }, uTime: { value: 0 }, uRadius: { value: v.radiusM }, uLook: { value: LOOK_ID[v.look] }, uSkirt: { value: 0 },
        }, { blending: v.look === 'fire' ? THREE.AdditiveBlending : THREE.NormalBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
        this.body = this.add(new THREE.Mesh(geo('disc', () => { const d = new THREE.CircleGeometry(1, 56); d.rotateX(-Math.PI / 2); return d; }), m));
        this.body.position.y = 0.06; this.body.renderOrder = 1;
        if (high && (v.look === 'fire' || v.look === 'acid')) {
          const sm = mkShader(FIELD_VS, FIELD_FS, { ...m.uniforms, uSkirt: { value: 1 } } as Record<string, THREE.IUniform>, { blending: v.look === 'fire' ? THREE.AdditiveBlending : THREE.NormalBlending });
          // the spread shares the floor's uniform objects: one update drives both
          this.skirt = this.add(new THREE.Mesh(geo('skirt', () => { const c = new THREE.CylinderGeometry(1, 1, 1, 48, 1, true); c.translate(0, 0.5, 0); return c; }), sm));
          this.skirt.renderOrder = 2;
        }
        this.group.position.set(this.atS.x, this.landY, this.atS.z);
        break;
      }
      case 'flash': {
        const tint = flashTint(v.agent);
        const sm = new THREE.SpriteMaterial({ map: glowTexture(), color: tint.core, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0 });
        const s = new THREE.Sprite(sm); this.mats.push(sm); this.group.add(s);
        this.body = s as unknown as THREE.Mesh;
        const rm = new THREE.SpriteMaterial({ map: glowTexture(), color: tint.rim, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0 });
        const r = new THREE.Sprite(rm); this.mats.push(rm); this.group.add(r);
        this.body2 = r as unknown as THREE.Mesh;
        this.group.position.set(this.atS.x, this.landY + v.liftM, this.atS.z);
        break;
      }
      case 'recon': {
        for (let k = 0; k < v.pulses; k++) {
          const m = mkShader(PULSE_VS, PULSE_FS, { uEdge: { value: col(v.edge) }, uOpacity: { value: 0 } }, { blending: THREE.AdditiveBlending });
          const p = this.add(new THREE.Mesh(geo('sph2', () => new THREE.IcosahedronGeometry(1, 3)), m));
          p.visible = false; this.pulses.push(p);
        }
        if (!this.device) { // the dart / device itself
          const dm = new THREE.MeshBasicMaterial({ color: v.edge }); this.mats.push(dm);
          const d = new THREE.Mesh(geo('dart', () => { const c = new THREE.ConeGeometry(0.06, 0.45, 6); c.rotateZ(Math.PI / 2); return c; }), dm);
          this.group.add(d);
        }
        this.group.position.set(this.atS.x, this.landY + v.liftM, this.atS.z);
        break;
      }
      default: { // device
        if (!this.device) {
          const dm = new THREE.MeshStandardMaterial({ color: 0x2a3038, emissive: v.edge, emissiveIntensity: 0.6, roughness: 0.6, metalness: 0.4 }); this.mats.push(dm);
          const d = new THREE.Mesh(geo('dev', () => { const b = new THREE.BoxGeometry(0.28, 0.2, 0.28); b.translate(0, 0.1, 0); return b; }), dm);
          this.group.add(d);
        }
        if (v.wireM > 0) { // trapwire: a thin laser across the doorway
          const wm = new THREE.MeshBasicMaterial({ color: v.edge, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }); this.mats.push(wm);
          const w = new THREE.Mesh(geo('wire', () => { const c = new THREE.CylinderGeometry(0.012, 0.012, 1, 4, 1, true); c.rotateX(Math.PI / 2); return c; }), wm);
          w.scale.z = v.wireM; w.position.y = 0.3; this.group.add(w);
        }
        this.group.position.set(this.atS.x, this.landY + v.liftM, this.atS.z);
        this.group.rotation.y = -Math.atan2(v.dir.y, v.dir.x);
      }
    }
    // the pack's physical object: a canister / emitter / device at the landing; a flash's model is the
    // thing that flies (it is used up by the pop), so it is not parented to the effect
    if (this.device && v.shape !== 'flash') {
      this.group.add(this.device);
      this.device.position.set(0, v.shape === 'smoke' ? -v.liftM : v.shape === 'wall' ? 0.4 : 0, 0);
    }
    if (this.badge) {
      this.badge.position.set(0, v.shape === 'smoke' ? v.radiusM + 0.6 : v.shape === 'wall' ? this.wallH + 0.6 : 1.3, 0);
      if (v.shape === 'wall') this.badge.position.x = this.wallLen / 2;
      this.badge.scale.set(0.6, 0.6, 1);
      this.group.add(this.badge);
    }
    // projectile for a throw that flies in before the cast lands it
    if (v.startMs < 0 && this.fromS) {
      if (v.shape === 'flash' && this.device) this.proj = this.device; // the pack's flash (Skye bird / KAY/O drive) flies
      else {
        const pm = new THREE.SpriteMaterial({ map: glowTexture(), color: v.shape === 'flash' ? flashTint(v.agent).rim : v.edge, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
        this.mats.push(pm); const ps = new THREE.Sprite(pm); ps.scale.setScalar(0.45); this.proj = ps;
      }
    }
    this.group.userData.fx = this;
  }

  /** The thrown object in flight (lives in world space; the caller adds it to the scene once). */
  get projectile(): THREE.Object3D | null { return this.proj; }

  private add(m: THREE.Mesh): THREE.Mesh { this.mats.push(m.material as THREE.Material); this.group.add(m); return m; }
  private setOpacity(m: THREE.Mesh | null, o: number): void {
    if (!m) return;
    const mat = m.material as THREE.ShaderMaterial & THREE.SpriteMaterial;
    if (mat.uniforms?.uOpacity) mat.uniforms.uOpacity.value = o; else mat.opacity = o;
  }
  private setTime(m: THREE.Mesh | null, t: number): void { const u = (m?.material as THREE.ShaderMaterial | undefined)?.uniforms; if (u?.uTime) u.uTime.value = t; }

  /** Pose for `ageMs` since the cast event (`tSec` drives the shader motion). False once it is over. */
  update(ageMs: number, tSec: number): boolean {
    const v = this.vis;
    const env = envelope(v, ageMs);
    if (!env.on) { this.group.visible = false; if (this.proj) this.proj.visible = false; return ageMs < v.startMs; }
    // in flight: only the projectile shows, on an arc from the thrower's hand to the landing
    if (env.flight >= 0) {
      this.group.visible = false;
      if (this.proj && this.fromS) {
        const f = env.flight, a = this.fromS, b = this.atS;
        const by = this.landY + (v.shape === 'flash' ? v.liftM : 0.2);
        const d = Math.hypot(b.x - a.x, b.z - a.z);
        this.proj.visible = true;
        this.proj.position.set(a.x + (b.x - a.x) * f, a.y + (by - a.y) * f + Math.min(6, d * 0.18) * 4 * f * (1 - f), a.z + (b.z - a.z) * f);
      }
      return true;
    }
    if (this.proj) this.proj.visible = false;
    this.group.visible = true;
    const g = env.grow, a = env.alpha;
    switch (v.shape) {
      case 'smoke': {
        // bloom fast and settle; contract a little as it dissipates
        const s = v.radiusM * (0.15 + 0.85 * easeOut(g)) * (0.86 + 0.14 * a);
        this.body!.scale.set(s, s * 0.94, s);
        this.setOpacity(this.body, Math.min(1, g * 3) * a);
        this.setTime(this.body, tSec);
        break;
      }
      case 'wall': {
        const w = v.wall!;
        const run = w.grow === 'run' ? easeOut(g) : 1;
        const rise = w.grow === 'rise' ? easeOut(g) : 1;
        for (const bd of [this.body, this.body2]) if (bd) {
          const u = (bd.material as THREE.ShaderMaterial).uniforms;
          u.uReveal.value = run; u.uTime.value = tSec; u.uOpacity.value = a;
          bd.scale.y = this.wallH * rise;
        }
        if (w.travelMps) { const off = Math.max(0, ageMs / 1000) * w.travelMps; this.group.position.set(toS(w.a).x + v.dir.x * off, this.wallBase, toS(w.a).z + v.dir.y * off); }
        break;
      }
      case 'area': {
        const r = v.radiusM * (0.3 + 0.7 * easeOut(g));
        this.body!.scale.set(r, 1, r);
        this.setOpacity(this.body, a); this.setTime(this.body, tSec);
        if (this.skirt) this.skirt.scale.set(r * 0.97, 0.9 * (0.6 + 0.4 * a), r * 0.97);
        break;
      }
      case 'flash': {
        // a hard white pop that blooms out in ~60 ms and is gone by ~0.5 s
        const pop = ageMs < v.fullMs ? ageMs / v.fullMs : 1;
        const s = 1.5 + 7.5 * pop;
        (this.body as unknown as THREE.Sprite).scale.set(s, s, 1);
        (this.body2 as unknown as THREE.Sprite).scale.set(s * 1.9, s * 1.9, 1);
        this.setOpacity(this.body, a); this.setOpacity(this.body2, a * 0.55);
        break;
      }
      case 'recon': {
        const dur = 1100;
        this.pulses.forEach((p, k) => {
          const age = ageMs - k * v.pulseGapMs;
          const f = age / dur;
          p.visible = f >= 0 && f <= 1;
          if (!p.visible) return;
          const s = v.radiusM * easeOut(f);
          p.scale.set(s, s, s);
          (p.material as THREE.ShaderMaterial).uniforms.uOpacity.value = (1 - f) * a;
        });
        break;
      }
      default: break;
    }
    return true;
  }

  dispose(): void {
    for (const m of this.mats) m.dispose(); // geometries and the glow texture are shared
    this.group.removeFromParent();
    if (this.proj && this.proj !== this.device) this.proj.removeFromParent();
  }
}

// ── blind white-out (one quad per monitor that is blinded) ─────────────────────────────────────

const BLIND_FS = /* glsl */ `
uniform float uLevel; uniform float uRays; uniform vec2 uCenter; uniform float uFront; uniform float uAspect; uniform vec3 uCore; uniform vec3 uRim; uniform float uTime;
varying vec2 vUv;
void main(){
  vec2 p = vUv * 2.0 - 1.0;
  vec2 d = (p - uCenter) * vec2(uAspect, 1.0);
  float r = length(d);
  // rays toward the pop (polar streaks) and a hot core where it is on screen
  float ang = atan(d.y, d.x);
  float streak = 0.5 + 0.5 * sin(ang * 29.0 + uTime * 0.7) * sin(ang * 61.0 - uTime * 0.4);
  float core = 1.0 / (1.0 + r * r * 9.0);
  float src = uRays * uFront;
  vec3 col = mix(uCore, uRim, clamp(r * 0.35, 0.0, 0.6) * (1.0 - uLevel * 0.6));
  col += uRim * src * streak * core * 0.6;
  // the wash: fully white while held; while clearing, it clears from the edges in (the eye recovers outside-in)
  float edge = smoothstep(0.0, 1.0, r * 0.45);
  float a = clamp(uLevel * (1.0 - (1.0 - uLevel) * edge * 0.8) + src * core * 0.3, 0.0, 1.0);
  gl_FragColor = vec4(col, a);
}`;

/** A full-screen white-out pass, drawn over a monitor's picture (inside its scissor) when its player is blind. */
export class BlindOverlay {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly mat: THREE.ShaderMaterial;
  private readonly v = new THREE.Vector3();
  constructor() {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: BLIND_FS,
      uniforms: { uLevel: { value: 0 }, uRays: { value: 0 }, uCenter: { value: new THREE.Vector2() }, uFront: { value: 0 }, uAspect: { value: 1 }, uCore: { value: new THREE.Color() }, uRim: { value: new THREE.Color() }, uTime: { value: 0 } },
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    });
    const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    q.frustumCulled = false;
    this.scene.add(q);
  }
  /** Set up for one monitor: `cam` is that monitor's world camera (to place the pop on screen). */
  set(b: BlindState, cam: THREE.Camera, aspect: number, tSec: number): void {
    const u = this.mat.uniforms;
    u.uLevel.value = b.level; u.uRays.value = b.rays; u.uAspect.value = aspect; u.uTime.value = tSec;
    const tint = flashTint(b.agent);
    (u.uCore.value as THREE.Color).setHex(tint.core); (u.uRim.value as THREE.Color).setHex(tint.rim);
    let front = 0;
    if (b.pop) {
      this.v.set(b.pop.x * 0.01, b.pop.z * 0.01 + 1.8, b.pop.y * 0.01).project(cam);
      front = this.v.z < 1 ? 1 : 0;
      (u.uCenter.value as THREE.Vector2).set(Math.max(-2, Math.min(2, this.v.x)), Math.max(-2, Math.min(2, this.v.y)));
    }
    u.uFront.value = front;
  }
  dispose(): void { this.mat.dispose(); (this.scene.children[0] as THREE.Mesh).geometry.dispose(); }
}

/** One of each effect program, for the cam stage's shader warm-up (compile before the first use). */
export function warmFxObjects(detail: 'low' | 'medium' | 'high'): AbilityFx[] {
  const ground: GroundFn = () => 0;
  const base = { kind: 'smoke' as const, agent: 'omen', slot: 'E', at: { x: 0, y: 0, z: 0 }, from: null, dir: { x: 1, y: 0 }, radiusM: 4, liftM: 0, wall: null, startMs: 0, fullMs: 1, fadeMs: 100, endMs: 200, pulses: 1, pulseGapMs: 0, persistent: false, wireM: 0, color: 0x888888, edge: 0xffffff };
  const out: AbilityFx[] = [
    new AbilityFx({ ...base, shape: 'smoke', look: 'smoke' }, { detail, groundY: ground }),
    new AbilityFx({ ...base, shape: 'wall', kind: 'wall', look: 'gas', wall: { a: { x: 0, y: 0, z: 0 }, b: { x: 900, y: 0, z: 0 }, heightM: 4, thickM: 0.5, grow: 'run' } }, { detail, groundY: ground }),
    new AbilityFx({ ...base, shape: 'wall', kind: 'wall', look: 'ice', wall: { a: { x: 0, y: 0, z: 0 }, b: { x: 900, y: 0, z: 0 }, heightM: 4, thickM: 0.5, grow: 'rise' } }, { detail, groundY: ground }),
    new AbilityFx({ ...base, shape: 'wall', kind: 'wall', look: 'fire', wall: { a: { x: 0, y: 0, z: 0 }, b: { x: 900, y: 0, z: 0 }, heightM: 4, thickM: 0.5, grow: 'run' } }, { detail, groundY: ground }),
    new AbilityFx({ ...base, shape: 'area', kind: 'area', look: 'fire' }, { detail, groundY: ground }),
    new AbilityFx({ ...base, shape: 'area', kind: 'area', look: 'acid' }, { detail, groundY: ground }),
    new AbilityFx({ ...base, shape: 'flash', kind: 'flash', look: 'plain' }, { detail, groundY: ground }),
    new AbilityFx({ ...base, shape: 'recon', kind: 'orb', look: 'electric' }, { detail, groundY: ground }),
  ];
  for (const f of out) { f.update(0.5, 0); f.group.traverse((o) => { o.visible = true; }); }
  return out;
}
