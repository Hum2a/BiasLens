# Human review, legal escalation and public methodology (PRJ-5721, PRJ-5724, PRJ-5725)

- **Versions:** `dual-review-v1`, `legal-escalation-v1`, `methodology-transparency-v1` (`packages/shared/src/humanReview.ts`, `methodology.ts`).
- **API:** `GET /api/v1/review/policy` (dual-review + legal escalation policy), `GET /api/v1/methodology` (transparency payload), plus existing `POST /api/v1/outlet-appeals` → `GET /api/v1/admin/outlet-appeals` review queue.
- **Fixtures:** `fixtures/evals/legal-risk-eval.json`.

## Dual review & adjudication for high-impact disputes (PRJ-5721)

`resolveDualReviewPolicy(env)` configures `enabled`, `viralityThreshold` (default 60, env `DUAL_REVIEW_VIRALITY_THRESHOLD`), high-impact verdicts `false`/`disputed`, 2 required reviewers, blind second review, evidence required per decision and independent adjudicator on disagreement (SLA 24h).
- `requiresDualReview` only true for false/disputed verdicts at/above threshold; `createDualReviewRecord` returns status `awaiting_reviewers` or `not_required` when below threshold/disabled.
- `submitReviewDecision` requires reviewerId, rationale and ≥1 evidenceId, rejects duplicate reviewer (`duplicate_reviewer_not_independent`), stores first decision and moves to `awaiting_second_review`.
- **Blinding:** `buildReviewerView(record, reviewerId)` hides other decisions (`otherDecisions:[]`, `otherDecisionsHiddenByBlinding:true`) until both reviewers have submitted; once submitted, disagreement moves to `awaiting_adjudication`, agreement resolves (`finalVerdict`).
- `adjudicateReview` requires pending adjudication, independent adjudicator (not a reviewer), rationale + evidence, records `outcome` (`upheld`/`overturned`), `finalVerdict`, `rationale`, evidence and `dissentReviewerIds` plus history entries. Tests enforce dual review/blinding/independence and record outcome+dissent.

## Legal / defamation risk escalation (PRJ-5724)

`detectLegalRisk` scans headline/excerpt/body for `named_person_allegation`, `court_restriction`, `minor` and `defamation_claim` patterns with evidence snippets/provenance. Risk levels: court restriction → critical; named allegation + minor → critical; named allegation or minor in crime/court context → high; minor/defamation → medium; none otherwise. High/critical set `requiresSeniorReview`, `requiresRankingHold` and `temporaryHold`.
- `applyLegalRankingHold` removes the held story from ranking items and returns a `LegalHoldRecord` with status `held_pending_legal_review` + history; non-held cases leave ranking untouched.
- `decideLegalHold` requires reviewer + reason (≥5 chars), supports `release` / `maintain_hold` / `redact` / `escalate_counsel`, returns audit record with status, release criteria and timestamp. `LEGAL_RELEASE_CRITERIA` documents senior legal review, court order check, substantiation/redaction, minor protections and defamation assessment. Fixture covers all risk types + neutral; seeded holds remove stories from ranking pending review.

## Public methodology & transparency page (PRJ-5725)

`buildMethodologyTransparency` (served at `GET /api/v1/methodology`) returns:
- **Signals:** bias axes, verification, source reliability, corroboration, emotion/sentiment, entity/geo, quotes/misinfo, ranking, meme safety, translation.
- **Every published label type (`PUBLISHED_LABEL_TYPES`):** bias estimate/band, verdicts (all `VERDICT_CATEGORIES`), topics (all taxonomy), sentiment, emotions, cluster lifecycle, satire, rumour states, fringe/debunking, prediction statuses, quote verification, correction/retraction, source reliability, legal hold, meme risk, translation, headline/gaming signals — each with values, description and source version.
- **Model version history** (rubric/presets, model registry, lean axes, verdict/topic taxonomy, eval harness, gold dataset, summarisation eval, cluster quality, translation/multilingual routing).
- **Known limitations** (estimates not verdicts, English-first lean, heuristics miss context, synthetic fixtures, metadata-only/no images, versioned backfill, provisional rater data).
- **Correction/appeal route:** `POST /api/v1/outlet-appeals` (verified publisher-domain contact, 5-working-day SLA) reaches admin review queue `GET /api/v1/admin/outlet-appeals`; test submits an appeal and confirms it appears in the queue.
- **Accuracy stats** imported directly from committed eval baselines (`eval-baseline.json`, `summary-eval-baseline.json`, `cluster-gold-baseline.json`) with report path + dataset version so stats match `OFFLINE_EVAL_REPORT.md`, `SUMMARY_EVAL_REPORT.md` and `CLUSTER_QUALITY_REPORT.md`.

## Limitations

- Review/legal workflow helpers are deterministic state/policy modules; persistence/admin UI wiring for live reviewer queues is follow-up.
- Legal pattern detection is conservative/provisional and never a legal determination; human legal review required before release.
- Methodology stats reflect committed synthetic fixtures/baselines; live shadow evaluations update through new releases.
