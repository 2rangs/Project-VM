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

_(filled below once the runs complete — Ascent real rosters, seeds 1–160 and 161–320, 8 core
metrics ≥ main; own-geometry Bind/Haven/Split 60 matches; perf.test.ts ms/round vs main.)_

## 5. Default decision

_(filled below.)_
