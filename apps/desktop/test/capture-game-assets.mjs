// Capture: the in-game art (renderer/game-assets) on every screen that shows it — WITH network, so the
// real valorant-api art is downloaded into a scratch cache (never the repo) and served over pvart://.
//   node test/capture-game-assets.mjs [outDir]          (after `npm run build`; opens a real window)
//   PV_CAPTURE_OFFLINE=1 → the same run with PV_GAME_ASSETS=off (the text / colour fallback)
// Shots: load screen, live HUD (cards + kill feed + 2D tokens), team cams, match report, career roster +
// player profile, tactics comp picker. Prints how many <img>/mask icons resolved to real art per shot.
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { startCareer } from './e2e-club-step.mjs';

const require = createRequire(process.env.PLAYWRIGHT_REQUIRE_BASE || '/opt/node-tools/');
const { _electron: electron } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const OFFLINE = process.env.PV_CAPTURE_OFFLINE === '1';
const OUT = path.resolve(process.argv[2] ?? path.join(appDir, '.capture', OFFLINE ? 'shots-offline' : 'shots'));
fs.mkdirSync(OUT, { recursive: true });
const CACHE = path.join(appDir, '.capture', 'game-assets'); // gitignored scratch cache
const electronPath = createRequire(path.join(appDir, 'package.json'))('electron');
const SAVES = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-assets-capture-'));
const BUY_MS = 30000;
const MAP = (process.env.PV_CAPTURE_MAP ?? 'ascent').toLowerCase();

const app = await electron.launch({
  executablePath: electronPath,
  args: [path.join(appDir, 'out/main/index.js'), '--no-sandbox'],
  cwd: appDir,
  env: { ...process.env, PV_SAVES_DIR: SAVES, PV_REPO_ROOT: path.resolve(appDir, '..', '..'), PV_GAME_ASSETS_DIR: CACHE, PV_GAME_ASSETS: OFFLINE ? 'off' : 'on' },
});
const artCount = (page) => page.evaluate(() => ({
  real: document.querySelectorAll('[data-art="real"]').length,
  fallback: document.querySelectorAll('[data-art="fallback"]').length,
  roles: [...document.querySelectorAll('[data-role-icon][data-art="real"]')].length,
  imgsBroken: [...document.querySelectorAll('img')].filter((i) => i.complete && i.naturalWidth === 0 && i.src.startsWith('pvart:')).length,
}));
const shot = async (page, name, locator) => {
  const file = path.join(OUT, `${name}.png`);
  if (locator) await locator.screenshot({ path: file }); else await page.screenshot({ path: file });
  console.log(`${name.padEnd(22)} ${JSON.stringify(await artCount(page))}`);
};
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  await page.setViewportSize({ width: 1600, height: 960 }).catch(() => undefined);
  await page.waitForSelector('[data-testid="start-menu"]', { timeout: 30000 });
  await page.evaluate(() => { localStorage.setItem('pv-lang', 'ko'); localStorage.removeItem('pv-matchday-view'); });
  await page.reload();
  await page.waitForSelector('[data-testid="start-menu"]', { timeout: 30000 });
  // warm the catalogue (first run downloads it)
  const cat = await page.evaluate(async () => { try { const r = await fetch('pvart://catalog/v1.json'); if (!r.ok) return { status: r.status }; const c = await r.json(); return { agents: Object.keys(c.agents).length, roles: Object.keys(c.roles), sample: c.agents.jett?.icon }; } catch (e) { return { error: String(e) }; } });
  console.log('catalogue', JSON.stringify(cat));

  // ── quick match: load screen → HUD → cams → report ──
  await page.getByTestId('start-quick-match').click();
  await page.waitForSelector('[data-testid="screen-match-day"]', { timeout: 20000 });
  await page.selectOption('[data-testid="map-select"]', MAP);
  await page.getByTestId('run-match').click();
  await page.waitForSelector('[data-testid="loading-screen"][data-layout="match"]', { timeout: 30000 });
  await page.waitForTimeout(2500);
  await shot(page, 'load-screen');
  await page.waitForSelector('[data-testid="live-match"]', { timeout: 240000 });
  await page.getByTestId('round-chip-3').click();
  const r3 = await page.locator('.rv-scrub').evaluate((el) => Number(el.min)) + BUY_MS;
  await page.locator('.rv-scrub').fill(String(r3 + 30000));
  await page.waitForTimeout(2500);
  await shot(page, 'hud-tactical');
  await shot(page, 'hud-killfeed', page.getByTestId('event-feed'));
  await shot(page, 'hud-ally-panel', page.getByTestId('ally-panel'));
  if (await page.getByTestId('view-mode-cams').count()) {
    await page.getByTestId('view-mode-cams').click();
    await page.waitForTimeout(9000);
    await shot(page, 'team-cams');
    await page.getByTestId('view-mode-tactical').click().catch(() => undefined);
  }
  await page.getByTestId('md-exit').click();
  await page.getByTestId('tab-review').click().catch(() => undefined);
  await page.waitForTimeout(1500);
  if (await page.getByTestId('match-report').count()) await shot(page, 'match-report', page.getByTestId('match-report'));
  else await shot(page, 'review');

  // ── career: roster, player profile, tactics comp picker ──
  await page.reload();
  await startCareer(page);
  if (await page.getByTestId('tutorial').count()) await page.getByTestId('tutorial-skip').click();
  await page.getByTestId('nav-my-squad').click().catch(() => undefined);
  await page.waitForSelector('[data-testid="my-squad"]', { timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  await shot(page, 'roster');
  const first = page.locator('[data-testid^="sq-row-"]').first();
  if (await first.count()) {
    await first.click();
    await page.waitForSelector('[data-testid="player-profile"]', { timeout: 10000 });
    await page.waitForTimeout(1200);
    await shot(page, 'player-profile');
  }
  await page.getByTestId('nav-tactics').click();
  await page.waitForSelector('[data-testid="career-tactics"]', { timeout: 20000 });
  await page.getByTestId('tx-map-Lotus').click().catch(async () => { await page.locator('[data-testid^="tx-map"] >> text=Lotus').first().click(); });
  await page.waitForSelector('[data-testid="tx-comp-candidates"]', { timeout: 60000 });
  await page.waitForTimeout(1500);
  await shot(page, 'comp-picker', page.getByTestId('tx-panel-comp'));
  console.log(`shots in ${OUT}`);
} finally {
  await app.close();
  fs.rmSync(SAVES, { recursive: true, force: true });
}
