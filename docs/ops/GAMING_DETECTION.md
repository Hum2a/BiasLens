# Headline gaming detection: keyword stuffing, outrage bait and synthetic flooding (PRJ-5833)

- **Version:** `gaming-detection-v2` (`packages/shared/src/gamingDetection.ts`; lexicons normalisation shared with `headline-style-v1`).
- **Endpoints:** public `GET /api/v1/stories/:id/gaming-risk` (cached 60s/120s SWR) and admin `GET /api/v1/admin/gaming/report?windowHours=1..168&minSimilar=2..50&limit=1..100` (admin scope; 401/403).

## Signals and scoring

`assessHeadlineGaming({headline, excerpt?})` returns an explainable `score` 0..100, `band` (`low`/`medium`/`high`; review ≥30, high ≥60), `flags`, `recommendation` (`allow` / `review` / `review_or_demote`) and per-signal evidence:

- **Keyword stuffing** (`keywordStuffing {score, repeatedTerms, repeatedTokenShare, evidence, reasons}`): repeated content terms (length ≥3), repeated-token share ≥30%/≥50%, caps-heavy text (≥2 all-caps words or ≥25% caps-word rate), ≥2 exclamation marks, repeated `!!`/`???`/characters, overlong headline >180 chars.
- **Outrage bait** (`outrageBait {score, matchedTerms, clickbaitPhrases, evidence, reasons}`): generic outrage/sensational terms (`HEADLINE_OUTRAGE_TERMS`), clickbait phrases (`HEADLINE_CLICKBAIT_PHRASES`), all-caps emphasis, exclamation marks, question framing.
- **Combined:** max(stuffing, outrage) + 10 when both ≥20; flags include `keyword_stuffing`, `outrage_bait`, `combined_gaming_signals`, `high_gaming_risk`.

`detectSyntheticFlooding(items, {now, windowHours=24, minSimilar=3})`: normalises headlines by replacing capitalised tokens with `@entity`, numbers with `#`, removing stopwords/punctuation, collapsing repeated placeholders; groups identical templates inside the time window; flags groups with `count >= minSimilar`. Returns `patternCount`, `considered`, `flaggedGroups`, `groups[]` with `pattern`, `count`, `uniqueSources`, `sourceIds`, `itemIds`, `examples`, `firstSeenAt`, `lastSeenAt`, `severity` (`high` ≥3×minSimilar across ≥2 sources, `medium` ≥2×minSimilar or ≥3 sources). Groups are explainable review signals — repeated phrasing can also be wire copy or a genuine event, not proof of coordination.

## What it does to ranking (v2, PRJ-5835)

- **A score of 45 or more halves a headline's ranking score.** It is also left out of picks, and the ranking says why.
- **Lists of meme words** ("cat dog goose duck…") in a headline or summary add 60 points.
- **One outlet, one sentence, many names:** the best two rank as normal, and the rest are halved. Several outlets covering one event are not affected.
- **Disguised words** (`disguised-text-v1`): invisible, lookalike, wide or bold letters, digits for letters, and letters split by dots are undone before scoring. The text people see is not changed.

The tricks are listed in `packages/core/test/adversarial.test.ts`, each next to its plain version. **Add a row whenever a new trick turns up.** Its last test records a known gap: up to three meme words slipped into a normal sentence still lift the score.

## Endpoints

- `GET /api/v1/stories/:id/gaming-risk`: resolves story/cluster; returns `version`, `storyId`, `clusterId`, `assessment` for the story, `memberAssessments[]` (up to 50 cluster members), `flooding` (72h window, minSimilar 2 for small clusters), notes/endpoint; 404 unknown, 410 takedown.
- `GET /api/v1/admin/gaming/report`: all stored story assessments, `thresholds {review:30, high:60}`, `totals {stories, flaggedHeadlines, highRisk, mediumRisk, floodingGroups}`, `window {windowHours, minSimilar}`, `topHeadlines[]` sorted by score (configurable limit), full `flooding` report, notes.

## Limits / fairness

- Heuristics only, generic lexicons (no personal names or protected-group targeting). Lower ranking is automatic; hiding or removing a story needs a person.
- Score is not a truthfulness verdict; loaded/outrage language is tracked for style/gaming transparency, not political lean.
- Known gaps: sarcasm/irony and quoted speech can trigger outrage terms; template normalisation may group legitimate parallel headlines; no cross-run persistence of flooding history yet (computed from current story window).
- **Tests:** `apps/api/test/gaming-detection-headline-style.test.ts` covers pure stuffing/outrage/flooding/template/window/severity, API auth/shapes/query limits, docs/changelog contract. Related style fingerprint docs: `docs/ops/HEADLINE_STYLE_FINGERPRINTS.md`.
