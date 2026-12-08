import { describe, it, expect } from "vitest";
import { AbilityEngine, abilitySpecFromCatalog, type AbilityMechanicsTable, type Lineup } from "@pv/ability-engine";
import { AbilityMechanicsRuntime, RoundSimulator, type MechanicsHooks } from "../src/index.js";
import type { SimPlayer, SimState, UtilityAttributes } from "../src/types.js";
import { toSimGameEvents } from "../src/export.js";
import { catalog, player, scene, scripted, spatial, weapons, RECON, charges } from "./fixtures/ability-scenes.js";

// ── a flat test world: zones are x-bands 1000 uu wide, sight is a predicate the test sets ──
const zoneOf = (p: { x: number }) => `z${Math.floor(p.x / 1000)}`;
function hooks(sees: (a: { x: number; y: number }, b: SimPlayer) => boolean = () => true): MechanicsHooks {
  return {
    lineOf: (a, b) => sees(a.position, b),
    nearestZone: (p) => zoneOf(p),
    neighbours: (z) => [`z${Number(z.slice(1)) - 1}`, `z${Number(z.slice(1)) + 1}`],
    floorNear: (p) => ({ ...p }),
    route: (from, _fz, to) => [{ ...from }, { x: Number(to.slice(1)) * 1000 + 500, y: 0, z: 0 }],
    uniform: (label, id, tick) => { let h = 2166136261; for (const c of `${label}|${id}|${tick}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return h / 4294967296; },
  };
}
function body(id: string, side: "attack" | "defense", x: number, utility?: UtilityAttributes): SimPlayer {
  return {
    id, teamId: side === "attack" ? "attackers" : "defenders", side, agentId: "a", position: { x, y: 0, z: 0 }, zoneId: zoneOf({ x }),
    facing: { x: 1, y: 0 }, health: 100, armor: 0, alive: true, weaponId: "Vandal", skills: {} as never, abilities: [],
    ultimatePoints: 0, ultimateCost: 7, path: [], pathIndex: 0, edgeProgressMs: 0, moveMode: "run", ...(utility ? { utility } : {}),
  };
}
function world(players: SimPlayer[]): SimState {
  return { matchId: "m", roundId: "r", mapId: "test", tick: 0, elapsedMs: 0, timeRemainingMs: 100000, players,
    spike: { phase: "carried", carrierId: null, zoneId: null, position: null, plantProgressMs: 0, defuseProgressMs: 0, defuserId: null, detonateAtElapsedMs: null } };
}
const MECH: AbilityMechanicsTable = {
  "sova:Ability2": { abilityId: "sova:Ability2", mechanic: { kind: "pulse", armMs: 500, pulses: 2, pulseIntervalMs: 1600, revealMs: 750, radiusUnits: 3000, needsSight: true, destroyable: true, hp: 20 } },
  "kay-o:Ability2": { abilityId: "kay-o:Ability2", mechanic: { kind: "pulse", armMs: 1000, pulses: 1, pulseIntervalMs: 0, revealMs: 1000, radiusUnits: 1500, needsSight: false, destroyable: true, hp: 20, suppressMs: 8000 } },
  "breach:Ability2": { abilityId: "breach:Ability2", mechanic: { kind: "line", lengthUnits: 5600, widthUnits: 800, delayMs: 1000, effect: "concuss", durationMs: 2500 } },
  "sova:Grenade": { abilityId: "sova:Grenade", mechanic: { kind: "scout", speedUnitsPerSec: 700, lifeMs: 7000, sightUnits: 3000, destroyable: true, hp: 100, controlled: true, tagRevealMs: 600 } },
};
const spec = (abilityId: string, effectTypes: string[]) => abilitySpecFromCatalog({ abilityId, slot: "Ability2", name: abilityId, effectTypes: effectTypes as never, params: {} });
const NO_SHOOT = { destroyRatePerSec: 0 };

/** Run the runtime tick by tick to `untilMs` (100 ms ticks). */
function runTo(rt: AbilityMechanicsRuntime, st: SimState, eng: AbilityEngine, intel: Map<string, unknown>, untilMs: number): void {
  while (st.elapsedMs < untilMs) { st.elapsedMs += 100; st.tick++; rt.tick(st, eng, intel as never, 100); eng.advance(st.elapsedMs); }
}

describe("info devices: a Recon Bolt scans twice, only what it can see, and the revealer knows first", () => {
  function cast(sees?: (a: { x: number; y: number }, b: SimPlayer) => boolean, tuning: object = NO_SHOOT, comm = 0.6) {
    const sova = body("sova", "attack", 500, { agentMastery: 0.7, utilityUsage: 0.7, communication: comm, awareness: 0.6 });
    const enemy = body("def", "defense", 3500);
    const st = world([sova, enemy, body("mate", "attack", 600)]);
    const rt = new AbilityMechanicsRuntime({ mechanics: MECH, lineups: [] }, hooks(sees), tuning);
    const eng = new AbilityEngine(spatial);
    const intel = new Map<string, unknown>();
    const s = rt.runtimeSpec(spec("sova:Ability2", ["recon"]));
    eng.use(s, { instanceId: "r1", abilityId: s.abilityId, ownerId: "sova", teamId: "attackers", origin: { x: 3000, y: 0, z: 0 }, startedAtMs: 0 });
    rt.onCast(st, sova, s, "r1", { x: 3000, y: 0, z: 0 }, "z3", { targets: [] }, intel as never);
    return { rt, st, eng, intel };
  }

  it("two pulses 1.6 s apart, each revealing the enemy in sight", () => {
    const { rt, st, eng, intel } = cast();
    runTo(rt, st, eng, intel, 3000);
    const pulses = rt.events.filter((e) => e.kind === "pulse");
    expect(pulses.map((e) => e.tMs)).toEqual([500, 2100]);
    expect(pulses.every((e) => e.targets?.[0]?.playerId === "def" && e.targets[0].effect === "revealed")).toBe(true);
  });

  it("the revealer knows at once; the team only when the call is delivered", () => {
    const { rt, st, eng, intel } = cast(undefined, NO_SHOOT, 0.6);
    runTo(rt, st, eng, intel, 500);
    expect(rt.personalIntel("sova", "def")?.atMs).toBe(500);
    // a teammate notices the outline / hears the call ~0.9 s later at average awareness / comms
    expect(rt.teamReveals("attack", 500)).toEqual([]);
    runTo(rt, st, eng, intel, 1500);
    expect(rt.teamReveals("attack", 1500).map((r) => r.enemyId)).toEqual(["def"]);
    expect((intel as Map<string, Map<string, unknown>>).get("attack")?.has("def")).toBe(true);
  });

  it("a better communicator gets device-only information to the team sooner", () => {
    const deliveredAt = (comm: number) => {
      // a drone camera glimpse is the pilot's alone: it reaches the team only by voice
      const pilot = body("sova", "attack", 500, { agentMastery: 0.7, utilityUsage: 0.7, communication: comm, awareness: 0.6 });
      const st = world([pilot, body("def", "defense", 2000)]);
      const rt = new AbilityMechanicsRuntime({ mechanics: MECH, lineups: [] }, hooks(), NO_SHOOT);
      const eng = new AbilityEngine(spatial);
      const s = rt.runtimeSpec(spec("sova:Grenade", ["recon"]));
      rt.onCast(st, pilot, s, "d1", { x: 2500, y: 0, z: 0 }, "z2", { targets: [], targetZone: "z2" }, new Map() as never);
      for (let t = 0; t < 4000; t += 100) { runTo(rt, st, eng, new Map() as never, t + 100); if (rt.teamReveals("attack", st.elapsedMs).length) return st.elapsedMs; }
      return Infinity;
    };
    expect(deliveredAt(0.95)).toBeLessThan(deliveredAt(0.2));
  });

  it("out of the bolt's sight → nothing revealed, and the empty scan is called clear (dropping older calls there)", () => {
    const { rt, st, eng, intel } = cast(() => false);
    (intel as Map<string, Map<string, unknown>>).set("attack", new Map([["def", { atMs: 0, zoneId: "z3", confidence: 1 }]]));
    runTo(rt, st, eng, intel, 2000);
    expect(rt.events.filter((e) => e.kind === "pulse").every((e) => !e.targets)).toBe(true);
    expect(rt.events.some((e) => e.kind === "clearCall" && e.zoneId === "z3")).toBe(true);
    // the enemy IS there, hidden: the clear call is false information, and the team believes it
    expect((intel as Map<string, Map<string, unknown>>).get("attack")?.has("def")).toBe(false);
  });

  it("a defender with a sightline can shoot the bolt off before its second pulse", () => {
    const { rt, st, eng, intel } = cast(undefined, { destroyRatePerSec: 50 });
    runTo(rt, st, eng, intel, 3000);
    const destroyed = rt.events.find((e) => e.kind === "destroyed");
    expect(destroyed?.destroyedBy).toBe("def");
    expect(rt.events.filter((e) => e.kind === "pulse").length).toBeLessThan(2);
  });
});

describe("KAY/O knife: suppresses through walls and tells who — not where", () => {
  it("suppresses everyone in its radius and places them at the knife for the team", () => {
    const kayo = body("kayo", "attack", 500);
    const st = world([kayo, body("d1", "defense", 3200), body("d2", "defense", 9000)]);
    const rt = new AbilityMechanicsRuntime({ mechanics: MECH, lineups: [] }, hooks(() => false), NO_SHOOT);
    const eng = new AbilityEngine(spatial);
    const s = rt.runtimeSpec(spec("kay-o:Ability2", ["recon", "suppress"]));
    rt.onCast(st, kayo, s, "k1", { x: 3000, y: 0, z: 0 }, "z3", { targets: [] }, new Map() as never);
    runTo(rt, st, eng, new Map() as never, 3000);
    expect(eng.suppressRemainingMs("d1", 3000)).toBeGreaterThan(0);
    expect(eng.suppressRemainingMs("d2", 3000)).toBe(0);
    const team = rt.teamReveals("attack", 3000);
    expect(team.map((r) => r.enemyId)).toEqual(["d1"]);
    expect(team[0]!.position.x).toBe(3000); // the knife, not d1's real spot
  });
});

describe("Fault Line: a strip through walls after its charge", () => {
  it("concusses who is in the strip, not who is beside it, and only after the delay", () => {
    const breach = body("breach", "attack", 0);
    const st = world([breach, body("in", "defense", 2500), body("out", "defense", 2500)]);
    st.players[2]!.position = { x: 2500, y: 1500, z: 0 };
    const rt = new AbilityMechanicsRuntime({ mechanics: MECH, lineups: [] }, hooks(() => false), NO_SHOOT);
    const eng = new AbilityEngine(spatial);
    const s = rt.runtimeSpec(spec("breach:Ability2", ["concuss"]));
    rt.onCast(st, breach, s, "f1", { x: 3000, y: 0, z: 0 }, "z3", { targets: [] }, new Map() as never);
    runTo(rt, st, eng, new Map() as never, 900);
    expect(eng.concussRemainingMs("in", 900)).toBe(0);
    runTo(rt, st, eng, new Map() as never, 1100);
    expect(eng.concussRemainingMs("in", 1100)).toBeGreaterThan(0);
    expect(eng.concussRemainingMs("out", 1100)).toBe(0);
    const fire = rt.events.find((e) => e.kind === "lineFire")!;
    expect(fire.line?.widthUnits).toBe(800);
  });
});

describe("lineups: a known lineup is precise, an improvised throw scatters with distance and low skill", () => {
  const lineup: Lineup = {
    id: "test-recon", map: "test", agent: "sova", abilityId: "sova:Ability2", side: "attack", site: "A", purpose: "entry-info", roundPhase: "execute",
    stand: { zone: "z0", position: { x: 500, y: 0, z: 0 } }, target: { zone: "z3", position: { x: 3600, y: 200, z: 0 } },
    difficulty: "medium", covers: ["z3"], confidence: "high",
  };
  const missFor = (skill: number, withLineup: boolean, tick: number) => {
    const p = body("p", "attack", 500, { agentMastery: skill, utilityUsage: skill, communication: 0.6, awareness: 0.6 });
    const rt = new AbilityMechanicsRuntime({ mechanics: MECH, lineups: withLineup ? [lineup] : [] }, hooks());
    const d = rt.landing(p, spec("sova:Ability2", ["recon"]), "z3", lineup.target.position, { tick, mapId: "test", planted: false, spike: null });
    return d;
  };
  it("a skilled player knows the lineup and lands within a body of its target", () => {
    const d = missFor(0.9, true, 1);
    expect(d.known).toBe(true);
    expect(d.lineup?.id).toBe("test-recon");
    expect(d.errorUnits).toBeLessThan(60);
  });
  it("mean miss falls with skill (improvised throws over many draws)", () => {
    const mean = (skill: number) => { let s = 0; for (let t = 0; t < 200; t++) s += missFor(skill, false, t).errorUnits; return s / 200; };
    expect(mean(0.2)).toBeGreaterThan(mean(0.9) * 1.5);
  });
  it("knowing lineups is a matter of skill (Rasch): low-skill players mostly improvise", () => {
    let low = 0, high = 0;
    for (let t = 0; t < 200; t++) { if (missFor(0.2, true, t).known) low++; if (missFor(0.85, true, t).known) high++; }
    expect(high).toBeGreaterThan(180);
    expect(low).toBeLessThan(20);
  });
});

describe("in the round simulator", () => {
  function round(mech: boolean) {
    const attack = scripted((p) => (p.id === "sup" && charges(p, RECON) > 0 ? { kind: "useAbility", abilityId: RECON, targetZone: "a-site" } : undefined));
    const defense = scripted(() => ({ kind: "hold", aimZone: "a-main" }));
    const st = scene([player("sup", "attack", "a-main", [RECON]), player("def", "defense", "a-site")], 6000);
    return new RoundSimulator({
      spatial, weapons, abilities: catalog, policies: { attack, defense },
      abilityMechanics: { mechanics: MECH, lineups: [] },
      config: { seed: 5, roundTimeMs: 6000, ...(mech ? { abilityMechanics: { destroyRatePerSec: 0 } } : {}) },
    }).runRound(st);
  }
  it("mechanics off: no ability events at all (result unchanged); on: cast with landing, pulses, a reveal summary", () => {
    const off = round(false);
    expect(off.abilityEvents).toBeUndefined();
    expect(off.abilityMechanics).toBeUndefined();
    const on = round(true);
    expect(on.abilityEvents?.[0]?.kind).toBe("cast");
    expect(on.abilityEvents?.[0]?.landing).toBeDefined();
    expect(on.abilityEvents?.filter((e) => e.kind === "pulse").length).toBeGreaterThanOrEqual(1);
    expect(on.abilityMechanics).toBeDefined();
  });
  it("export: the replay abilityUse carries the landing and the device timeline (visuals' field names); off → unchanged", () => {
    const use = (mech: boolean) => toSimGameEvents(round(mech)).find((e) => e.kind === "abilityUse")!;
    expect(use(false).at).toBeNull();
    expect(use(false).abilityTimeline).toBeUndefined();
    const on = use(true);
    expect(on.at).not.toBeNull();
    expect(Array.isArray(on.abilityTimeline)).toBe(true);
    if (on.revealed) expect(on.revealMs).toBe(750);
  });
});
