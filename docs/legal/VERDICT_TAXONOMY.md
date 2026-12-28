# Verdict taxonomy v1 (PRJ-5667)

- **Version:** `verdict-taxonomy-v1` (`VERDICT_TAXONOMY` / `taxonomyCategoryForStatus` / `verdictTaxonomyAnnotation` in `packages/shared/src/verdictTaxonomy.ts`).
- **Principle:** every claim maps to **exactly one** verdict category with required evidence and re-review rules. `missing_context` and `unverified` are first-class verdicts, not failures. Scores/labels are estimates, not verdicts.
- **Display wording:** evidence packs expose `verdict.taxonomy { category, label, displayWording, criteria, requiredEvidence[], reReviewAfterDays, reviewDueAt, firstClass }`.

| Category | Display wording | Entry criteria | Required evidence | Re-review |
| --- | --- | --- | --- | --- |
| `supported` | Supported by independent corroboration | ≥2 independent origins (different syndication group and ownership group), no uncertainty flags or corrections | independent origins list (≥2 credits), primary evidence links, risk notes free of uncertainty flags | 30 days |
| `disputed` | Disputed / uncertain — verify before sharing | Uncertainty risk flag fired (defamation/legal, election integrity, health misinformation, prompt injection) or credible outlets conflict | fired risk flag terms, primary evidence, stance split/conflict note | 7 days |
| `false` | Labelled false by editorial/fact-check review | Editorial/fact-check review records claim as false with reason; never auto-assigned from cues | override/fact-check record with author + reason, link to correction/fact-check | 90 days |
| `unverified` | Unverified — not enough independent corroboration yet | Only one independent origin (single source or one syndication/ownership/copy group); not a failure | origin list showing one credit, primary evidence link | 3 days |
| `missing_context` | Missing context — headline omits key facts or caveats | Editorial review or metadata shows essential context absent (no excerpt/context, incomplete figures, missing time period); first-class verdict | note describing missing context, primary evidence/headline link | 14 days |
| `corrected` | Corrected — publisher issued a correction or update | Correction record exists for source/cluster | correction record link, corrected/current headline | 7 days |
| `retracted` | Retracted — publisher withdrew the headline | Retraction record exists for source/cluster | retraction record link, publisher notice URL | none (terminal) |
| `satire` | Satire / parody — not a factual claim | Satire source registry or article classifier flagged story; excluded from factual corroboration | satire classifier evidence, primary evidence link | 180 days |

## Mapping from evidence-pack statuses

`corroborated`/`supported` → `supported`; `disputed` → `disputed`; `false` → `false`; `unverified`/`single_source` → `unverified`; `missing_context` → `missing_context`; `corrected` → `corrected`; `retracted` → `retracted`; `satire` → `satire`. Unknown statuses fall back to `unverified` (never silently supported).

## Editorial overrides & evidence links

Verdict overrides (`POST /api/v1/admin/overrides` targetType `verdict`, values include `supported`, `disputed`, `false`, `unverified`, `missing_context`) are audited and re-annotated with the taxonomy + `reviewDueAt`. Every evidence pack includes `primaryEvidence`, `factCheckLinks`, `corroboration`, `riskNotes` and `verdict.provenance` so each labelled claim maps to exactly one category with evidence links. Labelled fixture: `fixtures/evals/verdict-taxonomy-eval.json` (all 10 mappings tested, including first-class `missing_context` and `unverified`).
