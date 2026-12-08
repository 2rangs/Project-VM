"""Match FLOW metrics: how a map unfolds round to round (and, for VCT, how a series unfolds).

The per-round gate (sim_harness) checks aggregates: how rounds end, attack win, opening duel, economy
matchups. Those can all be right while the MAP still plays unlike VCT — no momentum, no runs, every
map 13-11, comebacks that never happen. This module measures that flow ONCE, with one set of
definitions applied to both sides:

  * real VCT maps (VCT Reference `rounds` + `notables`, read-only duckdb) → `map_flow` prior
    (datasets/derived/priors/map_flow.json, the usual prior shape: n, Wilson, match-clustered bootstrap)
  * simulated maps (a sim-batch SimRun bundle; one match = one map) → the harness flow rows.

Everything is a proportion (successes / n), keyed by a `measure` string. A map is a list of rounds in
order; each round carries the round number, the winning TEAM (0/1, sides swap at the half), which team
attacked, both teams' VCT buy tiers (pistol / eco / semi / full; None when the source has no economy),
and the team that won it with a 1vX clutch (None otherwise).

Definitions (team view; r = round number, regulation = rounds 1..24, pistols = 1 and 13):

  momentum:all            P(winner of r−1 wins r), r in 2..24, r ≠ 13 (economy included)
  momentum:gun            same, only where r−1 AND r were full-vs-full (economy taken out)
  momentum:after_clutch   P(team that won r−1 through a 1vX clutch wins r), same rounds as :all
  pistol:round2           P(pistol winner wins r+1)                                  (r = 1, 13)
  pistol:round3_after_2_0 P(team 2-0 up in the half wins the third round)
  pistol:round3_after_split  P(round-2 winner wins round 3 | it lost the pistol)    (eco steal → ?)
  pistol:round4_after_0_3 P(team 0-3 down in the half wins round 4)                 (first full buy)
  round3_full:{state}     P(team buys full in the third round of a half | state), state =
                          2-0 / won_pistol_lost_r2 / lost_pistol_won_r2 / 0-2
  thrifty                 P(a non-pistol regulation round is won by the LOWER buy tier)
  streak:run_ge_{3,5}     share of runs (maximal same-team win sequences, across the half) of length ≥ k
  streak:max_ge_{4,5,6,8} share of maps whose longest run is ≥ k
  half:{6-6,7-5,8-4,9-3,10-2+}  share of maps by first-half score (unordered)
  half:leader_wins_map    P(the team ahead at the half wins the map)                (6-6 left out)
  map:ot                  share of maps that reach 12-12
  map:margin_{2,3_4,5_8,9plus}  share of REGULATION-decided maps (13-x) by margin 13−x
  ot:ge_4_rounds          P(overtime lasts 4+ rounds | overtime)
  comeback:down_{3,5,7}   P(win the map | trailed by ≥ k rounds at some point)
  comeback:half_down_{4,6} P(win the map | trailed by ≥ k at the half)

Series (VCT only; sim-batch plays single maps): series:bo3_decider, series:bo5_{3_0,3_1,3_2}.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import math
import os
import random
from collections import defaultdict
from typing import Any, Iterable

PISTOLS = (1, 13)
REGULATION = 24
TIER_ORDER = {"eco": 0, "semi": 1, "full": 2}
BUY_ECO_MAX, BUY_FULL_MIN = 5000, 20000   # same thresholds as the other priors (data-collector)

Counts = dict[str, dict[Any, list[int]]]   # measure -> group -> [successes, n]


# --- the definitions ---------------------------------------------------------------------------
def _add(acc: Counts, key: str, group: Any, ok: bool) -> None:
    c = acc[key].setdefault(group, [0, 0])
    c[0] += 1 if ok else 0
    c[1] += 1


def map_flow_counts(maps: Iterable[dict]) -> Counts:
    """All map-flow measures over `maps`. Each map: {"group": cluster id, "rounds": [round, ...]},
    round = {"n", "winner", "attack", "tiers": {0: tier, 1: tier} | None, "clutch": team | None}."""
    acc: Counts = defaultdict(dict)
    for m in maps:
        g = m["group"]
        rs = sorted(m["rounds"], key=lambda r: r["n"])
        if not rs:
            continue
        by_n = {r["n"]: r for r in rs}
        win = {r["n"]: r["winner"] for r in rs}
        # round to round
        for r in rs:
            n = r["n"]
            if n > REGULATION or n in PISTOLS or (n - 1) not in win:
                continue
            prev = by_n[n - 1]
            _add(acc, "momentum:all", g, r["winner"] == prev["winner"])
            if _full_full(prev) and _full_full(r):
                _add(acc, "momentum:gun", g, r["winner"] == prev["winner"])
            if prev.get("clutch") is not None:
                _add(acc, "momentum:after_clutch", g, r["winner"] == prev["clutch"])
        # pistol rounds and what follows
        for p in PISTOLS:
            if not all(k in win for k in (p, p + 1)):
                continue
            pw = win[p]
            _add(acc, "pistol:round2", g, win[p + 1] == pw)
            if p + 2 in win:
                if win[p + 1] == pw:
                    _add(acc, "pistol:round3_after_2_0", g, win[p + 2] == pw)
                else:
                    _add(acc, "pistol:round3_after_split", g, win[p + 2] == win[p + 1])
                if p + 3 in win and win[p + 1] == pw and win[p + 2] == pw:
                    _add(acc, "pistol:round4_after_0_3", g, win[p + 3] != pw)
                r3 = by_n[p + 2]
                if r3.get("tiers"):
                    for team in (0, 1):
                        won_p, won_2 = pw == team, win[p + 1] == team
                        state = ("2-0" if won_p and won_2 else "0-2" if not won_p and not won_2
                                 else "won_pistol_lost_r2" if won_p else "lost_pistol_won_r2")
                        tier = r3["tiers"].get(team)
                        if tier is not None:
                            _add(acc, f"round3_full:{state}", g, tier == "full")
        # buy-tier upsets
        for r in rs:
            t = r.get("tiers")
            if r["n"] > REGULATION or r["n"] in PISTOLS or not t or t.get(0) not in TIER_ORDER or t.get(1) not in TIER_ORDER:
                continue
            if t[0] == t[1]:
                _add(acc, "thrifty", g, False)
                continue
            low = 0 if TIER_ORDER[t[0]] < TIER_ORDER[t[1]] else 1
            _add(acc, "thrifty", g, r["winner"] == low)
        # runs
        runs, cur, last = [], 0, None
        for r in rs:
            if r["winner"] == last:
                cur += 1
            else:
                if cur:
                    runs.append(cur)
                cur, last = 1, r["winner"]
        runs.append(cur)
        for k in (3, 5):
            for L in runs:
                _add(acc, f"streak:run_ge_{k}", g, L >= k)
        for k in (4, 5, 6, 8):
            _add(acc, f"streak:max_ge_{k}", g, max(runs) >= k)
        # scorelines
        score = [0, 0]
        low_diff = [0, 0]   # most rounds each team trailed by at any point
        half = None
        for r in rs:
            score[r["winner"]] += 1
            for t in (0, 1):
                low_diff[t] = max(low_diff[t], score[1 - t] - score[t])
            if r["n"] == 12:
                half = tuple(score)
        final = tuple(score)
        if final[0] == final[1]:
            continue   # unfinished map (sim safety cap) — no winner to score
        winner = 0 if final[0] > final[1] else 1
        ot = max(win) > REGULATION
        _add(acc, "map:ot", g, ot)
        if ot:
            _add(acc, "ot:ge_4_rounds", g, max(win) - REGULATION >= 4)
        else:
            margin = abs(final[0] - final[1])
            for key, lo, hi in (("2", 1, 2), ("3_4", 3, 4), ("5_8", 5, 8), ("9plus", 9, 13)):
                _add(acc, f"map:margin_{key}", g, lo <= margin <= hi)
        if half is not None:
            hi_, lo_ = max(half), min(half)
            label = f"{hi_}-{lo_}" if hi_ <= 9 else "10-2+"
            for key in ("6-6", "7-5", "8-4", "9-3", "10-2+"):
                _add(acc, f"half:{key}", g, label == key)
            if half[0] != half[1]:
                _add(acc, "half:leader_wins_map", g, (0 if half[0] > half[1] else 1) == winner)
            for t in (0, 1):
                deficit = half[1 - t] - half[t]
                for k in (4, 6):
                    if deficit >= k:
                        _add(acc, f"comeback:half_down_{k}", g, winner == t)
        for t in (0, 1):
            for k in (3, 5, 7):
                if low_diff[t] >= k:
                    _add(acc, f"comeback:down_{k}", g, winner == t)
    return acc


def _full_full(r: dict) -> bool:
    t = r.get("tiers") or {}
    return t.get(0) == "full" and t.get(1) == "full"


def totals(acc: Counts) -> dict[str, tuple[int, int]]:
    return {k: (sum(v[0] for v in gs.values()), sum(v[1] for v in gs.values())) for k, gs in acc.items()}


# --- simulated maps (sim-batch bundle) --------------------------------------------------------
def _clutch_winner_side(r: dict) -> str | None:
    """The side that won this round through a 1vX clutch (its last player alive won it), else None."""
    end = next((e for e in r["events"] if e.get("kind") == "roundEnd"), None)
    if not end or end.get("winner") not in ("attack", "defense"):
        return None
    roster = r.get("roster", {})
    alive = {str(p): True for p in roster}
    count = {"attack": 0, "defense": 0}
    for s in roster.values():
        if s in count:
            count[s] += 1
    started: dict[str, str] = {}
    for k in sorted((e for e in r["events"] if e.get("kind") == "kill"), key=lambda e: e.get("seq", 0)):
        v = str(k.get("victim"))
        side = roster.get(v)
        if side not in count or not alive.get(v):
            continue
        alive[v] = False
        count[side] -= 1
        other = "defense" if side == "attack" else "attack"
        for s_, o_ in ((side, other), (other, side)):
            if s_ not in started and count[s_] == 1 and count[o_] >= 1:
                started[s_] = next(p for p, sd in roster.items() if sd == s_ and alive[str(p)])
    w = end["winner"]
    return w if w in started and alive.get(str(started[w])) else None


def sim_maps(rounds: list[dict]) -> list[dict]:
    """Group a SimRun bundle's rounds into maps (one sim-batch match = one map). Needs the per-round
    `match` and `teams` fields (sim-batch writes both); returns [] for bundles without them."""
    by: dict[Any, list[dict]] = defaultdict(list)
    for r in rounds:
        if "match" not in r or not r.get("teams"):
            return []
        end = next((e for e in r["events"] if e.get("kind") == "roundEnd"), None)
        if not end or end.get("winner") not in ("attack", "defense"):
            continue
        slot = {"A": 0, "B": 1}
        teams = r["teams"]
        att, dfn = slot[teams["attack"]], slot[teams["defense"]]
        bt = r.get("buyTiers") or {}
        cs = _clutch_winner_side(r)
        by[r["match"]].append({
            "n": r["roundNumber"], "winner": att if end["winner"] == "attack" else dfn, "attack": att,
            "tiers": {att: bt.get("attack"), dfn: bt.get("defense")} if bt else None,
            "clutch": None if cs is None else (att if cs == "attack" else dfn),
        })
    return [{"group": k, "rounds": v} for k, v in sorted(by.items(), key=lambda kv: str(kv[0]))]


# --- within-round timing (sim only; the reference is the Riot data drop where one exists) -------
KILL_TIME_BUCKETS_S = ((0, 15), (15, 30), (30, 45), (45, 60), (60, 80), (80, 100))


def round_timing(rounds: list[dict]) -> dict[str, Any]:
    """Plant times, kill-time histogram (pre-plant kills by round clock; post-plant kills separate),
    the fast-execute / late-plant shares, and the time-out share of unplanted rounds."""
    plants: list[float] = []
    plant_by_site: dict[str, list[float]] = defaultdict(list)
    kills_by_bucket: dict[str, int] = defaultdict(int)
    kills_total = 0
    no_plant = no_plant_timeout = 0
    for r in rounds:
        ev = r["events"]
        start = next((e.get("timeMs") or 0 for e in ev if e.get("kind") == "roundStart"), 0)
        plant = next((e for e in ev if e.get("kind") == "spikePlanted"), None)
        end = next((e for e in ev if e.get("kind") == "roundEnd"), None)
        if plant is not None:
            t = (plant["timeMs"] - start) / 1000.0
            plants.append(t)
            zone = str(plant.get("siteZone") or "")
            plant_by_site[zone[:1].upper() if zone[:2] in ("a-", "b-", "c-") else "?"].append(t)
        elif end is not None:
            no_plant += 1
            no_plant_timeout += end.get("reason") == "timeExpired"
        for k in ev:
            if k.get("kind") != "kill":
                continue
            kills_total += 1
            if plant is not None and k.get("seq", 0) > plant.get("seq", 0):
                kills_by_bucket["post_plant"] += 1
                continue
            t = (k["timeMs"] - start) / 1000.0
            label = next((f"{a}-{b}s" for a, b in KILL_TIME_BUCKETS_S if a <= t < b), "100s+")
            kills_by_bucket[label] += 1
    return {"plants": plants, "plantBySite": dict(plant_by_site), "killBuckets": dict(kills_by_bucket),
            "kills": kills_total, "noPlant": no_plant, "noPlantTimeout": no_plant_timeout}


# --- VCT Reference → map_flow prior --------------------------------------------------------------
def _tier(loadout, pistol: bool) -> str | None:
    if pistol:
        return "pistol"
    if loadout is None:
        return None
    return "eco" if loadout < BUY_ECO_MAX else "semi" if loadout < BUY_FULL_MIN else "full"


def vct_maps(con, international_only: bool = True) -> list[dict]:
    """International VCT maps as flow sequences (complete maps only: rounds 1..N, every winner known)."""
    where = "m.is_international" if international_only else "TRUE"
    rows = con.execute(f"""
        SELECT r.match_id, r.game_id, r.round_num, r.winner_team, r.side, r.loadout_t0, r.loadout_t1
        FROM rounds r JOIN matches m USING (match_id)
        WHERE {where} ORDER BY r.game_id, r.round_num""").fetchall()
    clutch = {(g, n): t for g, n, t in con.execute(f"""
        SELECT n.game_id, n.round_num, any_value(n.player_team_idx)
        FROM notables n JOIN matches m USING (match_id)
        WHERE {where} AND n.stat_type LIKE 'clutch_%' GROUP BY 1, 2""").fetchall()}
    detail = {g for (g,) in con.execute("SELECT DISTINCT game_id FROM notables").fetchall()}
    maps: dict[str, dict] = {}
    for mid, gid, n, w, side, l0, l1 in rows:
        m = maps.setdefault(gid, {"group": mid, "rounds": [], "ok": True})
        if w is None:
            m["ok"] = False
            continue
        att = 0 if side == "attack" else 1
        econ = l0 is not None and l1 is not None
        pistol = n in PISTOLS
        m["rounds"].append({
            "n": int(n), "winner": int(w), "attack": att,
            "tiers": {0: _tier(int(l0), pistol), 1: _tier(int(l1), pistol)} if econ else None,
            # clutch rounds are known only for maps with the notables block
            "clutch": clutch.get((gid, n)) if gid in detail else None,
            "_detail": gid in detail,
        })
    out = []
    for m in maps.values():
        ns = [r["n"] for r in m["rounds"]]
        if m["ok"] and ns == list(range(1, len(ns) + 1)):
            out.append(m)
    return out


def vct_series(con, international_only: bool = True) -> Counts:
    where = "is_international" if international_only else "TRUE"
    acc: Counts = defaultdict(dict)
    for mid, fmt, s0, s1 in con.execute(f"SELECT match_id, format, score0, score1 FROM matches WHERE {where}").fetchall():
        if s0 is None or s1 is None:
            continue
        hi, lo = max(s0, s1), min(s0, s1)
        if fmt == "Bo3" and hi == 2:
            _add(acc, "series:bo3_decider", mid, lo == 1)
        if fmt == "Bo5" and hi == 3:
            for k in (0, 1, 2):
                _add(acc, f"series:bo5_3_{k}", mid, lo == k)
    return acc


def _wilson(s: int, n: int, z: float = 1.959963984540054) -> tuple[float, float]:
    if n <= 0:
        return (0.0, 1.0)
    p = s / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (max(0.0, c - h), min(1.0, c + h))


def _bootstrap(groups: dict[Any, list[int]], iters: int, seed: int) -> tuple[float | None, float | None]:
    keys = list(groups)
    if len(keys) < 2:
        return (None, None)
    rng = random.Random(seed)
    rates = []
    for _ in range(iters):
        s = t = 0
        for _ in keys:
            a, b = groups[keys[rng.randrange(len(keys))]]
            s += a
            t += b
        if t:
            rates.append(s / t)
    rates.sort()
    pick = lambda q: rates[min(len(rates) - 1, max(0, int(round(q * (len(rates) - 1)))))]
    return (pick(0.025), pick(0.975))


def _estimates(acc: Counts, scope: str, iters: int, seed: int) -> list[dict]:
    out = []
    for i, (key, groups) in enumerate(sorted(acc.items())):
        s = sum(v[0] for v in groups.values())
        n = sum(v[1] for v in groups.values())
        lo, hi = _wilson(s, n)
        blo, bhi = _bootstrap(groups, iters, seed + i)
        out.append({"dims": {"scope": scope, "measure": key}, "n": n, "successes": s,
                    "rate": s / n if n else None, "wilsonLow": lo, "wilsonHigh": hi,
                    "bootstrapLow": blo, "bootstrapHigh": bhi, "matches": len(groups), "smallSample": n < 100})
    return out


def build_map_flow_prior(duckdb_path: str, iters: int = 2000) -> dict:
    import duckdb
    h = hashlib.sha256()
    with open(duckdb_path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    sha = h.hexdigest()
    con = duckdb.connect(duckdb_path, read_only=True)
    try:
        maps = vct_maps(con)
        est = _estimates(map_flow_counts(maps), "all_maps", iters, 20300000)
        # momentum:after_clutch is defined only on maps that carry the notables block
        detail_maps = [m for m in maps if m["rounds"] and m["rounds"][0]["_detail"]]
        est = [e for e in est if e["dims"]["measure"] != "momentum:after_clutch"]
        clutch_only = {k: v for k, v in map_flow_counts(detail_maps).items() if k == "momentum:after_clutch"}
        est += _estimates(clutch_only, "all_maps", iters, 20310000)
        est += _estimates(vct_series(con), "all_maps", iters, 20320000)
        n_maps, n_matches = len(maps), len({m["group"] for m in maps})
    finally:
        con.close()
    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
    return {
        "priorId": "map_flow",
        "description": ("How a VCT map unfolds round to round (momentum, pistol follow-ups, third-round buys, buy-tier "
                        "upsets, win runs, half and final scores, overtime, comebacks) and how a series ends. "
                        "Definitions: tools/data-validator/src/pv_data_validator/flow.py (the same code measures the sim)."),
        "source": {"sourceId": "vct-reference", "sourceUrl": "https://vct-reference.com/dataset/vct.duckdb",
                   "sourceVersion": "daily build fetched 2026-12-08 by datasets/raw/vct-reference/download.sh",
                   "sha256": sha,
                   "filters": {"international": True, "winnerKnown": True, "completeMapsOnly": True, "era": "all",
                               "maps": n_maps, "matches": n_matches,
                               "note": "economy-dependent measures (momentum:gun, thrifty, round3_full:*) use maps with loadouts; "
                                       "momentum:after_clutch uses maps with the notables block"}},
        "method": {"statistic": "binomial success rate per measure (team view; see flow.py)",
                   "wilsonZ": 1.959963984540054,
                   "bootstrap": {"unit": "match", "iterations": iters, "seed": 20300000},
                   "buyThresholds": {"ecoMaxCredits": BUY_ECO_MAX, "fullMinCredits": BUY_FULL_MIN, "pistolRounds": list(PISTOLS)},
                   "notes": ["Runs span the half (a 5-round run across rounds 11-15 counts as 5).",
                             "Overtime rounds count in runs, scores and comebacks; momentum and buy measures are regulation only."]},
        "groupingUnit": "match_id",
        "generatedAt": now,
        "estimates": est,
        "provenance": {"sourceId": "vct-reference", "sourceUrl": "https://vct-reference.com/dataset/vct.duckdb",
                       "sourceVersion": sha[:12], "gamePatch": None, "retrievedAt": now, "evidenceType": "derived",
                       "confidence": None, "verified": True, "verificationLevel": 2, "synthetic": False, "sha256": sha,
                       "notes": ["Aggregate statistic derived from VCT Reference rounds/notables/matches."]},
    }


def main(argv: list[str] | None = None) -> int:
    import argparse
    ap = argparse.ArgumentParser(description="Write the VCT map_flow prior (read-only on the duckdb).")
    ap.add_argument("--db", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--iters", type=int, default=2000)
    a = ap.parse_args(argv)
    prior = build_map_flow_prior(a.db, a.iters)
    os.makedirs(os.path.dirname(a.out) or ".", exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(prior, f, indent=2, ensure_ascii=False)
        f.write("\n")
    for e in prior["estimates"]:
        print(f"{e['dims']['measure']:32s} {e['rate']:.3f}  n={e['n']}  [{e['wilsonLow']:.3f},{e['wilsonHigh']:.3f}]")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
