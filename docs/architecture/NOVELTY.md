# Novelty against the recent headline corpus & new-angle detection (PRJ-5778, PRJ-5779)

## Corpus novelty (`novelty-v1`, PRJ-5778)

- **Inputs:** candidate headline/excerpt, recent corpus headlines/excerpts, `now`, topic(s), optional velocity, `publishedAt`/`updatedAt`.
- **Raw corpus novelty:** tokenise content tokens (stopwords/new excluded), compute maximum Jaccard similarity against corpus documents; `rawCorpusNovelty = round(100 × (1 − maxSimilarity))`.
- **Per-category half-life decay:** `halfLife` from `TOPIC_HALF_LIVES_HOURS` (breaking 6h, politics/world/business/sport/crime/emergencies 12h, tech/science/health/culture/weird 18h, evergreen 48h); `decayFactor = 0.5^(ageHours / halfLife)`.
- **Resurfacing rule:** when `updatedAt ≥ publishedAt + 6h`, the anchor resets to `updatedAt` (decay restarts) and `resurfaced: true`.
- **Velocity:** `score = clamp(round(0.8 × rawCorpusNovelty × decayFactor + 0.2 × velocity), 0, 100)`.
- **Bands:** `rehashed` when raw novelty < 25; `stale` when decayFactor < 0.35; else `novel` when score ≥ 55, otherwise `moderate`.
- **Decay curves (documented per category):**

| Topic | Half-life | Raw novelty 100 at +0h | +6h | +12h | +24h | +48h | +72h |
| --- | --- | --- | --- | --- | --- | --- | --- |
| breaking | 6h | 100 | 50 | 25 | 6 | 0 | 0 |
| politics / world / business / sport | 12h | 100 | 71 | 50 | 25 | 6 | 2 |
| tech / science / health / culture / weird / default | 18h | 100 | 79 | 63 | 40 | 16 | 6 |
| evergreen | 48h | 100 | 92 | 84 | 71 | 50 | 35 |

Scores shown are `raw × decayFactor` (before velocity blend). Tests simulate the 0–72h timeline by topic and confirm expected half-life behaviour plus resurfacing reset; ranking simulated at t0 and t+half-life ranks the fresh novel story above a rehashed/stale one.

## New angle vs rehashed (PRJ-5779)

- **Inputs:** story headline/excerpt + recent coverage headlines/excerpts.
- **Tokens:** lowercase alphanumeric tokens length ≥3, digits-only removed, stopwords/generic news verbs/adjectives removed (`new`, `news`, `says`, `said`, `latest`, `update`, `approves/approved`, `gives/go-ahead`, `backs`, `unveils`, `confirms`, `announces`, `plan(s)`, `set(s)`, `gets`, `calls`, `sparks`, …).
- **Classification (`angle-novelty-v1`):**
  - no recent coverage → `insufficient_context` (score 50)
  - `max Jaccard ≥ 0.88` → `duplicate` (score ≤ 15)
  - ≥2 `novelTerms` (candidate content tokens absent from the union of recent coverage) or `max Jaccard < 0.30` → `new_angle` (score 55–100)
  - `max Jaccard ≥ 0.40` or ≥4 shared terms with <2 novel terms → `rehashed` (score 10–45)
  - otherwise → `new_angle`
- **Evidence:** nearest headline + similarity, novel terms, shared terms and the classification reason.
- **Cluster exposure:** each cluster carries `angleNovelty` computed against the other clusters' stories in the batch; fixture `fixtures/evals/angle-novelty-eval.json` covers duplicate, rehashed-wording, new-angle, low-similarity, insufficient-context cases (tested exact accuracy). Stories carry `novelty` in feed, full dossier and full MemeBrief (`novelty`, `angleNovelty`).
