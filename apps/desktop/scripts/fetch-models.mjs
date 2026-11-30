// Fetch licensed 3D models for the team cams into apps/desktop/assets/models/ (gitignored) and write
// a manifest.json the renderer reads (see models-registry.ts). The app runs with or without it: when
// no manifest / no files are present, the cams use the original procedural models in models.ts.
//
//   node scripts/fetch-models.mjs [--optimize] [--sources <path>]
//
// This script does NOT scrape or crawl any site. It reads an EXPLICIT, user-curated source list
// (assets/models/sources.json — see sources.example.json) where every entry names its own licence and
// origin. It refuses any entry that is not clearly licensed for reuse (CC0 / CC-BY / … ): the demo
// only ever carries assets we have the right to use. Riot/VALORANT or other copyrighted game assets
// are NOT valid sources here, whatever a datamining archive hosts — a third party hosting a file does
// not license it. Populate sources.json yourself with models you have verified the rights to (e.g.
// CC0/CC-BY from Quaternius, Kenney, or Sketchfab/Poly Haven entries whose licence you have checked).
//
// Downloads are sequential with a small delay (gentle on the host). User-Agent matches the other
// fetch scripts. With --optimize, each downloaded file is run through scripts/gltf-optimize.mjs
// (texture resize + meshopt + a 2-step LOD) if that tool's deps are installed.

import { mkdir, writeFile, readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', 'assets', 'models');
const UA = { 'User-Agent': 'ProjectV-fetch/1.0 (personal, non-commercial)' };
const exists = (p) => access(p).then(() => true, () => false);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Keep this in sync with ALLOWED_LICENCES in models-registry.ts.
const ALLOWED_LICENCES = ['CC0-1.0', 'CC-BY-4.0', 'CC-BY-3.0', 'CC-BY-SA-4.0', 'CC-BY-SA-3.0', 'MIT', 'Apache-2.0'];
const KINDS = { agent: 'agents', weapon: 'weapons', prop: 'props' };

const args = process.argv.slice(2);
const optimize = args.includes('--optimize');
const srcArg = args[args.indexOf('--sources') + 1];
const sourcesPath = srcArg && !srcArg.startsWith('--') ? path.resolve(srcArg) : path.join(root, 'sources.json');

async function loadSources() {
  if (!(await exists(sourcesPath))) {
    console.log(`No source list at ${sourcesPath}.`);
    console.log('Copy assets/models/sources.example.json to sources.json and fill in models you have verified the rights to.');
    console.log('The app will keep using the original procedural models until then.');
    return [];
  }
  try {
    const list = JSON.parse(await readFile(sourcesPath, 'utf8'));
    return Array.isArray(list) ? list : (Array.isArray(list.models) ? list.models : []);
  } catch (e) {
    console.error('sources.json is not valid JSON:', e.message);
    return [];
  }
}

function validate(entry, i) {
  const where = `entry #${i}${entry?.key ? ` (${entry.key})` : ''}`;
  if (!entry || typeof entry !== 'object') return `${where}: not an object`;
  if (!KINDS[entry.kind]) return `${where}: kind must be one of ${Object.keys(KINDS).join(', ')}`;
  if (typeof entry.key !== 'string' || !entry.key) return `${where}: missing key`;
  if (typeof entry.url !== 'string' || !/^https?:\/\//.test(entry.url)) return `${where}: missing/!http url`;
  if (!ALLOWED_LICENCES.includes(entry.licence)) return `${where}: licence "${entry.licence}" is not in the allowed set (${ALLOWED_LICENCES.join(', ')}) — refusing`;
  if (typeof entry.source !== 'string' || !entry.source) return `${where}: missing source (where it came from / licence page)`;
  return null;
}

async function download(url, dest) {
  if (await exists(dest)) return 'cached';
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, Buffer.from(await r.arrayBuffer()));
  await sleep(600); // low request rate
  return 'downloaded';
}

function runOptimize(file) {
  const out = file.replace(/\.glb$/i, '');
  const res = spawnSync(process.execPath, [path.join(here, 'gltf-optimize.mjs'), file, '--lods'], { stdio: 'inherit' });
  if (res.status !== 0) { console.warn(`  (optimize skipped for ${path.basename(file)} — see gltf-optimize.mjs deps)`); return null; }
  return out;
}

const sources = await loadSources();
await mkdir(root, { recursive: true });

const manifest = { version: 1, generatedAt: new Date().toISOString(), agents: {}, weapons: {}, props: {} };
let ok = 0, skipped = 0;

for (let i = 0; i < sources.length; i++) {
  const e = sources[i];
  const err = validate(e, i);
  if (err) { console.error('SKIP', err); skipped++; continue; }
  const subdir = KINDS[e.kind];
  const rel = `${subdir}/${e.key}.glb`;
  const dest = path.join(root, rel);
  try {
    const how = await download(e.url, dest);
    const lods = [];
    for (let li = 0; li < (e.lods?.length ?? 0); li++) {
      const lrel = `${subdir}/${e.key}.lod${li + 1}.glb`;
      await download(e.lods[li].url ?? e.lods[li], path.join(root, lrel));
      lods.push(lrel);
    }
    if (optimize) {
      runOptimize(dest);
      // gltf-optimize writes <key>.lod1.glb next to the base when --lods is used
      const genLod = `${subdir}/${e.key}.lod1.glb`;
      if (!lods.length && (await exists(path.join(root, genLod)))) lods.push(genLod);
    }
    const bucket = e.kind === 'agent' ? manifest.agents : e.kind === 'weapon' ? manifest.weapons : manifest.props;
    bucket[e.key] = {
      file: rel,
      licence: { licence: e.licence, source: e.source, author: e.author, attribution: e.attribution, title: e.title },
      skeleton: e.skeleton ?? (e.kind === 'agent' ? 'humanoid' : 'static'),
      ...(e.retarget ? { retarget: e.retarget } : {}),
      ...(lods.length ? { lods } : {}),
      ...(e.tris ? { tris: e.tris } : {}),
    };
    console.log(`${how === 'cached' ? 'have' : 'got '} ${e.kind}/${e.key} [${e.licence}]`);
    ok++;
  } catch (err) {
    console.error('SKIP', `${e.kind}/${e.key}:`, err.message);
    skipped++;
  }
}

await writeFile(path.join(root, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`\ndone: ${ok} model(s), ${skipped} skipped → ${path.join(root, 'manifest.json')}`);
if (ok === 0) console.log('No models fetched — the cams will use the original procedural models (fallback).');
