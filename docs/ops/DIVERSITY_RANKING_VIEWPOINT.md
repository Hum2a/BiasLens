# Diversity-aware ranking guardrails and viewpoint diversity (PRJ-5710, PRJ-5708)

- **Versions:** `diversity-guardrail-v1` (`packages/shared/src/diversityGuardrails.ts`), `viewpoint-diversity-v1` (`packages/shared/src/viewpointDiversity.ts`).
- **Where exposed:** `POST /api/v1/rank` + MCP `rank_stories` return `diversityGuardrail`; cluster story bundle `GET /api/v1/clusters/:id/bundle` + MCP `get_story_bundle` return `viewpointDiversity`.

## Diversity-aware ranking and echo-chamber warning (PRJ-5710)

- Ranking already includes a normalized `diversity` factor (presets weight it 0.05–0.35; risk >=85 hard blocks and verification exclusions are never overridden). `diversityGuardrail` reports the configured vs bounded diversity weight: `maxDiversityWeight` default **0.35** (`DIVERSITY_GUARDRAIL_MAX_WEIGHT`), `withinGuardrail` true when configured weight ≤ max, `bounded` = min(configured, max). `boundDiversityWeight` helper exposes the same calculation.
- `assessRankedListDiversity({entries, weights, policy})` counts, per outlet, how many ranked clusters include that outlet (`sourceCounts[]`, `topOutlet {sourceId,sourceName,count,share}`), unique source count and total appearances.
- Echo-chamber warning fires when `itemCount >= minItemsForWarning` (default 5) and either top outlet share > `maxTopOutletShare` (default 0.5) or distinct sources < `minDistinctSources` (default 3):
  - code `echo_chamber_source_concentration`, action to diversify presets/sources and not treat repeated single-outlet framing as corroboration;
  - severity `warning`, or `critical` when top share ≥ `criticalTopOutletShare` (default 0.75) or only one source exists.
- Env config (bounded): `DIVERSITY_GUARDRAIL_MAX_TOP_SHARE` (0.1–1), `DIVERSITY_GUARDRAIL_CRITICAL_TOP_SHARE` (≥ max, 0.1–1), `DIVERSITY_GUARDRAIL_MIN_SOURCES` (1–20), `DIVERSITY_GUARDRAIL_MIN_ITEMS` (1–100), `DIVERSITY_GUARDRAIL_MAX_WEIGHT` (0–1). Response also carries `notes` explaining guardrails are prompts, not verdicts, and verification/risk blocks are never overridden.

## How varied the coverage is (PRJ-6195)

`storyAngles` in `packages/core/src/angles.ts` (`story-angles-v1`) gives a group of two or more outlets a score from 0 to 100:

- 40% separate origins. Outlets that share an owner, a wire credit or near-identical text count once. Four origins earn full marks.
- 40% wording: how few main words the headlines share. One headline per outlet.
- 20% range of lean between the outlets' headlines.

When every report has one origin, the score cannot pass 25. Under 30 reads "mostly one account repeated", and 60 or more reads "varied". The number does not change the order of stories.

A short list of settled points (climate change, vaccines and autism, smoking, HIV, evolution, the Moon landings) shows what the evidence says with a link to the source. Those groups are treated as settled, so missing opposing views are not a gap. Each source page was opened on 30 December 2026.

**Limits.** Different words can describe the same angle, and a wrongly joined story looks like variety. The bands were set by reading 83 real groups, not by a measured target.

## Viewpoint diversity without false balance (PRJ-5708)

`assessClusterViewpointDiversity({cluster, members, claimStatus?, spreadThreshold?})`:
- **Stance distribution:** counts member headlines by bias lean band (`left`/`centre`/`right`/`unknown`) using the transparent outlet/subject lean proxy (`leanBandForBias`), plus bias spread, distinct source count, dominant band and signals.
- **Contested mode:** true when `claimStatus === "contested"`, or when bias spread ≥ threshold (default 15) with multiple sources/lean bands and no settlement/resolution cue. In contested mode, warns `viewpoint_imbalance` when dominant band ≥75% of members, or `viewpoint_single_band` when only one lean band is present (`balanceGap: true`).
- **Consensus/settled mode:** when an explicit settled claim or resolution cue exists (`final/confirmed/settled/approved/rejected/elected/wins/result/verdict/...`), or a topic is not shown contested. Reports `consensus: true`, `missingBalanceNotGap: true`, `balanceGap: false`, warning `consensus_not_false_balance` (info) — absence of opposing viewpoints is **not** treated as a balance gap. Explicit `claimStatus: "contested"` overrides a resolution cue.
- Exposed in every cluster bundle (`viewpointDiversity {version, mode, contested, consensus, missingBalanceNotGap, stanceDistribution, biasSpread, distinctSources, dominantBand, balanceGap, warnings, signals, notes}`).

## Limitations

- Stance uses outlet/subject lean bands as a proxy, not semantic claim stance extraction; no two-sides assumption is baked in.
- `viewpointDiversity` is computed from current members; no persisted history yet.
- Diversity guardrail reports/caps weights but does not silently rewrite callers' custom weights; verification/risk hard blocks remain supreme.
- **Tests:** `apps/api/test/diversity-ranking-viewpoint.test.ts` covers policy/env bounds, concentration/echo severity/critical, bounded diversity weights, contested/settled/explicit claim modes, imbalance warnings, rank API/MCP response and bundle `viewpointDiversity`, docs/changelog.
