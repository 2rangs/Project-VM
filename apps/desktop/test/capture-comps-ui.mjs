// Capture: per-team agent comps on the match screens + the comp pickers + the round-review column.
//   [PV_CAPTURE_MAP=split] node test/capture-comps-ui.mjs [outDir]   (after `npm run build`; opens a real window)
// 1. Quick match on the map (per-map comp choice ON): checks the two teams field different comps, then
//    shots the tactical view (cards), the team cams (both sides' models / icons) and the review column.
// 2. A new career (temp saves): the tactics screen's comp picker on Lotus, take a candidate, shot.
// Uses the user's local assets (model pack, map mesh) when present, so the cams show real models.
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { startCareer } from './e2e-club-step.mjs';

const require = createRequire(process.env.PLAYWRIGHT_REQUIRE_BASE || '/opt/node-tools/');
const { _electron: electron } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const OUT = path.resolve(process.argv[2] ?? path.join(appDir, 'docs'));
fs.mkdirSync(OUT, { recursive: true });
const electronPath = createRequire(path.join(appDir, 'package.json'))('electron');
const SAVES = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-comps-capture-'));
const BUY_MS = 30000;
const MAP = (process.env.PV_CAPTURE_MAP ?? 'split').toLowerCase();

const app = await electron.launch({
  executablePath: electronPath,
  args: [path.join(appDir, 'out/main/index.js'), '--no-sandbox'],
  cwd: appDir,
  env: { ...process.env, PV_SAVES_DIR: SAVES, PV_REPO_ROOT: path.resolve(appDir, '..', '..') },
});
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  await page.setViewportSize({ width: 1600, height: 960 }).catch(() => undefined);
  await page.waitForSelector('[data-testid="start-menu"]', { timeout: 30000 });
  await page.evaluate(() => { localStorage.setItem('pv-lang', 'ko'); localStorage.removeItem('pv-matchday-view'); localStorage.removeItem('pv-comp-select'); });
  await page.reload();
  await page.waitForSelector('[data-testid="start-menu"]', { timeout: 30000 });

  // ── 1. quick match ──
  await page.getByTestId('start-quick-match').click();
  await page.waitForSelector('[data-testid="screen-match-day"]', { timeout: 20000 });
  await page.selectOption('[data-testid="map-select"]', MAP);
  await page.getByTestId('run-match').click();
  await page.waitForSelector('[data-testid="live-match"]', { timeout: 240000 });
  const live = page.getByTestId('live-match');
  const compA = await live.getAttribute('data-comp-a');
  const compB = await live.getAttribute('data-comp-b');
  console.log(`comps  A: ${compA}\n       B: ${compB}`);
  const set = (c) => (c ?? '').split(',').sort().join(',');
  assert.ok(compA && compB, 'both comps reported');
  if (set(compA) === set(compB)) console.log('NOTE: both teams fielded the same five agents (different seats) on this map');
  // mid-round of round 3, players spread out
  await page.getByTestId('round-chip-3').click();
  const r3 = await page.locator('.rv-scrub').evaluate((el) => Number(el.min)) + BUY_MS;
  await page.locator('.rv-scrub').fill(String(r3 + 14000));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(OUT, `comps-tactical-${MAP}.png`) });
  const ally = await page.locator('[data-testid^="ally-card-"] ').allInnerTexts();
  const enemy = await page.locator('[data-testid^="enemy-card-"]').allInnerTexts();
  console.log('ally cards :', ally.map((x) => x.split('\n').slice(0, 2).join(' ')).join(' | '));
  console.log('enemy cards:', enemy.map((x) => x.split('\n').slice(0, 2).join(' ')).join(' | '));
  if (await page.getByTestId('view-mode-cams').count()) {
    await page.getByTestId('view-mode-cams').click();
    await page.waitForTimeout(9000); // models + map mesh settle
    await page.screenshot({ path: path.join(OUT, `comps-cams-${MAP}.png`) });
    // a later instant where the cams see enemies
    await page.locator('.rv-scrub').fill(String(r3 + 24000));
    await page.waitForTimeout(4000);
    await page.screenshot({ path: path.join(OUT, `comps-cams-${MAP}-2.png`) });
    await page.getByTestId('view-mode-tactical').click().catch(() => undefined);
  }
  // review column (round why)
  await page.getByTestId('md-exit').click();
  await page.getByTestId('tab-review').click();
  await page.waitForSelector('[data-testid="rev-decisions-panel"]', { timeout: 20000 });
  await page.getByTestId('dec-pick-3').click();
  await page.waitForSelector('[data-testid="dec-round"] [data-testid="round-why"]', { timeout: 10000 });
  await page.getByTestId('round-why').scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, 'comps-review-window.png') });
  await page.getByTestId('round-why').screenshot({ path: path.join(OUT, 'comps-round-why.png') });
  const clip = await page.getByTestId('round-why').evaluate((el) => { const r = el.getBoundingClientRect(); const p = el.closest('.maincontent')?.getBoundingClientRect(); return { left: r.left, pLeft: p?.left ?? 0, sx: el.closest('.maincontent')?.scrollLeft ?? 0 }; });
  console.log('round-why left edge', clip);
  await page.getByTestId('match-report').screenshot({ path: path.join(OUT, 'comps-match-report.png') }).catch(() => undefined);

  // ── 2. career tactics comp picker ──
  await page.reload();
  await startCareer(page);
  if (await page.getByTestId('tutorial').count()) await page.getByTestId('tutorial-skip').click();
  await page.getByTestId('nav-tactics').click();
  await page.waitForSelector('[data-testid="career-tactics"]', { timeout: 20000 });
  await page.screenshot({ path: path.join(OUT, 'comps-nav-tactics.png') });
  await page.getByTestId('tx-map-Lotus').click().catch(async () => { await page.locator('[data-testid^="tx-map"] >> text=Lotus').first().click(); });
  await page.waitForSelector('[data-testid="tx-comp-candidates"]', { timeout: 60000 });
  await page.waitForTimeout(1500); // portraits
  await page.getByTestId('tx-panel-comp').screenshot({ path: path.join(OUT, 'comps-tactics-picker.png') });
  await page.getByTestId('tx-comp-use-1').click();
  await page.waitForSelector('[data-testid="tx-comp"][data-state="manager"]', { timeout: 20000 });
  await page.getByTestId('tx-comp-custom').click();
  await page.waitForTimeout(800);
  await page.getByTestId('tx-panel-comp').screenshot({ path: path.join(OUT, 'comps-tactics-picker-set.png') });
  await page.screenshot({ path: path.join(OUT, 'comps-tactics-window.png') });
  await page.waitForTimeout(1000); // the slot write is async
  console.log('saved comps:', JSON.stringify(JSON.parse(fs.readFileSync(path.join(SAVES, 'slot1.json'), 'utf8')).career?.ext?.fmTactics?.comps ?? null));
  // nav icons (Dynamics / Youth)
  await page.locator('.leftnav, nav').first().screenshot({ path: path.join(OUT, 'comps-leftnav.png') }).catch(() => undefined);
  console.log(`shots in ${OUT}`);
} finally {
  await app.close();
  fs.rmSync(SAVES, { recursive: true, force: true });
}
