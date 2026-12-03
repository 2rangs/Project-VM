// Screenshots + cam-wall timing for the ability visuals (docs/handoff/ability-visuals.md): plays an Ascent
// quick match with the abilities demo toggle on, on the real GPU and the in-game map when installed, and
//   - measures the wall frame time (window.__mdxPerf) over a few seconds of play, abilities off vs on;
//   - shoots the cam wall at the busiest utility moment, a focused monitor, the deterministic showcase
//     (__mdxShowcase: smokes / walls / mollies / recon / flash laid out in front of the focused player),
//     the flash white-out mid-blind and mid-fade (__mdxFlash), and the 2D tactical map at the same clock.
// Output goes to OUT (default: a temp dir) — never committed. Run after `npm run build`, through
// heavy-run.sh:  OUT=/tmp/x node test/capture-ability-visuals.mjs
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(process.env.PLAYWRIGHT_REQUIRE_BASE || '/opt/node-tools/');
const { _electron: electron } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const repoRoot = path.resolve(appDir, '..', '..');
const OUT = process.env.OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'pv-ability-visuals-'));
fs.mkdirSync(OUT, { recursive: true });
const ONLY = process.env.ONLY || ''; // e.g. "showcase,flash" to skip the rest

async function main() {
  const app = await electron.launch({
    executablePath: createRequire(path.join(appDir, 'package.json'))('electron'),
    args: [path.join(appDir, 'out/main/index.js')],
    cwd: appDir,
    env: {
      ...process.env,
      PV_TRACES_DIR: path.join(appDir, 'test/fixtures/traces'),
      PV_REPO_ROOT: repoRoot,
      PV_MATCH_SCRIPT: path.join(appDir, 'scripts', 'run-match.mts'),
      PV_SESSION_SCRIPT: path.join(appDir, 'scripts', 'match-session.mts'),
    },
  });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' || /\[cams\]|ingame/i.test(m.text())) console.log(`[console.${m.type()}] ${m.text().slice(0, 300)}`); });
  await page.setViewportSize?.({ width: 1600, height: 900 }).catch(() => {});
  const shot = async (name) => { const f = path.join(OUT, `${name}.png`); await page.screenshot({ path: f }); console.log(`[shot] ${f}`); };

  const enter = async () => {
    await page.waitForSelector('[data-testid="start-menu"]', { timeout: 60000 });
    await page.getByTestId('start-quick-match').click();
    await page.waitForSelector('[data-testid="screen-match-day"]', { timeout: 30000 });
  };
  const setup = async (abilities) => {
    await page.evaluate((ab) => {
      localStorage.setItem('pv-lang', 'ko');
      localStorage.removeItem('pv-matchday-view');
      localStorage.setItem('pv-graphics-quality', 'high');
      if (ab) localStorage.setItem('pv-demo-abilities', '1'); else localStorage.removeItem('pv-demo-abilities');
    }, abilities);
    await page.reload();
    await enter();
    await page.selectOption('[data-testid="map-select"]', 'ascent').catch(() => {});
    await page.getByTestId('run-match').click();
    await page.waitForSelector('.rv-src-simulated', { timeout: 240000 });
    await page.waitForSelector('[data-testid="tactical-map"]', { timeout: 20000 });
    await page.getByTestId('round-chip-5').click().catch(() => {});
    await page.waitForTimeout(500);
    await page.getByTestId('view-mode-cams').click();
    await page.waitForTimeout(4000); // map mesh + pack warm-up
  };
  const measure = async (label) => {
    // play for 6 s and read the wall's rolling frame time
    const play = page.getByTestId('playpause');
    if (await play.count()) await play.click().catch(() => {});
    await page.waitForTimeout(6000);
    const perf = await page.evaluate(() => ({ ...(window.__mdxPerf || {}) })).catch(() => ({}));
    if (await play.count()) await play.click().catch(() => {});
    console.log(`[perf] ${label}: avg ${perf.avgMs?.toFixed?.(2)} ms, max ${perf.maxMs?.toFixed?.(2)} ms, calls ${perf.calls}, tris ${perf.triangles}, map ${perf.map}, views ${perf.views}`);
    return perf;
  };

  await enter();
  if (!ONLY || ONLY.includes('perf')) { await setup(false); await measure('abilities off'); }
  await setup(true);
  if (!ONLY || ONLY.includes('perf')) await measure('abilities on (playing)');

  const scrub = page.locator('.rv-scrub');
  // the busiest utility moment of this round
  let best = { v: 0, n: -1 };
  if (await scrub.count()) {
    const cur = await scrub.evaluate((el) => Number(el.value));
    const max = await scrub.evaluate((el) => Number(el.max));
    for (let v = cur; v < Math.min(max, cur + 100000); v += 2000) {
      await scrub.fill(String(v));
      await page.waitForTimeout(160);
      const n = await page.evaluate(() => (window.__mdxAbilities ? window.__mdxAbilities() : 0)).catch(() => 0);
      if (n > best.n) best = { v, n };
    }
    await scrub.fill(String(best.v));
    await page.waitForTimeout(1200);
    console.log(`[util] busiest frame t=${best.v} with ${best.n} effects`);
  }
  await shot('01-cam-wall-utility');
  // focus each monitor in turn and keep the one with the most effects on screen (just shoot slot 1..5)
  for (const slot of [1, 2, 3, 4, 5]) {
    await page.getByTestId(`cam-${slot}`).click().catch(() => {});
    await page.waitForTimeout(700);
    await shot(`02-cam-focus-${slot}`);
    await page.getByTestId(`cam-${slot}`).click().catch(() => {}); // unfocus
    await page.waitForTimeout(300);
  }
  const probe = await page.evaluate(() => (window.__mdxPerfProbe ? [6, 10].map((n) => window.__mdxPerfProbe(n)) : [])).catch(() => []);
  for (const p of probe) console.log(`[probe] ${p.count} effects @ ${p.quality}/${p.detail}: +${p.drawCalls} draws, ${p.triangles} tris, ${p.baseMs?.toFixed?.(2)} → ${p.ms?.toFixed?.(2)} ms (single monitor render)`);

  // deterministic showcase on the focused monitor
  if (!ONLY || ONLY.includes('showcase')) {
    await page.getByTestId('cam-1').click().catch(() => {});
    await page.evaluate(() => window.__mdxShowcase?.(true));
    for (const [ms, name] of [[700, '03-showcase-flight'], [1700, '04-showcase-bloom'], [4200, '05-showcase-hold']]) {
      await page.waitForTimeout(ms === 700 ? 300 : ms - 700);
      await shot(name);
    }
    const perf = await page.evaluate(() => ({ ...(window.__mdxPerf || {}) })).catch(() => ({}));
    console.log(`[perf] showcase (10 effects, focused): avg ${perf.avgMs?.toFixed?.(2)} ms, calls ${perf.calls}`);
    await page.evaluate(() => window.__mdxShowcase?.(false));
    await page.getByTestId('cam-1').click().catch(() => {});
    await page.waitForTimeout(400);
  }

  // flash white-out on the focused monitor: mid-blind and mid-fade
  if (!ONLY || ONLY.includes('flash')) {
    await page.getByTestId('cam-2').click().catch(() => {});
    await page.waitForTimeout(600);
    await page.evaluate(() => window.__mdxFlash?.(2250, 'phoenix'));
    await page.waitForTimeout(900); await shot('06-flash-mid-blind');
    await page.waitForTimeout(1500); await shot('07-flash-fading'); // 2.4 s: 150 ms into the 450 ms tail
    await page.waitForTimeout(800); await shot('08-flash-clear');
    await page.getByTestId('cam-2').click().catch(() => {});
    await page.waitForTimeout(400);
  }

  // recon reveal: every living enemy highlighted through walls on our cams (as a recon pulse would)
  if (!ONLY || ONLY.includes('reveal')) {
    await page.evaluate(() => window.__mdxReveal?.(4000));
    await page.waitForTimeout(800); await shot('08b-reveal-wall');
    await page.getByTestId('cam-3').click().catch(() => {});
    await page.waitForTimeout(700); await shot('08c-reveal-focus');
    await page.getByTestId('cam-3').click().catch(() => {});
    await page.waitForTimeout(400);
  }

  // the 2D tactical map at the busiest clock
  await page.getByTestId('view-mode-tactical').click().catch(() => {});
  await page.waitForTimeout(1000);
  await shot('09-tactical-2d');
  await app.close();
  console.log(`[out] ${OUT}`);
}
main().catch((e) => { console.error('CAPTURE FAILED:', e); process.exit(1); });
