// Capture the Match Day sandbox comp picker (our comp + opponent AI-coach comp) and the one-shot
// loading screen now showing both fives. Usage: node test/capture-md-comps.mjs <outDir>
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(process.env.PLAYWRIGHT_REQUIRE_BASE || '/opt/node-tools/');
const { _electron: electron } = require('playwright');
const appDir = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = process.argv[2] || path.join(appDir, 'docs');
const electronPath = createRequire(path.join(appDir, 'package.json'))('electron');

const app = await electron.launch({
  executablePath: electronPath,
  args: [path.join(appDir, 'out/main/index.js'), '--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'],
  cwd: appDir,
  env: {
    ...process.env,
    PV_TRACES_DIR: path.join(appDir, 'test/fixtures/traces'), PV_GAME_ASSETS: process.env.PV_GAME_ASSETS ?? 'off',
    PV_MAP_ASSETS_DIR: path.join(appDir, 'test/fixtures/no-local-assets'),
    PV_BANNER_ASSETS_DIR: path.join(appDir, 'test/fixtures/no-local-assets'),
    PV_MEDIA_ASSETS_DIR: path.join(appDir, 'test/fixtures/no-local-assets'),
    PV_REPO_ROOT: path.resolve(appDir, '..', '..'),
    PV_MATCH_SCRIPT: path.join(appDir, 'scripts', 'run-match.mts'),
    PV_SESSION_SCRIPT: path.join(appDir, 'scripts', 'match-session.mts'),
  },
});
const page = await app.firstWindow();
page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));

const enter = async () => {
  await page.waitForSelector('[data-testid="start-menu"]', { timeout: 20000 });
  await page.getByTestId('start-quick-match').click();
  await page.waitForSelector('[data-testid="screen-match-day"]', { timeout: 20000 });
};
await enter();
await page.evaluate(() => { localStorage.setItem('pv-lang', 'ko'); localStorage.setItem('pv-comp-select', '1'); });
await page.reload();
await enter();

// open the comp picker, wait for the opponent AI pick to arrive, screenshot the panel
await page.getByTestId('match-comp-toggle').click();
await page.waitForSelector('[data-testid="match-comp"]', { timeout: 10000 });
await page.waitForSelector('[data-testid="md-comp-opp"] .cp-five .cp-agent', { timeout: 15000 });
await page.waitForTimeout(800);
await page.screenshot({ path: path.join(OUT, 'md-comp-picker.png') });
console.log('our comp state:', await page.locator('[data-testid="md-comp-picker"]').getAttribute('data-state'));
console.log('opponent five:', await page.locator('[data-testid="md-comp-opp"] .cp-aname').allInnerTexts());

// run the match → the loading screen now shows both fives (predicted)
await page.getByTestId('run-match').click();
await page.waitForSelector('[data-testid="loading-screen"][data-layout="match"]', { timeout: 15000 });
await page.waitForFunction(() => (document.querySelectorAll('[data-testid="matchload-ally"] .pvm-agent').length > 0) &&
  Array.from(document.querySelectorAll('[data-testid="matchload-enemy"] .pvm-agent')).some((e) => e.textContent?.trim()), null, { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(600);
await page.screenshot({ path: path.join(OUT, 'md-loadscreen-comps.png') });
console.log('ally load names:', await page.locator('[data-testid="matchload-ally"] .pvm-name').allInnerTexts());
console.log('ally load agents:', await page.locator('[data-testid="matchload-ally"] .pvm-agent').allInnerTexts());
console.log('enemy load agents:', await page.locator('[data-testid="matchload-enemy"] .pvm-agent').allInnerTexts());

await app.close();
console.log('CAPTURE OK — screenshots in', OUT);
