// E2E: the model import wizard. Launch the built Electron app with an empty PV_USER_MODELS_DIR, open
// dev tools, import a synthetic glTF through the wizard (file picker → auto-detect → set it as a
// full-body character for a live-comp agent → Save), confirm the wizard wrote a valid pack.json into
// that folder, then run a real match and confirm it loads the pack with no page errors. The synthetic
// fixture is original/abstract (test/fixtures/pack) — the app ships / downloads NO models.
//
//   xvfb-run -a node test/e2e.pack-import.test.mjs   (Linux headless)
// Needs: npm run build, PLAYWRIGHT_REQUIRE_BASE pointing at a node_modules with playwright.
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(process.env.PLAYWRIGHT_REQUIRE_BASE || '/opt/node-tools/');
const { _electron: electron } = require('playwright');

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const requireApp = createRequire(path.join(appDir, 'package.json'));
const electronPath = requireApp('electron');
const SRC_GLTF = path.join(appDir, 'test', 'fixtures', 'pack', 'synthetic-char.gltf');

async function main() {
  assert.ok(fs.existsSync(path.join(appDir, 'out/main/index.js')), 'run `npm run build` first');
  assert.ok(fs.existsSync(SRC_GLTF), 'synthetic fixture present (test/fixtures/pack/make-fixtures.mjs)');
  const userModels = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-import-'));

  const app = await electron.launch({
    executablePath: electronPath,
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
      PV_USER_MODELS_DIR: userModels, // the wizard writes here; the match reads here
      PV_REPO_ROOT: path.resolve(appDir, '..', '..'),
      PV_MATCH_SCRIPT: path.join(appDir, 'scripts', 'run-match.mts'),
      PV_SESSION_SCRIPT: path.join(appDir, 'scripts', 'match-session.mts'),
    },
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => { console.log(`[pageerror] ${e.message}`); errors.push(e.message); });

  const enterSandbox = async () => {
    await page.waitForSelector('[data-testid="start-menu"]', { timeout: 20000 });
    await page.getByTestId('start-quick-match').click();
    await page.waitForSelector('[data-testid="screen-match-day"]', { timeout: 20000 });
  };
  await enterSandbox();
  // Korean UI, and force the 3D-capable "medium" preset so the match actually builds the team cams and
  // runs the user-pack path (swiftshader is otherwise detected as low-spec → 3D off).
  await page.evaluate(() => { localStorage.setItem('pv-lang', 'ko'); localStorage.setItem('pv-graphics-quality', 'medium'); });
  await page.reload();
  await enterSandbox();

  // ── dev tools → import wizard ──
  await page.getByTestId('nav-dev-debugger').click();
  await page.waitForSelector('[data-testid="model-import-wizard"]', { timeout: 10000 });
  await page.waitForSelector('[data-testid="import-dropzone"]');

  // feed the synthetic glTF through the hidden file input (same path a drop takes)
  await page.setInputFiles('[data-testid="import-file-input"]', SRC_GLTF);
  const item = page.locator('[data-testid^="import-item-"]').first();
  await item.waitFor({ timeout: 15000 });
  // the wizard already copied the file into the pack folder
  assert.ok(fs.existsSync(path.join(userModels, 'imported', 'synthetic-char.gltf')), 'file copied into the pack folder');

  // force it to a full-body character for a live-comp agent so the match shows it
  const kindSel = item.locator('[data-testid^="import-kind-"]');
  await kindSel.selectOption('character');
  const keySel = item.locator('[data-testid^="import-key-"]');
  await keySel.selectOption('omen');
  await page.waitForTimeout(1200); // let the 3D preview settle for the screenshot
  await page.screenshot({ path: path.join(appDir, 'docs', 'desktop-pack-import-wizard.png') }).catch(() => {});

  // ── sidecar import: <name>.gltf + <name>.materials.json + a texture → bound to the named material ──
  const side = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-side-'));
  const g = JSON.parse(fs.readFileSync(SRC_GLTF, 'utf8'));
  g.materials = [{ name: 'M_Skin', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1] } }];
  for (const m of g.meshes) for (const pr of m.primitives) pr.material = 0;
  fs.writeFileSync(path.join(side, 'sidecar_cs.gltf'), JSON.stringify(g));
  fs.writeFileSync(path.join(side, 'sidecar_cs.materials.json'), JSON.stringify({ M_Skin: { Textures: { Diffuse: '/Game/Fake/T_Skin_D.T_Skin_D' } } }));
  // 1×1 opaque PNG (generated, not an asset)
  fs.writeFileSync(path.join(side, 'T_Skin_D.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'));
  await page.setInputFiles('[data-testid="import-file-input"]', ['sidecar_cs.gltf', 'sidecar_cs.materials.json', 'T_Skin_D.png'].map((f) => path.join(side, f)));
  const sideItem = page.locator('[data-testid^="import-item-"]').nth(1);
  await sideItem.waitFor({ timeout: 15000 });
  const note = await sideItem.locator('[data-testid^="import-texnote-"]').textContent();
  assert.match(note ?? '', /텍스처 1개 복사 · 재질 1\/1개 연결/, `sidecar texture bound (note: ${note})`);
  assert.ok(fs.existsSync(path.join(userModels, 'imported', 'sidecar_cs', 'textures', 'T_Skin_D.png')), 'texture copied next to the model');
  // "sidecar_cs" names no agent → it lands 미지정(저장 안 됨) until the user picks a target (task D). Pick one.
  assert.ok(await sideItem.locator('[data-testid^="import-unassigned-"]').count(), 'no-agent model is flagged 미지정');
  await sideItem.locator('[data-testid^="import-key-"]').selectOption('killjoy');

  // ── folder picker (webkitdirectory): agents/<agent>/<file> → that agent, relative paths kept ──
  const pick = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-pick-'));
  const root = path.join(pick, 'my_models');
  fs.mkdirSync(path.join(root, 'agents', 'jett'), { recursive: true });
  fs.copyFileSync(SRC_GLTF, path.join(root, 'agents', 'jett', 'cs.gltf'));
  await page.setInputFiles('[data-testid="import-dir-input"]', root);
  const dirItem = page.locator('[data-testid^="import-item-"]').nth(2);
  await dirItem.waitFor({ timeout: 15000 });
  assert.equal(await dirItem.locator('[data-testid^="import-key-"]').inputValue(), 'jett', 'folder name gave the agent');
  assert.equal(await dirItem.locator('[data-testid^="import-kind-"]').inputValue(), 'character', 'cs mark gave full body');

  // the 요원별 배정 grid reflects the imported jett character in jett's cs cell
  assert.ok(await page.getByTestId('import-agent-table').count(), 'agent assignment grid shown');
  const jettCs = page.locator('[data-testid="import-agent-row-jett"] td').nth(1).locator('select');
  assert.notEqual(await jettCs.inputValue(), '', 'jett cs cell shows the imported jett character');

  // ── dumped-dump layout: FP_/GN_ animation files, an abilities/ skill, and an unknown plushie ──
  // The synthetic .glb fixtures stand in for the real meshes; the FILE NAMES / PATHS drive classification
  // (FP_<Gun> → fp animation, GN_<Gun> → weapon animation, abilities/<skill> → prop, plushies → 미지정).
  const SRC_GLB = path.join(appDir, 'test', 'fixtures', 'pack', 'synthetic-fp.glb');
  const SRC_WGLB = path.join(appDir, 'test', 'fixtures', 'pack', 'synthetic-weapon.glb');
  assert.ok(fs.existsSync(SRC_GLB) && fs.existsSync(SRC_WGLB), 'binary .glb fixtures present (make-glb-fixtures.mjs)');
  const dump = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pv-dump-')), 'valorant_models');
  fs.mkdirSync(path.join(dump, 'agents_fp', 'animations', 'weapons', 'vandal'), { recursive: true });
  fs.mkdirSync(path.join(dump, 'abilities', 'owl-drone'), { recursive: true });
  fs.mkdirSync(path.join(dump, 'plushies', 'teddy'), { recursive: true });
  fs.copyFileSync(SRC_GLB, path.join(dump, 'agents_fp', 'animations', 'weapons', 'vandal', 'FP_Vandal.glb'));
  fs.copyFileSync(SRC_WGLB, path.join(dump, 'agents_fp', 'animations', 'weapons', 'vandal', 'GN_Vandal.glb'));
  fs.copyFileSync(SRC_WGLB, path.join(dump, 'abilities', 'owl-drone', 'owl-drone.glb'));
  fs.copyFileSync(SRC_GLB, path.join(dump, 'plushies', 'teddy', 'teddy.glb'));
  const itemCountBefore = await page.locator('[data-testid^="import-item-"]').count();
  await page.setInputFiles('[data-testid="import-dir-input"]', dump);
  await page.waitForFunction((n) => document.querySelectorAll('[data-testid^="import-item-"]').length >= n + 4, itemCountBefore, { timeout: 20000 });
  // the summary header counts animation + 미지정 (plushie)
  const summary = await page.getByTestId('import-summary').textContent();
  assert.match(summary ?? '', /애니메이션 2/, `summary counts 2 animation files (got: ${summary})`);
  assert.match(summary ?? '', /미지정 1/, `summary counts the plushie as 미지정 (got: ${summary})`);

  // locate the FP_/GN_ items by their filename label and confirm kind=animation, target + gun key
  const itemByName = (name) => page.locator('[data-testid^="import-item-"]').filter({ hasText: name }).first();
  const fpAnim = itemByName('FP_Vandal.glb');
  assert.equal(await fpAnim.locator('[data-testid^="import-kind-"]').inputValue(), 'animation', 'FP_ → animation');
  assert.equal(await fpAnim.locator('[data-testid^="import-animtarget-"]').inputValue(), 'fp', 'FP_ → fp target');
  assert.equal(await fpAnim.locator('[data-testid^="import-key-"]').inputValue(), 'vandal', 'FP_Vandal → vandal');
  const gnAnim = itemByName('GN_Vandal.glb');
  assert.equal(await gnAnim.locator('[data-testid^="import-animtarget-"]').inputValue(), 'weapon', 'GN_ → weapon target');
  // the abilities/ skill resolves to its casting agent:kind (Owl Drone → Sova)
  const owl = itemByName('owl-drone.glb');
  assert.equal(await owl.locator('[data-testid^="import-kind-"]').inputValue(), 'prop', 'abilities/ → prop');
  assert.match(await owl.locator('[data-testid^="import-key-"]').inputValue(), /^sova:/, 'owl-drone → sova:<kind>');
  // the plushie is unknown → 미지정 (empty key, flagged, not saved)
  const teddy = itemByName('teddy.glb');
  assert.ok(await teddy.locator('[data-testid^="import-unassigned-"]').count(), 'plushie flagged 미지정');
  assert.equal(await teddy.locator('[data-testid^="import-key-"]').inputValue(), '', 'plushie has no slot key');

  // Save → applied
  await page.getByTestId('import-save').click();
  await page.waitForSelector('[data-testid="import-saved"]', { timeout: 15000 });

  // the wizard wrote a valid pack.json with the per-agent character slot
  const packJsonPath = path.join(userModels, 'pack.json');
  assert.ok(fs.existsSync(packJsonPath), 'pack.json written');
  const pack = JSON.parse(fs.readFileSync(packJsonPath, 'utf8'));
  assert.ok(pack.characters && pack.characters.omen, 'characters.omen slot present');
  assert.equal(pack.characters.omen.file, 'imported/synthetic-char.gltf');
  assert.equal(pack.version, 1);
  const sideSlot = pack.characters.killjoy;
  assert.ok(sideSlot && sideSlot.file === 'imported/sidecar_cs/sidecar_cs.gltf', 'sidecar model saved under the chosen agent');
  assert.equal(sideSlot.materials?.M_Skin?.map, 'imported/sidecar_cs/textures/T_Skin_D.png', 'materials table in pack.json');

  // the FP_/GN_ files landed in the animation library (not as model slots), keyed by gun
  assert.ok(pack.animations && pack.animations.fp && pack.animations.weapon, 'animations library present');
  assert.match(pack.animations.fp.vandal ?? '', /FP_Vandal\.glb$/, 'fp vandal animation saved');
  assert.match(pack.animations.weapon.vandal ?? '', /GN_Vandal\.glb$/, 'weapon vandal animation saved');
  // the abilities/ skill is a per-agent prop; the plushie (미지정) was NOT written anywhere
  const owlSlot = Object.entries(pack.props ?? {}).find(([k]) => k.startsWith('sova:'));
  assert.ok(owlSlot, 'owl-drone saved as a sova:<kind> prop');
  const allFiles = JSON.stringify(pack);
  assert.ok(!allFiles.includes('teddy'), 'the unknown plushie was left 미지정 (not saved anywhere)');

  // ── run a match: it should load the pack with no page errors ──
  const errorsBefore = errors.length;
  await page.getByTestId('nav-match-day').click();
  await page.waitForSelector('[data-testid="screen-match-day"]', { timeout: 20000 });
  await page.getByTestId('run-match').click();
  await page.waitForSelector('[data-testid="loading-screen"][data-layout="match"]', { timeout: 15000 });
  await page.waitForSelector('.rv-src-simulated', { timeout: 90000 });
  await page.waitForSelector('[data-testid="scoreboard"]', { timeout: 5000 });
  // switch to the 3D team cam so the pack character + ability-prop path actually renders
  const cams = page.getByTestId('view-mode-cams');
  if (await cams.count()) {
    await cams.click();
    await page.waitForTimeout(500);
    await page.getByTestId('playpause').click().catch(() => {}); // let the round play so abilities/figures animate
    await page.waitForTimeout(4000);
    await page.screenshot({ path: path.join(appDir, 'docs', 'desktop-pack-import-match.png') }).catch(() => {});
  } else {
    await page.waitForTimeout(1500);
  }

  assert.equal(errors.length, errorsBefore, `no page errors during the pack match (got: ${errors.slice(errorsBefore).join(' | ')})`);

  await app.close();
  try { fs.rmSync(userModels, { recursive: true, force: true }); } catch { /* best effort */ }
  console.log('E2E pack-import OK — wizard imported a synthetic glTF, wrote pack.json, match loaded it cleanly.');
}

main().catch((e) => { console.error('E2E pack-import FAILED:', e); process.exit(1); });
