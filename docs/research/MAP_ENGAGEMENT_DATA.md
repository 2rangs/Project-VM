# PROJECT V — Per-map engagement/balance data for the pv6 map sessions

**Author:** session Q (`claude/pv6-map-engagement-data`) · **Date:** 2026-12-01 · **Status:** gap analysis + collection pass
**Purpose:** the 10 own-geometry map sessions (`claude/pv6-map-<map>`) need real per-map combat targets to calibrate toward. This pass checks what clean, policy-allowed data exists per map, and records the gaps and the directional evidence that is available.

Policy (unchanged): **no vlr.gg and no vlr-derived datasets; no IEEE DataPort** (user decisions). Allowed: Riot official data drops, TheSpike.gg editorial articles, published analyses crediting rib.gg, academic open-access that is not vlr-scraped, and MIT/open datasets (open-aim). Ranked-ladder aggregators are non-pro and mostly of unclear/vlr provenance — recorded only as low-confidence direction, never as a tuning target.

## 1. What we already have (per map)

| Map | pro side win rate (vetted) | positioning (open-aim, on main) | in current VCT pool? |
|---|---|---|---|
| Abyss | **atk 0.579** (Champions 2025) | off-site holds | yes |
| Haven | **atk 0.577** (Champions 2025) | off-site holds | yes |
| Lotus | **atk 0.510** (Champions 2025) | off-site holds | yes |
| Sunset | **def 0.604 → atk ~0.396** (Champions 2025) | off-site holds | yes |
| Bind | **def 0.549 → atk ~0.451** (Champions 2025) | off-site holds | yes |
| Ascent | atk 0.509 (engine VCT Reference) | off-site holds | yes |
| Breeze | — | — (excluded from open-aim) | no |
| Fracture | — | — (excluded from open-aim) | no |
| Icebox | — | off-site holds | no |
| Pearl | — | off-site holds | no |
| Split | — | off-site holds | no |

- The vetted per-map side rates live in [`datasets/community/vct_community_stats.json`](../../datasets/community/vct_community_stats.json) (`side_map_patch`), from the TheSpike.gg Champions 2025 editorial analysis (session J). Plant-site A/B/C shares (2021, low confidence) are in the same file.
- Positioning: the open-aim pre-aim / off-site hold dataset (MIT, converted to uu+zones) is on `main` (`datasets/external/open-aim/`, `docs/research/OPEN_AIM_ANALYSIS.md`); it covers 9 maps (Breeze and Fracture excluded upstream). It reaches the map branches once they rebase onto the post-merge main.

## 2. The gap — and why it is hard

**The five maps whose sessions most need a side/engagement baseline — Breeze, Fracture, Icebox, Pearl, Split — have none from an allowed source.** They are not in the current VCT map pool (Champions 2025 pool was Abyss, Ascent, Bind, Corrode, Haven, Lotus, Sunset), so there is no current-meta pro per-map split for them, and the maps have been reworked since they were last in the pool. Every readily-searchable per-map stat page for them is either vlr.gg / vlr-derived (forbidden), a ranked-ladder aggregator (metabot.gg, valking.gg, bettrails — non-pro, unclear provenance), or blocked (Liquipedia 429, rib.gg 429, MetaSRC 403). The one promising non-vlr lead, Abios Gaming's 2024 VALORANT statistics article, now 308-redirects to a 404 (page removed). No clean per-site **retake success rate** was found either — the only public per-site retake numbers trace to a single unattributed 2022 social-media graphic (recorded as unusable in `vct_community_stats.json` blockedSources).

## 3. Directional-only evidence (ranked ladder — NOT a tuning target)

From ranked-ladder aggregators surfaced in search (metabot.gg, valking.gg, bo3.gg small samples, 2026 patches). **Ranked ≠ pro; these conflict between sources and must NOT be used to tune side balance.** They indicate only which side a map leans, as a sanity check:

- **Split** — defense-leaning (atk ~0.478–0.50).
- **Pearl** — defense-leaning (atk ~0.48–0.52).
- **Fracture** — slightly defense-leaning (atk ~0.483).
- **Breeze** — near-even to attack-leaning (atk ~0.498–0.525; historically the most attack-sided).
- **Icebox** — no usable figure found.

Historically consistent with pro intuition: Split and Bind defender-favoured; Breeze and Abyss attacker-favoured; Icebox/Pearl near-even to defense. Treat as direction, nothing more.

## 4. Guidance for the map sessions

- **Abyss, Haven, Lotus, Sunset, Bind, Ascent:** calibrate side balance toward the vetted Champions 2025 values in §1.
- **Breeze, Fracture, Icebox, Pearl, Split:** there is **no clean pro side baseline**. Make the **detonation band (≤ ~0.15)** the hard target; keep side balance plausible (near-even, with at most the §3 directional lean) and **do not tune the attack/defence split to ranked numbers** — without a pro baseline, an over-tuned side rate is worse than a neutral one. Hold these maps near 0.50 unless a real baseline arrives.
- Positioning for the search/hold work: use the open-aim off-site holds (on main) once rebased — but remember a *saver* hides out of the spike's sight (`saveZone`), which is not the same as a pre-plant off-site hold (see `maps-own-geometry.md` §6.3).

## 5. The real path to per-map engagement data

- **GRID Open Access** (free, non-commercial, VALORANT supported) is the clean route to per-round positions, plant coordinates, engagement locations and per-site retake rates — exactly the gap above. Application is the **user's** to make (`docs/research/GRID_ACCESS.md`, HANDOFF §5 P2-11). Until then the five off-pool maps stay on the detonation-band target.
- A future authorized pull (GRID, or an official Riot data drop that breaks down the off-pool maps) can fill `vct_community_stats.json` with proper provenance. This note is not a prior and touches no judgement baseline.
