// Career depth (FM-depth club management): personality, multi-round negotiation, AI bids for the
// manager's players, deadline day, AI intent, squad dynamics (hierarchy, cliques, promises,
// requests, selection), youth (intake, tryouts, familiarity) and a short multi-season run.
import { describe, it, expect, beforeAll } from "vitest";
import { worldFromGameData } from "../src/game-data.ts";
import {
  acceptCounterMut, aiCeiling, aiIntent, aiWants, answerInbox, answerRequestMut, batchOf, contractPersonality, continueCareer, counterIncomingMut,
  credibility, depthOf, estimateAbility, familiarity, initClub, intakeRows, isDeadlineDay, judgePromisesMut, knowledgeOf, languageOf, negotiationUtility,
  newCareer, openNegotiationMut, proposeMut, quickSeries, recordResult, selectionMoraleMut, seriesRequest, squadCliques, squadCohesion,
  squadHierarchy, submitOfferMut, suggestedTerms, talksAsking, teamScout, teamStrength, tryoutMut, turnover, unhappyWeekMut, viewPlayer,
  walkAwayMut, worldSnapshot, youthIntakeMut, moraleOf, adjustMoraleMut, initScouting,
  type Negotiation, type World, type WorldPlayer,
} from "../src/index.ts";

const SEED = 4321;
let base: World;
let user: string;
const fresh = (): World => JSON.parse(JSON.stringify(base)) as World;
const DATE = (w: World) => `${w.season}-01-10`;

beforeAll(() => {
  const raw = worldFromGameData(SEED);
  const ids = Object.keys(raw.teams).filter((id) => raw.teams[id]!.roster.length >= 5 && raw.teams[id]!.roster.length < 8 && raw.teams[id]!.region === "pacific")
    .sort((a, b) => teamStrength(raw, b) - teamStrength(raw, a) || a.localeCompare(b));
  user = ids[Math.floor(ids.length / 2)]!;
  base = initClub(raw, { userTeamId: user, date: DATE(raw) });
});

const freeAgent = (w: World, pred: (p: WorldPlayer) => boolean = () => true): WorldPlayer =>
  Object.values(w.players).filter((p) => p.status === "free" && p.hasRatings && p.region === w.teams[user]!.region && pred(p)).sort((a, b) => (b.ca ?? 0) - (a.ca ?? 0) || a.playerId.localeCompare(b.playerId))[0]!;

const otherClubPlayer = (w: World, rosterIndex: number): WorldPlayer => {
  const seller = Object.values(w.teams).filter((t) => t.teamId !== user && t.region === w.teams[user]!.region && t.roster.length >= 6).sort((a, b) => a.teamId.localeCompare(b.teamId))[0]!;
  return w.players[seller.roster[rosterIndex]!]!;
};

/** The lowest wage this player accepts for these terms (bisection on the negotiation utility). */
const acceptWage = (w: World, p: WorldPlayer, t: { fee: number; wage: number; years: number }): number => {
  let lo = 1000; let hi = 5_000_000;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const u = negotiationUtility(w, p, "free", user, { ...t, wage: mid });
    if (u.total >= u.need) hi = mid; else lo = mid;
  }
  return hi;
};

const makeRoom = (w: World) => { const t = w.teams[user]!; while (t.roster.length >= 7) t.roster.pop(); };

describe("contract personality", () => {
  it("real players' loyalty and greed are estimates (flagged, with a basis); generated ones are not; both deterministic", () => {
    const w = fresh();
    const real = Object.values(w.players).find((p) => p.origin === "real")!;
    const gen = Object.values(w.players).find((p) => p.origin === "generated")!;
    const a = contractPersonality(w, real);
    expect(a.estimated).toBe(true);
    expect(a.basis).toMatch(/age/);
    expect(contractPersonality(w, gen).estimated).toBe(false);
    expect(contractPersonality(w, real)).toEqual(a);
    for (const v of [a.loyalty, a.greed, a.ambition]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });

  it("loyalty helps a renewal and costs a move away; a promise of a bigger role raises the utility", () => {
    const w = fresh();
    const p = otherClubPlayer(w, 5);
    const terms = { fee: 0, wage: 50_000, years: 2 };
    const plain = negotiationUtility(w, p, "transfer", user, terms);
    expect(plain.loyalty).toBeLessThanOrEqual(0);
    const promised = negotiationUtility(w, p, "transfer", user, { ...terms, role: "star" });
    expect(promised.total).toBeGreaterThanOrEqual(plain.total);
    const own = w.players[w.teams[user]!.roster[0]!]!;
    expect(negotiationUtility(w, own, "renewal", user, terms).loyalty).toBeGreaterThanOrEqual(0);
  });
});

describe("negotiation: personal terms", () => {
  it("a generous offer to a free agent is signed at once (the e2e path)", () => {
    const w = fresh();
    makeRoom(w);
    const p = freeAgent(w);
    const t = suggestedTerms(w, p.playerId, user, "free");
    const n = openNegotiationMut(w, { playerId: p.playerId, buyerTeamId: user, kind: "free", terms: { ...t, wage: Math.max(300_000, t.wage * 3) } }, DATE(w)) as Negotiation;
    expect(n.status).toBe("completed");
    expect(w.players[p.playerId]!.teamId).toBe(user);
  });

  it("a low offer gets a counter PACKAGE; accepting it signs the player, with the promise on the contract", () => {
    const w = fresh();
    makeRoom(w);
    const p = freeAgent(w);
    const t = suggestedTerms(w, p.playerId, user, "free");
    const low = Math.round(0.85 * acceptWage(w, p, t) / 1000) * 1000;
    const n = openNegotiationMut(w, { playerId: p.playerId, buyerTeamId: user, kind: "free", terms: { ...t, wage: low } }, DATE(w)) as Negotiation;
    expect(n.status).toBe("open");
    expect(n.counter).toBeDefined();
    expect(n.counter!.wage).toBeGreaterThan(low);
    const counter = { ...n.counter!, role: n.counter!.role ?? "rotation" as const };
    proposeMut(w, n.id, counter, DATE(w));
    if (n.status === "open") acceptCounterMut(w, n.id, DATE(w));
    expect(n.status).toBe("completed");
    const c = w.club!.contracts[p.playerId]!;
    expect(c.promise?.status).toBe("open");
    expect(n.rounds.filter((r) => r.by === "player").length).toBeGreaterThanOrEqual(2);
  });

  it("an agent loses patience with offers that do not move, and the talks collapse", () => {
    const w = fresh();
    makeRoom(w);
    const p = freeAgent(w);
    const t = suggestedTerms(w, p.playerId, user, "free");
    const low = { ...t, wage: Math.round(0.6 * acceptWage(w, p, t) / 1000) * 1000 };
    const n = openNegotiationMut(w, { playerId: p.playerId, buyerTeamId: user, kind: "free", terms: low }, DATE(w)) as Negotiation;
    for (let i = 0; i < 10 && n.status === "open"; i++) proposeMut(w, n.id, low, DATE(w));
    expect(n.status).toBe("collapsed");
    expect(w.players[p.playerId]!.teamId).toBeNull();
  });

  it("walking away ends the talks", () => {
    const w = fresh();
    makeRoom(w);
    const p = freeAgent(w);
    const t = suggestedTerms(w, p.playerId, user, "free");
    const n = openNegotiationMut(w, { playerId: p.playerId, buyerTeamId: user, kind: "free", terms: { ...t, wage: 1000 } }, DATE(w)) as Negotiation;
    if (n.status === "open") { walkAwayMut(w, n.id, DATE(w)); expect(n.status).toBe("withdrawn"); }
  });
});

describe("negotiation: club talks", () => {
  it("an insulting bid is rejected and costs patience; repeated, the club breaks off", () => {
    const w = fresh();
    makeRoom(w);
    const p = otherClubPlayer(w, 1);
    const t = suggestedTerms(w, p.playerId, user, "transfer");
    const n = openNegotiationMut(w, { playerId: p.playerId, buyerTeamId: user, kind: "transfer", terms: { ...t, fee: 1000 } }, DATE(w)) as Negotiation;
    expect(n.rounds.at(-1)!.verdict).toBe("reject");
    expect(n.patience.club).toBeLessThan(1);
    for (let i = 0; i < 5 && n.status === "open"; i++) proposeMut(w, n.id, { ...t, fee: 1000 }, DATE(w));
    expect(n.status).toBe("collapsed");
  });

  it("the seller comes down round by round toward its reserve (counter fees never rise)", () => {
    const w = fresh();
    w.club!.finances[user]!.transferBudget = 50_000_000;
    makeRoom(w);
    const p = otherClubPlayer(w, 5);
    const { asking, reserve } = talksAsking(w, p, user, DATE(w));
    expect(reserve).toBeLessThanOrEqual(asking);
    const t = suggestedTerms(w, p.playerId, user, "transfer");
    const bid = Math.round(asking * 0.65 / 5000) * 5000;
    const n = openNegotiationMut(w, { playerId: p.playerId, buyerTeamId: user, kind: "transfer", terms: { ...t, fee: bid, sellOn: 0 } }, DATE(w)) as Negotiation;
    const fees: number[] = [];
    for (let i = 0; i < 4 && n.status === "open" && n.stage === "club"; i++) {
      if (n.counter) fees.push(n.counter.fee);
      proposeMut(w, n.id, { ...t, fee: bid + 5000 * (i + 1), sellOn: 0 }, DATE(w));
    }
    for (let i = 1; i < fees.length; i++) expect(fees[i]!).toBeLessThanOrEqual(fees[i - 1]!);
  });

  it("deadline day is the last two days of a window that really closes", () => {
    expect(isDeadlineDay("2026-02-14")).toBe(true);
    expect(isDeadlineDay("2026-02-15")).toBe(true);
    expect(isDeadlineDay("2026-02-10")).toBe(false);
    expect(isDeadlineDay("2026-06-30")).toBe(true);
    expect(isDeadlineDay("2026-12-31")).toBe(false); // the offseason window runs into the preseason one
    expect(isDeadlineDay("2026-03-01")).toBe(false);
  });
});

describe("AI bids for the manager's players", () => {
  function incoming(w: World) {
    const own = w.players[w.teams[user]!.roster[5] ?? w.teams[user]!.roster[4]!]!;
    const buyer = Object.values(w.teams).find((t) => t.teamId !== user && t.region === w.teams[user]!.region && t.roster.length < 8)!;
    w.club!.finances[buyer.teamId]!.transferBudget = 50_000_000;
    const t = suggestedTerms(w, own.playerId, buyer.teamId, "transfer");
    const o = submitOfferMut(w, { playerId: own.playerId, toTeamId: buyer.teamId, kind: "transfer", terms: { ...t, wage: t.wage * 3 } }, DATE(w));
    if (typeof o === "string") throw new Error(o);
    return o;
  }

  it("asking within the buyer's ceiling is agreed at that fee", () => {
    const w = fresh();
    const o = incoming(w);
    expect(o.status).toBe("pending");
    const ask = Math.min(aiCeiling(w, o, DATE(w)), o.terms.fee + 50_000);
    expect(counterIncomingMut(w, o.id, ask, DATE(w))).toBe("accepted");
    expect(o.terms.fee).toBeGreaterThanOrEqual(ask - 5000);
  });

  it("an impossible ask: the buyer raises toward its ceiling, then walks away", () => {
    const w = fresh();
    const o = incoming(w);
    const first = o.terms.fee;
    const ask = aiCeiling(w, o, DATE(w)) * 5;
    expect(counterIncomingMut(w, o.id, ask, DATE(w))).toBe("raised");
    expect(o.terms.fee).toBeGreaterThan(first);
    let r = "raised";
    for (let i = 0; i < 4 && r === "raised"; i++) r = counterIncomingMut(w, o.id, ask, DATE(w));
    expect(r).toBe("withdrawn");
    expect(o.status).toBe("withdrawn");
  });
});

describe("AI intent", () => {
  it("names the roles missing from a five and relaxes the upgrade test for them", () => {
    const w = fresh();
    const id = Object.keys(w.teams).find((t) => t !== user)!;
    const intent = aiIntent(w, id);
    expect(["contend", "develop", "balanced"]).toContain(intent.strategy);
    const forced = { ...intent, strategy: "contend" as const, needRoles: ["controller" as const] };
    const p = { ...Object.values(w.players).find((x) => x.role === "controller" && x.hasRatings)! };
    const e = estimateAbility(w, teamScout(w, id), p);
    expect(aiWants(forced, p, e, e.ca - 0.015, 0.03, false)).toBe(true);
    expect(aiWants({ ...forced, needRoles: [] }, p, e, e.ca - 0.015, 0.03, false)).toBe(false);
  });
});

describe("squad dynamics", () => {
  it("hierarchy has one leader at most; cliques group by native language; cohesion in 0..1", () => {
    const w = fresh();
    const h = squadHierarchy(w, user);
    expect(h.filter((x) => x.tier === "leader").length).toBeLessThanOrEqual(1);
    for (const c of squadCliques(w, user)) for (const id of c.members) expect(languageOf(w.players[id]!.country)).toBe(c.language);
    const co = squadCohesion(w, user, 0.5);
    expect(co.cohesion).toBeGreaterThanOrEqual(0);
    expect(co.cohesion).toBeLessThanOrEqual(1);
    expect(languageOf("kr")).toBe("ko");
    expect(languageOf("br")).toBe("pt");
  });

  it("weeks of unhappiness become a request; promising sets a contract promise", () => {
    const w = fresh();
    const id = w.teams[user]!.roster.at(-1)!;
    adjustMoraleMut(w.club!, id, -0.45);
    let reqs: ReturnType<typeof unhappyWeekMut> = [];
    for (let i = 0; i < 4; i++) reqs = reqs.concat(unhappyWeekMut(w, user, DATE(w)));
    const r = reqs.find((x) => x.playerId === id)!;
    expect(r).toBeDefined();
    const before = moraleOf(w.club, id);
    expect(answerRequestMut(w, r.id, "promise", DATE(w))).toBe(true);
    expect(w.club!.contracts[id]!.promise?.status).toBe("open");
    expect(moraleOf(w.club, id)).toBeGreaterThan(before);
  });

  it("an unkept promise: a warning, then broken — morale, clique and the manager's credibility suffer", () => {
    const w = fresh();
    const id = w.teams[user]!.roster.at(-1)!;
    w.club!.contracts[id]!.promise = { role: "starter", made: "2000-01-01", season: w.season, status: "open" };
    w.club!.playTime = { players: { [id]: 0 }, teams: { [user]: 20 } };
    const m0 = moraleOf(w.club, id);
    expect(judgePromisesMut(w, user, false)[0]!.outcome).toBe("warning");
    const cred0 = credibility(w);
    expect(judgePromisesMut(w, user, false)[0]!.outcome).toBe("broken");
    expect(moraleOf(w.club, id)).toBeLessThan(m0);
    expect(credibility(w)).toBeLessThan(cred0);
    expect(depthOf(w.club!).requests.some((r) => r.playerId === id && r.kind === "brokenPromise")).toBe(true);
  });

  it("dropping a player in form costs more morale than dropping one out of form", () => {
    const w = fresh();
    const [a, b, ...rest] = w.teams[user]!.roster;
    selectionMoraleMut(w, user, [a!, b!, ...rest.slice(0, 3)], () => 0.5);
    const ma = moraleOf(w.club, a!); const mb = moraleOf(w.club, b!);
    selectionMoraleMut(w, user, rest.slice(0, 5), (id) => (id === a ? 0.7 : 0.4));
    expect(ma - moraleOf(w.club, a!)).toBeGreaterThan(mb - moraleOf(w.club, b!));
  });
});

describe("youth", () => {
  it("the intake offers regional prospects with a potential RANGE", () => {
    const w = fresh();
    initScouting(w, user, DATE(w));
    const intake = youthIntakeMut(w, DATE(w))!;
    expect(intake.prospects.length).toBeGreaterThan(0);
    for (const r of intakeRows(w, DATE(w))) {
      expect(r.player.age).toBeLessThanOrEqual(21);
      expect(r.pa.hi).toBeGreaterThan(r.pa.lo);
    }
  });

  it("a tryout raises knowledge and narrows the ranges", () => {
    const w = fresh();
    initScouting(w, user, DATE(w));
    const p = freeAgent(w);
    const k0 = knowledgeOf(w, p, DATE(w));
    const v0 = viewPlayer(w, p, DATE(w));
    expect(typeof tryoutMut(w, p.playerId, DATE(w))).toBe("object");
    expect(knowledgeOf(w, p, DATE(w))).toBeGreaterThan(k0);
    const v1 = viewPlayer(w, p, DATE(w));
    expect(v1.ca.hi - v1.ca.lo).toBeLessThan(v0.ca.hi - v0.ca.lo);
  });

  it("own players' ranges narrow as the staff gets to know them (familiarity)", () => {
    const w = fresh();
    initScouting(w, user, DATE(w));
    const p = w.players[w.teams[user]!.roster[0]!]!;
    const v0 = viewPlayer(w, p, DATE(w));
    expect(familiarity(w, p.playerId, DATE(w))).toBe(0);
    const later = `${w.season}-09-01`;
    expect(familiarity(w, p.playerId, later)).toBeGreaterThan(0.5);
    const v1 = viewPlayer(w, p, later);
    expect(v1.ca.hi - v1.ca.lo).toBeLessThan(v0.ca.hi - v0.ca.lo);
  });
});

describe("a world that evolves (two seasons, headless)", () => {
  it("rosters stay valid, money stays finite, players move and the CA distribution stays in a sane band", async () => {
    const w = worldFromGameData(SEED);
    const ids = Object.keys(w.teams).filter((id) => w.teams[id]!.region === "pacific" && w.teams[id]!.roster.length >= 5).sort();
    const c = newCareer(w, { seed: 9, manager: { name: "t", nationality: "kr" }, userTeamId: ids[0]! });
    const sim = batchOf(quickSeries);
    const s0 = worldSnapshot(c.world);
    const start = c.world.season;
    for (let i = 0; i < 2000 && c.world.season < start + 2; i++) {
      const r = await continueCareer(c, sim);
      if (r.stop === "message") for (const m of r.items!) answerInbox(c, m.id, m.ref?.offerId ? "reject" : m.options![0]!.id);
      if (r.stop === "matchDay") { const q = seriesRequest(c, r.fixture!); recordResult(c, q.fixtureId, { ...quickSeries(q, c), source: "user", lineups: { home: q.home.lineup, away: q.away.lineup } }); }
    }
    const s2 = worldSnapshot(c.world);
    expect(s2.season).toBe(start + 2);
    expect(s2.rosterSize.underFive).toBe(0);
    expect(s2.money.nonFinite).toBe(0);
    const tv = turnover(s0, s2);
    expect(tv.starterTurnover).toBeGreaterThan(0.05);
    expect(tv.starterTurnover).toBeLessThan(0.9);
    expect(Math.abs(s2.ca.mean - s0.ca.mean)).toBeLessThan(15);
    expect(c.world.club!.transfers.filter((t) => t.kind === "transfer" || t.kind === "free").length).toBeGreaterThan(10);
    expect(c.world.club!.depth?.intake?.season).toBe(start + 2);
  }, 240_000);
});
