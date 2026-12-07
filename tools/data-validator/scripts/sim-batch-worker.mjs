// sim:batch worker bootstrap: `node --import tsx` (and the tsx CLI) register the TypeScript loader on the
// main thread only, so a worker thread cannot load a .mts entry directly. Register tsx here, then load
// the real worker (sim-batch-worker.mts).
import { register } from "tsx/esm/api";

register();
await import("./sim-batch-worker.mts");
