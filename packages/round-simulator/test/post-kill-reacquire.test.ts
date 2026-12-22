import { describe, it, expect } from "vitest";
import { RoundSimulator, type PolicyView } from "../src/index.js";
import { postKillSwingMs } from "../src/simulator.js";
import { player, scene, scripted, spatial, weapons, catalog } from "./fixtures/ability-scenes.js";

/**
 * Post-kill re-acquire (cfg.postKillReacquire; docs/handoff/vct-flow.md §4.3). After a kill the
 * killer must swing its crosshair off the body onto the next target — a Fitts flick over the REAL
 * angle between them (combat-engine's own fittsA + fittsB by aim skill; no fitted constant). It then
 * reacts that much later in the new duel, so one gun can no longer win several 1v1s in successive
 * ticks. The delay is geometric: a next target at the body's angle costs ≈ nothing, a wide swing the
 * full flick. Outcome effect at scale is the 160-match gate (no-plant wipe 0.142 → 0.08).
 */
function body(dx: number, dy: number) { return { x: dx, y: dy }; }
function targetAt(dx: number, dy: number, aim = 0.6) {
  const p = player("t", "defense", "a-site");
  return { ...p, position: { x: dx, y: dy, z: 0 }, skills: { ...p.skills, aim } };
}
function killerAt(aim = 0.6) {
  const k = player("k", "attack", "a-main");
  return { ...k, position: { x: 0, y: 0, z: 0 }, skills: { ...k.skills, aim } };
}

describe("postKillSwingMs — the swing is the real geometry through the engine's aim model", () => {
  it("a next target at the body's angle costs almost nothing; a wide swing costs much more", () => {
    const k = killerAt();
    const dist = 1500; // 15 m
    const straight = postKillSwingMs(k, body(dist, 1), targetAt(dist, 0)); // body and target same bearing
    const quarter = postKillSwingMs(k, body(dist, 0), targetAt(0, dist)); // 90° apart
    expect(straight).toBeLessThan(80);        // ≈ fittsA (30) + a hair
    expect(quarter).toBeGreaterThan(straight + 150); // a real flick
  });

  it("is monotonic in the swing angle", () => {
    const k = killerAt();
    const d = 1500;
    const a30 = postKillSwingMs(k, body(d, 0), targetAt(d * Math.cos(Math.PI / 6), d * Math.sin(Math.PI / 6)));
    const a90 = postKillSwingMs(k, body(d, 0), targetAt(0, d));
    const a150 = postKillSwingMs(k, body(d, 0), targetAt(-d * Math.cos(Math.PI / 6), d * Math.sin(Math.PI / 6)));
    expect(a30).toBeLessThan(a90);
    expect(a90).toBeLessThan(a150);
  });

  it("a worse-aim player needs longer to swing the same angle", () => {
    const d = 1500;
    const good = postKillSwingMs(killerAt(0.9), body(d, 0), targetAt(0, d, 0.9));
    const poor = postKillSwingMs(killerAt(0.2), body(d, 0), targetAt(0, d, 0.2));
    expect(poor).toBeGreaterThan(good);
  });
});

function run(postKillReacquire: boolean, seed: number) {
  const views: PolicyView[] = [];
  const attack = scripted((_p, v) => (v.timeRemainingMs > 9500 ? undefined : { kind: "move", targetZone: "a-site", moveMode: "run" }), views);
  const defense = scripted(() => ({ kind: "hold", aimZone: "a-main" }));
  const state = scene([player("atk", "attack", "a-main"), player("def1", "defense", "a-site"), player("def2", "defense", "a-site")], 10_000, "atk");
  return new RoundSimulator({
    spatial, weapons, abilities: catalog, policies: { attack, defense },
    config: { seed, roundTimeMs: 10_000, traceCommands: true, ...(postKillReacquire ? { postKillReacquire: true } : {}) },
  }).runRound(state);
}

describe("post-kill re-acquire — flag wiring", () => {
  it("OFF is the default path: flag off is identical to no flag, and deterministic", () => {
    expect(run(false, 7)).toEqual(run(false, 7));
    const noFlag = new RoundSimulator({
      spatial, weapons, abilities: catalog,
      policies: { attack: scripted((_p, v) => (v.timeRemainingMs > 9500 ? undefined : { kind: "move", targetZone: "a-site", moveMode: "run" })), defense: scripted(() => ({ kind: "hold", aimZone: "a-main" })) },
      config: { seed: 7, roundTimeMs: 10_000, traceCommands: true },
    }).runRound(scene([player("atk", "attack", "a-main"), player("def1", "defense", "a-site"), player("def2", "defense", "a-site")], 10_000, "atk"));
    expect(noFlag).toEqual(run(false, 7));
  });

  it("ON is deterministic and applies a post-kill swing delay to the killer's next duel (trace)", () => {
    expect(run(true, 11)).toEqual(run(true, 11));
    let sawDelay = false;
    for (let seed = 1; seed <= 80 && !sawDelay; seed++) {
      const r = run(true, seed);
      const kills = (r.events ?? []).filter((e) => e.kind === "kill" && e.actor === "atk").map((e) => e.elapsedMs);
      for (const d of (r.engagementTrace ?? []).filter((e) => e.attackerId === "atk")) {
        if (kills.some((k) => k < d.elapsedMs) && (d.angleDelayMs?.attacker ?? 0) > 0) { sawDelay = true; break; }
      }
    }
    expect(sawDelay).toBe(true);
  });
});
