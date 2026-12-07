#!/usr/bin/env node
// SHA-256 of a sim:batch SimRun bundle's deterministic content ({engine, rounds}; meta.generatedAt is
// left out), one line per file: "<sha256> <rounds> <path>". Two batches with the same seeds and the
// same engine print the same hash — the identity check for byte-identical engine changes (sim-perf).
//   node tools/data-validator/scripts/bundle-hash.mjs A.json B.json
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

for (const f of process.argv.slice(2)) {
  const b = JSON.parse(readFileSync(f, "utf8"));
  const h = createHash("sha256").update(JSON.stringify({ engine: b.engine, rounds: b.rounds })).digest("hex");
  console.log(h, b.rounds.length, f);
}
