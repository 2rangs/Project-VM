// Career mode in the main process:
//  - CareerSimHost: a small pool of long-lived bundled engine workers (src/engine/career-sim.ts)
//    that plays a day's AI fixtures through @pv/match-runner off the UI thread, one series per
//    worker at a time; progress is streamed to the renderer as each series finishes. A series is a
//    pure function of its request (seed included), and the outcomes are returned in request order,
//    so the pool size never changes what the career sees — only how long the day takes.
//  - save slots: <userData>/saves/<slot>.json (the whole career as one JSON document), written
//    atomically (temp file + rename) so a crash mid-write never corrupts a slot.
import { app, ipcMain } from 'electron';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { IPC } from '../shared/ipc.ts';
import { EngineWorker } from './engine-worker.ts';
import { SAVE_SLOTS, type CareerSimOutcome, type CareerSimProgress, type CareerSimRequest, type SaveSlot, type SaveSlotInfo } from '../shared/career.ts';

/**
 * One background series takes 3–5 s (measured on a warm worker, docs/CAREER_MODE.md §4). A series
 * that takes 60 s is stuck: the worker is killed and re-forked, and the renderer plays that day's
 * batch with the quick estimate and says so — a player waits at most a minute for a hung engine, not
 * the old five. PV_CAREER_SERIES_TIMEOUT_MS overrides it (slow machines, tests).
 */
export const CAREER_SERIES_TIMEOUT_MS = Number(process.env.PV_CAREER_SERIES_TIMEOUT_MS ?? 60000);

/**
 * Engine workers for the background career sim. Each is one utility process (~150–340 MB RSS), so the
 * pool stays small for low-spec machines: half the cores, at most 3 (2 on a 4-core box). Byte-identical
 * for any size (see the header). PV_CAREER_WORKERS overrides it (1 = the old single worker).
 */
export function careerWorkerCount(): number {
  const env = Number(process.env.PV_CAREER_WORKERS);
  if (Number.isInteger(env) && env >= 1) return env;
  return Math.max(1, Math.min(3, Math.floor(availableParallelism() / 2)));
}

class CareerSimHost {
  // Their own workers: a day's fixtures take minutes and must not hold up the user's own match.
  private readonly workers = Array.from({ length: careerWorkerCount() }, (_, k) => new EngineWorker(k === 0 ? 'career' : `career-${k}`));

  get size(): number { return this.workers.length; }

  series(k: number, req: CareerSimRequest, timeoutMs = CAREER_SERIES_TIMEOUT_MS): Promise<CareerSimOutcome> {
    return this.workers[k]!.request<{ outcome: CareerSimOutcome }>('career.series', req, { timeoutMs }).then((r) => r.outcome);
  }

  dispose(): void { for (const w of this.workers) w.kill('career sim disposed'); }
}

function savesDir(): string { return process.env.PV_SAVES_DIR ?? path.join(app.getPath('userData'), 'saves'); }
const isSlot = (s: unknown): s is SaveSlot => typeof s === 'string' && (SAVE_SLOTS as readonly string[]).includes(s);
const slotFile = (slot: SaveSlot) => path.join(savesDir(), `${slot}.json`);
/** One write chain per save slot (see saveWrite). */
const saveQueue = new Map<SaveSlot, Promise<void>>();

/** The header of a save without parsing the world: the meta object is written first. */
function metaOf(text: string): SaveSlotInfo['meta'] {
  try {
    const head = text.slice(0, 4096);
    const m = /"meta":(\{[^{}]*\})/.exec(head);
    return m ? JSON.parse(m[1]!) : null;
  } catch { return null; }
}

export function registerCareerIpc(): () => void {
  const host = new CareerSimHost();
  /** One batch at a time; a second request waits for the first. */
  let queue: Promise<unknown> = Promise.resolve();

  ipcMain.handle(IPC.careerSim, (event, reqs: CareerSimRequest[]) => {
    const run = async (): Promise<CareerSimOutcome[]> => {
      const out: CareerSimOutcome[] = new Array(reqs.length);
      const send = (p: CareerSimProgress) => { try { event.sender.send(IPC.careerSimProgress, p); } catch { /* window gone */ } };
      let next = 0, done = 0, failed = false;
      // Each worker takes the next fixture as soon as it is free; outcomes land at their request index.
      const lane = async (k: number): Promise<void> => {
        while (!failed && next < reqs.length) {
          const i = next++;
          send({ done, total: reqs.length, current: { home: reqs[i]!.home.name, away: reqs[i]!.away.name } });
          try { out[i] = await host.series(k, reqs[i]!); } catch (e) { failed = true; throw e; }
          done++;
        }
      };
      await Promise.all(Array.from({ length: Math.min(host.size, reqs.length) }, (_, k) => lane(k)));
      send({ done: reqs.length, total: reqs.length, current: null });
      return out;
    };
    const job = queue.then(run, run);
    queue = job.catch(() => undefined);
    return job;
  });

  ipcMain.handle(IPC.saveList, async (): Promise<SaveSlotInfo[]> => Promise.all(SAVE_SLOTS.map(async (slot) => {
    try { return { slot, meta: metaOf(await readFile(slotFile(slot), 'utf8')) }; } catch { return { slot, meta: null }; }
  })));
  ipcMain.handle(IPC.saveRead, async (_e, slot: unknown): Promise<string | null> => {
    if (!isSlot(slot)) throw new Error('bad slot');
    try { return await readFile(slotFile(slot), 'utf8'); } catch { return null; }
  });
  ipcMain.handle(IPC.saveWrite, async (_e, slot: unknown, text: unknown): Promise<void> => {
    if (!isSlot(slot) || typeof text !== 'string') throw new Error('bad save');
    // Autosaves can overlap. Writes to one slot run one after another, in the order they arrived, so
    // the newest save is always the one left on disk (a shared `.tmp` used to be renamed away by the
    // other write → ENOENT; unique temp files alone would let an older write land last).
    const prev = saveQueue.get(slot) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(async () => {
      await mkdir(savesDir(), { recursive: true });
      const tmp = `${slotFile(slot)}.tmp`;
      await writeFile(tmp, text, 'utf8');
      await rename(tmp, slotFile(slot));
    });
    saveQueue.set(slot, next);
    try { await next; } finally { if (saveQueue.get(slot) === next) saveQueue.delete(slot); }
  });
  ipcMain.handle(IPC.saveDelete, async (_e, slot: unknown): Promise<void> => {
    if (!isSlot(slot)) throw new Error('bad slot');
    await rm(slotFile(slot), { force: true });
  });
  ipcMain.handle(IPC.appQuit, () => { app.quit(); });
  return () => host.dispose();
}
