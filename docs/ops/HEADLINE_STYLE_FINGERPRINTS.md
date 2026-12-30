# Source headline style fingerprints (PRJ-5982)

- **Version:** `headline-style-v2` (`packages/shared/src/headlineStyle.ts`).
- **Endpoint:** public `GET /api/v1/sources/:sourceId/style` (cached max-age 300s/swr 600s, ETag/304 via `sendCached`). Unknown source with no stored headlines -> 404.
- **Purpose:** transparent, per-source descriptive fingerprint of headline presentation — caps, questions, exclamations, loaded/outrage words, clickbait phrases, quotes, colons, numbers, length and repetition. It is **descriptive style statistics, not a bias verdict or quality ranking**.

## Metrics (`computeHeadlineStyle(headline)`)

`charCount`, `wordCount`, `contentWordCount`, `allCapsWords` (3+ uppercase tokens), `capsWordRate`, `letterCapsRatio`, `question` (contains `?`), `exclamationCount`, `questionCount`, `quoteCount` (double quotes, and phrases in single quotes since v2), `colonPresent`, `dashPresent`, `numberCount`, `loadedWords/count/rate`, `outrageWords/count`, `clickbaitPhrases`, `repeatedTokens`, `repeatedTokenShare`.

Lexicons are generic and transparent in `headlineStyle.ts`: `HEADLINE_LOADED_WORDS`, `HEADLINE_OUTRAGE_TERMS`, `HEADLINE_CLICKBAIT_PHRASES`, `HEADLINE_STOPWORDS`.

## Fingerprint (`fingerprintSourceStyle(sourceId, headlines)`)

Returns `{version, sourceId, sampleSize, averages{chars, words, capsWordRate, letterCapsRatio, exclamationCount, questionCount, quoteCount, loadedRate, loadedCount, outrageCount, clickbaitCount, repeatedTokenShare, numbers}, distribution{questionRate, exclamationRate, allCapsRate, loadedRate, outrageRate, clickbaitRate, quoteRate, colonRate, numberRate}, dominantFeatures[], notes[]}`.

Dominant feature thresholds (from distribution or averages):
- `question_led` questionRate ≥0.25; `exclamatory` exclamationRate ≥0.2 or avg exclamations ≥0.3; `caps_heavy` allCapsRate ≥0.1 or capsWordRate ≥0.06;
- `loaded_language` loadedRate ≥0.2 or avg loadedRate ≥0.06; `outrage_framing` outrageRate ≥0.1 or avg outrageCount ≥0.15; `clickbait_phrases` clickbaitRate/avg ≥0.05;
- `long_headline` avg words ≥15; `short_punchy` avg words >0 and ≤7; `quote_heavy` quoteRate ≥0.25; `colon_explainer` colonRate ≥0.35; `numeric_heavy` numberRate ≥0.5.

`buildSourceStyleReport({stories, generatedAt})` groups stored headlines by sourceId (sorted) for offline/API use. The public endpoint response adds `generatedAt`, `source {id,name,ownership,ownershipType,region,language,trustTier,attributionText}` and `endpoint`. Empty sources return zero averages/distribution with `sampleSize: 0` and no dominant features.

## Notes / limitations

- Small samples are noisy; thresholds are descriptive heuristics, not outlet ratings. Loaded-language lists are generic English terms and not a substitute for multi-rater outlet bias estimates.
- Headlines only (not article body or images); no personal names or protected-characteristic targeting.
- No historical drift chart yet; fingerprint is computed from current stored headlines (style drift can be tracked by storing snapshots later).
- **Tests:** `apps/api/test/gaming-detection-headline-style.test.ts` covers metrics, fingerprint aggregates/dominant features/empty input, report grouping, public endpoint/404/ETag caching, docs/changelog contract.
