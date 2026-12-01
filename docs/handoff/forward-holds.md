# Hand-off — forward defensive holds (pre-plant placement)

Branch `claude/pv6-forward-holds` (from main). Scope: the open-aim analysis' proposal #1
(`docs/research/OPEN_AIM_ANALYSIS.md` §5.1, §6-1) — measured defensive holds sit **61–92 % off the
site** on forward angles, but our `defenderStarts` stack on the sites, so the defence never contests
the attack's entry and loses the opening duel it should win pre-aimed
(`docs/handoff/eco-defense.md` §2: the gap from 0.6 is being outnumbered at contact, not the gun).
Pre-plant defence placement only — session Q owns post-plant saver hunt (`policy.ts`
`postPlantDecision`), session V owns post-plant guard crossfire (`simulator.ts` / `gaze.ts`). 2026-12-01.

## 1. What a forward hold is, and why it was missing

open-aim's attacker drills place the enemy bots on the **real** hold angles a player checks when
pushing a site (`enemyMeaning: "defender-holds"`). Aggregating those measured holds per map
(`tools/open-aim-import/forward_holds.py`) confirms the analysis: the off-site share is 0.46–0.81,
and the top held zones are forward chokes (Bind `a-bath` held in 4/6 A-drills, 22 points; Split
`a-ramps`; Sunset `b-market`; …), not the site itself.

Our `defenderStarts` (derived in `tactics.ts`, e.g. Ascent `[a-site, a-site, b-site, b-site,
mid-courtyard]`) sit the whole defence deep on the sites. A defender there watches the entry
(`aim[a-site] = a-main`) but stands **on the site**, so the opening duel happens when the attack is
already through the choke. A forward hold stands the defender **on** the choke, pre-aimed down the
way in, so first contact is earlier and the stationary pre-aim edge is the defender's.

## 2. Deriving the candidates (data)

`tools/open-aim-import/forward_holds.py` aggregates the attacker-drill enemy positions per
map/site into `datasets/external/open-aim/forward-holds.json` (zone, drill count, bearing mean ±
spread, median range). `gen_forward_holds.mts` then curates, per site, the forward-hold candidates
and writes them into each `<map>.tactics.json` as `forwardHolds` (site letter → zone ids, best
first). A candidate is kept when it is:

- **off-site** (not the site's own plant zone), and real defenders held it (open-aim), and
- its **derived aim is a genuine way in** — the zone it is reached through from the attacker spawn
  (`before(zone)`), which must not be a site plant zone, another site, or the attacker spawn, and
- (at derive time) **sightable**: some standing point of the zone has measured line of sight onto
  that aim (else the defender would pre-aim nothing — this drops e.g. Ascent `b-boathouse → b-main`).

Candidates are ordered: those that contest the site's **own** way in first (aim on the site's side
or one of its entries), then by how many drills held the zone, then the site's own entries first.
**Maps:** Ascent + the own-geometry maps with open-aim data (abyss, bind, haven, icebox, lotus,
pearl, split, sunset). **Breeze and Fracture have no open-aim data and are left unchanged.**

Final derived forward holds (`<site>:<zone> → <aim it watches>`):

```
ascent   A:a-main>a-lobby  A:a-wine>a-main  B:b-main>b-lobby
abyss    A:a-main>a-lobby  A:a-tower>a-vent  B:b-link>mid-library  B:b-danger>b-main
bind     A:a-bath>a-exit  A:a-lamps>a-teleporter  B:b-garden>b-long  B:b-elbow>b-garden
haven    A:a-lobby>a-garden  A:a-long>a-lobby  C:c-cubby>c-long  C:c-window>c-link
icebox   A:a-screen>mid-pallet  A:a-rafters>a-screen  B:b-yellow>b-cubby  B:b-hall>b-kitchen
lotus    A:a-stairs>a-main  A:a-door>a-main  B:b-main>b-pillars  C:c-bend>c-main  C:c-main>c-door
pearl    A:a-main>a-restaurant  A:a-dugout>a-main  B:b-link>mid-doors  B:b-hall>b-screen
split    A:a-main>a-lobby  A:a-rafters>a-tower  B:b-rafters>b-tower  B:b-garage>b-lobby
sunset   A:a-main>a-lobby  A:a-elbow>a-lobby  B:b-main>b-lobby
```

Angle ranges (open-aim bearing spread at which the bots held each zone) are in
`forward-holds.json`; they are documentation only — the engine derives each hold's aim as a zone, it
does not use the bearings.

## 3. Engine change

- **`MapTactics.forwardHolds`** (`spatial-engine/src/tactics.ts`, `shared-types/src/map-tactics.ts`):
  `{site, zone, aim}[]`, **precomputed once per match** inside `deriveMapTactics` (low-spec: no
  per-tick work). Each forward zone's aim is also added to `tactics.aim`, so a defender holding it
  watches the way in through the existing hold mechanic (`policy.ts aimOf`). A new invariant test
  in `tactics.test.ts` checks every map's candidates are off-site, real zones with a spot that sees
  their aim.
- **`forwardHoldStarts`** (`team-engine/src/forward-holds.ts`): given the round's base
  `defenderStarts`, it replaces a **principled subset** with forward holds. The choice is not a
  constant table:
  - **economy** → how many go forward (`forwardBudget`): one controlled pick on an eco/semi
    (`eco-defense.md` §6's aggressive eco pick — turn the 2-v-5 site hold into a pick that evens the
    numbers), two on a full buy that can post forward duelists on more than one site;
  - **opponent** → which site is served first: the site the opponent attacks most (its forward
    angle is the one worth holding), then the site the attack reaches soonest;
  - **role** → who goes: the most aggressive defender on the site (the duelist takes the angle, the
    disciplined anchor holds the site);
  - **count** → a deep anchor is **always** left on the site; a forward hold never empties a site,
    and the mid player is never pulled.
  It is pure and O(defenders).
- **Wiring** (`match-runner/src/match.ts`): behind `MatchConfig.forwardHolds` (default **off**,
  `--forward-holds` in sim-batch), the per-round defender starts are passed through
  `forwardHoldStarts` with the defence's roster aggression, buy tier and the opponent read. Because
  the forward zone becomes the player's **start** zone, the buy phase walks them onto the angle
  (`barrierAreas` already includes defender setup zones) and they hold it pre-aimed when the barrier
  drops — no mid-round walk, so the stationary first-contact edge is kept.

## 4. Gate

Ascent, real rosters (46 teams), seeds 1–160 and 161–320. The flag-**off** arm reproduces main
exactly (8/8 both ranges, 15/15 and 13/15) — the engine is byte-unchanged with the flag off, so
`off` is the main baseline here.

### 4.1 First cut — forward holds on every buy: regresses the core 8 (reverted)

The first design pushed a forward holder on every buy (one per 2-stacked site, two on a full). It
**fails the Ascent core-8 gate** (seeds 1–160): elimination 0.704 → **0.642**, detonation 0.087 →
**0.150**, attack 0.515 → **0.565**. A forward holder on a buy trades 1-for-1 at best and then the
thinned site loses the round — the attack gets the man advantage, so detonations rise and the
defence wins fewer rounds. This is exactly the `eco-defense.md` §6 risk ("simply dying first and
handing the attack a 5-v-4"). So the lever was narrowed to the one case that motivates it.

### 4.2 Shipped design — the aggressive eco/pistol pick (one forward angle on eco or pistol only)

`forwardBudget` commits one forward hold on an **eco** (the `eco-defense.md` §6 pick that evens the
numbers before the execute) and on a **pistol** round; every buy keeps the derived site placement.
The core-8 metrics (first value off = main, second on):

| core metric | 1–160 off→on | 161–320 off→on | real |
|---|---|---|---|
| elimination | 0.704 → 0.692 | 0.702 → 0.698 | 0.714 |
| detonation | 0.087 → 0.094 | 0.084 → 0.094 | 0.082 |
| defuse | 0.192 → 0.194 | 0.196 → 0.190 | 0.160 |
| time expired | 0.017 → 0.021 | 0.018 → 0.018 | 0.043 |
| **attack win** | 0.515 → 0.506 | 0.515 → 0.523 | 0.509 |
| **opening duel** | 0.450 → 0.442 | 0.450 → 0.444 | 0.437 |
| pistol/pistol | 0.487 → 0.512 | 0.484 → 0.528 | 0.500 |
| full/full | 0.486 → 0.492 | 0.486 → 0.518 | 0.500 |

**The core 8 stay in tolerance in both ranges** (8/8 off and on), attack win and opening duel sit a
touch closer to the real rates, and the watched cells (first contact, attack win) hold. The eco
cells — the lever's target — move:

| eco cell (±.05) | 1–160 off→on | 161–320 off→on | real |
|---|---|---|---|
| **semi vs eco** | 0.976 → 0.985 | **0.990 → 0.977** ✅ | 0.928 |
| eco vs full | 0.062 → 0.044 | **0.091 → 0.040** ✅ | 0.040 |

In **161–320** — the range with the documented P0-2 miss — forward holds **fix** `semi` vs `eco`
(0.990 → 0.977, into band) and `eco` vs `full` (0.091 → 0.040), taking the range from main's 13/15
to **15/15**. In **1–160** the same cell drifts the other way (0.976 → 0.985, just over its 0.978
bound), taking that range from 15/15 to **14/15**. The eco cells are small-sample (n≈25) and flagged
don't-tune (`VALIDATION_BASELINES` §1), so a ±0.01 move between ranges is within their noise; the
robust reading is that the core 8 are preserved and the eco steal trends up (toward VCT's higher
eco-defence win) without the man-advantage blow-up of §4.1.

### 4.3 Own-geometry maps (60 matches each, flag off → on)

These maps are the opt-in own-geometry mode (not at 8/8 on main; `maps-own-geometry.md`); the ask is
to measure the change. Because forward holds now fire only on eco/pistol rounds, the buy-round
balance is undisturbed and the aggregate change is small:

| map | detonation off→on | elimination off→on | attack off→on |
|---|---|---|---|
| Bind | 0.184 → 0.200 | 0.703 → 0.671 | 0.438 → 0.443 |
| Haven | 0.321 → **0.299** | 0.475 → 0.457 | 0.659 → **0.605** |
| Split | 0.377 → 0.376 | 0.503 → 0.507 | 0.674 → 0.688 |

Haven moves toward band on both attack win and detonation; Bind and Split are flat within 60-match
noise. No map regresses materially.

### 4.4 Performance (low-spec gate)

`round-simulator/test/perf.test.ts`: **31.04 ms/round** (1,000 rounds) vs main ~32.40 ms/round
(HANDOFF §P12) — within noise, **+0 % by construction**: the forward-hold choice is O(5) per round
in the match runner and `perf.test.ts` drives the round simulator directly, so the per-round sim
cost is unchanged. Map data (`forwardHolds`) is derived once per match in `deriveMapTactics`, never
per tick.

## 5. Default decision

**Gate passed** — the Ascent core 8 hold in both ranges, 161–320 improves to 15/15 (the P0-2 eco
miss fixed), own-geometry does not regress, and perf is unchanged. The feature is therefore a
**default-ON candidate**.

It is left **behind the flag, default off**, exactly as `midControl` is after passing its own gate
(HANDOFF §1: "플래그 뒤(기본 ON 후보)"): flipping the engine default would shift every match-runner
baseline (the 28-merge integration tree) on its eco/pistol rounds, which is the orchestrator's call
at integration, not this session's. The one caveat to weigh there: 1–160 `semi` vs `eco` drifts to
0.985 (its small-sample bound is 0.978) while 161–320 is fixed — the eco effect is real but noisy,
so confirm on a wider eco sample before flipping. Everything needed to flip is in place:
`MatchConfig.forwardHolds` (`--forward-holds`), the per-map `forwardHolds` data, and the principled
per-round selection.

## 6. Files

- Data: `tools/open-aim-import/forward_holds.py`, `gen_forward_holds.mts`;
  `datasets/external/open-aim/forward-holds.json`; `forwardHolds` in
  `datasets/spatial/<map>/<map>.tactics.json` (ascent + 8 own-geometry maps).
- Engine: `spatial-engine/src/tactics.ts` (+ `shared-types/src/map-tactics.ts`) `MapTactics.forwardHolds`;
  `team-engine/src/forward-holds.ts` `forwardHoldStarts`/`forwardBudget`; `match-runner/src/match.ts`
  wiring behind `MatchConfig.forwardHolds`; `tools/data-validator/scripts/sim-batch.mts` `--forward-holds`.
- Tests: `spatial-engine/test/tactics.test.ts` (forward-hold invariant + Ascent values).

## 7. Next step (out of this session's scope)

The forward holder currently **holds to death** (`commitDefenseHold`). The value the first cut lost
was the pick-then-retreat behaviour real forward holders use: take the early duel, then fall back to
the site before the trade. A post-contact retreat for the forward holder (a new behavioural system,
flagged risky in `eco-defense.md` §6) would let forward holds extend to buy rounds without the
man-advantage cost of §4.1 — the lever to raise the eco steal further and bring forward holds to the
full defence, not just the eco pick.
