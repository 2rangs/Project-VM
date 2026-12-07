import { describe, it, expect } from "vitest";
import { RoundSimulator, toSimGameEvents } from "../src/index.js";
import { catalog, charges, player, scene, scripted, spatial, weapons, FLASH, SMOKE } from "./fixtures/ability-scenes.js";

/**
 * SimConfig.abilityLanding is output only: it records where each ability landed (and who a flash
 * blinded) on the abilityUsed event / exported abilityUse, for the viewer. Off, the output is as before.
 */
function run(abilityLanding: boolean) {
  const attack = scripted((p) => {
    if (p.id === "smk") return charges(p, SMOKE) > 0 ? { kind: "useAbility", abilityId: SMOKE, targetZone: "a-main", aimZone: "a-site" } : undefined;
    if (p.id === "sup") return charges(p, FLASH) > 0 ? { kind: "useAbility", abilityId: FLASH, targetZone: "a-site" } : undefined;
    return undefined;
  });
  const defense = scripted(() => ({ kind: "hold", aimZone: "a-main" }));
  const state = scene([
    player("atk", "attack", "a-lobby"),
    player("smk", "attack", "a-lobby", [SMOKE]),
    player("sup", "attack", "a-main", [FLASH]),
    player("def", "defense", "a-site"),
  ], 6_000, "atk");
  return new RoundSimulator({
    spatial, weapons, abilities: catalog, policies: { attack, defense },
    config: { seed: 3, roundTimeMs: 6_000, ...(abilityLanding ? { abilityLanding: true } : {}) },
  }).runRound(state);
}

describe("abilityLanding (output only)", () => {
  it("off: abilityUse carries no position (as before)", () => {
    const ev = toSimGameEvents(run(false)).filter((e) => e.kind === "abilityUse");
    expect(ev.length).toBeGreaterThan(0);
    for (const e of ev) { expect(e.at).toBeNull(); expect(e.blinded).toBeUndefined(); }
  });
  it("on: abilityUse carries the landing point; the round itself is unchanged", () => {
    const off = run(false), on = run(true);
    const ev = toSimGameEvents(on).filter((e) => e.kind === "abilityUse");
    expect(ev.length).toBeGreaterThan(0);
    for (const e of ev) expect(e.at).not.toBeNull();
    const smoke = on.events.find((e) => e.kind === "abilityUsed" && e.detail === SMOKE);
    const smk = on.events.find((e) => e.actor === "smk");
    expect(smoke?.position).toBeDefined();
    expect(smk).toBeDefined();
    // same events otherwise (strip the new fields)
    const strip = (r: typeof on) => JSON.stringify(r.events.map(({ position: _p, blinded: _b, blindMs: _m, revealed: _r, revealMs: _rm, ...rest }) => rest));
    expect(strip(on)).toBe(strip(off));
    expect(on.winner).toBe(off.winner);
    // a flash that caught someone names them and the blind length
    const flash = on.events.find((e) => e.kind === "abilityUsed" && e.detail === FLASH);
    if (flash?.blinded) { expect(flash.blinded.length).toBeGreaterThan(0); expect(flash.blindMs).toBeGreaterThan(0); }
  });
});
