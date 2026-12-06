// The weekly cycle between matches and the off-season chapter (career/loop.ts): what stops
// Continue, the delegation settings, the renewal round, preseason scrims and the roster lock.
// Also measures the stops of a whole season (printed; docs/handoff/career-loop.md uses it).
import { describe, it, expect, beforeAll } from "vitest";
import { worldFromGameData } from "../src/game-data.ts";
import {
  addDays, answerInbox, batchOf, continueCareer, daysBetween, deserializeCareer, fillRosterMut, loopOf, newCareer, offseasonPlan,
  quickSeries, recordResult, rosterBlocked, serializeCareer, seriesRequest, setStopPolicy, STOP_KINDS, stopKindOf,
  type CareerState, type ContinueResult, type StopKind, type World,
} from "../src/index.ts";

let base: World;
const sim = batchOf(quickSeries);
const USER = (w: World): string => Object.values(w.teams).filter((t) => t.region === "pacific" && t.roster.length >= 5).sort((a, b) => a.teamId.localeCompare(b.teamId))[0]!.teamId;
function career(seed = 11): CareerState {
  const w = JSON.parse(JSON.stringify(base)) as World;
  return newCareer(w, { seed, manager: { name: "Loop", nationality: "kr" }, userTeamId: USER(w) });
}
function playMatch(c: CareerState, r: ContinueResult): void {
  const q = seriesRequest(c, r.fixture!);
  recordResult(c, q.fixtureId, { ...quickSeries(q, c), source: "user", lineups: { home: q.home.lineup, away: q.away.lineup } });
}

interface Log { stops: ContinueResult[]; byKind: Record<string, number> }
/** Continue until `until` (answers: first option, bids rejected; our matches: quick estimate), logging every stop. */
async function run(c: CareerState, until: (r: ContinueResult) => boolean, max = 2000): Promise<Log> {
  const log: Log = { stops: [], byKind: {} };
  for (let i = 0; i < max; i++) {
    const r = await continueCareer(c, sim);
    log.stops.push(r);
    if (r.stop === "event") for (const m of r.items!) { const k = stopKindOf(m) ?? "?"; log.byKind[k] = (log.byKind[k] ?? 0) + 1; }
    if (until(r)) return log;
    if (r.stop === "message") for (const m of r.items!) answerInbox(c, m.id, m.ref?.offerId ? "reject" : m.options![0]!.id);
    else if (r.stop === "matchDay") playMatch(c, r);
    else if (r.stop === "roster") fillRosterMut(c);
  }
  throw new Error("did not reach the stop");
}

beforeAll(() => { base = worldFromGameData(4242); });

describe("weekly cycle", () => {
  let c: CareerState;
  let log: Log;
  beforeAll(async () => {
    c = career();
    log = await run(c, (r) => r.stop === "seasonEnd");
  }, 300_000);

  it("stops one to three times between two match days on average (defaults)", () => {
    const gaps: number[] = [];
    let n = 0; let seenMatch = false;
    for (const r of log.stops) {
      if (r.stop === "matchDay") { if (seenMatch) gaps.push(n); seenMatch = true; n = 0; } else if (r.stop === "event" || r.stop === "message") n += 1;
    }
    // Regular match weeks (the median gap): idle stretches between competitions (not qualified for an
    // international event) have a training week per week and no match, which would skew a mean.
    const sorted = [...gaps].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    const mean = gaps.reduce((s, x) => s + x, 0) / gaps.length;
    const counts = log.stops.reduce<Record<string, number>>((a, r) => { a[r.stop] = (a[r.stop] ?? 0) + 1; return a; }, {});
    console.log(`[loop] season stops by reason ${JSON.stringify(counts)}; event items by kind ${JSON.stringify(log.byKind)}; stops between match days: median ${median}, mean ${mean.toFixed(2)} over ${gaps.length} gaps ${JSON.stringify(gaps)}`);
    expect(median).toBeGreaterThanOrEqual(1);
    expect(median).toBeLessThanOrEqual(3);
  });

  it("sends the opponent report one or two days before each of our matches", () => {
    const reports = c.inbox.filter((m) => m.key === "loop.opponent");
    expect(reports.length).toBeGreaterThan(15);
    for (const m of reports) {
      const f = [...c.season.fixtures, ...c.circuit.events.flatMap((e) => e.fixtures)].find((x) => x.id === m.ref?.fixtureId)!;
      expect(daysBetween(m.date, f.date)).toBeGreaterThanOrEqual(1);
      expect(daysBetween(m.date, f.date)).toBeLessThanOrEqual(2);
    }
  });

  it("files a training week every in-season Monday and tags club window messages", () => {
    const weeks = c.inbox.filter((m) => m.key === "loop.training");
    expect(weeks.length).toBeGreaterThan(25);
    for (const m of weeks) expect(new Date(m.date + "T00:00:00Z").getUTCDay()).toBe(2);
    const tags = c.inbox.map(stopKindOf);
    for (const k of ["opponent", "training", "transfers", "scouting"] as StopKind[]) expect(tags).toContain(k);
    expect(c.inbox.some((m) => m.key === "loop.deadline")).toBe(true);
  });

  it("asks one renewal decision per expiring contract 30 days before the season ends", () => {
    const asks = c.inbox.filter((m) => m.key === "loop.renewal");
    for (const m of asks) {
      expect(m.date).toBe(addDays(c.season.end, -30));
      expect(m.options!.map((o) => o.id)).toEqual(["letGo", "renew"]);
    }
  });
});

describe("delegation", () => {
  it("delegating everything leaves only match days, answers and the season end — and changes no result", async () => {
    const a = career(31);
    const b = career(31);
    for (const k of STOP_KINDS) setStopPolicy(a, k, "notify");
    const la = await run(a, (r) => r.stop === "seasonEnd");
    const lb = await run(b, (r) => r.stop === "seasonEnd");
    expect(la.stops.some((r) => r.stop === "event")).toBe(false);
    expect(lb.stops.filter((r) => r.stop === "event").length).toBeGreaterThan(40);
    // Stops are presentation: the same results either way (no item was delegated to act).
    const res = (x: CareerState) => JSON.stringify(x.season.fixtures.map((f) => [f.id, f.result?.winner, f.result?.mapsWon]));
    expect(res(a)).toBe(res(b));
  }, 300_000);

  it("delegate: the assistant answers the press, the director rejects bids, delegated reports arrive read", async () => {
    const c = career(41);
    for (const k of STOP_KINDS) setStopPolicy(c, k, "delegate");
    const log = await run(c, (r) => r.stop === "seasonEnd");
    expect(log.stops.some((r) => r.stop === "event")).toBe(false);
    const press = c.inbox.filter((m) => m.key.startsWith("media.press."));
    for (const m of press) expect(m.answer).toBe(m.options![1]!.id);
    for (const m of c.inbox.filter((x) => x.key === "loop.training" || x.key === "loop.opponent")) expect(m.read).toBe(true);
    expect(c.inbox.some((m) => m.key === "loop.renewal")).toBe(false); // the director decided
  }, 300_000);

  it("settings are saved with the career", () => {
    const c = career();
    setStopPolicy(c, "training", "delegate");
    const back = deserializeCareer(serializeCareer(c));
    expect(loopOf(back).policies.training).toBe("delegate");
    expect(() => setStopPolicy(c, "training", "maybe" as never)).toThrow();
  });
});

describe("off-season chapter", () => {
  let c: CareerState;
  let off: Log;
  beforeAll(async () => {
    c = career(51);
    setStopPolicy(c, "contracts", "delegate"); // the director keeps the starters, so the squad stays five
    await run(c, (r) => r.stop === "seasonEnd");
    off = await run(c, (r) => r.stop === "matchDay");
  }, 400_000);

  it("opens with the chapter overview the day after the season ends, and the window stops Continue", () => {
    // The day after the season's last day: the overview (and the new season's board question).
    const first = off.stops[0]!;
    const day1 = addDays(c.history[0]!.season + "-09-15", 1);
    expect(first.date).toBe(day1);
    expect(c.inbox.some((m) => m.key === "loop.offseason" && m.date === day1)).toBe(true);
    const since = addDays(c.history[0]!.season + "-09-15", 1);
    const keys = c.inbox.filter((m) => m.date >= since).map((m) => m.key);
    expect(keys).toContain("loop.market");
    expect(keys).toContain("loop.deadline");
    expect(keys).toContain("loop.deadlineDay");
    expect(keys).toContain("loop.rosterLock");
    expect(keys.filter((k) => k === "loop.scrim")).toHaveLength(3);
    // Not one click any more: the off-season is a chapter of its own.
    expect(off.stops.length).toBeGreaterThan(15);
    console.log(`[loop] off-season stops ${off.stops.length} (${JSON.stringify(off.byKind)})`);
  });

  it("scrims count nowhere but sharpen the starters", () => {
    expect(c.season.fixtures.some((f) => f.result && (f.home === c.userTeamId || f.away === c.userTeamId))).toBe(false);
    const sharp = Object.values(c.stats).filter((l) => (l.sharpness ?? 0) > 0.6);
    expect(sharp.length, JSON.stringify(c.stats)).toBeGreaterThanOrEqual(5);
    // Our players have no maps on their lines (the AI's kickoff matches before ours do count for theirs).
    const ours = [...c.world.teams[c.userTeamId]!.roster, ...c.world.teams[c.userTeamId]!.academy];
    expect(ours.every((id) => (c.stats[id]?.maps ?? 0) === 0)).toBe(true);
    expect(c.inbox.filter((m) => m.key === "loop.scrim")).toHaveLength(3);
  });
});

describe("roster lock", () => {
  it("a squad under five blocks Continue from the lock date until the director fills it", async () => {
    const c = career(61);
    await run(c, (r) => r.stop === "seasonEnd");
    await continueCareer(c, sim); // into the off-season
    const plan = offseasonPlan(c)!;
    expect(plan).not.toBeNull();
    const team = c.world.teams[c.userTeamId]!;
    // Lose players (straight out of the roster, as if released) down to three.
    while (team.roster.length > 3) { const id = team.roster.pop()!; const p = c.world.players[id]!; p.teamId = null; p.status = "free"; }
    const r = await run(c, (x) => x.stop === "roster" || x.stop === "matchDay");
    expect(r.stops.at(-1)!.stop).toBe("roster");
    expect(c.date >= plan.rosterLock).toBe(true);
    expect(rosterBlocked(c)).toBe(true);
    // Continue again on the stop = "director, fill it": never stuck.
    const again = await continueCareer(c, sim);
    expect(again.stop).not.toBe("roster");
    expect(rosterBlocked(c)).toBe(false);
    expect(team.roster.length).toBeGreaterThanOrEqual(5);
    expect(fillRosterMut).toBeTypeOf("function");
  }, 400_000);
});
