// [game-assets] The single in-game asset service. Serves the `pvart://` scheme to the renderer:
//   pvart://catalog/v1.json   — the compact catalogue (shared/game-assets.ts buildGameCatalog), every
//                               image URL already rewritten to pvart://media/...
//   pvart://media/<path>      — one image from media.valorant-api.com/<path>
// Everything is downloaded once from valorant-api.com and kept in <userData>/game-assets (or
// PV_GAME_ASSETS_DIR), so after the first online run the app shows the real art offline. Nothing is
// ever written into the repository: the art is Riot's, used under its fan-content policy, cached
// locally only (docs/THIRD_PARTY_NOTICES.md).
//
// PV_GAME_ASSETS=off    → no network, no cache: an empty catalogue, every image 404s (tests; the UI's text fallback).
// PV_GAME_ASSETS=cache  → cache only, never the network.
import { app, net, protocol } from 'electron';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ASSET_SCHEME, EMPTY_CATALOG, RAW_CATALOG_PATHS, buildGameCatalog, mediaRemoteUrl, toCachedMediaUrl,
  type GameCatalog, type RawCatalogs,
} from '../shared/game-assets.ts';

const API = 'https://valorant-api.com/v1/';
/** Raw catalogues are refreshed after a week (new agents / maps); stale copies serve when offline. */
const API_TTL_MS = 7 * 24 * 3600 * 1000;
const FETCH_TIMEOUT_MS = 15000;

type Mode = 'on' | 'cache' | 'off';
const mode = (): Mode => {
  const v = (process.env.PV_GAME_ASSETS ?? '').toLowerCase();
  return v === 'off' || v === '0' ? 'off' : v === 'cache' ? 'cache' : 'on';
};

function cacheDir(): string {
  if (process.env.PV_GAME_ASSETS_DIR) return process.env.PV_GAME_ASSETS_DIR;
  return path.join(app.getPath('userData'), 'game-assets');
}

/** Must run before `app.whenReady()`: the scheme gets fetch / CORS / secure-context rights. */
export function registerGameAssetScheme(): void {
  protocol.registerSchemesAsPrivileged([{
    scheme: ASSET_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  }]);
}

const inflight = new Map<string, Promise<Buffer | null>>();
/** One download per key at a time. */
function once(key: string, job: () => Promise<Buffer | null>): Promise<Buffer | null> {
  let p = inflight.get(key);
  if (!p) { p = job().finally(() => inflight.delete(key)); inflight.set(key, p); }
  return p;
}

async function download(url: string): Promise<Buffer | null> {
  if (mode() !== 'on') return null;
  try {
    const r = await net.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!r.ok) return null;
    return Buffer.from(await r.arrayBuffer());
  } catch { return null; }
}

async function writeAtomic(file: string, bytes: Buffer): Promise<void> {
  try {
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.part`;
    await writeFile(tmp, bytes);
    await rename(tmp, file);
  } catch { /* a read-only / full disk only costs the cache */ }
}

async function readIfExists(file: string): Promise<{ bytes: Buffer; ageMs: number } | null> {
  try {
    const [s, bytes] = await Promise.all([stat(file), readFile(file)]);
    return { bytes, ageMs: Date.now() - s.mtimeMs };
  } catch { return null; }
}

/** A raw valorant-api catalogue: fresh cache → network → stale cache → null. */
async function rawCatalog(name: keyof RawCatalogs): Promise<unknown> {
  const file = path.join(cacheDir(), 'api', `${name}.json`);
  const bytes = await once(`api:${name}`, async () => {
    const hit = await readIfExists(file);
    if (hit && hit.ageMs < API_TTL_MS) return hit.bytes;
    const fresh = await download(API + RAW_CATALOG_PATHS[name]);
    if (fresh) {
      try { JSON.parse(fresh.toString('utf8')); await writeAtomic(file, fresh); return fresh; } catch { /* bad body: keep the old copy */ }
    }
    return hit?.bytes ?? null;
  });
  if (!bytes) return null;
  try { return JSON.parse(bytes.toString('utf8')); } catch { return null; }
}

let catalogPromise: Promise<GameCatalog | null> | null = null;
/** The compact catalogue (built once per run; null when no catalogue could be read at all). */
export function gameCatalog(): Promise<GameCatalog | null> {
  if (!catalogPromise) {
    catalogPromise = (async () => {
      const names = Object.keys(RAW_CATALOG_PATHS) as Array<keyof RawCatalogs>;
      const parts = await Promise.all(names.map((n) => rawCatalog(n)));
      const raw = Object.fromEntries(names.map((n, i) => [n, parts[i]])) as RawCatalogs;
      if (!raw.agents) return null;
      return buildGameCatalog(raw, toCachedMediaUrl);
    })();
    // an offline first run must not poison the session: let a later request try again
    void catalogPromise.then((c) => { if (!c) catalogPromise = null; });
  }
  return catalogPromise;
}

/** One cached image: disk → network (then cached) → null. */
async function mediaBytes(mediaPath: string): Promise<Buffer | null> {
  const remote = mediaRemoteUrl(mediaPath);
  if (!remote) return null;
  const file = path.join(cacheDir(), 'media', ...mediaPath.replace(/^\/+/, '').split('/'));
  return once(`media:${mediaPath}`, async () => {
    const hit = await readIfExists(file);
    if (hit) return hit.bytes;
    const fresh = await download(remote);
    if (fresh) await writeAtomic(file, fresh);
    return fresh;
  });
}

const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const HEADERS = { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=86400' };
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { ...HEADERS, 'content-type': 'application/json' } });
const miss = (status = 404) => new Response('', { status, headers: HEADERS });

/** Install the `pvart://` handler on the default session (after `app.whenReady()`). */
export function installGameAssetProtocol(): void {
  protocol.handle(ASSET_SCHEME, async (req) => {
    let u: URL;
    try { u = new URL(req.url); } catch { return miss(400); }
    // off: an empty catalogue (200) so the renderer settles on its text fallback once and never re-asks
    if (mode() === 'off') return u.hostname === 'catalog' ? json(EMPTY_CATALOG) : miss();
    if (u.hostname === 'catalog') {
      const c = await gameCatalog();
      return c ? json(c) : miss(503);
    }
    if (u.hostname === 'media') {
      const p = decodeURIComponent(u.pathname);
      const bytes = await mediaBytes(p);
      const ext = /\.(\w+)$/.exec(p)?.[1]?.toLowerCase() ?? 'png';
      return bytes ? new Response(new Uint8Array(bytes), { headers: { ...HEADERS, 'content-type': TYPES[ext] ?? 'application/octet-stream' } }) : miss(503);
    }
    return miss();
  });
}
