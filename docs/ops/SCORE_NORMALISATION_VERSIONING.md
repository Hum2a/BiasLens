# Score normalisation contract and versioning/backfill policy (PRJ-5730, PRJ-5732)

- **Versions:** `score-normalisation-v1`, `score-versioning-v1` (`packages/shared/src/rankingScales.ts`).
- **API:** `GET /api/v1/scores/contract` (contract + versioning policy + lean governance metadata), `POST /api/v1/scores/normalise` (`{observations:[...], referenceLength?}`).

## Normalisation contract (PRJ-5730)

Canonical scale: 0..100 per dimension (`bias`, `virality`, `memeability`, `freshness`, `risk`, `diversity`, `authority`, `emotion`, `valence`, `arousal`), rounded to 2 decimals, with deterministic tie-break `id asc`; **no blended score**.

`ScoreObservationSchema` requires `id` (1..120), known `dimension`, `raw` finite 0..100, `headlineLength` int 1..500, optional `sourceId`/`topic`. `validateScoreObservation` rejects malformed scores (out-of-range/non-finite/missing fields/unknown dimension) with field errors; API returns 400. `normaliseScores` applies the deterministic adjustments below and ranks per dimension.

Adjustments applied per observation within each dimension:
1. **Source centering:** source adjustment = `clamp(globalMean - sourceMean, -10, +10)`.
2. **Topic centering:** topic adjustment = `clamp(globalMean - topicMean, -10, +10)`.
3. **Headline length:** `-lengthSensitivity[dimension] × (headlineLength - referenceLength)`; reference length default 30; sensitivity table: virality .15, memeability .20, freshness .05, emotion .10, arousal .05, others 0.
4. `normalised = clamp(raw + sourceAdj + topicAdj + lengthAdj, 0, 100)`, rounded to 2. Ranks computed per dimension descending with `id` tie-break; raw retained with adjustment components and provenance.

**Worked example:** memeability raw 70 at 60 characters with only length adjustment: `70 - 0.20 × (60 - 30) = 64`; same raw at 30 characters stays `70` (ranks first). Source/topic example: a source whose mean raw is 85 vs global mean 76.67 gets source adjustment `-8.33`; a low-scoring source at 60 gets `+10` (clamped).

## Versioning and backfill (`buildScoreVersionManifest`, `planScoreBackfill`, PRJ-5732)

Manifest fields: `version` (`score-ver-<hash8>`), `rubricVersion`, `modelVersion`, `presetVersion`, `schemaVersion`, `createdAt`, `effectiveFrom?`, `checksum` (`16` hex); `validateScoreVersionManifest` rejects malformed manifests.

`planScoreBackfill({stored, from, to, batchSize?})` detects changed components (`rubricVersion`/`modelVersion`/`presetVersion`) -> `changeType` `none|rubric|model|preset|mixed`. Only stored scores whose component differs from `to` are affected (`affected[]` with outdated components); deterministic chunked `batches` (default 50); `needsBackfill=false` for timestamp-only/no component change. Policy is **versioned-append**: `keepPrevious:true`, `rollbackVersion:from.version`, `paidCostUsd:0`, `failureFallback:"previous headline-only ranking"`; plan includes deterministic `idempotencyKey` and `$0` estimate. Worked tests verify rubric change only touches old-rubric rows, model change touches mismatched model rows, mixed change lists both, batches split deterministically and re-planning is identical.

## Limitations

- Normalisation uses simple group-mean centering + linear length adjustment; non-linear calibration curves/quantile normalisation could be layered later without changing the contract version.
- In-memory/synthetic worked examples; live re-scoring of all historical D1 scores is a follow-up worker invocation using the emitted plan.
