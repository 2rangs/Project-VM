// Capture the per-agent utility visuals (PV-6) into docs/screenshots/pv6-utility/: the 2D tactical map
// and the 3D team cams with smokes/walls/mollies up, and log the 3D draw-call / FPS cost at the densest
// utility frame. Not a gate — a doc-asset + perf generator. Abilities are enabled only for this capture
// via the 'pv-demo-abilities' demo toggle (default-off engine flag; a normal match is unchanged).
//   After `npm run build`:  xvfb-run -a node test/capture-pv6-utility.mjs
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
const OUT = path.join(repoRoot, 'docs', 'screenshots', 'pv6-utility');
fs.mkdirSync(OUT, { recursive: true });
const MAX_KB = 300;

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
  // High quality (full 3D utility effects) + the demo abilities toggle + Korean UI.
  await page.evaluate(() => {
    try {
      localStorage.setItem('pv-lang', 'ko');
      localStorage.removeItem('pv-matchday-view');
      localStorage.setItem('pv-graphics-quality', 'high');
      localStorage.setItem('pv-demo-abilities', '1');
    } catch { /* */ }
  });
  await page.reload();
  await enter();

  await page.selectOption('[data-testid="map-select"]', 'ascent').catch(() => {});
  await page.getByTestId('run-match').click();
  await page.waitForSelector('.rv-src-simulated', { timeout: 120000 });
  await page.waitForSelector('[data-testid="tactical-map"]', { timeout: 10000 });

  // Prefer a rifle round (round 4+) over the pistol rounds, which barely use utility.
  await page.getByTestId('round-chip-5').click().catch(() => {});
  await page.waitForTimeout(400);

  // Switch to the 3D cams (team picture) so abilityCount reflects the 3D props, then sweep the match
  // clock for the densest utility frame.
  await page.getByTestId('view-mode-cams').click().catch(() => {});
  await page.waitForTimeout(600);
  const scrub = page.locator('.rv-scrub');
  let best = { v: 0, n: -1 };
  if (await scrub.count()) {
    const max = await scrub.evaluate((el) => Number(el.max));
    const cur = await scrub.evaluate((el) => Number(el.value));
    // sweep forward from the chosen round's buy phase; entry utility lands ~5–20 s into the round
    for (let v = cur; v < Math.min(max, cur + 90000); v += 3000) {
      await scrub.fill(String(v));
      await page.waitForTimeout(220);
      const n = await page.evaluate(() => (window.__mdxAbilities ? window.__mdxAbilities() : 0)).catch(() => 0);
      if (n > best.n) best = { v, n };
      if (n >= 6) break;
    }
    await scrub.fill(String(best.v));
    await page.waitForTimeout(900);
  }

  // Deterministic utility-cost probe (6 / 8 / 10 simultaneous smokes/walls/mollies at this quality).
  const probe = await page.evaluate(() => {
    const f = window.__mdxPerfProbe;
    return f ? [6, 8, 10].map((n) => f(n)) : [];
  }).catch(() => []);
  for (const p of probe) {
    const dMs = (p.ms - p.baseMs);
    console.log(`[probe] ${p.count} props @ ${p.quality}/${p.detail}: +${p.drawCalls} draw calls, ${p.triangles} tris, +${dMs.toFixed(3)}ms/frame (base ${p.baseMs?.toFixed?.(2)}→${p.ms?.toFixed?.(2)}ms)`);
  }

  // 3D cams shot + perf at the densest live frame.
  const perf = await page.evaluate(() => {
    const p = window.__mdxPerf || {};
    return { calls: p.calls ?? null, triangles: p.triangles ?? null, avgMs: p.avgMs ?? null, maxMs: p.maxMs ?? null };
  }).catch(() => ({}));
  const abilityCount = best.n;
  const file3d = path.join(OUT, 'cams-3d.png');
  await page.screenshot({ path: file3d });
  const kb3d = fitBudget(file3d);

  // 2D tactical shot at the same clock.
  await page.getByTestId('view-mode-tactical').click().catch(() => {});
  await page.waitForTimeout(900);
  const file2d = path.join(OUT, 'tactical-2d.png');
  await page.screenshot({ path: file2d });
  const kb2d = fitBudget(file2d);

  const fps = perf.avgMs ? Math.round(1000 / perf.avgMs) : null;
  console.log(`[perf] abilityProps=${abilityCount} drawCalls=${perf.calls} triangles=${perf.triangles} avgMs=${perf.avgMs?.toFixed?.(2)} (~${fps} fps) maxMs=${perf.maxMs?.toFixed?.(2)}`);
  console.log(`[shot] tactical-2d ${kb2d}KB  cams-3d ${kb3d}KB → ${path.relative(repoRoot, OUT)}`);
  await app.close();
}
main().catch((e) => { console.error('CAPTURE FAILED:', e); process.exit(1); });
