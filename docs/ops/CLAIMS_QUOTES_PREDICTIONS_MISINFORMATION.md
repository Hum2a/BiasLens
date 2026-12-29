# Verbatim quotes, prediction tracking, rumour lifecycle, correction propagation and fringe policy (PRJ-5657, PRJ-5658, PRJ-5671, PRJ-5677, PRJ-5676)

- **Versions:** `quote-verification-v1`, `prediction-tracking-v1`, `rumour-lifecycle-v1`, `correction-propagation-v1`, `fringe-policy-v1` (`packages/shared/src/quoteVerification.ts`, `predictionTracking.ts`, `misinformationPolicy.ts`).
- **Exposure:** `GET /api/v1/predictions` + MCP `get_predictions`; `GET /api/v1/claims/misinformation-policy`; fixtures `fixtures/evals/quote-verification.json`. Deterministic/offline, $0.

## Verbatim quote extraction & verification (PRJ-5657)

`verifyVerbatimQuotes({headline, excerpt?, body?})` extracts quoted spans across fields with positions and speaker attribution (`Chancellor Rachel Reeves said` role+name; `Name said`; `said Name` role fallback) and checks exact character-for-character inclusion in transient `body` text (never stored). Statuses: `verified` when exact body substring; `headline_only_unverified` (flags `headline_only`, `not_found_verbatim_in_body`) when headline quote is absent from body; `excerpt_only_unverified`; `unverified_no_body` + `headline_only` flag when body unavailable. `evaluateQuoteAttribution` measures status and speaker accuracy on `quote-verification.json` (thresholds status ≥0.9, speaker ≥0.8; fixture passes: headline-only quotes flagged, verified quotes exact, speakers matched).

## Predictions with due dates & outcome linking (PRJ-5658)

`extractPredictions({storyId, clusterId, headline, excerpt, publishedAt})` finds predictive sentences (`will`, `expected to`, `plans to`, `by …` etc), parses due date via `parseDueDateFromText` (explicit ISO/day-month/month-day dates, month/year-end, quarter-end, relative next week/month/year, `in N units`, fallback 30 days) with `dueBasis`, extracts `owner` (before predictive verb or `unspecified`), and emits deterministic `predictionId`/condition/provenance. `refreshPredictionStatuses`/`predictionStatusAt` mark `pending`, `due` (from due date through 7-day grace), `overdue` (after grace), or `resolved`. `buildPredictionFeed` resurfaces due/overdue predictions sorted by due date with counts and `dueInDays`; resolved predictions keep outcome links. `linkPredictionOutcomes` matches outcome articles by story id, cluster id or text overlap (≥0.45) published after the prediction, setting `resolved`, `resolution`, `resolvedAt`, `outcomeLinks`. API/MCP feed derives from stored story metadata.

## Rumour taxonomy & lifecycle state machine (PRJ-5671)

States `rumour → corroborated | contested | debunked` with append-only timestamped `history` (`state`, `at`, `rule`, `triggeringEvidenceIds`). `createRumourRecord` starts `rumour`. `advanceRumourState(record, evidence, now)` is idempotent by `evidenceId`; transitions: two distinct corroborating sources or primary source supporting → `corroborated`; contradiction/disputed fact-check → `contested`; strong false verdict from fact-check or primary source (or debunk with fact-checker/primary source class) → `debunked`; `debunked` is terminal. Weak social debunk attempts do not transition and are recorded in `blockedTransitions` with reason `debunk_requires_fact_check_or_primary_evidence`; `validateRumourTransition` encodes the rules. History shows current state plus all transitions.

## Correction / retraction detection & propagation (PRJ-5677)

`detectCorrectionNotice` scans headline/excerpt/body for retractions (`retracted`, `withdrawn`) → `retraction`/critical, corrections (`correction`, `corrected`, `clarification`, `editor's note`, `updated`, `amended`) → `correction` major/minor, or changed previous headline → minor correction, with reasons/fields/confidence/provenance. `propagateCorrection` flags cluster, stories, claims, summaries and matching meme drafts (matching story/cluster/claim) in one cycle; scheduled memes referencing a retraction raise a **blocking** critical alert `retracted_claim_blocks_scheduled_meme` (`halt_publication_and_notify_owner`); corrections/drafts raise non-blocking review warning `correction_requires_meme_review`. `applyCorrectionPropagation` dedupes by idempotency key.

## Fringe / conspiracy claim policy (PRJ-5676)

`FRINGE_CLAIM_POLICY` documents handling: `labelRequired`, `deprioritiseInRanking`, `requireContextInBundle`, `neverClaimWithoutVerdict`, plus debunking-content exception (`allow_with_verdict_and_clear_debunking_context`, exempt from penalty) and examples. `assessFringeClaim` matches seeded fringe lexicon terms, emits `fringe_claim` label, confidence/signals, and for non-exception claims requires a verdict with `rankPenalty:35`; bundle policy `claim_with_verdict` when paired, `withheld_until_verdict` + `missing_verdict_fringe_claim_withheld` when not. `rankWithFringePolicy` deprioritises fringe claims by configured penalty (debunking exception unpenalised) and returns audit ranking; `buildFringeBundleView` withholds unpaired fringe claims and always pairs shown claims with verdicts.

## Limitations

- Fixtures are synthetic/small; live shadow evaluation and real body-text verification pipelines remain external.
- Prediction outcome linking is heuristic (story/cluster/text overlap); automated semantic resolution needs human review/labelled evaluation.
- Rumour/correction/fringe modules are pure policy/state helpers; persistence wiring into story/updates storage and moderation UI is follow-up.
- Fringe lexicon is intentionally explicit and explainable; policy examples require editorial review before expansion.
