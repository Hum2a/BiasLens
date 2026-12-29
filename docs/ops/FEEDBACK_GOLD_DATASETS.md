# Correction feedback loop and golden labelled dataset programme (PRJ-5723, PRJ-5713)

- **Versions:** `feedback-dataset-v1`, `gold-dataset-v1` (`packages/shared/src/feedbackDataset.ts`).
- **Fixtures:** `fixtures/evals/gold-dataset.json` (10 stratified items across clustering, claims, sentiment, topics, verdicts with double ratings).
- **Cost/privacy:** deterministic/offline, $0; editorial public metadata only, adjudications require explicit consent, no personal names intentionally added.

## Correction feedback loop (`buildFeedbackDataset`, `evaluateCorrectionImprovement`)

`buildFeedbackDataset({datasetVersion, corrections, overrides, adjudications, now})` exports:
- publisher `CorrectionRecord`s -> task `correction_<type>` gold labels with corrected headline/type/severity/note, provenance (createdBy/publishedAt), confidence by severity;
- `LabelOverrideRecord`s (non-revoked) -> task `targetType` (`verdict`/`cluster`/`topics`/`biasLabel`) label/author/createdAt; revoked overrides are rejected;
- adjudications (`FeedbackAdjudicationInput`) -> explicit `consent:true` required; missing consent rejected with reason `missing_consent`; incomplete rejected; provenance includes reviewer/adjudicatedAt.

Every example has deterministic `exampleId` (`ex_<hash>`), `dedupeKey` (task+story/cluster+label hash), consent basis, provenance `{version, rule, createdAt, author, reviewer}`, confidence and status. Duplicates are omitted and listed in `stats.duplicateExamples`; rejections are listed with reasons; manifest carries checksum + `evalHarnessCitation: datasetVersion=<version>` so correction exports appear in the next dataset version with provenance. Re-runs are idempotent.

`evaluateCorrectionImprovement({baselineLabels, correctedLabels, predictedLabels})` reports before/after accuracy and per-category deltas so the eval harness can measure improvement on corrected categories (`improved:true` when corrected accuracy rises).

## Golden dataset programme (`buildGoldenDatasetRelease`)

Release schema covers `clustering`, `claims`, `sentiment`, `topics`, `verdicts` with items stratified by topic, source, language and difficulty. `buildGoldenDatasetRelease` produces sorted items/ratings, `byTask`, strata lists, `gaps` (`taskMissing`, `singleRatedItems`, `topicCoverage`), deterministic checksum, `labellingGuidelinesVersion` (`labelling-guidelines-v1`), `doubleLabelTasks` (`sentiment`, `topics`, `verdicts`) and `evalHarnessCitation` (`datasetVersion=gold-dataset-v1`). Eval harness reports cite this dataset version.

Inter-rater stats: `computeInterRaterStats` gives rated/double-rated/single-rated counts, percent agreement and Cohen's kappa overall and per task (duplicate rater/item ratings and unknown items ignored); `computeCohenKappa` handles two-rater agreement with degenerate-perfect guard. Fixture stats: 10 double-rated items, 0.9 percent agreement, per-task stats including a seeded sentiment disagreement.

## Limitations

- Labelled sets are small synthetic fixtures; real double-labelling programme with named human raters/consent records remains external work.
- Feedback export produces datasets/manifests and candidate examples; actual fine-tuning/paid model training is out of scope under the $0 policy.
- Adjudication intake UI/API remains follow-up; module accepts adjudication records from review workflows.

## Verification

`apps/api/test/ai-cost-feedback-datasets.test.ts` covers export from corrections/overrides/consented adjudications, consent rejection, revocation rejection, dedupe, provenance/manifest/checksum, before/after category improvement, golden release coverage/inter-rater stats/gaps/citation, and docs/changelog contracts.
