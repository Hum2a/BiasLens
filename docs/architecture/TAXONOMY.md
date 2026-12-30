# Topic taxonomy v2 (PRJ-5686)

- **Version:** `taxonomy-v2` (`TOPIC_TAXONOMY_VERSION` in `packages/shared/src/taxonomy.ts`; classifier version `topics-v3`).
- **Scope:** two-level taxonomy covering UK and international news in English: top-level label → subtopic labels → anchor terms. Definitions/examples live in `TOPIC_DEFINITIONS`, subtopics in `TOPIC_SUBTOPICS`, the words that settle a topic in `packages/core/src/topicTerms.ts`, per-label thresholds in `TOPIC_LABEL_THRESHOLDS`.
- **Stability:** top-level labels are stable API/UI strings; additive subtopic terms do not bump the version, but adding/removing/renaming a top-level label or changing its threshold **requires a version bump** (next `taxonomy-v3`), a migration note in `docs/api/VERSIONING.md`, and a backfill plan.

## Top-level labels (definitions + examples)

| Label | Name | Definition | Example headlines | Subtopics |
| --- | --- | --- | --- | --- |
| `politics` | Politics & government | Elections, parties, parliaments/assemblies, ministers, legislation, budgets/tax policy and public administration. | "MPs debate the finance bill in the Commons"; "Council election results announced overnight"; "Minister unveils new housing policy" | `elections`, `parliament`, `local_government`, `devolved` |
| `world` | World & international | International affairs, conflicts, diplomacy, borders, migration and global institutions. | "Ceasefire talks resume at the UN"; "Leaders meet for G7 summit"; "Border crossing reopens after talks" | `europe`, `americas`, `asia_pacific`, `africa`, `middle_east` |
| `business` | Economy & business | Markets, inflation, companies, jobs, trade, personal finance and economic policy (economy is a subtopic). | "Bank of England holds interest rates"; "Retailer reports higher profits"; "Inflation falls to three-year low" | `economy`, `markets`, `jobs`, `cost_of_living`, `trade` |
| `tech` | Technology | AI, software, devices, cybersecurity, social platforms and startups. | "AI chatbot update rolls out"; "Cyber attack hits council systems"; "New smartphone launch" | `ai`, `cybersecurity`, `consumer_tech`, `platforms` |
| `science` | Science & environment | Research, space, climate, discovery and scientific studies. | "Study finds microplastics in rivers"; "Space agency launches climate satellite"; "Researchers map ancient fossil" | `climate`, `space`, `research`, `health_science` |
| `health` | Health | NHS, hospitals, public health, vaccines, medicines, mental health and patients. | "NHS waiting lists fall for second month"; "Hospital opens new cancer unit"; "Vaccine trial expands" | `nhs`, `public_health`, `research`, `mental_health` |
| `sport` | Sport | Football, cricket, rugby, tennis, motorsport, Olympics and results/transfers. | "Premier League title race tightens"; "England win Test match at Lord's"; "Olympic medal hopes rise" | `football`, `cricket`, `rugby`, `tennis`, `motorsport`, `olympics` |
| `culture` | Culture & entertainment | Film/TV, music, gaming, books, arts, celebrity and media. | "Film festival announces lineup"; "Band announces reunion tour"; "Gaming studio delays release" | `film_tv`, `music`, `gaming`, `books_arts`, `celebrity` |
| `weird` | Weird & offbeat | Quirky, unusual, animal or accidental stories. | "Village elects cat as mayor"; "Giant pumpkin wins record"; "Escaped goat joins commuters" | `animals`, `records`, `mishaps` |
| `crime` | Crime & courts | Police, arrests, charges, trials, sentences, inquests, fraud and court rulings. | "Man charged with murder after stabbing"; "Judge jails fraudster for six years" | `courts`, `police`, `fraud` |
| `emergencies` | Emergencies & weather | Fires, crashes, storms, floods, earthquakes, rescues and severe weather. | "Homes evacuated as bushfire spreads"; "Two die in motorway crash" | `weather`, `fires`, `accidents`, `natural_disasters` |
| `general` | General | Fallback when no top-level label meets its threshold (confidence 0.3). | — | `general` |

## Ids, other names and merges (`taxonomy-ids-v1`, PRJ-6061)

Every topic, subtopic, region and language has one id: `topic:sport`, `topic:sport.football`, `region:GB` (ISO 3166), `language:cy` (ISO 639). People, places and organisations use Wikidata ids instead. The list is in `packages/shared/src/taxonomyIds.ts` and is served by `GET /api/v1/taxonomy` (MCP `get_taxonomy`), with names in English, Welsh, French and Spanish for topics.

- **Filters use ids.** `topic=` accepts an id, a short key, a name in any of those languages or another name, and compares ids. So `football`, `soccer` and `topic:sport.football` are one filter. A word that is no term matches nothing, as before.
- **Merging.** To fold one term into another, add a line to `TAXONOMY_MERGES` (old id → new id). The old id keeps working, and stories filed under either are found by both. Stored stories are not touched, so nothing is lost and undoing it is removing the line. Never delete a term or reuse its id.
- **Why it is code and not database tables.** The list is small, changes only with a release, and must be the same in the site, the API and the classifier. A table would add a read to every filter and could drift from the classifier. Git keeps its history. What does belong in the database, each story's topics with confidence and method, is already there (`topic_labels_json`, `geo_json`, `language`).
- **How many stories have no topic** is in the same answer under `coverage`, overall and by outlet.

## Classification behaviour (multi-label, PRJ-5687)

- Each topic has words that settle it nearly every time ("murder", "Premier League") and loose words that need company ("match", "party"). Score = 2 × settling words + loose words + 0.25 × subtopics. A topic resting on loose words alone is dropped when another topic scores at least twice as high.
- Confidence = `min(0.95, 0.30 + 0.12 × score)`, 0.30 for `general`.
- Up to 3 labels per story (`topics` keeps the top 2 for backwards compatibility; `topicLabels` carries the full scored labels + matched terms + subtopics). Clusters aggregate member labels into `topics` (union) and `topicCounts [{ topic, count }]` (distinct members per label, sorted by count then label).
- Provenance: `topicLabels.version = "topics-v3"`, `taxonomyVersion = "taxonomy-v2"`. Deterministic and idempotent — safe to re-run/backfill offline (`classifyTopicsDetailed`).
- **The outlet's own section** leads when the link names one (`packages/core/src/outletSections.ts`, `outlet-sections-v1`; the Guardian's list is in `guardianSections.ts`). Sections that say where ("World", "US news") add `world` but do not outrank a clear headline. UK news, society, education and opinion name no topic, so the headline and tags decide. An unknown section decides nothing; add it to the list.
- Adverts the Guardian adds to summaries ("Get our free app") are ignored.
- On failure/unknown text the classifier falls back to `general` (score 0, confidence 0.3) rather than blocking ingestion or ranking.
- Accuracy gate: `fixtures/evals/topic-eval.json` labelled multi-label fixture; per-label F1 floor ≥ 0.75 enforced in tests. `fixtures/evals/topic-headlines.json` checks the main topic (at least 9 in 10 right).

## Versioning and migration / backfill rules

**`taxonomy-v1` → `taxonomy-v2`:** `crime` and `emergencies` are new. No label was removed or renamed, so every old filter still works. Some stories that were `politics`, `world` or `general` are now one of the new two. Stored stories keep their old labels until the outlet edits them or an admin replays the archive.

1. **Additive changes** (new subtopic, new anchor term, threshold tweak): allowed within the current version; update `docs/legal/CALIBRATION_DATASET_CARD.md` thresholds if the labelled gate moves; re-run tests.
2. **Breaking changes** (add/remove/rename top-level label, change meaning, threshold bump affecting labels): bump `TOPIC_TAXONOMY_VERSION` and `TOPIC_CLASSIFIER_VERSION`, keep a mapping table old→new in this doc, add a migration note in `docs/api/VERSIONING.md`, and announce in `CHANGELOG.md`.
3. **Backfill plan:** classification is deterministic over stored headline+excerpt metadata, so a backfill job can recompute `topics` / `topicLabels` for all `articles` rows without refetching feeds; write new `topic_labels_json` (`migration 0012`), bump cluster `topicCounts` in the same pass (or via next ingestion cycle), and keep old labels until the backfill completes. Rollback = rerun previous classifier version (labels are derived data, never destructive).
4. **Exposure:** story dossier (`?mode=full` for full labels), feed items (`topicLabels`, `topicCounts`), MemeBrief (`topicLabels`, `topicCounts`, compact mode trims to top 2 labels), and cluster dossier full mode.
