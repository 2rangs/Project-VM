// E2E (local only): a REAL user-supplied model dump through the import wizard, then a match on the 3D
// team cams. Verifies the wizard imports the whole folder, writes pack.json, and that the team cam loads
// the per-agent first-person arms and binds each gun's FP motion onto them by bone name — with zero page
// errors. The app ships NO models: the dump is the user's own folder and nothing from it is committed.
//
// The dump folder comes from PV_REAL_DUMP (absolute path) or a `valorant_models` folder at/near the repo
// root. With neither present the test SKIPS (exit 0), so it is safe on CI and on machines without one.
//   PV_REAL_DUMP_SUBSET=1  import only the demo comp's bodies/arms + weapons + gun motion (much faster)
//
//   After `npm run build`:  node test/e2e.real-dump.test.mjs      (Linux headless: xvfb-run -a node …)
// Needs PLAYWRIGHT_REQUIRE_BASE pointing at a directory whose node_modules has playwright.
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const repoRoot = path.resolve(appDir, '..', '..');
const DUMP_NAME = 'valorant_models';
const DEMO_COMP = ['omen', 'sova', 'kayo', 'killjoy', 'jett'];

/** PV_REAL_DUMP, else a dump folder at most two levels below the repo root; null → skip. */
function findDump() {
  const env = process.env.PV_REAL_DUMP;
  if (env) return fs.existsSync(env) && fs.statSync(env).isDirectory() ? path.resolve(env) : null;
  const walk = (dir, depth) => {
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    for (const e of ents) if (e.isDirectory() && e.name === DUMP_NAME) return path.join(dir, e.name);
    if (depth <= 1) return null;
    for (const e of ents) {
      if (!e.isDirectory() || e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const hit = walk(path.join(dir, e.name), depth - 1);
      if (hit) return hit;
    }
    return null;
  };
  return walk(repoRoot, 2);
}

/** Copy just the demo comp's bodies + arms, every weapon and the gun motion library into a temp folder. */
function buildSubset(dump) {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pv-dumpsub-')), DUMP_NAME);
  const cp = (rel) => { const src = path.join(dump, rel); if (fs.existsSync(src)) fs.cpSync(src, path.join(out, rel), { recursive: true }); };
  for (const a of DEMO_COMP) { cp(path.join('agents', a)); cp(path.join('agents_fp', `${a}_fp`)); }
  cp('weapons'); cp(path.join('agents_fp', 'animations'));
  return out;
}

async function main() {
  const dump = findDump();
  if (!dump) { console.log('REAL DUMP E2E SKIPPED — no model dump folder (set PV_REAL_DUMP to run it).'); return; }
  assert.ok(fs.existsSync(path.join(appDir, 'out/main/index.js')), 'run `npm run build` first');
  const require = createRequire(process.env.PLAYWRIGHT_REQUIRE_BASE || '/opt/node-tools/');
  const { _electron: electron } = require('playwright');

  const subset = process.env.PV_REAL_DUMP_SUBSET === '1';
  const importRoot = subset ? buildSubset(dump) : dump;
  const userModels = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-real-'));
  const cleanup = () => {
    try { fs.rmSync(userModels, { recursive: true, force: true }); } catch { /* best effort */ }
    if (subset) { try { fs.rmSync(path.dirname(importRoot), { recursive: true, force: true }); } catch { /* best effort */ } }
  };
  console.log(`[real-dump] importing ${subset ? 'a demo-comp subset of ' : ''}the dump folder`);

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
      PV_USER_MODELS_DIR: userModels, // the wizard writes here; the match reads here
      PV_REPO_ROOT: repoRoot,
      PV_MATCH_SCRIPT: path.join(appDir, 'scripts', 'run-match.mts'),
      PV_SESSION_SCRIPT: path.join(appDir, 'scripts', 'match-session.mts'),
    },
  });
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', (e) => { console.log(`[pageerror] ${e.message}`); errors.push(String(e.message)); });
    page.on('console', (m) => { if (m.type() === 'error' || /fp-arms|pack/i.test(m.text())) console.log(`[console.${m.type()}] ${m.text().slice(0, 400)}`); });

    const enter = async () => {
      await page.waitForSelector('[data-testid="start-menu"]', { timeout: 30000 });
      await page.getByTestId('start-quick-match').click();
      await page.waitForSelector('[data-testid="screen-match-day"]', { timeout: 20000 });
    };
    await enter();
    // Medium quality so the 3D cams (and the pack path) are built; swiftshader would else read low.
    await page.evaluate(() => { localStorage.setItem('pv-lang', 'ko'); localStorage.setItem('pv-graphics-quality', 'medium'); });
    await page.reload();
    await enter();

    // ── dev tools → import wizard → the whole folder ──
    await page.getByTestId('nav-dev-debugger').click();
    await page.waitForSelector('[data-testid="model-import-wizard"]', { timeout: 10000 });
    const t0 = Date.now();
    await page.setInputFiles('[data-testid="import-dir-input"]', importRoot);
    // the wizard copies every model + its textures into the pack folder; "N개 추가됨" marks the end
    await page.waitForFunction(() => /추가됨/.test(document.querySelector('[data-testid="import-status"]')?.textContent ?? ''), null, { timeout: 30 * 60 * 1000, polling: 1000 });
    const itemCount = await page.locator('[data-testid^="import-item-"]').count();
    const summary = await page.getByTestId('import-summary').textContent();
    console.log(`[import] ${itemCount} items in ${((Date.now() - t0) / 1000).toFixed(1)}s — ${summary}`);
    assert.ok(itemCount > 0, 'the folder import produced items');

    await page.getByTestId('import-save').click();
    await page.waitForSelector('[data-testid="import-saved"]', { timeout: 60000 });
    const pack = JSON.parse(fs.readFileSync(path.join(userModels, 'pack.json'), 'utf8'));
    const keys = (o) => Object.keys(o ?? {}).sort();
    console.log('[pack] characters:', keys(pack.characters).join(','));
    console.log('[pack] firstPerson:', keys(pack.firstPerson).join(','));
    console.log('[pack] weapons:', keys(pack.weapons).join(','));
    console.log('[pack] props:', keys(pack.props).join(','));
    console.log('[pack] animations.fp:', keys(pack.animations?.fp).join(','));
    console.log('[pack] animations.weapon:', keys(pack.animations?.weapon).join(','));
    // every agent folder in the import became a slot (slot keys are agent ids, e.g. a hyphenated id for an
    // unhyphenated folder name — so compare with punctuation stripped)
    const flat = (o) => new Set(keys(o).map((k) => k.replace(/[^a-z0-9]/g, '')));
    const dirs = (rel) => (fs.existsSync(path.join(importRoot, rel)) ? fs.readdirSync(path.join(importRoot, rel), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []);
    for (const a of dirs('agents')) assert.ok(flat(pack.characters).has(a.replace(/[^a-z0-9]/g, '')), `full-body slot saved for every agent folder (${keys(pack.characters)})`);
    for (const a of dirs('agents_fp').filter((d) => /_fp$/.test(d))) assert.ok(flat(pack.firstPerson).has(a.replace(/_fp$/, '').replace(/[^a-z0-9]/g, '')), `first-person slot saved for every arms folder (${keys(pack.firstPerson)})`);

    // ── run a match on the 3D team cams ──
    await page.getByTestId('nav-match-day').click();
    await page.waitForSelector('[data-testid="screen-match-day"]', { timeout: 20000 });
    await page.getByTestId('run-match').click();
    await page.waitForSelector('.rv-src-simulated', { timeout: 180000 });
    await page.waitForSelector('[data-testid="scoreboard"]', { timeout: 10000 });
    await page.getByTestId('view-mode-cams').click();
    await page.waitForSelector('[data-testid="cam-wall"]', { timeout: 10000 });
    await page.getByTestId('playpause').click().catch(() => {}); // play so guns get bought and the arms animate

    // per-slot FP arms lazy-load (async glTF parse per followed slot; real meshes are heavy on swiftshader)
    await page.waitForFunction(() => {
      const d = typeof window.__mdxFpArms === 'function' ? window.__mdxFpArms() : null;
      return d && Array.isArray(d.slots) && d.slots.length >= 5 && d.slots.every((a) => a.hasPackArms);
    }, null, { timeout: 180000, polling: 1000 }).catch(() => {});
    // the gun's FP motion binds once a followed slot carries a gun the library covers; keep sampling
    const bound = (a) => !!a && a.slots.some((s) => s.fpAnimSlots.includes('fire') || s.fpAnimSlots.includes('idle'));
    let anim = null;
    for (let i = 0; i < 90; i++) {
      anim = await page.evaluate(() => (typeof window.__mdxAnim === 'function' ? window.__mdxAnim() : null));
      if (anim && (!anim.hasFpLib || bound(anim))) break;
      await page.waitForTimeout(1000);
    }
    await page.waitForTimeout(3000); // let the other slots catch up for the report + screenshot

    const arms = await page.evaluate(() => (typeof window.__mdxFpArms === 'function' ? window.__mdxFpArms() : { pack: false, slots: [] }));
    anim = await page.evaluate(() => (typeof window.__mdxAnim === 'function' ? window.__mdxAnim() : null));
    const spike = await page.evaluate(() => (typeof window.__mdxSpike === 'function' ? window.__mdxSpike() : null));
    console.log('[fp-arms]', JSON.stringify(arms));
    console.log('[anim]', JSON.stringify(anim));
    console.log('[spike]', JSON.stringify(spike));
    fs.mkdirSync(path.join(appDir, 'docs'), { recursive: true });
    await page.screenshot({ path: path.join(appDir, 'docs', 'desktop-real-dump.png') }).catch(() => {});

    assert.equal(arms.pack, true, 'the imported pack loaded in the match');
    assert.ok(arms.slots.length >= 5, `all five monitors resolved FP arms (got ${arms.slots.length})`);
    assert.ok(arms.slots.every((a) => a.hasPackArms), `every followed slot loaded pack FP arms (${JSON.stringify(arms.slots)})`);
    assert.ok(anim, 'animation-library diagnostic available');
    if (anim.hasFpLib) assert.ok(bound(anim), `at least one followed slot bound the gun's FP motion onto the arms (${JSON.stringify(anim.slots)})`);
    // each monitor shows ITS agent's arms (the comp slug and the pack's agent id may differ in punctuation)
    const flatName = (x) => String(x ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const a of arms.slots) assert.ok(flatName(a.file).includes(flatName(a.agent)), `slot ${a.slot} (${a.agent}) loaded its own agent's arms, not a fallback (${a.file})`);
    // the carried gun is resolved by its own id, so its own motion file (with a fire clip) is what binds
    const armed = anim.slots.filter((s) => s.weapon);
    if (anim.hasFpLib && armed.length) assert.ok(armed.some((s) => s.fpAnimSlots.includes('fire')), `a followed slot has the gun's FIRE motion (${JSON.stringify(anim.slots)})`);
    else console.log('[anim] the dump carries no FP motion library — binding check not applicable');
    // the gun is actually HELD: on a camera-bone rig the weapon bone points ahead of the eye (−z) with one
    // motion playing — not tilted off by a leftover clip blending in
    for (const sl of anim.slots.filter((x) => x.pose && x.weapon && x.weapon !== 'melee' && (x.clip === 'idle' || x.clip === 'fire'))) {
      assert.ok(sl.pose.weaponDir[2] < -0.9, `slot ${sl.slot} holds its gun pointing ahead (${JSON.stringify(sl.pose)})`);
      // entries are "name:weight": one motion carries the pose; a second may be mid cross-fade (0.1 s), and
      // faded-out ones linger at weight 0 — what must never happen is several at full weight at once
      const weights = sl.pose.active.map((x) => Number(x.split(':')[1].replace('p', '')));
      const total = weights.reduce((a, b) => a + b, 0);
      assert.ok(total > 0.9 && total < 1.1, `slot ${sl.slot}: first-person motions blend to one pose, not several at full weight (${JSON.stringify(sl.pose.active)})`);
    }
    assert.equal(errors.length, 0, `0 page errors (${errors.join(' | ')})`);
    console.log('REAL DUMP E2E OK — folder imported, pack FP arms on every monitor, gun FP motion bound, 0 page errors');
  } finally {
    await app.close().catch(() => {});
    cleanup();
  }
}
main().catch((e) => { console.error('REAL DUMP E2E FAILED:', e); process.exit(1); });
