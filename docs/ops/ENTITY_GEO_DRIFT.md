# Entity salience, geographic scope and drift discovery (PRJ-5690, PRJ-5692, PRJ-5693)

- **Versions:** `entity-salience-v1`, `geo-scope-v1`, `entity-topic-drift-v1` (`packages/core/src/entityGeo.ts`).
- **Exposure:** `GET /api/v1/stories/:id/intelligence-features` + story bundle fields `entitySalience` and `geoScope`; admin `GET /api/v1/admin/drift` for drift proposals. Deterministic, metadata-only, $0.
- **Fixtures:** `fixtures/evals/entity-salience-eval.json`, `fixtures/evals/geo-scope-eval.json`, `fixtures/evals/drift-discovery.json`.

## Entity salience (`computeEntitySalience`, PRJ-5690)

Uses `extractNamedEntities` (NER v1) then scores each entity 0..1 from headline presence (0.4), headline position (0.25, earlier = higher), frequency (0.2 normalized by max mentions) and claim participation (0.15 fraction of supplied claims mentioning entity). Returns per-entity components/evidence/confidence, sorted `entities`, `topEntity`/`topEntities`, and provenance (`ruleVersion`, input hash, model version). Labels expected top-1 entities in fixture (Keir Starmer, Leeds City Council, SNP).

## Geographic extraction & story scope (`extractStoryGeoScope`, PRJ-5692)

Matches title/excerpt against `DEFAULT_GAZETTEER` (UK cities/nations, US/FR/DE, EU/UN global entries) with word-boundary matching and headline/excerpt evidence. Duplicate place names (Springfield Illinois vs Massachusetts, Paris France vs Texas) are disambiguated via `contextTerms` + region/country mentions; unresolved ties stay marked `ambiguous` with lower confidence, resolved ones recorded in `ambiguityResolved`. Classifies `storyScope` with precedence global (global entry or multiple countries) > national > regional > local, otherwise `unknown`; picks highest-confidence `primaryLocation`; also includes existing `geoTagFor` publisher/story geo evidence and publisher country. Ambiguity fixtures resolve Springfield via Illinois/Massachusetts context.

## Entity/topic drift discovery (`mineDriftDiscovery`, `reviewDriftProposal`, `promoteApprovedProposals`, PRJ-5693)

Scans clusters for unlinked names from NER/explicit entities appearing ≥ `minFrequency` (default 2) and topics below `minTopicConfidence` (default 0.6) not in taxonomy. Emits `emergingEntities`, `lowConfidenceTopics` and typed `proposals` (`proposalId`, `kind`, `term`, `frequency`, `sampleClusterIds`, `proposedType`, `reason`, `status:"pending_human_approval"`, `requiresHumanApproval:true`). `taxonomyUnchanged:true` always. `reviewDriftProposal` records approve/reject with reviewer/time (rejects double review/empty reviewer); `promoteApprovedProposals` only adds approved entities/topics to taxonomy, leaving pending/rejected out — seeded emerging entity surfaces in report but never enters taxonomy without approval.

## Limitations

- Gazetteer covers a seed set of places; broader worldwide coverage/geocoding remains follow-up (no external geocoding API under $0 policy).
- Scope accuracy is verified on synthetic fixtures; real labelled evaluation/live shadow sample remains external.
- Drift mining reads cluster titles/excerpts and topic confidences; weekly scheduling/dashboard is operator-driven via admin endpoint, no automatic taxonomy mutation.
