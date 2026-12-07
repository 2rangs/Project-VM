// PixiJS stage for the live match screen. ONE Application (one canvas, one WebGL context) is
// created when the screen opens and lives until it closes; both view modes draw into it through
// "views" — rectangles of the canvas with their own camera:
//
//   tactical map  → 1 view  (whole map, north up, the team's picture)
//   team cams     → 6 views (5 × follow one player, rotated so they look up; 1 × team picture)
//
// Switching modes or focusing a monitor only changes the view list; no scene is rebuilt.
// Per frame the stage clears and redraws a handful of Graphics and repositions pooled Text
// objects — display objects are created once per view and reused.
//
// Pure presentation: it draws a Frame (src/renderer/matchday/frame.ts) and never decides what
// a team or player knows.
import { Application, Assets, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import type { CoordinateTransform } from '@pv/replay-engine';
import type { NavModel, Vec3 } from '../../matchday/nav.ts';
import type { Frame, FrameEnemy, FrameUnit } from '../../matchday/frame.ts';
import { findPlayer, formationOffset } from '../../matchday/timeline.ts';
import { PERCEPTION } from '../../matchday/visibility.ts';
import { C, FONT } from '../../matchday/theme.ts';
import { paletteFor } from './map-visuals-data.ts';

/** Effect-family colours for a HEARD ability cast on the 2D map (utility-intel). */
const HEARD_ABILITY_COLOR: Record<string, number> = {
  smoke: 0x9aa7b4, flash: 0xf5f0c0, recon: 0x4bd6e3, molly: 0xff7a3c, wall: 0x6fdc8c,
  concuss: 0xb98cff, slow: 0x6aa8ff, trap: 0xf2b54c, decoy: 0xd08cff, suppress: 0xff6ba0,
};
import type { NavDebugFrame, Roadmap } from '../../matchday/navdebug.ts';
import { HeadingSmoother } from '../../matchday/heading.ts';
import type { MapTraversal } from '../../../shared/ipc.ts';
import { buildWalkIndex, maskFloor, maskFromRgba, sightClip, sightFan, unitsPerPixel, type FloorTest, type WalkIndex } from '../../matchday/sightline.ts';
import { abilityKindOf, roleForSlot, type Role } from './models.ts';
import { compOf, flatAgent, type MatchComps } from '../../matchday/comps.ts';
import { AGENT_KITS } from '../../matchday/agent-kits.ts';
import { resolveAbility } from './ability-data-bundle.ts';
import type { AbilityIcons2D } from './ability-icons-2d.ts';
import { abilityVisual, easeOut, envelope, flashTint, SHAPE_ORDER, type AbilityVisual, type FxLook } from './ability-visual.ts';
import { blindAt, revealsAt } from '../../matchday/blind.ts';
import { displayPos, type AbilityUse } from '../../matchday/timeline.ts';

/** The 2D border pattern for an effect look (drawAbilityDisc's texture families). */
const TEXTURE_2D: Partial<Record<FxLook, string>> = {
  gas: 'toxic', acid: 'toxic', water: 'water', fire: 'fire', cosmic: 'nebula', electric: 'cage', ice: 'ice', nano: 'cage', shock: 'wind', smoke: 'shadow',
};

export interface StageView {
  readonly key: string;
  readonly x: number; readonly y: number; readonly w: number; readonly h: number;
  /** Player id to follow (monitor), or null for the team picture. */
  readonly followId: string | null;
  /** 'full' labels every zone and player; 'compact' only what matters in a small tile. */
  readonly detail: 'full' | 'compact';
}

export interface StageOptions {
  readonly showBelief: boolean;
  /** Player the coach picked (keys 1–5 / roster click): a pulsing ring keeps them findable. */
  readonly highlightId?: string | null;
  /**
   * Developer view: the navigation debug overlay — the walkable floor as the engine's roadmap
   * knows it, the zone graph with connected / unconnected zones, and (with `navDebug`) each
   * player's destination, planned waypoints, walked trace, replans and path failures.
   */
  readonly showGraph: boolean;
  /** What the navigation layer planned for the viewed team at this instant (see navdebug.ts). */
  readonly navDebug?: NavDebugFrame | null;
  /** Display name for an engine player id in the current round. */
  readonly nameOf: (id: string) => string;
}

interface Camera { cx: number; cy: number; cu: number; cv: number; scale: number; rot: number; cos: number; sin: number }

const TEX = 1024; // nominal map texture size; the real size is read from the texture

class ViewNode {
  readonly root = new Container();
  readonly clip = new Graphics();
  readonly mapDim = new Sprite();
  readonly mapLit = new Sprite();
  readonly litMask = new Graphics();
  /**
   * Navigation debug, static part, redrawn only when the camera changes. `floor` is the walkable
   * surface: drawn opaque and flattened to one texture, so overlapping corridors give ONE even
   * tint whose edge is the outline of the floor. `road` is the roadmap and zone graph on top.
   */
  readonly floor = new Graphics();
  readonly road = new Graphics();
  roadSig = '';
  /** Static zone backdrop drawn when no map image is installed — cached per camera, not per frame. */
  readonly schematic = new Graphics();
  schematicSig = '';
  readonly under = new Graphics();
  readonly over = new Graphics();
  /** Pooled real per-skill ability icons (valorant-api textures), above the ability shapes. */
  readonly abilityIconLayer = new Container();
  readonly labels = new Container();
  private readonly pool = new Map<string, Text>();
  private used = new Set<string>();
  private readonly sprites = new Map<string, Sprite>();
  private usedSprites = new Set<string>();

  constructor(readonly resolution: number) {
    this.root.addChild(this.clip, this.mapDim, this.litMask, this.mapLit, this.schematic, this.floor, this.road, this.under, this.over, this.abilityIconLayer, this.labels);
    this.floor.alpha = 0.3;
    this.floor.visible = false;
    this.root.mask = this.clip;
    this.mapLit.mask = this.litMask;
    this.mapDim.alpha = 0.3;
    this.mapLit.alpha = 0.95;
  }

  beginLabels(): void { this.used = new Set(); this.usedSprites = new Set(); }
  endLabels(): void {
    for (const [k, t] of this.pool) t.visible = this.used.has(k);
    for (const [k, s] of this.sprites) s.visible = this.usedSprites.has(k);
  }

  /** Place a pooled ability icon sprite (shares the texture; one display object per ability instance). */
  abilityIcon(key: string, texture: Texture, x: number, y: number, size: number, alpha: number): void {
    let s = this.sprites.get(key);
    if (!s) { s = new Sprite(texture); s.anchor.set(0.5); this.sprites.set(key, s); this.abilityIconLayer.addChild(s); }
    if (s.texture !== texture) s.texture = texture;
    const w = texture.width || 1;
    s.scale.set(size / w);
    s.position.set(Math.round(x), Math.round(y));
    s.alpha = alpha;
    this.usedSprites.add(key);
  }

  label(key: string, text: string, x: number, y: number, size: number, fill: number, alpha = 1, anchorX = 0.5, anchorY = 0.5): void {
    let t = this.pool.get(key);
    if (!t) {
      t = new Text({ text, style: { fontFamily: FONT, fontSize: size, fill, fontWeight: '700', letterSpacing: 0.5 }, resolution: this.resolution });
      this.pool.set(key, t);
      this.labels.addChild(t);
    }
    if (t.text !== text) t.text = text;
    if (t.style.fontSize !== size) t.style.fontSize = size;
    if (t.style.fill !== fill) t.style.fill = fill;
    t.anchor.set(anchorX, anchorY);
    t.position.set(Math.round(x), Math.round(y));
    t.alpha = alpha;
    this.used.add(key);
  }
}

export class MatchStage {
  private app = new Application();
  private ready = false;
  private destroyed = false;
  private nodes = new Map<string, ViewNode>();
  private texture: Texture | null = null;
  private zoneBox = { u0: 0, v0: 0, u1: 1, v1: 1 };
  private roadmap: Roadmap | null = null;
  /** Walkable floor for the sight fans (cone runs to the wall, as the engine's detection does). */
  private walk: WalkIndex | null = null;
  /** Sight mask from the minimap image (walls = transparent / outlines); preferred over the roadmap floor. */
  private sightMask: { test: FloorTest; step: number } | null = null;
  private readonly fanCache = new Map<string, { k: string; pts: Array<{ x: number; y: number }> }>();
  private readonly heading = new HeadingSmoother();
  /** Optional real per-skill ability icons (valorant-api); without it the ability layer uses glyphs only. */
  private abilityIcons: AbilityIcons2D | null = null;
  setAbilityIcons(icons: AbilityIcons2D | null): void { this.abilityIcons = icons; }
  /** Both teams' agents (matchday/comps.ts): a token's role glyph is its agent's real role. */
  private comps: MatchComps | null = null;
  setTeamComps(comps: MatchComps | null): void { this.comps = comps; }
  private roleOf(team: 'A' | 'B', slot: number): Role {
    const r = AGENT_KITS[flatAgent(compOf(this.comps, team)[slot - 1] ?? '')]?.role;
    return r ? (r.toLowerCase() as Role) : roleForSlot(slot);
  }

  /** The engine's navigation roadmap, for the developer overlay. */
  setRoadmap(roadmap: Roadmap | null): void {
    this.roadmap = roadmap;
    this.walk = roadmap ? buildWalkIndex(roadmap) : null;
    this.fanCache.clear();
    for (const n of this.nodes.values()) n.roadSig = '';
  }

  private mapId = 'ascent';
  /** Which map's palette tints the no-image schematic fallback; match CamStage3D.setMapId. */
  setMapId(id: string): void { if (id && id.toLowerCase() !== this.mapId) { this.mapId = id.toLowerCase(); for (const n of this.nodes.values()) n.schematicSig = ''; } }

  /** Gameplay traversal links drawn persistently on the 2D map (teleporter / zipline / rope / jump). */
  private traversals: readonly MapTraversal[] = [];
  setTraversals(list: readonly MapTraversal[] | null | undefined): void { this.traversals = list ?? []; }

  constructor(private readonly nav: NavModel, private readonly transform: CoordinateTransform) {
    let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
    for (const z of nav.zones) {
      const { u, v } = this.project(z.position);
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    if (Number.isFinite(u0)) this.zoneBox = { u0, v0, u1, v1 };
  }

  async init(mount: HTMLElement, opts?: { dprMax?: number; antialias?: boolean }): Promise<void> {
    await this.app.init({
      width: Math.max(1, mount.clientWidth), height: Math.max(1, mount.clientHeight),
      backgroundAlpha: 0, antialias: opts?.antialias ?? true, autoDensity: true,
      // No free-running ticker: the playback loop updates the scene and then draws it (render()),
      // so every displayed frame holds that frame's positions — no doubled or skipped frames.
      autoStart: false,
      // Cap the pixel ratio to the graphics quality (low pins it at 1): a HiDPI office laptop then
      // rasterises the map at 1×, not 4× the pixels, which is most of the 2D cost on weak graphics.
      resolution: Math.min(opts?.dprMax ?? 2, globalThis.devicePixelRatio || 1),
    });
    if (this.destroyed) { try { this.app.destroy(true); } catch { /* noop */ } return; }
    mount.appendChild(this.app.canvas);
    this.ready = true;
  }

  get isReady(): boolean { return this.ready; }

  resize(w: number, h: number): void {
    if (this.ready && w > 0 && h > 0) { this.app.renderer.resize(w, h); this.app.render(); }
  }

  /** Load the map image; without it the stage draws the zone schematic on its own. */
  async setMap(url: string | null): Promise<boolean> {
    if (!url) return false;
    try {
      const tex = await Assets.load({ src: url, loadParser: 'loadTextures' });
      if (this.destroyed) return false;
      this.texture = tex as Texture;
      void this.buildSightMask(url);
      for (const n of this.nodes.values()) { n.mapDim.texture = this.texture; n.mapLit.texture = this.texture; }
      if (this.ready) this.app.render();
      return true;
    } catch { return false; }
  }

  destroy(): void {
    this.destroyed = true;
    if (this.ready) { try { this.app.destroy(true, { children: true }); } catch { /* noop */ } }
    this.ready = false;
  }

  // ── geometry ───────────────────────────────────────────────────────────────────────────

  private project(p: Vec3): { u: number; v: number } {
    const t = this.transform;
    return { u: p.y * t.xMultiplier + t.xScalarToAdd, v: p.x * t.yMultiplier + t.yScalarToAdd };
  }
  private toScreen(cam: Camera, p: Vec3): { x: number; y: number } {
    const { u, v } = this.project(p);
    const du = (u - cam.cu) * cam.scale, dv = (v - cam.cv) * cam.scale;
    return { x: cam.cx + du * cam.cos - dv * cam.sin, y: cam.cy + du * cam.sin + dv * cam.cos };
  }
  /** World units → pixels for this camera. */
  private px(cam: Camera, units: number): number { return units * Math.abs(this.transform.xMultiplier) * cam.scale; }
  /** Screen angle (radians) of a world heading. */
  private screenAngle(cam: Camera, headingRad: number): number {
    const du = Math.sin(headingRad) * this.transform.xMultiplier;
    const dv = Math.cos(headingRad) * this.transform.yMultiplier;
    return Math.atan2(dv, du) + cam.rot;
  }

  private cameraFor(view: StageView, frame: Frame | null): Camera {
    const cx = view.x + view.w / 2;
    const unit = view.followId ? frame?.units.find((u) => u.id === view.followId) : undefined;
    if (unit) {
      // Monitor: the player sits in the lower third looking up; ~52 m of map fit the height.
      // The radar turns with the player's eased heading, not the engine's snapping one.
      const scale = view.h / (5200 * Math.abs(this.transform.xMultiplier));
      const heading = this.heading.get(`${view.key}:${unit.id}`, unit.facingRad, frame!.tMs);
      const du = Math.sin(heading) * this.transform.xMultiplier;
      const dv = Math.cos(heading) * this.transform.yMultiplier;
      const rot = -Math.PI / 2 - Math.atan2(dv, du);
      const { u, v } = this.project(unit.pose.pos);
      return { cx, cy: view.y + view.h * 0.7, cu: u, cv: v, scale, rot, cos: Math.cos(rot), sin: Math.sin(rot) };
    }
    const b = this.zoneBox;
    const pad = 0.055;
    const bw = b.u1 - b.u0 + pad * 2, bh = b.v1 - b.v0 + pad * 2;
    const scale = Math.min(view.w / bw, view.h / bh);
    return { cx, cy: view.y + view.h / 2, cu: (b.u0 + b.u1) / 2, cv: (b.v0 + b.v1) / 2, scale, rot: 0, cos: 1, sin: 0 };
  }

  // ── frame ──────────────────────────────────────────────────────────────────────────────

  render(frame: Frame | null, views: readonly StageView[], opts: StageOptions): void {
    if (!this.ready) return;
    const keep = new Set(views.map((v) => v.key));
    for (const [key, node] of this.nodes) {
      if (!keep.has(key)) { this.app.stage.removeChild(node.root); node.root.destroy({ children: true }); this.nodes.delete(key); }
    }
    for (const view of views) {
      let node = this.nodes.get(view.key);
      if (!node) {
        node = new ViewNode(this.app.renderer.resolution);
        if (this.texture) { node.mapDim.texture = this.texture; node.mapLit.texture = this.texture; }
        this.nodes.set(view.key, node);
        this.app.stage.addChild(node.root);
      }
      this.drawView(node, view, frame, opts);
    }
    this.app.render();
  }

  private drawView(node: ViewNode, view: StageView, frame: Frame | null, opts: StageOptions): void {
    const cam = this.cameraFor(view, frame);
    const { nav } = this;
    const compact = view.detail === 'compact';
    const follow = view.followId ? frame?.units.find((u) => u.id === view.followId) ?? null : null;
    const lost = !!follow && !follow.pose.alive;
    const t = frame?.tMs ?? 0;

    node.clip.clear().rect(view.x, view.y, view.w, view.h).fill(0xffffff);

    const hasMap = !!this.texture;
    for (const s of [node.mapDim, node.mapLit]) {
      s.visible = hasMap;
      if (!hasMap) continue;
      const size = this.texture!.width || TEX;
      s.pivot.set(cam.cu * size, cam.cv * size);
      s.position.set(cam.cx, cam.cy);
      s.rotation = cam.rot;
      s.scale.set(cam.scale / size);
    }
    node.mapDim.alpha = lost ? 0.14 : 0.3;
    node.mapLit.visible = hasMap && !lost;

    const under = node.under.clear();
    const over = node.over.clear();
    const lit = node.litMask.clear();
    node.beginLabels();

    // Navigation debug (developer view). Static part: the walkable floor as the roadmap knows it
    // and the zone graph. The zone graph's links are straight lines between zone centres — they
    // are adjacency, not routes; the routes are the roadmap underneath.
    this.drawRoad(node, cam, opts.showGraph && !view.followId);
    this.drawSchematic(node, cam, !hasMap);
    // Persistent gameplay traversal links (teleporter / zipline / rope / jump) on the full map.
    if (!compact) this.drawTraversals(node, over, cam);

    const units = frame?.units ?? [];
    const scope: readonly FrameUnit[] = follow ? [follow] : units;
    const relevant = new Set<string>();

    // vision: what the units in scope are watching lights the map up
    let anyLit = false;
    for (const u of scope) {
      if (!u.pose.alive) continue;
      const p = this.toScreen(cam, u.pose.pos);
      lit.circle(p.x, p.y, this.px(cam, 420)).fill(0xffffff);
      anyLit = true;
      for (const zid of u.view.watched) {
        const z = nav.zone(zid); if (!z) continue;
        relevant.add(zid);
        const q = this.toScreen(cam, z.position);
        const r = this.px(cam, 520);
        lit.circle(q.x, q.y, r).fill(0xffffff);
        under.circle(q.x, q.y, r).fill({ color: C.ally, alpha: 0.05 }).stroke({ color: C.ally, width: 1, alpha: 0.18 });
      }
      // the 110° cone the engine uses for detection
      const a = this.screenAngle(cam, u.facingRad);
      const half = (PERCEPTION.halfFovDeg * Math.PI) / 180;
      const fan = this.sightFanFor(u, half);
      if (fan) {
        // to the wall: the fan follows the floor until it ends (no range limit, like the engine)
        under.moveTo(p.x, p.y); lit.moveTo(p.x, p.y);
        for (const q of fan) { const sq = this.toScreen(cam, { x: q.x, y: q.y, z: u.pose.pos.z }); under.lineTo(sq.x, sq.y); lit.lineTo(sq.x, sq.y); }
        under.closePath().fill({ color: C.ally, alpha: follow ? 0.1 : 0.07 });
        lit.closePath().fill(0xffffff);
      } else {
        const r = this.px(cam, follow ? 1500 : 1000);
        under.moveTo(p.x, p.y).arc(p.x, p.y, r, a - half, a + half).closePath().fill({ color: C.ally, alpha: follow ? 0.1 : 0.07 });
        lit.moveTo(p.x, p.y).arc(p.x, p.y, r, a - half, a + half).closePath().fill(0xffffff);
      }
    }
    if (!anyLit) lit.rect(0, 0, 1, 1).fill(0xffffff); // keep the mask non-empty

    // belief heat (team picture only)
    if (frame && opts.showBelief && !follow) {
      for (const b of frame.belief) {
        const z = nav.zone(b.zone); if (!z) continue;
        const p = this.toScreen(cam, z.position);
        under.circle(p.x, p.y, this.px(cam, 380 + b.p * 420)).fill({ color: C.enemy, alpha: 0.07 + b.p * 0.2 });
      }
    }

    // utility-intel: outline the zones the IGL's hypothesis rests on (evidence highlight)
    if (frame?.hypothesis) {
      for (const zid of frame.hypothesis.evidenceZones) {
        const z = nav.zone(zid); if (!z) continue;
        const p = this.toScreen(cam, z.position);
        under.circle(p.x, p.y, this.px(cam, 300)).stroke({ color: C.ally, width: 1, alpha: 0.35 });
      }
    }

    // sound cues: pulsing rings at the zone the sound was localised to
    const sounds = follow ? (lost ? [] : follow.view.sounds) : frame?.sounds ?? [];
    for (const s of sounds) {
      // every cue fades: footsteps are a moment (1.5 s), louder cues linger a little longer (3 s)
      const life = s.kind === 'footstep' ? 1500 : 3000;
      if (s.ageMs > life) continue;
      const z = nav.zone(s.zone); if (!z) continue;
      relevant.add(s.zone);
      const p = this.toScreen(cam, z.position);
      const fade = 1 - s.ageMs / life;
      const base = compact ? 9 : 12;
      // a HEARD ability cast (utility-intel): an effect-coloured diamond inside a dashed ring, its
      // alpha the cue's confidence — "inferred from sound", visually distinct from deployed utility.
      if (s.kind === 'abilityCast') {
        const col = HEARD_ABILITY_COLOR[s.abilityKind ?? ''] ?? C.sound;
        const a = Math.max(0.3, Math.min(1, (s.confidence ?? 0.4) / 0.42)) * fade;
        const r = base * 0.9;
        for (let i = 0; i < 10; i++) { // dashed ring
          const a0 = (i / 10) * Math.PI * 2, a1 = a0 + Math.PI / 12;
          over.moveTo(p.x + Math.cos(a0) * (r + 3), p.y + Math.sin(a0) * (r + 3)).lineTo(p.x + Math.cos(a1) * (r + 3), p.y + Math.sin(a1) * (r + 3)).stroke({ color: col, width: 1.3, alpha: 0.7 * a });
        }
        over.poly([p.x, p.y - r, p.x + r, p.y, p.x, p.y + r, p.x - r, p.y]).fill({ color: col, alpha: a }); // effect diamond
        continue;
      }
      // masked cues (drowned out by louder gunfire) are drawn fainter and thinner; a defuse tap / spike
      // sound uses the spike colour so it reads as the objective, not a footstep
      const masked = s.masked === true;
      const ring = s.kind === 'spikeDefuse' || s.kind === 'spikePlant' ? C.enemy : C.sound;
      for (let i = 0; i < 2; i++) {
        const ph = ((t / 900 + i * 0.5) % 1 + 1) % 1;
        over.circle(p.x, p.y, base + ph * base * 1.7).stroke({ color: ring, width: masked ? 1 : 1.5, alpha: (1 - ph) * (masked ? 0.3 : 0.8) * fade });
      }
      if (masked) over.moveTo(p.x - base * 0.6, p.y + base * 0.6).lineTo(p.x + base * 0.6, p.y - base * 0.6).stroke({ color: C.sound, width: 1.5, alpha: 0.6 });
      if (s.kind === 'gunfire') {
        const r = base * 0.75;
        over.poly([p.x, p.y - r, p.x + r * 0.3, p.y - r * 0.3, p.x + r, p.y, p.x + r * 0.3, p.y + r * 0.3, p.x, p.y + r, p.x - r * 0.3, p.y + r * 0.3, p.x - r, p.y, p.x - r * 0.3, p.y - r * 0.3]).fill({ color: C.sound, alpha: fade });
      } else {
        over.roundRect(p.x - 5, p.y - 4, 4, 8, 2).fill({ color: C.sound, alpha: 0.95 });
        over.roundRect(p.x + 1, p.y - 2, 4, 8, 2).fill({ color: C.sound, alpha: 0.95 });
      }
    }

    // deployed utility (smokes / walls / mollies): our team's always, an enemy's only while that
    // caster is visible — drawn under the players, styled per agent, sized by the game-data radius.
    if (frame) this.drawAbilities(node, over, cam, frame, follow, compact, t);

    if (frame && !lost) {
      const round = frame.round;
      // kill markers — the kill feed is public, and a kill happens in front of both players
      for (const k of frame.kills) {
        const victim = findPlayer(round, k.victimId);
        if (!victim || !k.pos) continue;
        const own = k.victimTeam === frame.team;
        if (own) continue; // our own dead are drawn with the units below
        const off = formationOffset(victim);
        const p = this.toScreen(cam, { x: k.pos.x + off.x, y: k.pos.y + off.y, z: k.pos.z });
        if (follow && !this.near(view, p)) continue;
        this.cross(over, p.x, p.y, compact ? 4 : 5, C.enemy, 0.55);
        const since = t - k.tMs;
        if (since < 700) over.circle(p.x, p.y, 8 + since / 28).stroke({ color: C.ink, width: 2, alpha: 1 - since / 700 });
      }

      // remembered sightings (team picture only — a monitor shows only what that player sees)
      if (!follow) {
        for (const g of frame.ghosts) {
          const p = this.toScreen(cam, g.pos);
          const alpha = Math.max(0.18, 0.75 * (1 - g.ageMs / PERCEPTION.memoryMs));
          this.diamond(over, p.x, p.y, compact ? 6 : 8).stroke({ color: C.enemy, width: 2, alpha });
          const secs = Math.round(g.ageMs / 1000);
          node.label(`g:${g.id}`, compact ? `${secs}s` : `${opts.nameOf(g.id)} · ${secs}s`, p.x, p.y + (compact ? 13 : 17), compact ? 10 : 11, C.enemy, Math.min(1, alpha + 0.2));
        }
      }

      // enemies in view
      const seen: readonly FrameEnemy[] = follow ? frame.seen.filter((e) => e.seenBy.includes(follow.id)) : frame.seen;
      for (const e of seen) {
        const p = this.toScreen(cam, e.pos);
        const r = compact && !follow ? 7 : 9;
        for (const id of e.seenBy) {
          if (follow && id !== follow.id) continue;
          const u = units.find((x) => x.id === id); if (!u) continue;
          const q = this.toScreen(cam, u.pose.pos);
          const duel = u.status.state === 'fighting' && u.status.opponentId === e.id;
          // Clip the contact line at the first wall in the floor model, so it never crosses a wall on
          // screen even where the engine's coarser line of sight counted the enemy as seen through it.
          const floor: FloorTest | WalkIndex | null = this.sightMask?.test ?? this.walk ?? null;
          const end = floor ? sightClip(floor, u.pose.pos, e.pos, this.sightMask ? { step: this.sightMask.step, maxMiss: 1, startGrace: 120 } : {}) : { x: e.pos.x, y: e.pos.y, clear: true };
          const pe = end.clear ? p : this.toScreen(cam, { x: end.x, y: end.y, z: e.pos.z });
          over.moveTo(q.x, q.y).lineTo(pe.x, pe.y).stroke({ color: duel ? C.ink : C.enemy, width: duel ? 2 : 1, alpha: duel ? 0.85 : 0.5 });
        }
        this.diamond(over, p.x, p.y, r).fill(C.enemy).stroke({ color: C.bg, width: 2 });
        node.label(`e:${e.id}`, opts.nameOf(e.id), p.x, p.y - r - 9, compact ? 10 : 12, C.enemy);
      }

      // spike
      const { plant, defuse } = round;
      const sp = frame.situation.spike;
      if (plant?.pos && (sp.phase === 'planted' || sp.phase === 'defusing' || sp.phase === 'defused' || sp.phase === 'detonated')) {
        const p = this.toScreen(cam, plant.pos);
        const r = compact ? 7 : 9;
        const remaining = sp.remainingMs ?? 0;
        const period = remaining < 10000 ? 450 : remaining < 20000 ? 800 : 1200;
        const ph = (t % period) / period;
        if (sp.phase !== 'defused') over.circle(p.x, p.y, r + ph * r * 2.2).stroke({ color: C.enemy, width: 2, alpha: (1 - ph) * 0.9 });
        this.hexagon(over, p.x, p.y, r).fill(sp.phase === 'defused' ? C.ally : C.spike).stroke({ color: C.bg, width: 2 });
        const ourDefuse = defuse && findPlayer(round, defuse.playerId)?.team === frame.team;
        if (sp.phase === 'defusing' && ourDefuse && sp.progress != null) {
          this.arc(over, p.x, p.y, r + 6, -Math.PI / 2, -Math.PI / 2 + sp.progress * Math.PI * 2).stroke({ color: C.ally, width: 3 });
        }
      }

      // own players
      for (const u of units) {
        const p = this.toScreen(cam, u.pose.pos);
        const me = follow?.id === u.id;
        const r = me ? 11 : compact ? 7 : 10;
        if (!u.pose.alive) {
          this.cross(over, p.x, p.y, compact ? 5 : 6, C.dead, 0.9);
          if (!compact) node.label(`n:${u.id}`, opts.nameOf(u.id), p.x, p.y + 15, 11, C.dead, 0.9);
          continue;
        }
        const a = this.screenAngle(cam, u.facingRad);
        over.moveTo(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r).lineTo(p.x + Math.cos(a) * (r + 9), p.y + Math.sin(a) * (r + 9)).stroke({ color: C.ally, width: 3 });
        if (u.status.state === 'fighting') {
          const lead = Math.min(1, Math.max(0, (t % 400) / 400));
          over.circle(p.x, p.y, r + 4 + lead * 5).stroke({ color: C.ink, width: 2, alpha: 1 - lead });
        }
        if (opts.highlightId === u.id && !follow) {
          const k = (t % 1200) / 1200;
          over.circle(p.x, p.y, r + 7 + k * 6).stroke({ color: C.ink, width: 2, alpha: 0.9 - k * 0.6 });
          over.circle(p.x, p.y, r + 5).stroke({ color: C.ink, width: 2, alpha: 0.95 });
        }
        over.circle(p.x, p.y, r).fill(follow && !me ? C.allyDeep : C.ally).stroke({ color: C.bg, width: 2 });
        this.roleMark(over, this.roleOf(frame.team, u.slot), p.x, p.y, r * 0.62, C.bg, 0.9); // original role glyph (the agent's real role) in the token
        if (u.pose.hopProgress != null && u.pose.toZone) {
          // On the way to another zone (zone-hop engine): no path is drawn — the destination is
          // ringed, and an arc around the player shows how far along they are.
          this.arc(over, p.x, p.y, r + 4, -Math.PI / 2, -Math.PI / 2 + u.pose.hopProgress * Math.PI * 2).stroke({ color: C.ink, width: 2, alpha: 0.9 });
          const dest = nav.zone(u.pose.toZone);
          if (dest) {
            const q = this.toScreen(cam, dest.position);
            const rr = this.px(cam, 360);
            for (let k = 0; k < 12; k += 2) this.arc(over, q.x, q.y, rr, (k / 12) * Math.PI * 2, ((k + 1) / 12) * Math.PI * 2).stroke({ color: C.ally, width: 2, alpha: 0.75 });
            relevant.add(dest.id);
          }
        }
        if ((u.status.state === 'planting' || u.status.state === 'defusing') && u.status.progress != null) {
          this.arc(over, p.x, p.y, r + 5, -Math.PI / 2, -Math.PI / 2 + u.status.progress * Math.PI * 2).stroke({ color: C.sound, width: 3 });
        }
        if (me) node.label(`s:${u.id}`, String(u.slot), p.x, p.y, 13, C.bg); // the followed player keeps a number; others read by role glyph
        if (!compact || me) node.label(`n:${u.id}`, opts.nameOf(u.id), p.x, p.y + r + 10, compact ? 10 : 12, C.ally);
        relevant.add(u.pose.zone);
      }
    } else if (frame && lost && follow) {
      const p = this.toScreen(cam, follow.pose.pos);
      this.cross(over, p.x, p.y, 9, C.dead, 0.9);
    }

    if (opts.showGraph && opts.navDebug && !follow && !lost) this.drawNavDebug(node, over, cam, opts.navDebug, opts.nameOf);

    // zone names
    for (const z of nav.zones) {
      if (compact && !relevant.has(z.id)) continue;
      const p = this.toScreen(cam, z.position);
      if (!this.near(view, p, 0)) continue;
      const on = relevant.has(z.id);
      // Landmarks stay legible at a glance: sites (plantable) biggest, then spawns / mid, the rest dim.
      const site = !!z.plantable || /site/i.test(z.zoneType ?? '');
      const key = site || /spawn|mid/i.test(z.zoneType ?? '');
      const size = (compact ? 9 : 10) + (site ? 3 : key ? 1 : 0);
      node.label(`z:${z.id}`, z.name.toUpperCase(), p.x, p.y - this.px(cam, 300) - 4, size, on || site ? C.ink : C.muted, lost ? 0.35 : site ? 1 : on ? 0.9 : key ? 0.7 : 0.5);
    }
    node.endLabels();
  }

  /** The static navigation layer of one view; rebuilt only when the camera (or the roadmap) changes. */
  /**
   * The zone backdrop shown when no map image is installed. The zones never move, so for the fixed
   * full-map camera this is drawn once and cached as a texture — on a played round it was re-filling
   * ~30 circles every frame (a large share of the 2D cost on weak graphics).
   */
  private drawSchematic(node: ViewNode, cam: Camera, on: boolean): void {
    const sig = on ? `${this.mapId},${cam.cx.toFixed(1)},${cam.cy.toFixed(1)},${cam.cu.toFixed(5)},${cam.cv.toFixed(5)},${cam.scale.toFixed(3)},${cam.rot.toFixed(4)}` : '';
    if (sig === node.schematicSig) return;
    node.schematicSig = sig;
    const g = node.schematic;
    if (g.isCachedAsTexture) g.cacheAsTexture(false);
    g.clear();
    g.visible = on;
    if (!on) return;
    // No official minimap image: lay down the map's own palette so the fallback reads as this map,
    // not a generic grey schematic. Plant sites take the site accent; other zones the floor tone.
    const pal = paletteFor(this.mapId);
    for (const z of this.nav.zones) {
      const p = this.toScreen(cam, z.position);
      g.circle(p.x, p.y, this.px(cam, 420)).fill({ color: z.plantable ? pal.site : pal.room, alpha: z.plantable ? 0.28 : 0.4 });
    }
    g.cacheAsTexture(true);
  }

  /** Short tag + whether a kind's path is a straight glide (rope/zipline) or a jump; teleporters warp. */
  private static traversalTag(kind: string): string {
    switch (kind) {
      case 'teleporter': return 'TP';
      case 'zipline': return 'ZIP';
      case 'rope': return 'ROPE';
      case 'jump': return 'JUMP';
      default: return kind.slice(0, 4).toUpperCase();
    }
  }

  /**
   * Gameplay traversal links on the 2D map: teleporters (warp, shown as a dotted link between the
   * two pads), ziplines/ropes (a solid glide line), jumps (a short hop). Drawn into `over` each
   * frame (a handful per map — ≤7 ropes on Split), with a kind tag at the entry and a direction
   * arrow (both ends when bidirectional). Endpoints are the roadmap's world units (game uu).
   */
  private drawTraversals(node: ViewNode, over: Graphics, cam: Camera): void {
    for (const tr of this.traversals) {
      const a = this.toScreen(cam, tr.from as unknown as Vec3);
      const b = this.toScreen(cam, tr.to as unknown as Vec3);
      const glide = tr.kind === 'zipline' || tr.kind === 'rope' || tr.kind === 'jump';
      if (glide) {
        over.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ color: C.link, width: 2, alpha: 0.8 });
      } else {
        // teleporter: a dotted link (the player warps, so it is not a walked path)
        const n = 9;
        for (let i = 0; i < n; i += 2) {
          const t0 = i / n, t1 = (i + 1) / n;
          over.moveTo(a.x + (b.x - a.x) * t0, a.y + (b.y - a.y) * t0)
            .lineTo(a.x + (b.x - a.x) * t1, a.y + (b.y - a.y) * t1)
            .stroke({ color: C.link, width: 2, alpha: 0.75 });
        }
      }
      // endpoints: entry a filled pad, exit a ring; arrowhead(s) show the direction(s) of travel
      over.circle(a.x, a.y, 4).fill({ color: C.link, alpha: 0.95 });
      over.circle(b.x, b.y, 4).stroke({ color: C.link, width: 2, alpha: 0.95 });
      this.arrowHead(over, a, b, C.link);
      if (tr.bidirectional) this.arrowHead(over, b, a, C.link);
      // kind tag just off the entry pad
      node.label(`tr:${tr.id}`, MatchStage.traversalTag(tr.kind), a.x, a.y - 10, 9, C.link, 0.95);
    }
  }

  /**
   * Deployed utility on the 2D map. Each use is classified from game-data (resolveAbility): the kind
   * picks the shape (smoke/area = a sized disc, wall = an oriented slab), the per-agent style picks the
   * colour and border pattern, and the game-data radius / duration size and fade it. A real per-skill
   * icon (valorant-api) sits on top when loaded, else a small kind glyph.
   */
  private drawAbilities(node: ViewNode, over: Graphics, cam: Camera, frame: Frame, follow: FrameUnit | null, compact: boolean, t: number): void {
    const uses = frame.round.abilities ?? [];
    // a flashed player of ours: a white halo on the token while the white-out lasts (in sync with the cams' wash)
    for (const u of frame.units) {
      if (!u.pose.alive) continue;
      const b = blindAt(uses, u.id, t);
      if (!b) continue;
      const p = this.toScreen(cam, u.pose.pos);
      over.circle(p.x, p.y, compact ? 9 : 12).fill({ color: 0xffffff, alpha: 0.55 * b.level }).stroke({ color: flashTint(b.agent).rim, width: 2, alpha: 0.9 * b.level });
    }
    if (!uses.length) return;
    // enemies our recon revealed: a red ping where they are, pulsing, for the reveal's length
    const reveals = revealsAt(uses, new Set(frame.units.map((u) => u.id)), t);
    for (const [id, rv] of reveals) {
      const p = frame.round.players.find((x) => x.id === id);
      if (!p || (p.deathMs != null && p.deathMs <= t)) continue;
      const q = this.toScreen(cam, displayPos(p, t));
      const fade = Math.min(1, rv.leftMs / 400);
      const ph = ((rv.lifeMs - rv.leftMs) % 700) / 700;
      const d = compact ? 6 : 8;
      over.poly([q.x, q.y - d, q.x + d, q.y, q.x, q.y + d, q.x - d, q.y]).fill({ color: 0xff3b3b, alpha: 0.9 * fade }).stroke({ color: 0xffffff, width: 1.5, alpha: 0.9 * fade });
      over.circle(q.x, q.y, d + 4 + ph * 12).stroke({ color: 0xff3b3b, width: 2, alpha: (1 - ph) * 0.8 * fade });
      if (rv.from) { const f = this.toScreen(cam, rv.from); over.moveTo(f.x, f.y).lineTo(q.x, q.y).stroke({ color: 0xff3b3b, width: 1, alpha: 0.35 * fade }); }
    }
    const rn = frame.round.roundNum;
    if (rn !== this.util2dRound) { this.util2dRound = rn; this.util2dVis.clear(); this.util2dSeen.clear(); }
    const ourIds = new Set(frame.units.map((u) => u.id));
    const seenIds = new Set(frame.seen.map((e) => e.id));
    // ground effects first, smokes over them, flash pops on top
    const live: Array<{ a: AbilityUse; i: number; vis: AbilityVisual; age: number }> = [];
    uses.forEach((a, i) => {
      if (!a.pos) return;
      const age = t - a.tMs;
      if (age < -1500) return;
      const key = `${rn}:${i}`;
      let vis = this.util2dVis.get(key);
      if (!vis) {
        const res = resolveAbility(a.abilityId, undefined, abilityKindOf(a.abilityId));
        const caster = frame.units.find((u) => u.id === a.playerId);
        vis = abilityVisual({ abilityId: a.abilityId, at: a.pos, from: a.from ?? null, wall: a.wall ?? null, durationMs: a.durationMs ?? null, ...(caster ? { facingRad: caster.facingRad } : {}) }, res.info, res.kind, res.style, res.radiusM, res.lifeMs);
        this.util2dVis.set(key, vis);
      }
      if (age < vis.startMs || age >= vis.endMs) return;
      if (!ourIds.has(a.playerId) && !this.util2dSeen.has(key)) {
        // enemy utility: once the team has seen it (caster in view, or one of ours at its edge) — sticky
        const near = (vis.shape === 'wall' ? 6 : vis.radiusM + 8) * 100;
        if (!seenIds.has(a.playerId) && !frame.units.some((u) => u.pose.alive && Math.hypot(u.pose.pos.x - vis!.at.x, u.pose.pos.y - vis!.at.y) < near)) return;
        this.util2dSeen.add(key);
      }
      live.push({ a, i, vis, age });
    });
    live.sort((x, y) => SHAPE_ORDER[x.vis.shape] - SHAPE_ORDER[y.vis.shape]);
    for (const { i, vis, age } of live) {
      const env = envelope(vis, age);
      const p = this.toScreen(cam, vis.at);
      if (env.flight >= 0) { // in the air: the throw's dot runs from the caster to the landing
        if (vis.from) {
          const q = this.toScreen(cam, vis.from), f = env.flight;
          const x = q.x + (p.x - q.x) * f, y = q.y + (p.y - q.y) * f;
          const tx = q.x + (p.x - q.x) * Math.max(0, f - 0.25), ty = q.y + (p.y - q.y) * Math.max(0, f - 0.25);
          over.moveTo(tx, ty).lineTo(x, y).stroke({ color: vis.edge, width: 1.5, alpha: 0.6 });
          over.circle(x, y, 2.5).fill({ color: vis.shape === 'flash' ? 0xffffff : vis.edge, alpha: 0.95 });
        }
        continue;
      }
      const fade = env.alpha;
      const st = { color: vis.color, edge: vis.edge, texture: TEXTURE_2D[vis.look] ?? 'plain', opacity: vis.shape === 'smoke' ? 0.8 : 0.45 };
      const rr = this.px(cam, vis.radiusM * 100);
      let icon = p, iconR = rr;
      switch (vis.shape) {
        case 'smoke': {
          const r = Math.max(4, rr * (0.25 + 0.75 * easeOut(env.grow)) * (0.9 + 0.1 * fade));
          this.drawAbilityDisc(over, p, r, 'smoke', st, fade * Math.min(1, env.grow * 3), t);
          // remaining life: a thin arc that unwinds clockwise from 12 o'clock
          const left = 1 - Math.min(1, Math.max(0, (age - vis.fullMs) / Math.max(1, vis.fadeMs - vis.fullMs)));
          if (left > 0.01 && r > 8) this.arc(over, p.x, p.y, r + 2.5, -Math.PI / 2, -Math.PI / 2 + left * Math.PI * 2).stroke({ color: st.edge, width: 1.5, alpha: 0.75 * fade });
          break;
        }
        case 'area':
          this.drawAbilityDisc(over, p, Math.max(4, rr * (0.3 + 0.7 * easeOut(env.grow))), 'area', st, fade, t);
          break;
        case 'wall': {
          const w = vis.wall!;
          const A = this.toScreen(cam, w.a);
          let B = this.toScreen(cam, w.b);
          const run = w.grow === 'run' ? easeOut(env.grow) : 1;
          B = { x: A.x + (B.x - A.x) * run, y: A.y + (B.y - A.y) * run };
          let off = { x: 0, y: 0 };
          if (w.travelMps) { const mv = this.toScreen(cam, { x: w.a.x + vis.dir.x * w.travelMps * age / 10, y: w.a.y + vis.dir.y * w.travelMps * age / 10, z: w.a.z }); off = { x: mv.x - A.x, y: mv.y - A.y }; }
          const thick = Math.max(2.5, this.px(cam, w.thickM * 100)) * (w.grow === 'rise' ? 0.4 + 0.6 * easeOut(env.grow) : 1);
          const sides = w.pairGapM ? [-w.pairGapM / 2, w.pairGapM / 2] : [0];
          const len = Math.hypot(B.x - A.x, B.y - A.y) || 1, nx = -(B.y - A.y) / len, ny = (B.x - A.x) / len;
          for (const sd of sides) {
            const o = this.px(cam, sd * 100);
            this.drawAbilityWallSeg(over, { x: A.x + nx * o + off.x, y: A.y + ny * o + off.y }, { x: B.x + nx * o + off.x, y: B.y + ny * o + off.y }, thick, st, fade);
          }
          icon = { x: (A.x + B.x) / 2 + off.x, y: (A.y + B.y) / 2 + off.y }; iconR = 14;
          break;
        }
        case 'flash': { // the pop: a white burst and a ring racing out
          const f = Math.min(1, age / 520);
          const R = this.px(cam, 250 + 650 * easeOut(f));
          const tint = flashTint(vis.agent);
          over.circle(p.x, p.y, Math.max(3, R * 0.45)).fill({ color: 0xffffff, alpha: 0.85 * (1 - f) });
          over.circle(p.x, p.y, Math.max(4, R)).stroke({ color: tint.rim, width: 2, alpha: 0.9 * (1 - f) });
          for (let k = 0; k < 8; k++) { const an = (k / 8) * Math.PI * 2 + 0.2; over.moveTo(p.x + Math.cos(an) * R * 0.5, p.y + Math.sin(an) * R * 0.5).lineTo(p.x + Math.cos(an) * R * 1.15, p.y + Math.sin(an) * R * 1.15).stroke({ color: 0xffffff, width: 1.5, alpha: 0.8 * (1 - f) }); }
          iconR = 12;
          break;
        }
        case 'recon': { // the bolt, and the reveal pulses sweeping out to its radius
          for (let k = 0; k < vis.pulses; k++) {
            const f = (age - k * vis.pulseGapMs) / 1100;
            if (f < 0 || f > 1) continue;
            over.circle(p.x, p.y, Math.max(3, rr * easeOut(f))).stroke({ color: vis.edge, width: 2, alpha: (1 - f) * fade });
          }
          over.circle(p.x, p.y, 3).fill({ color: vis.edge, alpha: fade });
          iconR = 14;
          break;
        }
        default: { // a placed device; a trapwire stretched across the doorway
          if (vis.wireM > 0) {
            const hx = -vis.dir.y * vis.wireM * 50, hy = vis.dir.x * vis.wireM * 50;
            const a1 = this.toScreen(cam, { x: vis.at.x - hx, y: vis.at.y - hy, z: vis.at.z }), b1 = this.toScreen(cam, { x: vis.at.x + hx, y: vis.at.y + hy, z: vis.at.z });
            over.moveTo(a1.x, a1.y).lineTo(b1.x, b1.y).stroke({ color: vis.edge, width: 1.5, alpha: 0.9 * fade });
          }
          over.rect(p.x - 3, p.y - 3, 6, 6).fill({ color: vis.color, alpha: 0.9 * fade }).stroke({ color: vis.edge, width: 1, alpha: fade });
          iconR = 12;
        }
      }
      // the caster's skill icon (valorant-api) on the effect, else a small kind glyph
      const tex = vis.agent && vis.slot ? this.abilityIcons?.textureFor(vis.agent, vis.slot) ?? null : null;
      const key = `ab:${rn}:${i}`;
      if (tex) node.abilityIcon(key, tex, icon.x, icon.y, Math.max(compact ? 11 : 14, Math.min(28, iconR * 0.8)), Math.min(1, fade + 0.1));
      else this.abilityGlyph(over, icon.x, icon.y, vis.kind, vis.edge, Math.max(4, Math.min(9, iconR * 0.3)), Math.min(1, fade + 0.1));
    }
  }
  private readonly util2dVis = new Map<string, AbilityVisual>();
  private readonly util2dSeen = new Set<string>();
  private util2dRound = -1;

  /** A wall drawn to its true length: a translucent band between its two ends and a bright core line. */
  private drawAbilityWallSeg(g: Graphics, A: { x: number; y: number }, B: { x: number; y: number }, thick: number, st: { color: number; edge: number; opacity: number }, fade: number): void {
    g.moveTo(A.x, A.y).lineTo(B.x, B.y).stroke({ color: st.color, width: thick + 3, alpha: (st.opacity + 0.15) * fade, cap: 'round' });
    g.moveTo(A.x, A.y).lineTo(B.x, B.y).stroke({ color: st.edge, width: Math.max(1.5, thick * 0.4), alpha: 0.95 * fade, cap: 'round' });
  }

  /** A filled disc for a smoke / molly, with a per-texture border pattern (toxic double ring, water
   *  droplet ticks, nebula specks, cage corner brackets, wind wispy dashes, fire jagged rim). */
  private drawAbilityDisc(g: Graphics, p: { x: number; y: number }, r: number, kind: 'smoke' | 'area', st: { color: number; edge: number; texture: string; opacity: number }, fade: number, t: number): void {
    const a = st.opacity * fade;
    g.circle(p.x, p.y, r).fill({ color: st.color, alpha: a });
    const ew = kind === 'area' ? 2.5 : 2;
    switch (st.texture) {
      case 'toxic':
        g.circle(p.x, p.y, r).stroke({ color: st.edge, width: ew, alpha: 0.9 * fade });
        g.circle(p.x, p.y, r * 0.7).stroke({ color: st.edge, width: 1, alpha: 0.5 * fade });
        break;
      case 'water':
        g.circle(p.x, p.y, r).stroke({ color: st.edge, width: ew, alpha: 0.85 * fade });
        for (let k = 0; k < 8; k++) { const ang = (k / 8) * Math.PI * 2; g.circle(p.x + Math.cos(ang) * r, p.y + Math.sin(ang) * r, 1.6).fill({ color: st.edge, alpha: 0.8 * fade }); }
        break;
      case 'nebula':
        g.circle(p.x, p.y, r).stroke({ color: st.edge, width: ew, alpha: 0.85 * fade });
        for (let k = 0; k < 6; k++) { const ang = k * 2.3, rad = r * (0.2 + 0.6 * ((k % 3) / 3)); g.circle(p.x + Math.cos(ang) * rad, p.y + Math.sin(ang) * rad, 1.4).fill({ color: st.edge, alpha: 0.9 * fade }); }
        break;
      case 'cage': {
        const b = r * 0.82;
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
          g.moveTo(p.x + sx * b, p.y + sy * b - sy * r * 0.35).lineTo(p.x + sx * b, p.y + sy * b).lineTo(p.x + sx * b - sx * r * 0.35, p.y + sy * b).stroke({ color: st.edge, width: 2, alpha: 0.9 * fade });
        }
        g.circle(p.x, p.y, r).stroke({ color: st.edge, width: 1, alpha: 0.4 * fade });
        break;
      }
      case 'wind': {
        const n = 18;
        for (let k = 0; k < n; k += 2) { const a0 = (k / n) * Math.PI * 2, a1 = ((k + 1) / n) * Math.PI * 2; this.arc(g, p.x, p.y, r, a0, a1).stroke({ color: st.edge, width: 1.5, alpha: 0.7 * fade }); }
        break;
      }
      case 'fire': {
        const n = 20;
        for (let k = 0; k < n; k++) { const ang = (k / n) * Math.PI * 2, jag = r * (k % 2 ? 1 : 0.86); const x = p.x + Math.cos(ang) * jag, y = p.y + Math.sin(ang) * jag; k ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.closePath().stroke({ color: st.edge, width: ew, alpha: 0.95 * fade });
        break;
      }
      case 'shadow':
        g.circle(p.x, p.y, r).stroke({ color: st.edge, width: ew, alpha: 0.7 * fade });
        g.circle(p.x, p.y, r * 1.04).stroke({ color: st.color, width: 3, alpha: 0.25 * fade });
        break;
      default:
        g.circle(p.x, p.y, r).stroke({ color: st.edge, width: ew, alpha: 0.85 * fade });
    }
  }

  /** A tiny kind glyph used when no real icon is loaded (cloud / slab / hazard ring / burst / dot). */
  private abilityGlyph(g: Graphics, x: number, y: number, kind: string, color: number, r: number, alpha: number): void {
    if (kind === 'smoke') { for (const [dx, dy, s] of [[-0.5, 0, 0.6], [0.5, 0, 0.6], [0, -0.4, 0.7], [0, 0.4, 0.8]] as const) g.circle(x + dx * r, y + dy * r, r * s).stroke({ color, width: 1.5, alpha }); }
    else if (kind === 'wall') { g.rect(x - r, y - r, r * 2, r * 2).stroke({ color, width: 1.5, alpha }); g.moveTo(x, y - r).lineTo(x, y + r).stroke({ color, width: 1.5, alpha }); }
    else if (kind === 'area') { g.circle(x, y, r).stroke({ color, width: 1.5, alpha }); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; g.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r).lineTo(x + Math.cos(a) * r * 1.4, y + Math.sin(a) * r * 1.4).stroke({ color, width: 1.5, alpha }); } }
    else if (kind === 'flash') { for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; g.moveTo(x + Math.cos(a) * r * 0.4, y + Math.sin(a) * r * 0.4).lineTo(x + Math.cos(a) * r * 1.3, y + Math.sin(a) * r * 1.3).stroke({ color, width: 1.5, alpha }); } }
    else g.circle(x, y, r * 0.7).fill({ color, alpha });
  }

  /** A small arrowhead at `to`, pointing along from→to. */
  private arrowHead(g: Graphics, from: { x: number; y: number }, to: { x: number; y: number }, color: number): void {
    const ang = Math.atan2(to.y - from.y, to.x - from.x);
    const len = 7, spread = 0.5;
    const tipX = to.x - Math.cos(ang) * 5, tipY = to.y - Math.sin(ang) * 5; // sit just inside the ring
    g.moveTo(tipX, tipY)
      .lineTo(tipX - Math.cos(ang - spread) * len, tipY - Math.sin(ang - spread) * len)
      .moveTo(tipX, tipY)
      .lineTo(tipX - Math.cos(ang + spread) * len, tipY - Math.sin(ang + spread) * len)
      .stroke({ color, width: 2, alpha: 0.95 });
  }

  private drawRoad(node: ViewNode, cam: Camera, on: boolean): void {
    const sig = on ? `${cam.cx.toFixed(1)},${cam.cy.toFixed(1)},${cam.cu.toFixed(5)},${cam.cv.toFixed(5)},${cam.scale.toFixed(3)},${cam.rot.toFixed(4)},${this.roadmap ? 1 : 0}` : '';
    if (sig === node.roadSig) return;
    node.roadSig = sig;
    const g = node.road.clear();
    const f = node.floor;
    if (f.isCachedAsTexture) f.cacheAsTexture(false);
    f.clear();
    f.visible = on && !!this.roadmap;
    if (!on) return;
    const road = this.roadmap;
    if (road) {
      // the floor: every walkable roadmap segment at its measured width, every node at its
      // clearance — opaque, then flattened, so the union reads as one surface with one edge
      for (const s of road.segments) {
        if (s.kind !== 'walk') continue;
        const a = this.toScreen(cam, s.a), b = this.toScreen(cam, s.b);
        f.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ color: C.navFloor, width: Math.max(2, this.px(cam, Math.max(35, s.halfWidth) * 2)), cap: 'round' });
      }
      for (const n of road.nodes) {
        if (n.clearance <= 0) continue;
        const p = this.toScreen(cam, n.pos);
        f.circle(p.x, p.y, Math.max(1, this.px(cam, n.clearance))).fill({ color: C.navFloor });
      }
      f.cacheAsTexture({ resolution: node.resolution, antialias: true });
      // the roadmap itself: walk edges, one-way drops, authored links
      for (const s of road.segments) {
        const a = this.toScreen(cam, s.a), b = this.toScreen(cam, s.b);
        if (s.kind === 'walk') g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ color: C.navFloor, width: 1, alpha: 0.28 });
        else {
          const color = s.kind === 'drop' ? C.navDrop : C.navLink;
          g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ color, width: 1, alpha: 0.7 });
          g.circle(b.x, b.y, 1.6).fill({ color, alpha: 0.8 }); // the end it leads to
        }
      }
    }
    // the zone graph
    for (const l of this.nav.links) {
      const a = this.nav.zone(l.a), b = this.nav.zone(l.b);
      if (!a || !b) continue;
      const pa = this.toScreen(cam, a.position), pb = this.toScreen(cam, b.position);
      g.moveTo(pa.x, pa.y).lineTo(pb.x, pb.y).stroke({ color: C.sound, width: 1, alpha: 0.4 });
    }
    // every zone's standing point: connected to the floor, or not
    const conn = new Map((road?.zones ?? []).map((z) => [z.id, z]));
    for (const z of this.nav.zones) {
      const c = conn.get(z.id);
      const p = this.toScreen(cam, c?.anchor ?? z.position);
      if (!road || c?.connected) g.circle(p.x, p.y, 5).stroke({ color: road ? C.navOk : C.sound, width: 2, alpha: 0.9 });
      else { g.circle(p.x, p.y, 7).stroke({ color: C.enemy, width: 2, alpha: 0.95 }); this.cross(g, p.x, p.y, 4, C.enemy, 0.95); }
    }
  }

  private prefColor(pref: string | undefined): number {
    return pref === 'SAFEST' ? C.navSafest : pref === 'STEALTH' ? C.navStealth : pref === 'TACTICAL' ? C.navTactical : C.navFastest;
  }

  /** The moving part of the navigation debug view: plans, traces, replans, failures, priced patches. */
  private drawNavDebug(node: ViewNode, g: Graphics, cam: Camera, dbg: NavDebugFrame, nameOf: (id: string) => string): void {
    for (const h of dbg.hazards) {
      const p = this.toScreen(cam, h);
      g.circle(p.x, p.y, Math.max(3, this.px(cam, h.radius))).fill({ color: C.navDrop, alpha: 0.12 }).stroke({ color: C.navDrop, width: 1.5, alpha: 0.8 });
    }
    for (const plan of dbg.plans) {
      // where the player actually went
      if (plan.trail.length > 1) {
        const p0 = this.toScreen(cam, plan.trail[0]!);
        g.moveTo(p0.x, p0.y);
        for (let i = 1; i < plan.trail.length; i++) { const p = this.toScreen(cam, plan.trail[i]!); g.lineTo(p.x, p.y); }
        g.stroke({ color: C.navTrail, width: 1.5, alpha: 0.55 });
      }
      for (const r of plan.replans) { const p = this.toScreen(cam, r); this.diamond(g, p.x, p.y, 4).fill({ color: C.navReplan, alpha: 0.95 }); }
      for (const f of plan.failures) {
        if (!f.from) continue;
        const p = this.toScreen(cam, f.from);
        this.cross(g, p.x, p.y, 5, C.enemy, f === plan.failure ? 1 : 0.5);
      }
      // what the player plans to walk from here: the waypoints ahead and the destination
      const color = this.prefColor(plan.event?.preference);
      if (plan.ahead.length > 1) {
        const p0 = this.toScreen(cam, plan.ahead[0]!);
        g.moveTo(p0.x, p0.y);
        for (let i = 1; i < plan.ahead.length; i++) { const p = this.toScreen(cam, plan.ahead[i]!); g.lineTo(p.x, p.y); }
        g.stroke({ color, width: 2, alpha: 0.95 });
        for (let i = 1; i < plan.ahead.length - 1; i++) { const p = this.toScreen(cam, plan.ahead[i]!); g.circle(p.x, p.y, 2).fill({ color, alpha: 0.95 }); }
      }
      if (plan.destination && plan.ahead.length > 1) {
        const p = this.toScreen(cam, plan.destination);
        g.rect(p.x - 5, p.y - 5, 10, 10).stroke({ color, width: 2 });
        node.label(`nd:${plan.playerId}`, `${plan.slot}`, p.x, p.y, 9, color);
      }
      if (plan.failure?.from) {
        const p = this.toScreen(cam, plan.failure.from);
        node.label(`nf:${plan.playerId}`, `${nameOf(plan.playerId)}: NO PATH`, p.x, p.y - 20, 11, C.enemy);
      }
    }
  }

  /** An open arc as its own sub-path (a bare `arc` would be joined to the previous point by a straight line). */
  /** Read the minimap's pixels once (CORS fetch → bitmap → canvas) into a wall mask for the sight fans. */
  private async buildSightMask(url: string): Promise<void> {
    try {
      const blob = await (await fetch(url, { mode: 'cors' })).blob();
      const bmp = await createImageBitmap(blob);
      const size = Math.min(bmp.width, bmp.height, 1024);
      const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(size, size) : Object.assign(document.createElement('canvas'), { width: size, height: size });
      const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
      if (!ctx || this.destroyed) return;
      ctx.drawImage(bmp, 0, 0, size, size);
      const mask = maskFromRgba(ctx.getImageData(0, 0, size, size).data, size);
      this.sightMask = { test: maskFloor(mask, this.transform), step: unitsPerPixel(mask, this.transform) * 1.25 };
      this.fanCache.clear();
      if (this.ready) this.app.render();
    } catch { /* keep the roadmap floor */ }
  }

  /** World-space sight fan for a unit, cached on a quantised (position, facing) key. */
  private sightFanFor(u: FrameUnit, half: number): Array<{ x: number; y: number }> | null {
    if (!this.walk && !this.sightMask) return null;
    const pos = u.pose.pos;
    const k = `${Math.round(pos.x / 40)},${Math.round(pos.y / 40)},${Math.round(pos.z / 50)},${Math.round(u.facingRad / 0.03)}`;
    const hit = this.fanCache.get(u.id);
    if (hit && hit.k === k) return hit.pts;
    const m = this.sightMask;
    const pts = m
      ? sightFan(m.test, pos, u.facingRad, half, { rays: 64, step: m.step, maxMiss: 1, startGrace: 120, maxRange: 12000 })
      : sightFan(this.walk!, pos, u.facingRad, half);
    this.fanCache.set(u.id, { k, pts });
    return pts;
  }

  private arc(g: Graphics, x: number, y: number, r: number, a0: number, a1: number): Graphics {
    return g.moveTo(x + Math.cos(a0) * r, y + Math.sin(a0) * r).arc(x, y, r, a0, a1);
  }

  private near(view: StageView, p: { x: number; y: number }, margin = 12): boolean {
    return p.x >= view.x - margin && p.x <= view.x + view.w + margin && p.y >= view.y - margin && p.y <= view.y + view.h + margin;
  }
  private diamond(g: Graphics, x: number, y: number, r: number): Graphics {
    return g.poly([x, y - r, x + r, y, x, y + r, x - r, y]);
  }
  private hexagon(g: Graphics, x: number, y: number, r: number): Graphics {
    const pts: number[] = [];
    for (let i = 0; i < 6; i++) { const a = (Math.PI / 3) * i - Math.PI / 6; pts.push(x + Math.cos(a) * r, y + Math.sin(a) * r); }
    return g.poly(pts);
  }
  private cross(g: Graphics, x: number, y: number, r: number, color: number, alpha: number): void {
    g.moveTo(x - r, y - r).lineTo(x + r, y + r).stroke({ color, width: 2.5, alpha });
    g.moveTo(x + r, y - r).lineTo(x - r, y + r).stroke({ color, width: 2.5, alpha });
  }

  /** Original role emblem inside a player token (controller=hex, initiator=chevrons, sentinel=shield,
   *  duelist=blade) — our own abstract marks, not a game's agent art. Matches the 3D overlay glyphs. */
  private roleMark(g: Graphics, role: Role, x: number, y: number, r: number, color: number, alpha = 1): void {
    const w = Math.max(1, r * 0.28);
    switch (role) {
      case 'controller': { const pts: number[] = []; for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; pts.push(x + Math.cos(a) * r, y + Math.sin(a) * r); } g.poly(pts).stroke({ color, width: w, alpha }); break; }
      case 'initiator': for (const dy of [r * 0.28, -r * 0.28]) g.moveTo(x - r, y + r * 0.35 + dy).lineTo(x, y - r * 0.4 + dy).lineTo(x + r, y + r * 0.35 + dy).stroke({ color, width: w, alpha }); break;
      case 'sentinel': g.moveTo(x, y - r).lineTo(x + r * 0.85, y - r * 0.45).lineTo(x + r * 0.7, y + r * 0.4).lineTo(x, y + r).lineTo(x - r * 0.7, y + r * 0.4).lineTo(x - r * 0.85, y - r * 0.45).closePath().stroke({ color, width: w, alpha }); break;
      case 'duelist': g.poly([x, y - r, x + r * 0.42, y + r * 0.7, x, y + r * 0.4, x - r * 0.42, y + r * 0.7]).fill({ color, alpha }); break;
    }
  }
}
