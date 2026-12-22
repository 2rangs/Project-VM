// Retake utility: the casts that support a defense retake, decided as the group goes in. The
// defuser never casts; at least one other retaker keeps swinging; with no ability facts nothing is
// cast (the abilities-off path is untouched).
import { describe, it, expect } from "vitest";
import { planRetakeUtility } from "@pv/team-engine";
import { asZoneId } from "@pv/shared-types";
import type { ActionCommand, PolicyView } from "@pv/shared-types";
import { AscentSpatialStub } from "./fixtures/ascent-stub.js";

const spatial = new AscentSpatialStub();
const A_MAIN = { x: 720, y: 615, z: 0 }; // sees a-site, 2.5 s run away

type Ab = { abilityId: string; charges: number };
const player = (id: string, basic: Ab[], signature: Ab | null = null): PolicyView["teammates"][number] =>
  ({ id, alive: true, position: A_MAIN, abilities: { basic, signature } } as unknown as PolicyView["teammates"][number]);

function retakeView(teammates: PolicyView["teammates"], facts: Record<string, { effectType: string; flashDurationMs?: number; durationMs?: number; rangeUnits?: number }>): PolicyView {
  return {
    side: "defense",
    spike: { phase: "planted", position: { x: 780, y: 360, z: 0 }, holderId: null, detonationInMs: 30_000 },
    teammates,
    observation: { timestampMs: 0, visibleEnemies: [], audibleEvents: [] },
    abilityFacts: facts,
  } as unknown as PolicyView;
}

const move = (id: string): ActionCommand => ({ playerId: id, kind: "move", targetZone: "a-site", moveMode: "run", executeAtMs: 0, sourceActionId: "retake-go:move" } as unknown as ActionCommand);
const defuse = (id: string): ActionCommand => ({ playerId: id, kind: "defuse", targetZone: "a-site", executeAtMs: 0, sourceActionId: "defuser-commit:move" } as unknown as ActionCommand);
const srcOf = (cmds: ActionCommand[], id: string) => cmds.find((c) => String(c.playerId) === id)!.sourceActionId;

const FLASH = { effectType: "flash", flashDurationMs: 4000 } as const;
const RECON = { effectType: "recon" } as const;

describe("retake utility — casts that support the swing", () => {
  it("going in, a non-defuser flasher flashes the spike and a reconner scouts it; the defuser never casts", () => {
    const tms = [player("d1", [{ abilityId: "flash1", charges: 1 }]), player("d2", [{ abilityId: "flash1", charges: 1 }]), player("d3", [{ abilityId: "recon1", charges: 1 }]), player("d4", [])];
    const v = retakeView(tms as unknown as PolicyView["teammates"], { flash1: FLASH, recon1: RECON });
    const cmds = [defuse("d1"), move("d2"), move("d3"), move("d4")];
    const out = planRetakeUtility(v, spatial, asZoneId("a-site"), "d1", cmds, { going: true, cap: 2 });
    expect(srcOf(out, "d1")).toBe("defuser-commit:move");             // defuser untouched
    const used = out.filter((c) => String(c.sourceActionId ?? "").startsWith("retake-util:"));
    expect(used.length).toBe(2);
    expect(out.some((c) => c.sourceActionId === "retake-util:blind:flash")).toBe(true);
    expect(out.some((c) => c.sourceActionId === "retake-util:scout:recon")).toBe(true);
  });

  it("while staging (not going) no flash is thrown, but a recon still scouts", () => {
    const tms = [player("d1", [{ abilityId: "flash1", charges: 1 }]), player("d2", [{ abilityId: "flash1", charges: 1 }]), player("d3", [{ abilityId: "recon1", charges: 1 }])];
    const v = retakeView(tms as unknown as PolicyView["teammates"], { flash1: FLASH, recon1: RECON });
    const out = planRetakeUtility(v, spatial, asZoneId("a-site"), "d1", [defuse("d1"), move("d2"), move("d3")], { going: false, cap: 2 });
    expect(out.some((c) => c.sourceActionId === "retake-util:blind:flash")).toBe(false);
    expect(out.some((c) => c.sourceActionId === "retake-util:scout:recon")).toBe(true);
  });

  it("at least one non-defuser keeps swinging — with only the defuser and one other, nothing is cast", () => {
    const tms = [player("d1", [{ abilityId: "flash1", charges: 1 }]), player("d2", [{ abilityId: "flash1", charges: 1 }])];
    const v = retakeView(tms as unknown as PolicyView["teammates"], { flash1: FLASH });
    const out = planRetakeUtility(v, spatial, asZoneId("a-site"), "d1", [defuse("d1"), move("d2")], { going: true, cap: 2 });
    expect(out.filter((c) => String(c.sourceActionId ?? "").startsWith("retake-util:")).length).toBe(0);
  });

  it("with no ability facts (abilities off) nothing is cast — the commands come back untouched", () => {
    const tms = [player("d1", [{ abilityId: "flash1", charges: 1 }]), player("d2", [{ abilityId: "flash1", charges: 1 }]), player("d3", [{ abilityId: "recon1", charges: 1 }])];
    const v = retakeView(tms as unknown as PolicyView["teammates"], {});
    const cmds = [defuse("d1"), move("d2"), move("d3")];
    const out = planRetakeUtility(v, spatial, asZoneId("a-site"), "d1", cmds, { going: true, cap: 2 });
    expect(out.map((c) => c.sourceActionId)).toEqual(cmds.map((c) => c.sourceActionId));
  });

  it("cap 0 issues nothing", () => {
    const tms = [player("d1", [{ abilityId: "flash1", charges: 1 }]), player("d2", [{ abilityId: "flash1", charges: 1 }]), player("d3", [{ abilityId: "recon1", charges: 1 }])];
    const v = retakeView(tms as unknown as PolicyView["teammates"], { flash1: FLASH, recon1: RECON });
    const out = planRetakeUtility(v, spatial, asZoneId("a-site"), "d1", [defuse("d1"), move("d2"), move("d3")], { going: true, cap: 0 });
    expect(out.filter((c) => String(c.sourceActionId ?? "").startsWith("retake-util:")).length).toBe(0);
  });
});
