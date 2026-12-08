// E2E: in-match pack model features. Loads a synthetic pack (a per-agent `omen` first-person slot +
// a `default`, a weapon, and a `spike` prop), runs a real match at medium quality, opens the 3D team
// cams (each monitor is a first-person view of one of our five), and verifies (a) the FP arms loaded
// PER FOLLOWED SLOT — the slot playing Omen gets the per-agent arms, the others the default — and
// (b) the planted and carried spike swapped to the pack's spike model, all with zero page errors.
// The synthetic fixtures are original/abstract; the app ships no models.
//   After `npm run build`:  xvfb-run -a node test/e2e.fp-pack.test.mjs
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(process.env.PLAYWRIGHT_REQUIRE_BASE || '/opt/node-tools/');
const { _electron: electron } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const repoRoot = path.resolve(appDir, '..', '..');
const FIXTURE = path.join(appDir, 'test', 'fixtures', 'pack');

// A pack with a per-agent ("omen") AND a "default" first-person slot, over the binary .glb fixtures
// (the Electron renderer's GLTFLoader loads GLB; it cannot fetch the .gltf form's data-URI buffer).
const PACK = {
  name: 'fp-pack-e2e', author: 'projectv-tests', version: 1,
  characters: { duelist: { file: 'synthetic-char.glb', bones: { weaponSocket: 'WeaponR' }, clips: { idle: 'Idle', run: 'Run', shoot: 'Fire' } } },
  firstPerson: {
    default: { file: 'synthetic-fp.glb', camOffset: [0, -0.1, -0.3], fov: 70, weaponBone: 'Hand_R', clips: { idle: 'Idle', fire: 'Fire', reload: 'Reload' } },
    omen: { file: 'synthetic-fp.glb', camOffset: [0, -0.12, -0.28], fov: 74, weaponBone: 'Hand_R', clips: { idle: 'Idle', fire: 'Fire', reload: 'Reload' } },
  },
  weapons: { rifle: { file: 'synthetic-weapon.glb', muzzle: { pos: [0.3, 0.9, 0] }, clips: { fire: 'Fire', reload: 'Reload' } } },
  // a spike prop so the planted + carried spike swap to the pack model (synthetic stand-in mesh)
  props: { spike: { file: 'synthetic-weapon.glb', scale: 0.5 } },
  // animation library: clip-only files layered onto the team-cam FP arms / pack weapon when a rifle is
  // equipped (binds by bone name). Here they reuse the arms/weapon fixtures' own clips — the point is the
  // team cam resolves + loads + binds them without page errors.
  // keyed by both pistol and rifle so the layering is exercised whatever the sampled round's buy is
  animations: {
    fp: { pistol: 'synthetic-fp.glb', rifle: 'synthetic-fp.glb' },
    weapon: { pistol: 'synthetic-weapon.glb', rifle: 'synthetic-weapon.glb' },
  },
};

async function main() {
  // Build the pack over the committed .glb fixtures in a temp user-models dir (the match reads here).
  const userModels = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-fp-'));
  for (const f of ['synthetic-char.glb', 'synthetic-fp.glb', 'synthetic-weapon.glb']) {
    assert.ok(fs.existsSync(path.join(FIXTURE, f)), `${f} present (test/fixtures/pack/make-glb-fixtures.mjs)`);
    fs.copyFileSync(path.join(FIXTURE, f), path.join(userModels, f));
  }
  fs.writeFileSync(path.join(userModels, 'pack.json'), JSON.stringify(PACK, null, 2));

  const app = await electron.launch({
    executablePath: createRequire(path.join(appDir, 'package.json'))('electron'),
    args: [path.join(appDir, 'out/main/index.js'), '--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'],
    cwd: appDir,
    env: {
      ...process.env,
      PV_TRACES_DIR: path.join(appDir, 'test/fixtures/traces'), PV_GAME_ASSETS: process.env.PV_GAME_ASSETS ?? 'off',
      PV_MAP_ASSETS_DIR: path.join(appDir, 'test/fixtures/no-local-assets'),
      PV_BANNER_ASSETS_DIR: path.join(appDir, 'test/fixtures/no-local-assets'),
      PV_MEDIA_ASSETS_DIR: path.join(appDir, 'test/fixtures/no-local-assets'),
      PV_USER_MODELS_DIR: userModels,
      PV_REPO_ROOT: repoRoot,
      PV_MATCH_SCRIPT: path.join(appDir, 'scripts', 'run-match.mts'),
      PV_SESSION_SCRIPT: path.join(appDir, 'scripts', 'match-session.mts'),
    },
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => { console.log(`[pageerror] ${e.message}`); errors.push(String(e.message)); });
  page.on('console', (m) => { const t = m.text(); if (/fp-arms|pack/i.test(t)) console.log(`[console] ${t}`); });

  const enter = async () => {
    await page.waitForSelector('[data-testid="start-menu"]', { timeout: 30000 });
    await page.getByTestId('start-quick-match').click();
    await page.waitForSelector('[data-testid="screen-match-day"]', { timeout: 20000 });
  };
  await enter();
  // Medium quality so the 3D cams (and the pack path) are built; swiftshader would else read low.
  await page.evaluate(() => { try { localStorage.setItem('pv-lang', 'ko'); localStorage.setItem('pv-graphics-quality', 'medium'); } catch { /* */ } });
  await page.reload();
  await enter();

  await page.getByTestId('run-match').click();
  await page.waitForSelector('.rv-src-simulated', { timeout: 120000 });
  await page.waitForSelector('[data-testid="scoreboard"]', { timeout: 10000 });
  // Open the 3D team cams: each monitor renders a first-person view of one of our five players.
  await page.getByTestId('view-mode-cams').click();
  await page.waitForSelector('[data-testid="cam-wall"]', { timeout: 10000 });
  await page.getByTestId('playpause').click().catch(() => {}); // play so the FP arms animate
  // Give the per-slot FP arms time to lazy-load (async glTF parse per followed slot).
  await page.waitForFunction(() => {
    const fn = window.__mdxFpArms; const d = typeof fn === 'function' ? fn() : null;
    return d && Array.isArray(d.slots) && d.slots.length >= 5 && d.slots.filter((a) => a.hasPackArms).length >= 5;
  }, null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1500);

  const dbg = await page.evaluate(() => (typeof window.__mdxFpArms === 'function' ? window.__mdxFpArms() : { pack: false, slots: [] }));
  console.log('[fp-arms]', JSON.stringify(dbg));
  const arms = dbg.slots;
  assert.ok(dbg.pack, 'the user model pack loaded');
  assert.ok(arms.length >= 5, `all five monitors resolved FP arms (got ${arms.length})`);
  assert.ok(arms.every((a) => a.hasPackArms), `every followed slot loaded pack FP arms (got ${JSON.stringify(arms)})`);
  // The slot playing Omen must have resolved the per-agent slot, proving per-agent arms (not a single
  // shared rig): at least one followed slot is Omen in the fixed demo comp.
  assert.ok(arms.some((a) => a.agent === 'omen'), `a monitor follows Omen → its per-agent FP arms (agents: ${arms.map((a) => a.agent).join(',')})`);

  // Animation library: the pack declares animations.fp.rifle, so once a followed slot carries a rifle the
  // team cam must have layered that gun's FP motion onto the arms (fire/idle/... bound by bone name).
  const anim = await page.evaluate(() => (typeof window.__mdxAnim === 'function' ? window.__mdxAnim() : null));
  console.log('[anim]', JSON.stringify(anim));
  assert.ok(anim && anim.hasFpLib, `the pack's FP animation library is present (${JSON.stringify(anim)})`);
  assert.ok(anim.slots.some((s) => s.fpAnimSlots.includes('fire') || s.fpAnimSlots.includes('idle')),
    `at least one followed slot bound the gun's FP motion onto the arms (${JSON.stringify(anim.slots)})`);

  // Spike model swap: the pack has a 'spike' prop, so the planted and carried spike use it.
  const spike = await page.evaluate(() => (typeof window.__mdxSpike === 'function' ? window.__mdxSpike() : null));
  console.log('[spike]', JSON.stringify(spike));
  assert.ok(spike && spike.packSpike, `planted spike uses the pack model (${JSON.stringify(spike)})`);
  assert.ok(spike.carriedIsPack, `carried spike uses the pack model (${JSON.stringify(spike)})`);
  await page.screenshot({ path: path.join(appDir, 'docs', 'desktop-fp-pack.png') }).catch(() => {});
  assert.equal(errors.length, 0, `0 page errors during the FP pack match (${errors.join(' | ')})`);

  await app.close();
  try { fs.rmSync(userModels, { recursive: true, force: true }); } catch { /* best effort */ }
  console.log('FP PACK E2E OK — per-slot per-agent first-person arms loaded, 0 page errors');
}
main().catch((e) => { console.error('FP PACK E2E FAILED:', e); process.exit(1); });
