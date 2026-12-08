"""Map-flow definitions (flow.py) on hand-built maps, and the sim-bundle adapter."""

from pv_data_validator import flow


def _map(winners, group="m1", tiers=None, clutch=None):
    rs = []
    for i, w in enumerate(winners, 1):
        rs.append({"n": i, "winner": w, "attack": 0 if i <= 12 else 1,
                   "tiers": (tiers or {}).get(i), "clutch": (clutch or {}).get(i)})
    return {"group": group, "rounds": rs}


def test_runs_scores_and_comebacks():
    # team 0 wins rounds 1-5, then team 1 wins 13 of the next 14 → 13-6 to team 1
    w = [0] * 5 + [1] * 7 + [1] * 5 + [0] + [1]
    t = flow.totals(flow.map_flow_counts([_map(w)]))
    assert t["map:ot"] == (0, 1)
    assert t["map:margin_5_8"] == (1, 1)             # 13-6
    assert t["half:7-5"] == (1, 1)                    # 5-7 at the half
    assert t["half:leader_wins_map"] == (1, 1)        # team 1 led 7-5 and won
    assert t["comeback:down_5"] == (1, 2)             # team 1 trailed 0-5 and won; team 0 trailed 5-12 and lost
    assert t["comeback:down_3"] == (1, 2)
    assert t["streak:max_ge_8"] == (1, 1)             # 12-round run for team 1 across the half
    assert t["streak:run_ge_5"] == (2, 4)             # runs 5, 12, 1, 1


def test_pistol_followups_and_momentum():
    w = [0, 0, 0, 1] + [0, 1] * 4 + [1, 0, 1] + [0] * 10
    t = flow.totals(flow.map_flow_counts([_map(w)]))
    assert t["pistol:round2"] == (1, 2)               # r2 kept by team 0; r14 lost by pistol winner 1
    assert t["pistol:round3_after_2_0"] == (1, 1)
    assert t["pistol:round4_after_0_3"] == (1, 1)     # team 1 wins its first full buy
    assert t["pistol:round3_after_split"] == (0, 1)   # team 0 stole r14, lost r15
    assert t["momentum:all"][1] == 22                 # rounds 2..24 minus 13


def test_gun_momentum_thrifty_and_round3_buy():
    full = {0: "full", 1: "full"}
    tiers = {5: full, 6: full, 3: {0: "semi", 1: "full"}, 4: {0: "eco", 1: "full"}}
    w = [0, 0, 1, 0, 0, 0] + [1] * 7 + [0] * 13
    t = flow.totals(flow.map_flow_counts([_map(w, tiers=tiers)]))
    assert t["momentum:gun"] == (1, 1)                # r5→r6 full-vs-full, same winner
    assert t["thrifty"] == (1, 4)                      # r4 eco beat full; r3 semi lost; r5, r6 even
    assert t["round3_full:2-0"] == (0, 1)
    assert t["round3_full:0-2"] == (1, 1)


def test_sim_maps_reads_teams_and_clutches():
    roster = {f"atk{i}": "attack" for i in range(1, 6)} | {f"def{i}": "defense" for i in range(1, 6)}
    kills = [{"kind": "kill", "seq": i, "timeMs": 1000 * i, "victim": f"atk{i}", "killer": "def1"} for i in range(1, 5)]
    kills += [{"kind": "kill", "seq": 10 + i, "timeMs": 9000 + i, "victim": f"def{i}", "killer": "atk5"} for i in range(1, 6)]
    r1 = {"roundNumber": 1, "match": 0, "teams": {"attack": "B", "defense": "A"}, "roster": roster,
          "buyTiers": {"attack": "pistol", "defense": "pistol"},
          "events": [{"kind": "roundStart", "seq": 0, "timeMs": 0}, *kills,
                     {"kind": "roundEnd", "seq": 99, "timeMs": 20000, "winner": "attack", "reason": "elimination"}]}
    maps = flow.sim_maps([r1])
    assert maps[0]["rounds"][0]["winner"] == 1 and maps[0]["rounds"][0]["clutch"] == 1
