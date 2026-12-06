// The "in-game" map for the 3D team cams: a textured map GLB with baked lightmaps, in the layout the
// open-aim project (MIT, github.com/unkwsr/open-aim) serves its maps in — <code>.glb (meshopt +
// KTX2/basis textures, every placed mesh a node named "...#<id>"), <code>.lightmaps.json (per-node
// lightmap atlas scale/bias), the packed irradiance + SH atlases (PNG) and <code>.collision.json
// (the walk/sight mesh). None of these files ship with PROJECT V or are committed: the user keeps a
// local copy (see src/main/index.ts IPC mapInGame) and the cams use it when present, else the
// vertex-coloured mesh, else the blockout.
//
// How it is drawn (follows open-aim's renderer, re-implemented here):
//   · surfaces are unlit except for the baked light: colour = albedo × irradiance(lightmap) / π, where
//     irradiance = rgb · K · 2^(round(a·255) − 255) (a shared-exponent HDR packing) and an L1 SH term
//     restores the light's direction on normal-mapped-looking detail. No real-time lights or shadow
//     maps touch the map — the lighting is the game's own bake, so it reads like the game.
//   · the ~6–7k placed nodes are merged per (material, lightmap use, 40 m cell): a few hundred draws
//     instead of thousands, still frustum-culled by cell. Lightmap scale/bias is baked into uv1.
//   · the collision "pawn" set (~20k tris, the mesh players walk on) is the ray-cast target for floor
//     heights, so the 2M-triangle render mesh is never ray-cast.
//
// Frames: open-aim's three.js world is (x, y, z)_oa = (uu.y, uu.z, −uu.x)/100; ours (world3d.ts
// toScene) is (uu.x, uu.z, uu.y)/100. So ours = R·oa with R a 90° turn about +y (det +1, no mirror):
// ours.x = −oa.z, ours.y = oa.y, ours.z = oa.x. The map is parented under a group carrying R.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { ZSTDDecoder } from 'three/examples/jsm/libs/zstddec.module.js';
import { read as readKtx2 } from 'three/examples/jsm/libs/ktx-parse.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';
import transcoderJsUrl from 'three/examples/jsm/libs/basis/basis_transcoder.js?datauri';
import transcoderWasmUrl from 'three/examples/jsm/libs/basis/basis_transcoder.wasm?datauri';

export interface InGameMapFiles {
  glb: Uint8Array;
  lightmaps: string; // <code>.lightmaps.json text
  irr: Uint8Array; // packed irradiance atlas (PNG)
  sh: Uint8Array; // packed SH atlas (PNG)
  collision: string | null; // <code>.collision.json text
}

interface LightmapInst { a: number; cs: [number, number]; cb: [number, number] }
interface LightmapIndex { K: number; shRange: number; atlases: Record<string, { K?: number }>; inst: Record<string, LightmapInst> }

const SH_L0 = 0.28209479; // the SH L0 basis constant (normalises the directional term)
const CELL_M = 40;
/** Props smaller than this (bounding radius, m) are "detail": bucketed finer and drawn only up close. */
const DETAIL_RADIUS_M = 1.6;
const DETAIL_CELL_M = 16;
// detail buckets are distance-culled per monitor by CamStage3D (cullDetail)

/** A KTX2 loader whose basis transcoder comes from the bundle as data: URLs (the packaged app runs
 *  under file://, where fetching a file or blob: URL is refused). */
function ktx2For(renderer: THREE.WebGLRenderer): KTX2Loader {
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => (url.endsWith('basis_transcoder.js') ? transcoderJsUrl : url.endsWith('basis_transcoder.wasm') ? transcoderWasmUrl : url));
  return new KTX2Loader(manager).setTranscoderPath('pv-basis/').detectSupport(renderer);
}

const GL_FILTER: Record<number, THREE.TextureFilter> = {
  9728: THREE.NearestFilter, 9729: THREE.LinearFilter, 9984: THREE.NearestMipmapNearestFilter,
  9985: THREE.LinearMipmapNearestFilter, 9986: THREE.NearestMipmapLinearFilter, 9987: THREE.LinearMipmapLinearFilter,
};
const GL_WRAP: Record<number, THREE.Wrapping> = { 33071: THREE.ClampToEdgeWrapping, 33648: THREE.MirroredRepeatWrapping, 10497: THREE.RepeatWrapping };

const zstd = new ZSTDDecoder();
let zstdReady: Promise<void> | null = null;

/**
 * BC7 KTX2 (vkFormat 145/146, zstd-supercompressed) — about half of open-aim's map textures. three's
 * KTX2 loader has no mapping for it, so decode the levels here and upload them as BPTC. When the GPU
 * lacks BPTC the texture becomes a neutral grey (the baked light still shapes the surface).
 * Returns null for anything that is not BC7, so the KTX2 loader takes it.
 */
function bc7Texture(ab: ArrayBuffer, bptc: boolean): Promise<THREE.Texture> | null {
  const head = new DataView(ab, 12, 4).getUint32(0, true);
  if (head !== 145 && head !== 146) return null;
  return (async () => {
    if (!bptc) {
      const t = new THREE.DataTexture(new Uint8Array([150, 150, 150, 255]), 1, 1);
      t.needsUpdate = true;
      return t;
    }
    const c = readKtx2(new Uint8Array(ab));
    if (c.supercompressionScheme === 2) { zstdReady ??= zstd.init(); await zstdReady; }
    const mipmaps = c.levels.map((lv, i) => ({
      data: c.supercompressionScheme === 2 ? zstd.decode(lv.levelData, lv.uncompressedByteLength) : lv.levelData,
      width: Math.max(1, c.pixelWidth >> i), height: Math.max(1, c.pixelHeight >> i),
    }));
    const t = new THREE.CompressedTexture(mipmaps as unknown as ImageData[], c.pixelWidth, c.pixelHeight, THREE.RGBA_BPTC_Format, THREE.UnsignedByteType);
    t.colorSpace = head === 146 ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.minFilter = mipmaps.length > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  })();
}

interface GltfParserLike {
  json: { textures: { sampler?: number; extensions?: Record<string, { source: number }> }[]; images: { bufferView?: number }[]; samplers?: { magFilter?: number; minFilter?: number; wrapS?: number; wrapT?: number }[] };
  getDependency(type: 'bufferView', index: number): Promise<ArrayBuffer>;
}

/**
 * KHR_texture_basisu straight from the GLB's buffer view. three's own plugin hands the image to the
 * KTX2 loader as a blob: URL and fetches it back, which file:// pages refuse; this registers under
 * the same extension name, so it replaces that plugin for this load.
 */
function basisFromBufferView(ktx2: KTX2Loader, bptc: boolean) {
  return (parser: GltfParserLike) => ({
    name: 'KHR_texture_basisu',
    loadTexture(textureIndex: number): Promise<THREE.Texture> | null {
      const json = parser.json;
      const def = json.textures[textureIndex]!;
      const ext = def.extensions?.KHR_texture_basisu;
      if (!ext) return null;
      const bv = json.images[ext.source]?.bufferView;
      if (bv === undefined) return null;
      return parser.getDependency('bufferView', bv).then((ab) => bc7Texture(ab, bptc) ?? new Promise<THREE.Texture>((resolve, reject) => {
        ktx2.parse(ab.slice(0), (t: THREE.CompressedTexture) => {
          const smp = (def.sampler !== undefined ? json.samplers?.[def.sampler] : undefined) ?? {};
          const mipped = (t.mipmaps?.length ?? 0) > 1;
          t.flipY = false;
          t.magFilter = (GL_FILTER[smp.magFilter ?? 9729] ?? THREE.LinearFilter) as THREE.MagnificationTextureFilter;
          const min = GL_FILTER[smp.minFilter ?? 9987] ?? THREE.LinearMipmapLinearFilter;
          t.minFilter = (mipped ? min : (min === THREE.NearestFilter || min === THREE.NearestMipmapNearestFilter || min === THREE.NearestMipmapLinearFilter ? THREE.NearestFilter : THREE.LinearFilter)) as THREE.MinificationTextureFilter;
          t.wrapS = GL_WRAP[smp.wrapS ?? 10497] ?? THREE.RepeatWrapping;
          t.wrapT = GL_WRAP[smp.wrapT ?? 10497] ?? THREE.RepeatWrapping;
          t.anisotropy = 4;
          resolve(t);
        }, reject);
      }));
    },
  });
}

/** PNG bytes → texture (decoded off the main thread by createImageBitmap). */
async function pngTexture(bytes: Uint8Array, srgb: boolean): Promise<THREE.Texture> {
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const t = new THREE.Texture(bmp as unknown as HTMLImageElement);
  t.flipY = false;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** The lightmap id of a node: the "#<n>" suffix of its own or an ancestor's name. */
function lightmapId(o: THREE.Object3D | null): string | null {
  for (let i = 0; o && i < 8; i++, o = o.parent) {
    const m = /#(\d+)$/.exec(o.name ?? '');
    if (m) return m[1]!;
  }
  return null;
}

/** Copy an attribute into a plain Float32 one (de-quantised), so it can be transformed and merged. */
function toFloat(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, items: number): THREE.BufferAttribute {
  const n = attr.count;
  const out = new Float32Array(n * items);
  for (let i = 0; i < n; i++) {
    out[i * items] = attr.getX(i);
    if (items > 1) out[i * items + 1] = attr.getY(i);
    if (items > 2) out[i * items + 2] = attr.getZ(i);
  }
  return new THREE.BufferAttribute(out, items);
}

/** The map material: albedo × baked light, following open-aim's shader (see header). */
function lightmappedMaterial(src: THREE.MeshStandardMaterial, lit: boolean, u: { irr: THREE.Texture; sh: THREE.Texture; K: number; shRange: number }): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({
    color: src.color?.clone() ?? new THREE.Color(1, 1, 1),
    map: src.map ?? null,
    alphaMap: src.alphaMap ?? null,
    transparent: src.transparent,
    opacity: src.opacity,
    alphaTest: src.alphaTest,
    side: src.side,
    depthWrite: src.depthWrite,
    polygonOffset: src.polygonOffset,
    polygonOffsetFactor: src.polygonOffsetFactor,
    polygonOffsetUnits: src.polygonOffsetUnits,
  });
  m.name = src.name;
  const minLight = (src.emissive ?? new THREE.Color(0, 0, 0)).clone();
  if (!lit) return m; // no lightmap for this node: plain albedo (open-aim does the same)
  m.onBeforeCompile = (sh) => {
    sh.uniforms.lmIrr = { value: u.irr };
    sh.uniforms.lmSH = { value: u.sh };
    sh.uniforms.lmK = { value: u.K };
    sh.uniforms.lmRange = { value: u.shRange };
    sh.uniforms.lmMinLight = { value: minLight };
    sh.vertexShader = '#ifndef USE_UV1\nattribute vec2 uv1;\n#endif\nvarying vec2 vLmUv;\nvarying vec3 vLmN;\n'
      + sh.vertexShader.replace('#include <begin_vertex>', 'vLmUv = uv1;\nvLmN = normalize( mat3( modelMatrix ) * normal );\n#include <begin_vertex>');
    sh.fragmentShader = 'uniform sampler2D lmIrr;\nuniform sampler2D lmSH;\nuniform float lmK;\nuniform float lmRange;\nuniform vec3 lmMinLight;\nvarying vec2 vLmUv;\nvarying vec3 vLmN;\n'
      + sh.fragmentShader.replace('#include <aomap_fragment>', `{
        vec4 lmT = texture2D( lmIrr, vLmUv );
        vec3 lmIrrV = lmT.rgb * lmK * exp2( floor( lmT.a * 255.0 + 0.5 ) - 255.0 );
        vec3 wN = normalize( vLmN );
        if ( !gl_FrontFacing ) wN = -wN;
        vec3 nUE = vec3( wN.x, wN.z, wN.y ); // our scene frame -> UE world axes
        vec3 shv = texture2D( lmSH, vLmUv ).rgb * ( 2.0 * lmRange ) - lmRange;
        float dirf = max( 0.0, dot( shv, vec3( nUE.y, nUE.z, nUE.x ) ) + ${SH_L0} ) / ${SH_L0};
        reflectedLight.indirectDiffuse = lmIrrV * dirf * RECIPROCAL_PI;
      }
      #include <aomap_fragment>
      reflectedLight.indirectDiffuse += lmMinLight;`);
  };
  m.customProgramCacheKey = () => 'pv-ingame-lightmap-v1';
  return m;
}

/** The walk mesh (collision "pawn" set) as one ray-cast-ready, never-drawn mesh, in open-aim's frame. */
function colliderFrom(json: string | null): THREE.Mesh | null {
  if (!json) return null;
  const d = JSON.parse(json) as { prims: { pos: number[]; idx: number[] }[]; sets: Record<string, { prim: number[]; m: number[] }> };
  const set = d.sets?.pawn;
  if (!set) return null;
  let n = 0;
  for (const p of set.prim) n += d.prims[p]!.idx.length;
  const pos = new Float32Array(n * 3);
  let w = 0;
  set.prim.forEach((pi, inst) => {
    const prim = d.prims[pi]!; const m = set.m.slice(inst * 12, inst * 12 + 12);
    const mirrored = m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[1]! * (m[4]! * m[10]! - m[6]! * m[8]!) + m[2]! * (m[4]! * m[9]! - m[5]! * m[8]!) < 0;
    for (let t = 0; t < prim.idx.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const vi = prim.idx[t + (mirrored && k > 0 ? 3 - k : k)]!;
        const x = prim.pos[vi * 3]!, y = prim.pos[vi * 3 + 1]!, z = prim.pos[vi * 3 + 2]!;
        pos[w++] = m[0]! * x + m[1]! * y + m[2]! * z + m[3]!;
        pos[w++] = m[4]! * x + m[5]! * y + m[6]! * z + m[7]!;
        pos[w++] = m[8]! * x + m[9]! * y + m[10]! * z + m[11]!;
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  (g as THREE.BufferGeometry & { boundsTree?: MeshBVH }).boundsTree = new MeshBVH(g);
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  mesh.name = 'pv-ingame-collider';
  mesh.visible = false;
  mesh.raycast = acceleratedRaycast;
  return mesh;
}

/**
 * Parse the in-game map into scene coordinates. `renderer` is only asked which compressed texture
 * formats the GPU takes. Returns the root (add it to the scene; `root.userData.collider` is the mesh
 * to ray-cast for floors) and the drawn triangle count.
 */
export async function prepareInGameMap(files: InGameMapFiles, renderer: THREE.WebGLRenderer): Promise<{ root: THREE.Object3D; triangles: number; draws: number }> {
  const lm = JSON.parse(files.lightmaps) as LightmapIndex;
  const [irr, sh] = await Promise.all([pngTexture(files.irr, true), pngTexture(files.sh, false)]);
  const ktx2 = ktx2For(renderer);
  const loader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
  loader.register(basisFromBufferView(ktx2, renderer.extensions.has('EXT_texture_compression_bptc')) as unknown as Parameters<GLTFLoader['register']>[0]);
  const buf = files.glb.buffer.slice(files.glb.byteOffset, files.glb.byteOffset + files.glb.byteLength) as ArrayBuffer;
  const gltf = await loader.parseAsync(buf, '');
  ktx2.dispose();
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);

  // bucket every drawn mesh by (material, lit, cell) with its world matrix baked in
  const buckets = new Map<string, { src: THREE.MeshStandardMaterial; lit: boolean; detail: boolean; geos: THREE.BufferGeometry[] }>();
  const normalMat = new THREE.Matrix3();
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry || Array.isArray(mesh.material)) return;
    if (/^CollOnly_/.test(mesh.name) || /^CollOnly_/.test(mesh.parent?.name ?? '')) return;
    const src = mesh.material as THREE.MeshStandardMaterial;
    const g0 = mesh.geometry;
    const p0 = g0.getAttribute('position');
    if (!p0) return;
    const id = lightmapId(mesh);
    const inst = id ? lm.inst[id] : undefined;
    const uv1src = g0.getAttribute('uv1');
    const lit = !!inst && !!uv1src && lm.atlases[String(inst.a)] !== undefined;
    const g = new THREE.BufferGeometry();
    const pos = toFloat(p0, 3);
    const nrm = g0.getAttribute('normal') ? toFloat(g0.getAttribute('normal'), 3) : null;
    const uv = g0.getAttribute('uv') ? toFloat(g0.getAttribute('uv'), 2) : new THREE.BufferAttribute(new Float32Array(p0.count * 2), 2);
    const uv1 = lit ? toFloat(uv1src!, 2) : new THREE.BufferAttribute(new Float32Array(p0.count * 2), 2);
    if (lit) for (let i = 0; i < uv1.count; i++) uv1.setXY(i, uv1.getX(i) * inst!.cs[0] + inst!.cb[0], uv1.getY(i) * inst!.cs[1] + inst!.cb[1]);
    pos.applyMatrix4(mesh.matrixWorld);
    if (nrm) { normalMat.getNormalMatrix(mesh.matrixWorld); nrm.applyNormalMatrix(normalMat); }
    g.setAttribute('position', pos);
    if (nrm) g.setAttribute('normal', nrm);
    g.setAttribute('uv', uv);
    g.setAttribute('uv1', uv1);
    let index = g0.index ? Array.from(g0.index.array as ArrayLike<number>) : null;
    if (mesh.matrixWorld.determinant() < 0) { // mirrored placement: flip the winding so front faces stay front
      if (!index) index = Array.from({ length: p0.count }, (_, i) => i);
      for (let i = 0; i < index.length; i += 3) { const t = index[i + 1]!; index[i + 1] = index[i + 2]!; index[i + 2] = t; }
    }
    if (index) g.setIndex(index);
    if (!nrm) g.computeVertexNormals();
    const c = new THREE.Vector3(); g.computeBoundingBox(); g.boundingBox!.getCenter(c);
    const detail = g.boundingBox!.getSize(new THREE.Vector3()).length() / 2 < DETAIL_RADIUS_M;
    const cell = detail ? DETAIL_CELL_M : CELL_M;
    const key = `${src.uuid}|${lit ? 1 : 0}|${detail ? 'd' : 's'}|${Math.floor(c.x / cell)},${Math.floor(c.z / cell)}`;
    let b = buckets.get(key);
    if (!b) { b = { src, lit, detail, geos: [] }; buckets.set(key, b); }
    b.geos.push(g);
  });

  const uniforms = { irr, sh, K: lm.atlases['0']?.K ?? lm.K, shRange: lm.shRange };
  const materials = new Map<string, THREE.MeshBasicMaterial>();
  const mapRoot = new THREE.Group();
  mapRoot.name = 'pv-ingame-map';
  let triangles = 0;
  const details: THREE.Mesh[] = [];
  for (const b of buckets.values()) {
    for (const g of b.geos) if (!g.index) g.setIndex(Array.from({ length: g.getAttribute('position').count }, (_, i) => i));
    const merged = mergeGeometries(b.geos, false);
    for (const g of b.geos) g.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mk = `${b.src.uuid}|${b.lit ? 1 : 0}`;
    let mat = materials.get(mk);
    if (!mat) { mat = lightmappedMaterial(b.src, b.lit, uniforms); materials.set(mk, mat); }
    const mesh = new THREE.Mesh(merged, mat);
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = mat.transparent ? 1 : 0;
    if (b.detail) { mesh.userData.detail = true; details.push(mesh); }
    mapRoot.add(mesh);
    triangles += (merged.index ? merged.index.count : merged.getAttribute('position').count) / 3;
  }
  // the parsed glTF's own geometries are no longer referenced
  scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });

  const collider = colliderFrom(files.collision);
  if (collider) mapRoot.add(collider);

  // open-aim frame → ours: ours.x = −oa.z, ours.y = oa.y, ours.z = oa.x
  const root = new THREE.Group();
  root.name = 'pv-ingame-root';
  root.matrix.set(0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1);
  root.matrixAutoUpdate = false;
  root.add(mapRoot);
  mapRoot.matrixAutoUpdate = false;
  root.updateMatrixWorld(true);
  root.userData.ingame = true;
  root.userData.collider = collider;
  // world-space bounding spheres of the detail buckets, for the per-view distance cull
  root.userData.details = details.map((m) => ({ mesh: m, sphere: m.geometry.boundingSphere!.clone().applyMatrix4(m.matrixWorld) }));
  return { root, triangles, draws: mapRoot.children.length - (collider ? 1 : 0) };
}

/** As prepareInGameMap, before any cam renderer exists (the match-load preload): a throwaway
 *  1 × 1 renderer answers the GPU's compressed-format question and is released at once. */
export async function prepareInGameMapStandalone(files: InGameMapFiles): Promise<{ root: THREE.Object3D; triangles: number; draws: number }> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const probe = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
  try {
    return await prepareInGameMap(files, probe);
  } finally {
    probe.dispose();
    probe.forceContextLoss();
  }
}
