# Hashtag & keyword strategy inputs (PRJ-5894)

- **Version:** `hashtag-strategy-v1` (`packages/shared/src/hashtags.ts`; public `GET /api/v1/hashtags` bank/banned/cap; brief `discoverability`).
- **Purpose:** replace ad-hoc hashtags with a curated topic/entity hashtag bank that respects banned checks and the caption validator cap.

## Bank & banned check

- **Bank (`HASHTAG_BANK`):** curated entries `{ tag, topics[], keywords[], volume }` covering UK politics, politics, UK economy, business, football, sport, tech, AI, climate, health, media, culture, gaming, anime, memes and UK news; volume is a relative discoverability weight (0–100).
- **Banned set (`BANNED_HASHTAGS`):** platform-generic/engagement-bait and unsafe tags (`fyp`, `foryou`, `foryoupage`, `viral`, `trending`, `follow`, `followme`, `like`, `likeforlike`, `subscribe`, `sub4sub`, `spam`, `giveaway`, `freefollowers`, `clickbait`, `ad`, `sponsored`, `nsfw`, `porn`, `gambling`, `crypto100x`). `isHashtagBanned` normalizes tags (`#` optional, lowercase, alnum/underscore) and rejects malformed tags; bank entries themselves are filtered through the same banned check.
- **Cap:** `HASHTAG_STRATEGY_CAP = 5` (below the caption validator default max of 10 hashtags). Suggestions never exceed the cap.

## Suggestions (`suggestHashtags`)

1. Match bank entries by story topics and keyword phrases in headline/excerpt (word-boundary match) → score = `round(volume × 0.6 + min(25, topicHits×12) + min(15, keywordHits×6))`.
2. Add entity hashtags for non-person entities only (`org`/`place`; length ≥4, normalized, banned-checked). **Personal names are never converted into hashtags** (consistent with caption guardrails).
3. Dedupe, sort by score/volume/tag, slice to `cap` and re-filter through `isHashtagAllowed`.
4. `keywords[]` = chosen hashtag stems + story topics (max `cap + 3`); `bannedRejected[]` lists banned terms detected in the story plus filtered bank entries.
5. Note states all suggested tags pass the banned check and stay within cap.

## Exposure & verification

- `buildMemeBrief` attaches `discoverability` (`version`, `cap`, `hashtags[{tag,score,volume,reasons}]`, `keywords`, `bannedRejected`, `note`) in full brief payloads; compact pick bundles strip it to preserve token budget.
- `GET /api/v1/hashtags` exposes the bank, banned list, cap, caption validator max and rule.
- **Tests:** all suggestions pass `isHashtagAllowed`/`isHashtagBanned` checks and stay ≤5; `validateCaption(\`Safe caption ${tags.join(" ")}\`, { maxHashtags: cap })` passes; personal-name entity excluded while org entity included; `#fyp`/`#viral` never suggested; brief `discoverability` populated with safe tags; API strategy endpoint returns bank/banned/cap; docs present.
