// E2E: all-maps smoke test. Runs one quick match on each of the 11 pool maps and verifies, per map,
// that the map selector picks it, the engine worker path produces a simulated replay, the 2D
// tactical map renders, and the map name / minimap geometry / spike-site labels are the map's own
// (not an Ascent fallback), with zero page errors throughout. Then a 3-map memory probe confirms
// the live screen releases its stages between maps (no leak).
//   After `npm run build`:  xvfb-run -a node test/e2e.maps.test.mjs
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(process.env.PLAYWRIGHT_REQUIRE_BASE || '/opt/node-tools/');
const { _electron: electron } = require('playwright');

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const repoRoot = path.resolve(appDir, '..', '..');

// The map registry truth, read from the dataset the engine loads (not from the app bundle) so the
// test is an independent check: display name + expected A/B/C spike sites per map.
function siteLettersOf(mapId) {
  const d = JSON.parse(fs.readFileSync(path.join(repoRoot, 'datasets', 'spatial', mapId, `${mapId}.navgraph.json`), 'utf8'));
  const seen = new Set();
  for (const z of d.plantZones ?? []) { const m = /^([a-c])-site/i.exec(z.zoneId); if (m) seen.add(m[1].toUpperCase()); }
  return [...seen].sort().join(',');
}
// The gameplay traversal links (teleporter / zipline / rope / jump) the 2D map should draw for a map.
function traversalsOf(mapId) {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(repoRoot, 'datasets', 'spatial', mapId, `${mapId}.objects.json`), 'utf8'));
    return Array.isArray(d.traversals) ? d.traversals.length : 0;
  } catch { return 0; }
}
// Ascent is bundled in the renderer; the rest load from datasets/spatial/<id> via IPC.
const MAPS = [
  { id: 'ascent', name: 'Ascent' }, { id: 'abyss', name: 'Abyss' }, { id: 'bind', name: 'Bind' },
  { id: 'breeze', name: 'Breeze' }, { id: 'fracture', name: 'Fracture' }, { id: 'haven', name: 'Haven' },
  { id: 'icebox', name: 'Icebox' }, { id: 'lotus', name: 'Lotus' }, { id: 'pearl', name: 'Pearl' },
  { id: 'split', name: 'Split' }, { id: 'sunset', name: 'Sunset' },
].map((m) => ({ ...m, sites: siteLettersOf(m.id), links: traversalsOf(m.id) }));

async function main() {
  const app = await electron.launch({
    executablePath: createRequire(path.join(appDir, 'package.json'))('electron'),
    args: [
      path.join(appDir, 'out/main/index.js'),
      '--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist', '--disable-gpu-sandbox',
    ],
    cwd: appDir,
    env: {
      ...process.env,
      PV_TRACES_DIR: path.join(appDir, 'test/fixtures/traces'), PV_GAME_ASSETS: process.env.PV_GAME_ASSETS ?? 'off',
      PV_MAP_ASSETS_DIR: path.join(appDir, 'test/fixtures/no-local-assets'),
      PV_BANNER_ASSETS_DIR: path.join(appDir, 'test/fixtures/no-local-assets'),
      PV_MEDIA_ASSETS_DIR: path.join(appDir, 'test/fixtures/no-local-assets'),
      PV_REPO_ROOT: repoRoot,
      PV_MATCH_SCRIPT: path.join(appDir, 'scripts', 'run-match.mts'),
      PV_SESSION_SCRIPT: path.join(appDir, 'scripts', 'match-session.mts'),
    },
  });
  const page = await app.firstWindow();
  // Collect page errors across the WHOLE run; each map asserts the count did not rise during it.
  const pageErrors = [];
  page.on('pageerror', (e) => { pageErrors.push(String(e.message)); console.log(`[pageerror] ${e.message}`); });
  await page.setViewportSize?.({ width: 1366, height: 768 }).catch(() => {});

  const enterSandbox = async () => {
    await page.waitForSelector('[data-testid="start-menu"]', { timeout: 30000 });
    await page.getByTestId('start-quick-match').click();
    await page.waitForSelector('[data-testid="screen-match-day"]', { timeout: 20000 });
  };
  await enterSandbox();
  // Korean default, tactical (2D) view, and "medium" graphics so the 2D stage is always the view.
  await page.evaluate(() => {
    try {
      localStorage.setItem('pv-lang', 'ko');
      localStorage.removeItem('pv-matchday-view');
      localStorage.setItem('pv-graphics-quality', 'medium');
    } catch { /* */ }
  });
  await page.reload();
  await enterSandbox();

  const runOneMap = async (m) => {
    const errBefore = pageErrors.length;
    // 1) the map selector picks this map
    await page.waitForSelector('[data-testid="map-select"]', { timeout: 10000 });
    await page.selectOption('[data-testid="map-select"]', m.id);
    assert.equal(await page.locator('[data-testid="map-select"]').inputValue(), m.id, `${m.id}: selector set`);

    // 2) run the match → load screen lists both five, then the engine worker produces a replay
    await page.getByTestId('run-match').click();
    await page.waitForSelector('[data-testid="loading-screen"][data-layout="match"]', { timeout: 20000 });
    assert.equal(await page.locator('[data-testid="matchload-ally"] li').count(), 5, `${m.id}: load screen lists our five`);
    assert.equal(await page.locator('[data-testid="matchload-enemy"] li').count(), 5, `${m.id}: load screen lists their five`);
    // 3) engine worker path OK: a SIMULATED replay arrives (cold map load + subprocess can be slow)
    await page.waitForSelector('.rv-src-simulated', { timeout: 120000 });
    const srcTxt = await page.locator('.rv-src-simulated').innerText();
    assert.ok(/SIMULATED/.test(srcTxt), `${m.id}: simulated replay loaded`);
    // 4) map name is this map's own
    assert.ok(srcTxt.includes(m.name), `${m.id}: map name "${m.name}" shown in the live header (got "${srcTxt}")`);
    assert.equal(await page.locator('[data-testid="loading-screen"]').count(), 0, `${m.id}: load screen closed`);

    // 5) scoreboard + 2D tactical map render
    await page.waitForSelector('[data-testid="scoreboard"]', { timeout: 10000 });
    assert.ok(/\d+/.test(await page.getByTestId('scoreboard').innerText()), `${m.id}: scoreboard shows a score`);
    assert.ok(await page.getByTestId('tactical-map').isVisible(), `${m.id}: 2D tactical map rendered`);

    // 6) minimap/geometry + site labels are the MAP'S OWN, not an Ascent fallback.
    const live = page.getByTestId('live-match');
    assert.equal(await live.getAttribute('data-map-id'), m.id, `${m.id}: live screen bound to this map`);
    assert.equal(await live.getAttribute('data-sites'), m.sites, `${m.id}: spike sites ${m.sites} (got ${await live.getAttribute('data-sites')})`);
    // Haven and Lotus must carry the C site.
    if (m.id === 'haven' || m.id === 'lotus') assert.ok((await live.getAttribute('data-sites')).includes('C'), `${m.id}: C site present`);
    const zones = Number(await live.getAttribute('data-zones'));
    assert.ok(zones > 0, `${m.id}: zone graph loaded (${zones} zones)`);
    // Gameplay traversal links (teleporter/zipline/rope/jump) loaded for the 2D map.
    const links = Number(await live.getAttribute('data-links'));
    assert.equal(links, m.links, `${m.id}: ${m.links} traversal links loaded (got ${links})`);

    // 7) no new page errors during this map
    assert.equal(pageErrors.length, errBefore, `${m.id}: 0 page errors (new: ${pageErrors.slice(errBefore).join(' | ')})`);

    await page.getByTestId('md-exit').click();
    await page.waitForSelector('[data-testid="run-match"]', { timeout: 20000 });
    return { id: m.id, name: m.name, sites: m.sites, zones, links };
  };

  const results = [];
  for (const m of MAPS) {
    const r = await runOneMap(m);
    results.push(r);
    console.log(`[maps] ${r.id.padEnd(9)} name=${r.name.padEnd(9)} sites=${r.sites.padEnd(5)} zones=${r.zones} links=${r.links}`);
  }

  // Every map must have loaded its OWN geometry: not all 11 can share Ascent's (22 zones, A,B).
  const distinctZoneCounts = new Set(results.map((r) => r.zones));
  assert.ok(distinctZoneCounts.size >= 3, `maps load distinct geometry (zone counts: ${[...distinctZoneCounts].join(',')})`);
  assert.ok(results.some((r) => r.sites === 'A,B,C'), 'at least one 3-site map (Haven/Lotus) loaded');
  assert.ok(results.some((r) => r.links > 0), 'maps with teleporter/zipline/rope links loaded their traversals');
  assert.equal(pageErrors.length, 0, `0 page errors across all maps (${pageErrors.length}: ${pageErrors.join(' | ')})`);

  // Memory leak probe: run 3 maps back-to-back and confirm the renderer heap is not climbing after a
  // forced GC each cycle. The live screen is unmounted (md-exit) between maps, so its PixiJS/three
  // stages should be released and the heap should stay roughly flat rather than grow every cycle.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable').catch(() => {});
  const heapMb = async () => {
    for (let i = 0; i < 4; i++) await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
    await page.waitForTimeout(300);
    const { metrics } = await cdp.send('Performance.getMetrics');
    const h = metrics.find((x) => x.name === 'JSHeapUsedSize');
    return h ? Math.round(h.value / 1048576) : 0;
  };
  const leakMaps = ['bind', 'haven', 'split'];
  const heaps = [];
  for (const id of leakMaps) {
    await page.selectOption('[data-testid="map-select"]', id);
    await page.getByTestId('run-match').click();
    await page.waitForSelector('[data-testid="scoreboard"]', { timeout: 120000 });
    await page.waitForTimeout(600);
    await page.keyboard.press('KeyM'); // build the 3D wall too (if medium cams), then back
    await page.waitForTimeout(800);
    await page.getByTestId('md-exit').click();
    await page.waitForSelector('[data-testid="run-match"]', { timeout: 20000 });
    const heap = await heapMb();
    heaps.push({ id, heap });
    console.log(`[maps-leak] ${id.padEnd(6)} heap=${heap}MB`);
  }
  // Compare the last cycle against the first (skip none — only 3). Allow headroom for caches that
  // legitimately grow once (map datasets), but a real leak grows every cycle well past this.
  const growth = heaps[heaps.length - 1].heap - heaps[0].heap;
  assert.ok(growth <= 40, `renderer heap did not keep growing across 3 maps (growth ${growth}MB: ${heaps.map((h) => `${h.id}=${h.heap}`).join(' ')})`);
  assert.equal(pageErrors.length, 0, `0 page errors after leak probe (${pageErrors.join(' | ')})`);

  await app.close();
  console.log(`MAPS E2E OK — ${results.length} maps, 0 page errors, heap growth ${growth}MB`);
}
main().catch((e) => { console.error('MAPS E2E FAILED:', e); process.exit(1); });
