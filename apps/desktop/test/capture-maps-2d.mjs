// Capture the 2D tactical match screen for each of the 11 pool maps into
// docs/screenshots/pv5-all-maps/<map>.png, each kept at or under 300 KB (palette-quantised with
// ImageMagick `convert`). Not a gate — a doc-asset generator.
//   After `npm run build`:  xvfb-run -a node test/capture-maps-2d.mjs
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(process.env.PLAYWRIGHT_REQUIRE_BASE || '/opt/node-tools/');
const { _electron: electron } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const repoRoot = path.resolve(appDir, '..', '..');
const OUT = path.join(repoRoot, 'docs', 'screenshots', 'pv5-all-maps');
fs.mkdirSync(OUT, { recursive: true });
const MAX_KB = 300;

const MAPS = ['ascent', 'abyss', 'bind', 'breeze', 'fracture', 'haven', 'icebox', 'lotus', 'pearl', 'split', 'sunset'];

// Quantise a PNG down until it fits the budget (256 → 128 → 64 colours), in place.
function fitBudget(file) {
  const kb = () => Math.round(fs.statSync(file).size / 1024);
  if (kb() <= MAX_KB) return kb();
  for (const colors of [256, 128, 64, 32]) {
    try { execFileSync('convert', [file, '-strip', '+dither', '-colors', String(colors), `png8:${file}`]); } catch { /* */ }
    if (kb() <= MAX_KB) return kb();
  }
  return kb();
}

async function main() {
  const app = await electron.launch({
    executablePath: createRequire(path.join(appDir, 'package.json'))('electron'),
    args: [path.join(appDir, 'out/main/index.js'), '--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'],
    cwd: appDir,
    env: {
      ...process.env,
      PV_TRACES_DIR: path.join(appDir, 'test/fixtures/traces'),
      PV_MAP_ASSETS_DIR: path.join(appDir, 'test/fixtures/no-local-assets'),
      PV_BANNER_ASSETS_DIR: path.join(appDir, 'test/fixtures/no-local-assets'),
      PV_MEDIA_ASSETS_DIR: path.join(appDir, 'test/fixtures/no-local-assets'),
      PV_REPO_ROOT: repoRoot,
      PV_MATCH_SCRIPT: path.join(appDir, 'scripts', 'run-match.mts'),
      PV_SESSION_SCRIPT: path.join(appDir, 'scripts', 'match-session.mts'),
    },
  });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  await page.setViewportSize?.({ width: 1366, height: 768 }).catch(() => {});

  const enter = async () => {
    await page.waitForSelector('[data-testid="start-menu"]', { timeout: 30000 });
    await page.getByTestId('start-quick-match').click();
    await page.waitForSelector('[data-testid="screen-match-day"]', { timeout: 20000 });
  };
  await enter();
  await page.evaluate(() => { try { localStorage.setItem('pv-lang', 'ko'); localStorage.removeItem('pv-matchday-view'); localStorage.setItem('pv-graphics-quality', 'medium'); } catch { /* */ } });
  await page.reload();
  await enter();

  for (const id of MAPS) {
    await page.selectOption('[data-testid="map-select"]', id);
    await page.getByTestId('run-match').click();
    await page.waitForSelector('.rv-src-simulated', { timeout: 120000 });
    await page.waitForSelector('[data-testid="tactical-map"]', { timeout: 10000 });
    // Jump a few rounds in and seek to mid-round so the 2D map shows live positions, not the buy screen.
    await page.getByTestId('round-chip-4').click().catch(() => {});
    await page.waitForTimeout(400);
    const scrub = page.locator('.rv-scrub');
    if (await scrub.count()) {
      const min = await scrub.evaluate((el) => Number(el.min));
      await scrub.fill(String(min + 30000 + 15000)); // past the 30 s buy phase, ~15 s into the round
    }
    await page.waitForTimeout(1000);
    const file = path.join(OUT, `${id}.png`);
    await page.screenshot({ path: file }); // full 2D screen (tactical map + ally/enemy panels)
    const kb = fitBudget(file);
    console.log(`[shot] ${id.padEnd(9)} ${kb}KB${kb > MAX_KB ? ' !! OVER BUDGET' : ''}`);
    await page.getByTestId('md-exit').click();
    await page.waitForSelector('[data-testid="run-match"]', { timeout: 20000 });
  }
  await app.close();
  console.log(`CAPTURED ${MAPS.length} maps → ${path.relative(repoRoot, OUT)}`);
}
main().catch((e) => { console.error('CAPTURE FAILED:', e); process.exit(1); });
