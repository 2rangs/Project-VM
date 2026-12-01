// One-off capture of the three PV6 broadcast-UI screenshots (attack cards, defense cards, map
// result) from the real built app. Not a gate — run after `npm run build`:
//   xvfb-run -a node scripts/shots-broadcast.mjs
// Writes PNGs to docs/screenshots/pv6-broadcast-ui/.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(process.env.PLAYWRIGHT_REQUIRE_BASE || '/opt/node-tools/');
const { _electron: electron } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const OUT = path.resolve(appDir, '..', '..', 'docs', 'screenshots', 'pv6-broadcast-ui');
fs.mkdirSync(OUT, { recursive: true });
const electronPath = createRequire(path.join(appDir, 'package.json'))('electron');
const shot = (page, el, file) => (el ?? page).screenshot({ path: path.join(OUT, file) });

async function main() {
  const app = await electron.launch({
    executablePath: electronPath,
    args: [path.join(appDir, 'out/main/index.js'), '--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'],
    cwd: appDir,
    env: {
      ...process.env,
      PV_TRACES_DIR: path.join(appDir, 'test/fixtures/traces'),
      PV_MAP_ASSETS_DIR: path.join(appDir, 'test/fixtures/no-local-assets'),
      PV_BANNER_ASSETS_DIR: path.join(appDir, 'test/fixtures/no-local-assets'),
      PV_MEDIA_ASSETS_DIR: path.join(appDir, 'test/fixtures/no-local-assets'),
      PV_REPO_ROOT: path.resolve(appDir, '..', '..'),
      PV_MATCH_SCRIPT: path.join(appDir, 'scripts', 'run-match.mts'),
      PV_SESSION_SCRIPT: path.join(appDir, 'scripts', 'match-session.mts'),
      PV_SERIES_SCRIPT: path.join(appDir, 'scripts', 'series-session.mts'),
    },
  });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  const resize = async (w, h) => { await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(s.w, s.h), { w, h }); await page.waitForTimeout(400); };

  await resize(1366, 768);
  const enter = async () => {
    await page.waitForSelector('[data-testid="start-menu"]', { timeout: 20000 });
    await page.getByTestId('start-quick-match').click();
    await page.waitForSelector('[data-testid="screen-match-day"]', { timeout: 20000 });
  };
  await enter();
  await page.evaluate(() => localStorage.setItem('pv-lang', 'ko'));
  await page.evaluate(() => localStorage.removeItem('pv-matchday-view'));
  await page.reload();
  await enter();

  // ── live view: attack cards (ally) + defense cards (enemy) ──
  await page.getByTestId('run-match').click();
  await page.waitForSelector('[data-testid="ally-panel"]', { timeout: 60000 });
  // Capture at the round's start: the line-ups are alive (full HP bars) with their buy weapon out.
  // Seek the scrubber a touch past the barrier drop so the live round clock is shown, not the buy.
  await page.evaluate(() => {
    const el = document.querySelector('.rv-scrub');
    if (el) { const min = Number(el.min) || 0; const max = Number(el.max) || 0; const v = Math.min(max, min + 3000);
      const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      set.call(el, String(v)); el.dispatchEvent(new Event('input', { bubbles: true })); }
  }).catch(() => {});
  await page.waitForTimeout(2500); // let valorant-api portraits / weapon silhouettes settle
  await shot(page, await page.$('[data-testid="ally-panel"]'), 'attack-cards.png');
  await shot(page, await page.$('[data-testid="enemy-panel"]'), 'defense-cards.png');
  console.log('live view shots done');

  // ── map result: a one-map series through quick-game ──
  try {
    // leave the fullscreen live view (.mdx) so the shell nav is clickable again
    try { await page.getByTestId('md-exit').click({ timeout: 8000 }); await page.waitForTimeout(600); } catch { /* already in hub */ }
    await page.getByTestId('nav-veto').click();
    await page.waitForSelector('[data-testid="series-setup"]', { timeout: 20000 });
    await page.getByTestId('series-format-bo1').click();
    await page.getByTestId('series-start').click();
    await page.waitForSelector('[data-testid="veto-board"]', { timeout: 120000 });
    // auto-veto: accept our steps, let AI steps resolve, until a map can be played
    for (let i = 0; i < 20; i++) {
      const phase = await page.getByTestId('series-screen').getAttribute('data-phase');
      if (phase !== 'veto') break;
      const accept = await page.$('[data-testid="veto-accept"]');
      if (accept) { await accept.click(); }
      else { const c = await page.$('[data-testid^="veto-choose-"]'); if (c) await c.click(); }
      await page.waitForTimeout(1200);
    }
    await page.waitForSelector('[data-testid="series-quick-game"]', { timeout: 120000 });
    await page.getByTestId('series-quick-game').click();
    await page.waitForSelector('[data-testid^="map-result-"]', { timeout: 180000 });
    await page.waitForTimeout(2500); // portraits / splash
    await resize(1366, 1100);
    const mr = await page.$('[data-testid^="map-result-"]');
    await shot(page, mr, 'map-result.png');
    console.log('map result shot done');
  } catch (e) { console.log(`[map-result] ${e.message}`); }

  await app.close();
}
main().then(() => { console.log('OK'); process.exit(0); }).catch((e) => { console.error(e); process.exit(1); });
