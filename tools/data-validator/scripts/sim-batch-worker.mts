// PROJECT V — sim:batch worker thread (sim-perf).
//
// Plays one match per message with @pv/match-runner `runMatch` and posts the whole MatchResult back
// (structured clone: plain data, key order and -0 preserved, so the parent's JSON is byte-identical
// to an in-process run). A match is a pure function of its MatchConfig (seed included), so which
// worker plays it — and what that worker played before — does not change it; the parent consumes
// the results strictly in match order. See sim-batch.mts `--workers`.
import { parentPort } from "node:worker_threads";

import { runMatch, type MatchConfig } from "../../../packages/match-runner/src/index.ts";

if (!parentPort) throw new Error("sim-batch-worker: must run as a worker thread");
const port = parentPort;
port.on("message", (msg: { i: number; config: MatchConfig }) => {
  try {
    port.postMessage({ i: msg.i, m: runMatch(msg.config) });
  } catch (e) {
    port.postMessage({ i: msg.i, error: (e as Error)?.stack ?? String(e) });
  }
});
