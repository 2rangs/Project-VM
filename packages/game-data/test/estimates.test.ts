// FM rule: every rated player carries a full attribute set (src/estimates.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { listPlayers, ESTIMATE_RECIPES, estimateScale, estimateAttribute } from "../src/index.ts";

const rated = listPlayers().filter((p) => p.hasRatings);
const val = (p: (typeof rated)[number], k: string) => (p.attributes as Record<string, { value: number | null }>)[k]?.value ?? null;

test("every rated player has a value for every estimable attribute", () => {
  for (const p of rated) for (const k of Object.keys(ESTIMATE_RECIPES)) assert.equal(typeof val(p, k), "number", `${p.playerId} ${k}`);
});

test("estimates keep the league mean (0.6) and have a real spread", () => {
  for (const k of Object.keys(ESTIMATE_RECIPES)) {
    const xs = rated.map((p) => val(p, k)!);
    const m = xs.reduce((a, b) => a + b, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
    assert.ok(Math.abs(m - 0.6) < 0.02, `${k} mean ${m}`);
    assert.ok(sd > 0.07 && sd < 0.13, `${k} sd ${sd}`);
  }
});

test("measured attributes are untouched and estimates are deterministic", () => {
  const p = rated[0]!;
  const a = p.attributes as Record<string, { value: number; estimated?: boolean }>;
  assert.equal(a.aim!.estimated, undefined);
  const scale = estimateScale(listPlayers());
  assert.deepEqual(estimateAttribute(p, "lurking", scale), estimateAttribute(p, "lurking", scale));
});

test("roles shape the estimates: sentinels anchor more than duelists", () => {
  const mean = (role: string) => { const xs = rated.filter((p) => p.role === role).map((p) => val(p, "anchoring")!); return xs.reduce((a, b) => a + b, 0) / xs.length; };
  assert.ok(mean("sentinel") > mean("duelist") + 0.05);
});
