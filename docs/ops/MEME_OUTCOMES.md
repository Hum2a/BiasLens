# Meme outcome feedback loop: drafted, posted, performed, flopped (PRJ-5973)

- **Version:** `meme-outcome-v1` (`packages/shared/src/memeOutcome.ts`); migration `0032_meme_outcomes`.
- **Purpose:** close the memeability loop: queue/story items show downstream state with posted link, performance as coarse buckets (never vanity exacts), and a calibration note fed back into score explainers.

## Model and buckets

`POST /api/v1/meme-outcomes` accepts (`MemeOutcomeInputSchema`):
- `storyId` (`st_...`) required (must exist; 404 unknown, 410 takedown, 404 quarantined), optional `claimId` (`clm_...`), `state` one of `drafted|posted|performed|flopped`;
- `postedUrl` **required** for `posted`/`performed`/`flopped` (posted items must link out); optional for `drafted`;
- optional `platform` (≤60), `note` (≤500), and private `metrics {views,likes,comments,shares,saves}` (non-negative ints; never returned publicly).

`computePerformanceBucket({state, metrics})` derives `performanceBucket` ∈ `unrated|flopped|steady|performed`:
- no metrics: `performed` -> performed, `flopped` -> flopped, else unrated;
- with views: engagement rate = (likes+comments+shares+saves)/views; `performed` if rate ≥5% or shares ≥20; `flopped` if rate ≤1% with ≤2 interactions, or ≥200 views with 0 interactions; else `steady`;
- without views: performed if interactions ≥20 or shares ≥10; flopped if interactions ≤1; else steady.

`meme_outcomes` table stores `outcome_id`, `story_id`, `cluster_id`, `agent`, `claim_id`, `state`, `posted_url`, `performance_bucket`, `platform`, `metrics_json` (private), `note`, `created_at`. IDs deterministic (`mo_<16hex>`); duplicate payload/time -> 409 `OUTCOME_EXISTS`. Public view (`publicMemeOutcomeView`) removes exact `metrics`, exposing `hasMetrics` plus bucket/state/link.

## API

| Endpoint | Auth | Behaviour |
| --- | --- | --- |
| `POST /api/v1/meme-outcomes` | `feedback:write` or `admin` (401/403) | Validates/stores outcome, audits `meme.outcome_recorded` (ids/state/bucket/hasMetrics/hasPostedUrl; no metric values), returns 201 `{version, outcome (bucket-only), calibration, recordedBy}` |
| `GET /api/v1/stories/:id/outcomes` | public | Returns story outcomes (bucket-only, newest first), calibration summary/note and caveat; 404 unknown story |
| Story dossier `GET /api/v1/stories/:id` | public | Now includes additive `outcomeCalibration` note/counts/signal for the score explainer |
| Cluster bundle `GET /api/v1/clusters/:id/bundle` + MCP `get_story_bundle` | public | Includes aggregate `outcomeCalibration` over member stories |

## Calibration note

`buildOutcomeCalibration(outcomes, storyId)` returns `{version, storyId, signal, note, counts {total,drafted,posted,performed,flopped,buckets}, updatedAt}`:
- no outcomes -> `no_data`: "No meme outcome feedback yet; memeability score is uncalibrated...";
- drafted/posted only -> `pending`;
- performed bucket count > flopped -> `positive` (or `mixed` if any flopped);
- flopped > performed -> `negative` (or `mixed` if any performed);
- equal positive/negative -> `mixed`.

Notes use counts/buckets only, no exact vanity metrics. Queue/story consumers can show state/bucket/link and attach the note to the score explainer; future ranking calibration can consume the signal without treating it as a verdict.

## Limits / gaps

- Calibration does not automatically rewrite ranking weights yet (offline evaluation remains separate).
- Public response includes agent id (accountability) and note; no exact views/likes/shares/saves are exposed.
- No hard delete for outcomes yet; retention/DSAR sweep should include `meme_outcomes` later.
- **Tests:** `apps/api/test/meme-outcomes-headline-variants.test.ts` covers schema/bucket rules, deterministic ids/redaction, calibration signals, API auth/validation/duplicates/visibility, dossier+bundle calibration, docs/migration/changelog.
