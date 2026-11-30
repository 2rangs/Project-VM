// three.js side of the per-map visual identity: applies a map's daylight (./map-visuals-data.ts) to the
// cams' lights. The colour/lighting DATA lives in ./map-visuals-data.ts (no three.js, so the 2D Pixi
// stage can read the palette too); this file re-exports it so 3D importers have one place to look.
//
// Split out of models.ts (session L, branch claude/pv4-map-visuals) so the data that makes each map
// LOOK like itself is away from the character-model code and the render loop.
import * as THREE from 'three';
import { lightingFor } from './map-visuals-data.ts';

export {
  MAP_LIGHTING, lightingFor, MAP_PALETTE, paletteFor, isIndoorZone,
  type MapLighting, type MapPalette,
} from './map-visuals-data.ts';

/**
 * Apply a map's daylight to the cams' lights: hemisphere, a sun whose static shadow camera covers the
 * whole object (`root` is the mesh or the blockout group), and haze. Returns the clear (sky) colour.
 * The sun and the object never move, so the shadow map is drawn once (see CamStage3D.init).
 */
export function applyMapLighting(
  target: { hemi: THREE.HemisphereLight; sun: THREE.DirectionalLight; scene: THREE.Scene },
  root: THREE.Object3D, mapId: string, shadowMapSize = 4096,
): number {
  const L = lightingFor(mapId);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3()); const c = box.getCenter(new THREE.Vector3());
  const r = Math.max(size.x, size.z) / 2 + 4;
  const { hemi, sun, scene } = target;
  hemi.color.set(L.sky); hemi.groundColor.set(L.ground); hemi.intensity = L.hemi;
  sun.color.set(L.sunColor); sun.intensity = L.sun * L.exposure;
  const az = THREE.MathUtils.degToRad(L.azimuthDeg), el = THREE.MathUtils.degToRad(L.elevationDeg);
  const dir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
  sun.position.copy(c).addScaledVector(dir, r * 1.6);
  sun.target.position.copy(c); sun.target.updateMatrixWorld();
  sun.castShadow = true;
  const cam = sun.shadow.camera;
  cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r; cam.near = 1; cam.far = r * 4;
  cam.updateProjectionMatrix();
  sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.fog = new THREE.Fog(L.fog, L.fogNear, L.fogFar);
  return L.clear;
}
