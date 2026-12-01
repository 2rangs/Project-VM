// FM-style readability overlays for the team cams: a team-colour ring and small glyph badges over
// each operator (role glyph + held-weapon silhouette), and a glyph on each ability prop. Everything
// here is ORIGINAL art drawn procedurally into ONE shared atlas texture — no game character, agent
// portrait or UI icon is reproduced. The atlas is a pluggable IconProvider: a licensed icon set (or
// the app's existing valorant-api cache) can supply real icons by implementing the same region API,
// but the committed default draws our own glyphs so the demo is self-contained and copyright-safe.
//
// Draw-call budget: all badges share one atlas texture (one GPU upload). Each figure adds a ring + a
// couple of sprites, attached to the figure group so they inherit the cam's per-monitor visibility.

import * as THREE from 'three';
import type { Role, WeaponClass, AbilityKind } from './models.ts';

export type GlyphKey =
  | `role:${Role}`
  | `weapon:${WeaponClass}`
  | `ability:${AbilityKind}`;

const ROLES: readonly Role[] = ['controller', 'initiator', 'sentinel', 'duelist'];
const WEAPONS: readonly WeaponClass[] = ['rifle', 'carbine', 'sniper', 'marksman', 'smg', 'shotgun', 'pump', 'sawnoff', 'lmg', 'pistol', 'autopistol', 'handcannon'];
const ABILITIES: readonly AbilityKind[] = ['smoke', 'wall', 'area', 'flash', 'orb'];

/** Every glyph the atlas holds, in a stable order (role, weapon, ability). */
export function glyphKeys(): GlyphKey[] {
  return [
    ...ROLES.map((r) => `role:${r}` as GlyphKey),
    ...WEAPONS.map((w) => `weapon:${w}` as GlyphKey),
    ...ABILITIES.map((a) => `ability:${a}` as GlyphKey),
  ];
}

/** A sub-rectangle of the atlas in UV space (origin bottom-left, as three.js textures use). */
export interface UVRect { readonly offset: readonly [number, number]; readonly repeat: readonly [number, number] }

/** A renderable icon: a texture plus the sub-rect of it to show (full texture → {offset:[0,0],repeat:[1,1]}). */
export interface IconHandle { readonly texture: THREE.Texture; readonly uv: UVRect }
const FULL_UV: UVRect = { offset: [0, 0], repeat: [1, 1] };

/**
 * Source of icons for the cams' overlays and the 2D tokens. The committed default (IconAtlas) returns
 * ORIGINAL glyphs; an integrator can register another provider (e.g. one backed by the app's existing
 * valorant-api cache in MatchLoadScreen) via CamStage3D.setIconProvider() without touching this module.
 *   agent(agentId, role) — icon for an agent (fall back to the role glyph when it has no per-agent art)
 *   weapon(cls)          — icon for a weapon class
 *   ability(kind)        — icon for an ability kind
 * A provider that loads from URLs returns a texture it has (or will) populate; `uv` is the full texture.
 */
export interface IconProvider {
  agent(agentId: string | undefined, role: Role): IconHandle;
  weapon(cls: WeaponClass): IconHandle;
  /** Icon for an ability. A provider with per-skill art (e.g. valorant-api) keys on the casting agent
   *  slug + game-data slot ("Ability2"/"Grenade"/…); the default atlas uses only the kind glyph. */
  ability(kind: AbilityKind, agentSlug?: string, slot?: string): IconHandle;
}

/** Grid layout of the atlas: pure (no canvas), so the region maths is unit-testable. */
export function atlasLayout(keys: readonly GlyphKey[], cols = 6): { cols: number; rows: number; cell: Map<GlyphKey, { col: number; row: number }> } {
  const rows = Math.max(1, Math.ceil(keys.length / cols));
  const cell = new Map<GlyphKey, { col: number; row: number }>();
  keys.forEach((k, i) => cell.set(k, { col: i % cols, row: Math.floor(i / cols) }));
  return { cols, rows, cell };
}

/** UV rect for a cell (inset by a margin so neighbours never bleed under linear filtering). */
export function uvForCell(col: number, row: number, cols: number, rows: number, inset = 0.06): UVRect {
  const w = 1 / cols, h = 1 / rows;
  // three.js texture V runs bottom-up; our grid rows run top-down, so flip the row.
  const u = col * w, v = 1 - (row + 1) * h;
  return { offset: [u + w * inset, v + h * inset], repeat: [w * (1 - 2 * inset), h * (1 - 2 * inset)] };
}

/** The default, copyright-safe icon provider: original glyphs baked into one canvas atlas. */
export class IconAtlas implements IconProvider {
  readonly texture: THREE.CanvasTexture;
  private readonly layout: ReturnType<typeof atlasLayout>;
  private readonly cellPx: number;

  constructor(cellPx = 96) {
    this.cellPx = cellPx;
    const keys = glyphKeys();
    this.layout = atlasLayout(keys);
    const canvas = document.createElement('canvas');
    canvas.width = this.layout.cols * cellPx;
    canvas.height = this.layout.rows * cellPx;
    const ctx = canvas.getContext('2d')!;
    for (const k of keys) {
      const c = this.layout.cell.get(k)!;
      drawGlyph(ctx, k, c.col * cellPx, c.row * cellPx, cellPx);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture = tex;
  }

  /** UV rect for a glyph (bottom-left origin), or the role 'duelist' cell as a safe default. */
  uv(key: GlyphKey): UVRect {
    const c = this.layout.cell.get(key) ?? this.layout.cell.get('role:duelist')!;
    return uvForCell(c.col, c.row, this.layout.cols, this.layout.rows);
  }

  // IconProvider: the default maps agents to their role glyph (it ships no per-agent art).
  agent(_agentId: string | undefined, role: Role): IconHandle { return { texture: this.texture, uv: this.uv(`role:${role}`) }; }
  weapon(cls: WeaponClass): IconHandle { return { texture: this.texture, uv: this.uv(`weapon:${cls}`) }; }
  ability(kind: AbilityKind, _agentSlug?: string, _slot?: string): IconHandle { return { texture: this.texture, uv: this.uv(`ability:${kind}`) }; }

  private readonly shared = new Map<string, THREE.SpriteMaterial>();
  /** A sprite reusing a cached material per (glyph, colour) — for the many transient ability badges,
   *  so repeated utility never churns GPU textures. Do NOT retarget these (the material is shared). */
  sharedSprite(key: GlyphKey, color: number): THREE.Sprite {
    const ck = `${key}:${color}`;
    let mat = this.shared.get(ck);
    if (!mat) {
      const view = this.texture.clone(); view.needsUpdate = true;
      const r = this.uv(key);
      view.offset.set(r.offset[0], r.offset[1]); view.repeat.set(r.repeat[0], r.repeat[1]);
      mat = new THREE.SpriteMaterial({ map: view, transparent: true, depthWrite: false, color, fog: false });
      this.shared.set(ck, mat);
    }
    return new THREE.Sprite(mat);
  }

  /** A sprite showing one glyph, tinted `color`. Shares the atlas image (its own texture view for UVs). */
  sprite(key: GlyphKey, color: number): THREE.Sprite {
    const view = this.texture.clone(); // shares the image; own offset/repeat
    view.needsUpdate = true;
    const r = this.uv(key);
    view.offset.set(r.offset[0], r.offset[1]);
    view.repeat.set(r.repeat[0], r.repeat[1]);
    const mat = new THREE.SpriteMaterial({ map: view, transparent: true, depthWrite: false, color, fog: false });
    return new THREE.Sprite(mat);
  }

  /** Point an existing sprite at a different glyph (reuses the material/texture view). */
  retarget(sprite: THREE.Sprite, key: GlyphKey): void {
    const view = (sprite.material as THREE.SpriteMaterial).map;
    if (!view) return;
    const r = this.uv(key);
    view.offset.set(r.offset[0], r.offset[1]);
    view.repeat.set(r.repeat[0], r.repeat[1]);
  }

  dispose(): void {
    for (const m of this.shared.values()) { m.map?.dispose(); m.dispose(); }
    this.shared.clear();
    this.texture.dispose();
  }
}

// ── original glyph drawing (canvas 2D) ─────────────────────────────────────────────────────────
// Simple, abstract emblems — a role mark, a weapon side-silhouette, an ability pictogram. None copy a
// game's art; they are geometric shorthands so a viewer can read role / weapon / utility at a glance.

function drawGlyph(ctx: CanvasRenderingContext2D, key: GlyphKey, x: number, y: number, s: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.clearRect(0, 0, s, s);
  const [kind, name] = key.split(':') as [string, string];
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (kind === 'role') drawRole(ctx, name as Role, s);
  else if (kind === 'weapon') drawWeapon(ctx, name as WeaponClass, s);
  else drawAbility(ctx, name as AbilityKind, s);
  ctx.restore();
}

/** Role emblem: four distinct abstract marks (controller=hex, initiator=upward chevrons,
 *  sentinel=shield, duelist=blade). White on a soft dark disc so any team tint reads over the map. */
function drawRole(ctx: CanvasRenderingContext2D, role: Role, s: number): void {
  const c = s / 2, r = s * 0.42;
  ctx.fillStyle = 'rgba(16,22,30,0.82)';
  ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.fillStyle = '#fff';
  ctx.lineWidth = s * 0.06;
  const u = s * 0.26;
  ctx.beginPath();
  switch (role) {
    case 'controller': { // hexagon
      for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; const px = c + Math.cos(a) * u, py = c + Math.sin(a) * u; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
      ctx.closePath(); ctx.stroke(); break;
    }
    case 'initiator': { // stacked chevrons pointing up
      for (const dy of [0.12, -0.12]) { ctx.moveTo(c - u, c + u * 0.4 + s * dy); ctx.lineTo(c, c - u * 0.5 + s * dy); ctx.lineTo(c + u, c + u * 0.4 + s * dy); }
      ctx.stroke(); break;
    }
    case 'sentinel': { // shield
      ctx.moveTo(c, c - u); ctx.lineTo(c + u * 0.82, c - u * 0.5); ctx.lineTo(c + u * 0.7, c + u * 0.4);
      ctx.quadraticCurveTo(c, c + u * 1.1, c - u * 0.7, c + u * 0.4); ctx.lineTo(c - u * 0.82, c - u * 0.5); ctx.closePath(); ctx.stroke(); break;
    }
    case 'duelist': { // upward blade
      ctx.moveTo(c, c - u); ctx.lineTo(c + u * 0.34, c + u * 0.7); ctx.lineTo(c, c + u * 0.45); ctx.lineTo(c - u * 0.34, c + u * 0.7); ctx.closePath();
      ctx.fill(); break;
    }
  }
}

/** Weapon mark: a simple side-silhouette bar whose length/features hint the class (our own shapes). */
function drawWeapon(ctx: CanvasRenderingContext2D, cls: WeaponClass, s: number): void {
  const c = s / 2;
  ctx.fillStyle = 'rgba(16,22,30,0.82)';
  ctx.beginPath(); ctx.arc(c, c, s * 0.44, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff'; ctx.lineWidth = s * 0.05;
  const long = /rifle|carbine|sniper|marksman|lmg|shotgun|pump/.test(cls);
  const len = long ? s * 0.6 : s * 0.3;
  const x0 = c - len / 2, x1 = c + len / 2, y = c + s * 0.02;
  ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();        // barrel line
  // grip
  ctx.beginPath(); ctx.moveTo(x0 + len * 0.28, y); ctx.lineTo(x0 + len * 0.2, y + s * 0.14); ctx.stroke();
  if (/sniper|marksman/.test(cls)) { ctx.strokeRect(c - s * 0.06, y - s * 0.16, s * 0.12, s * 0.08); } // scope
  if (/lmg/.test(cls)) { ctx.fillRect(x0 + len * 0.3, y + s * 0.02, s * 0.14, s * 0.12); }              // box mag
  if (/shotgun|pump|sawnoff/.test(cls)) { ctx.lineWidth = s * 0.08; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); } // thick
  if (/pistol|autopistol|handcannon/.test(cls)) { ctx.beginPath(); ctx.moveTo(x1 - len * 0.1, y); ctx.lineTo(x1 - len * 0.18, y + s * 0.16); ctx.stroke(); }
}

/** Ability pictogram: cloud (smoke), slab (wall), hazard ring (area), burst (flash), orb. */
function drawAbility(ctx: CanvasRenderingContext2D, kind: AbilityKind, s: number): void {
  const c = s / 2, r = s * 0.28;
  ctx.fillStyle = 'rgba(16,22,30,0.82)';
  ctx.beginPath(); ctx.arc(c, c, s * 0.44, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff'; ctx.lineWidth = s * 0.05;
  switch (kind) {
    case 'smoke': for (const [dx, dy, rr] of [[-0.12, 0.04, 0.6], [0.12, 0.04, 0.6], [0, -0.08, 0.7], [0, 0.12, 0.8]] as const) { ctx.beginPath(); ctx.arc(c + s * dx, c + s * dy, r * rr, 0, Math.PI * 2); ctx.stroke(); } break;
    case 'wall': ctx.strokeRect(c - s * 0.22, c - s * 0.22, s * 0.44, s * 0.44); ctx.beginPath(); ctx.moveTo(c - s * 0.22, c); ctx.lineTo(c + s * 0.22, c); ctx.moveTo(c, c - s * 0.22); ctx.lineTo(c, c + s * 0.22); ctx.stroke(); break;
    case 'area': ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.stroke(); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.beginPath(); ctx.moveTo(c + Math.cos(a) * r, c + Math.sin(a) * r); ctx.lineTo(c + Math.cos(a) * r * 1.4, c + Math.sin(a) * r * 1.4); ctx.stroke(); } break;
    case 'flash': for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; ctx.beginPath(); ctx.moveTo(c + Math.cos(a) * r * 0.4, c + Math.sin(a) * r * 0.4); ctx.lineTo(c + Math.cos(a) * r * 1.3, c + Math.sin(a) * r * 1.3); ctx.stroke(); } break;
    case 'orb': ctx.beginPath(); ctx.arc(c, c, r * 0.8, 0, Math.PI * 2); ctx.fill(); break;
  }
}

/** A sprite for an icon handle (its own texture view so UVs are independent). */
export function spriteFromHandle(h: IconHandle, color: number): THREE.Sprite {
  const view = h.texture.clone(); view.needsUpdate = true;
  view.offset.set(h.uv.offset[0], h.uv.offset[1]); view.repeat.set(h.uv.repeat[0], h.uv.repeat[1]);
  return new THREE.Sprite(new THREE.SpriteMaterial({ map: view, transparent: true, depthWrite: false, color, fog: false }));
}
/** Point an existing sprite at a new handle, swapping the texture when the provider's image differs. */
export function retargetToHandle(sprite: THREE.Sprite, h: IconHandle): void {
  const mat = sprite.material as THREE.SpriteMaterial;
  if (!mat.map || mat.map.image !== h.texture.image) { mat.map?.dispose(); const view = h.texture.clone(); view.needsUpdate = true; mat.map = view; mat.needsUpdate = true; }
  mat.map!.offset.set(h.uv.offset[0], h.uv.offset[1]); mat.map!.repeat.set(h.uv.repeat[0], h.uv.repeat[1]);
}

// ── per-figure readability group (ring + agent glyph + weapon badge) ────────────────────────────

const RING_GEO = new THREE.RingGeometry(0.42, 0.52, 28);

/**
 * Overlay attached to one operator's group: a flat team-colour ground ring, an agent/role glyph
 * billboard over the head, and a small held-weapon badge beside it. Greys out on death. Draw calls:
 * ring 1 + glyph 1 + weapon 1 = 3, all sharing the atlas image.
 */
export class FigureOverlay {
  readonly group = new THREE.Group();
  private readonly ring: THREE.Mesh;
  private readonly glyph: THREE.Sprite;
  private readonly weapon: THREE.Sprite;
  private role: Role;
  private agentId: string | undefined;
  private weaponCls: WeaponClass = 'rifle';
  private dead = false;
  private readonly provider: IconProvider;
  private readonly color: number;

  constructor(provider: IconProvider, color: number, role: Role) {
    this.provider = provider;
    this.color = color;
    this.role = role;
    this.ring = new THREE.Mesh(RING_GEO, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    this.ring.rotation.x = -Math.PI / 2; this.ring.position.y = 0.03;
    this.glyph = spriteFromHandle(provider.agent(undefined, role), 0xffffff);
    this.glyph.scale.set(0.5, 0.5, 1); this.glyph.position.set(0, 2.35, 0);
    this.weapon = spriteFromHandle(provider.weapon(this.weaponCls), this.color);
    this.weapon.scale.set(0.34, 0.34, 1); this.weapon.position.set(0, 1.98, 0);
    this.group.add(this.ring, this.glyph, this.weapon);
  }

  /** Set the agent (icon) this figure shows; the default provider keys by role. */
  setAgent(agentId: string | undefined, role: Role): void {
    if (agentId === this.agentId && role === this.role) return;
    this.agentId = agentId; this.role = role;
    retargetToHandle(this.glyph, this.provider.agent(agentId, role));
  }
  setRole(role: Role): void { this.setAgent(this.agentId, role); }
  setWeapon(cls: WeaponClass): void { if (cls !== this.weaponCls) { this.weaponCls = cls; retargetToHandle(this.weapon, this.provider.weapon(cls)); } }
  setDead(dead: boolean): void {
    if (dead === this.dead) return;
    this.dead = dead;
    const grey = dead ? 0x6a6f75 : 0xffffff;
    (this.glyph.material as THREE.SpriteMaterial).color.setHex(grey);
    (this.weapon.material as THREE.SpriteMaterial).color.setHex(dead ? 0x6a6f75 : this.color);
    (this.ring.material as THREE.MeshBasicMaterial).color.setHex(dead ? 0x3a3d42 : this.color);
    this.weapon.visible = !dead;
  }

  dispose(): void {
    (this.ring.material as THREE.Material).dispose();
    (this.glyph.material as THREE.SpriteMaterial).map?.dispose(); (this.glyph.material as THREE.Material).dispose();
    (this.weapon.material as THREE.SpriteMaterial).map?.dispose(); (this.weapon.material as THREE.Material).dispose();
  }
}
