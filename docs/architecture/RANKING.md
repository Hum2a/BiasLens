# Ranking requirements and score combination policy

- **Tickets:** PRJ-5435, PRJ-5436, PRJ-5437, PRJ-5438, PRJ-5439, PRJ-5440, PRJ-5726–5727, PRJ-5804–5808, PRJ-6190
- **Implementation:** `packages/core/src/ranking.ts`, `packages/core/src/scoring.ts`, `packages/shared/src/rubrics.ts`

## Scales

- `bias`: signed −100 left … 0 centre … +100 right. Estimate of framing, not truth.
- `virality`: 0–100 (buzz: outlet count, velocity, headline excitement cues).
- `memeability`: 0–100 (absurdity/incongruity, contrast across outlets, relatability, captionability, format fit), capped by risk.
- `freshness`: 0–100 from exponential decay: `100 * 0.5^(ageHours / halfLife)`.
- `risk`: 0–100 (higher risk). Hard gates: ≥85 excluded from picks/safe presets; 60–84 demoted & flagged.
- `diversity`: cluster attribute 0–100 (distinct publishers, ownership types, lean spread). Single-source clusters score 0; multi-source = `min(100, 20×ownershipTypes + 15×min(3,publishers-1) + spread)`.
- `authority`: source trust tier mapped 1→100, 2→80, 3→60, 4→40, 5→20 (best tier in cluster).
- `absurdity` / `fandom` / `positivity`: deterministic cue scores from `computeCueScores` in `packages/core/src/scoring.ts`.
- `confidence`: 0–1 per score; low confidence shrinks extreme claims.

## Freshness half-lives (PRJ-5781, 5439)

| Topic | Half-life |
| --- | ---: |
| breaking | 6 h |
| politics / world | 12 h |
| business / sport | 12 h |
| tech / science | 18 h |
| culture / entertainment | 18 h |
| default | 18 h |
| evergreen / explainer | 48 h |

Age uses `publishedAt` (fallback `fetchedAt`); future timestamps clamp age to 0; missing timestamp is flagged low-confidence and penalised (freshness 25).

## Score rubrics (deterministic v1 `scores-v1`)

- **Bias:** outlet prior ≤ 0.30 weight + loaded/partisan cue lexicon ≤ 0.55 + establishment cues ≤ 0.10 + topic cues ≤ 0.05. Confidence from signal count/strength. See [methodology](../legal/OUTLET_BIAS_METHODOLOGY.md).
- **Sensationalism:** exclamation/question, all-caps words, superlatives/magnitudes, curiosity gaps ("you won't believe", "this is why"), loaded terms. 0–100.
- **Virality:** `min(100, 20 + 12×distinctOutlets + 8×recencyBoost + 15×sensationalism/100 + 10×breaking) + sourceVelocityBonus`; future social metrics fast-follow.
- **Memeability:** `0.30×absurdity + 0.25×contrast + 0.20×relatability + 0.15×captionability + 0.10×sensation` then risk cap: if risk ≥ 60 multiply by 0.5; if ≥ 85 set 0/hidden.
  - absurdity: weird/unlikely juxtaposition cues (e.g. "man bites dog", "cat wins award", "pope meets rapper"), numbers/records/superlatives, incongruity lexicon.
  - contrast: cluster `biasSpread / 100` (more framing contrast = more memeable) + headline differences.
  - relatability: everyday domains (work, rent, commute, weather, food, sport, exams, parents, pets, transport).
  - captionability: short headline (≤ 90 chars) + clear subject + question/quote potential.
- **Risk:** topic sensitivity lexicon (election integrity, war/terror, sexual content, self-harm, minors, health misinformation), hate/protected-characteristic terms, unverified allegation/defamation cues ("accused of", "alleged", "fraud", "scam" without conviction), graphic/violence terms. `flags[]` with terms/topics. Risk ≥ 85 block; 60–84 demote/review.
- **Diversity:** `min(100, 25×distinctOwnershipTypes + 20×min(3, distinctPublishers-1) + spread)` for cluster; single-source = 0.

All scores include `confidence`, `signals`/`flags` evidence, `rubricVersion`, `computedAt`, `inputsHash`.

## Preset weights (sum = 1.0 unless noted)

Exact weights live in `packages/shared/src/rubrics.ts` (`PRESETS`, `presets-v2`); weights are normalised to sum 1.0:

| Preset | freshness | virality | memeability | diversity | riskInverse | Other factors | Risk handling |
| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| `balanced` | 0.30 | 0.25 | 0.20 | 0.15 | 0.05 | confidence 0.05 | ≥60 demote ×0.6*; ≥85 exclude |
| `breaking` | 0.60 | 0.35 | — | 0.05 | — | — | ≥60 ×0.6*; ≥85 exclude |
| `meme-hunt` | 0.20 | 0.15 | 0.60 | 0.05 | — | — | ≥60 ×0.5; ≥85 exclude |
| `lore-drop` | 0.20 | 0.10 | 0.15 | — | — | fandom 0.55 | ≥60 ×0.5; ≥85 exclude |
| `shitpost` | 0.20 | — | — | — | 0.15 | absurdity 0.65 | ≥60 ×0.4; ≥85 exclude |
| `wholesome` | 0.20 | — | 0.05 | — | 0.20 | positivity 0.55 | ≥30 ×0.4; ≥85 exclude |
| `safe-viral` | 0.10 | 0.55 | 0.10 | — | 0.25 | — | ≥30 ×0.3; ≥85 exclude |
| `deep-dive` | 0.15 | 0.10 | — | 0.55 | — | authority 0.20 | ≥60 ×0.6*; ≥85 exclude |
| `uk-audience` | 0.25 | 0.15 | 0.10 | 0.05 | 0.05 | ukRelevance 0.40 | ≥60 ×0.6*; ≥85 exclude |

\* Not demoted when violence is the only reason for the risk score, so war and crime coverage stays in place for readers. `pick_for_meme` skips risk ≥60 in every preset unless `allowRisky` is set.

Freshness, risk, memeability and virality are refreshed at read time (`packages/core/src/liveScores.ts`), because stored scores are only rewritten when a story changes.

Custom overrides: client may pass `weights` (each 0..1) for presets; clamped; risk inverse minimum 0.10 for safety presets; `riskMax` optional (max 84); weights normalised to sum 1. `allowRisky` default false.

## Composite calculation

`composite = Σ(weight_i × normalisedScore_i) × riskMultiplier` → 0–100, rounded 2 dp internally, 1 dp output. Tie-breakers: (1) freshness desc, (2) virality desc, (3) firstSeenAt asc, (4) clusterId asc. Deterministic.

## Worked example (5 stories, 2 presets)

| Story | Fresh | Viral | Meme | Risk | Div | Balanced score | Breaking score |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A Council bin collection cancelled | 92 | 25 | 38 | 5 | 20 | 48.5 | 55.6 |
| B Minister calls opponent 'clown' | 88 | 62 | 64 | 55 (×0.8 demote) | 55 | 59.1 → 47.3 | 68.3 → 54.6 |
| C Cat elected mayor of village | 80 | 58 | 87 | 5 | 35 | 71.0 | 59.8 |
| D Party funding row deepens | 76 | 70 | 55 | 45 | 70 | 64.6 | 66.2 |
| E Graphic war footage | 95 | 80 | 50 | 92 (excluded) | 30 | excluded | excluded |

Full numeric weights and per-factor contributions are returned in `ranking.explanation` for every item.

## Filters and search (PRJ-5440)

`GET /api/v1/stories?q=&preset=&topic=&sourceId=&since=&until=&minBias=&maxBias=&minMeme=&maxRisk=&lifecycle=&limit=&cursor=`; MCP `search_stories` same filters. `rank_stories` supports `preset`, `limit`, `filters`, `mode=compact|full`, `explain=true|false`; `pick_for_meme` adds `excludeStoryIds`, `agentRecent`, `allowRisky`.

## Ranking explanations (PRJ-6190)

Each ranked cluster carries:
- `preset`, `weights`, `composite`, `rank`;
- `contributions`: array of `{factor, raw, normalised, weight, contribution}`;
- `riskAdjustment`: `{included, multiplier, reason}`;
- `explanation`: 1–2 sentence plain-English "Why this order?" (e.g. "High meme potential (87) and very fresh (80), low risk; ranked #1 under meme-hunt because memeability is weighted 45%.");
- `computedAt`, `presetVersion`.

100% of ranked items include explanation (eval test enforces).
