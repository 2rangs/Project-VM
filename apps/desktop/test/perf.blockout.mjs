// Screenshot + render-cost probe for the navgraph BLOCKOUT (the fallback shown when the optional map
// mesh is not installed). Needs no GLB, so it runs in the cloud container where the meshes are absent.
//   node test/perf.blockout.mjs [map ...]
// Env: PLAYWRIGHT_REQUIRE_BASE (playwright), SHOT_DIR (png per map), Q (high|medium|low), FRAMES, OUT.
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(process.env.PLAYWRIGHT_REQUIRE_BASE || '/opt/node-tools/');
const { _electron: electron } = require('playwright');
const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electronPath = createRequire(path.join(appDir, 'package.json'))('electron');
const esbuild = createRequire(path.join(appDir, 'package.json'))('esbuild');
const repoRoot = path.resolve(appDir, '..', '..');
const ALL = ['ascent', 'bind', 'haven', 'split', 'icebox', 'breeze', 'fracture', 'pearl', 'lotus', 'sunset', 'abyss'];
const maps = process.argv.slice(2).length ? process.argv.slice(2) : ALL;
const Q = process.env.Q ?? 'high';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-perf-blockout-'));
await esbuild.build({ entryPoints: [path.join(appDir, 'test/perf/blockout-harness.ts')], bundle: true, format: 'esm', outfile: path.join(work, 'harness.js'), logLevel: 'error', loader: { '.ts': 'ts' } });
fs.writeFileSync(path.join(work, 'index.html'), '<!doctype html><meta charset="utf-8"><script type="module" src="/harness.js"></script>');
fs.writeFileSync(path.join(work, 'main.cjs'), `const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('disable-renderer-backgrounding'); app.commandLine.appendSwitch('disable-background-timer-throttling'); app.commandLine.appendSwitch('disable-frame-rate-limit');
app.whenReady().then(() => { const w = new BrowserWindow({ width: 1600, height: 900, show: true, webPreferences: { backgroundThrottling: false } }); w.loadURL(process.env.PV_HARNESS_URL + '/index.html'); });`);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const name = path.basename(u.pathname);           // e.g. bind.navgraph.json
  const p = u.pathname.startsWith('/nav/')
    ? path.join(repoRoot, 'datasets', 'spatial', name.split('.')[0], name)
    : path.join(work, name);
  if (!fs.existsSync(p)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(p)] ?? 'application/octet-stream' }); fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}`;
if (process.env.SHOT_DIR) fs.mkdirSync(process.env.SHOT_DIR, { recursive: true });

const results = [];
for (const m of maps) {
  const app = await electron.launch({ executablePath: electronPath, args: [path.join(work, 'main.cjs')], env: { ...process.env, PV_HARNESS_URL: url } });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(`${url}/index.html?map=${m}&q=${Q}&frames=${process.env.FRAMES ?? 240}`);
  try {
    await page.waitForFunction(() => window.__perf || window.__perfError, null, { timeout: 120000, polling: 300 });
    const r = await page.evaluate(() => window.__perf ?? { error: window.__perfError });
    console.log(JSON.stringify(r)); results.push(r);
    if (process.env.SHOT_DIR && !r.error) { await page.waitForTimeout(150); await page.screenshot({ path: path.join(process.env.SHOT_DIR, `${m}-blockout-${Q}.png`) }); }
  } catch (e) { console.log(m, 'failed', String(e).slice(0, 300)); results.push({ map: m, error: String(e) }); }
  await app.close();
}
server.close();
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(results, null, 1));
