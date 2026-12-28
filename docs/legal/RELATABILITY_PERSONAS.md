# Relatability personas & absurdity rubric (PRJ-5758)

- **Version:** `personas-v1` (shared personas in `packages/shared/src/personas.ts`; core scoring in `packages/core/src/personas.ts`).
- **Scale:** each persona and the absurdity subscale scores `0..100` with explicit evidence spans (`{ term, field: headline|excerpt, start, end, text, weight }`) whose `text` always equals the source substring. Bands: personas `high >= 35`, `medium >= 15`, `low > 0`, else `none`; absurdity `high >= 40`, `medium >= 15`.

## Persona definitions & anchors

| Persona | Description | Example anchors (weight) |
| --- | --- | --- |
| `commuter` | Travel delays, public transport, roads and rush hour. | commute (12), rail strike (14), traffic (10), roadworks (10), train/tube (8), airport (5) |
| `renter` | Rent, landlords, deposits and housing costs. | rent/renters (12), landlord(s) (12), tenant(s) (12), eviction (12), deposit (8), mortgage (6) |
| `worker` | Jobs, pay, bosses, shifts and workplace life. | worker(s) (10), boss (10), wages (10), pay rise (10), redundancy (10), minimum wage (10), strike (8) |
| `fan` | Sport, music, film, TV, gaming and fandoms. | fandom (12), anime (10), fan(s) (8), football (8), album (8), concert (8), premier league (8) |
| `parent` | Children, schools, family life and childcare. | parent(s) (12), kids (10), nursery (10), pram (10), nappy (10), homework (10), half term (10) |
| `student` | University, exams, tuition and student life. | student(s) (12), a-levels (12), student loan (12), university (10), uni (10), gcses (10), dissertation (10) |

## Absurdity anchors (separate from relatability)

Absurdity is scored independently from the personas: `bizarre` (10), `weird` (10), `absurd` (12), `accidentally`/`mistakenly` (10), `escaped` (10), `goat`/`penguin`/`llama`/`raccoon`/`potato`/`vending machine` (10), `giant` (8), `cat` (8), `cheese` (8), `mayor` (6), `record` (5), `hilarious` (8), `ridiculous` (10).

## Persona tags & combination rule (inside memeability)

- **Tags:** personas with score `>= 15` (`PERSONA_TAG_THRESHOLD`), sorted by score desc then persona order, top 3; `topPersona` is the first tag (or `null`). `personas[]` keeps all six sorted scores with bands and evidence spans.
- **Relatability score:** `relatability = clamp(round(0.7 * topPersonaScore + 0.15 * sum(otherPersonaScores)), 0, 100)`.
- **Memeability combination (`persona-combination-v1`):**
  `memeabilityContribution = clamp(round(0.6 * relatability + 0.4 * absurdity), 0, 100)`
  (60% relatable-persona strength, 40% absurdity). The existing `scores.memeability` point score is preserved for snapshot stability; `story.personas.combination` publishes this contribution, weights (`absurdityWeight: 0.4`, `relatabilityWeight: 0.6`) and rule text for explanations and agent bundles.
- **Calibration / tests:** `fixtures/evals/personas-eval.json` labels each case's expected top persona (or none) and whether absurdity is high. Tests verify top-persona accuracy, evidence spans against source text, persona tags, formula reproduction and docs presence.

## Exposure

- Story payloads (`story.personas`) in full dossier, feed items (`personas`) and full MemeBrief (`personas`; compact pick bundles omit personas to preserve the 2.2k token budget).
- Provenance: `personas.version = "personas-v1"`, `combination.version = "persona-combination-v1"`, `combination.rule` text.
