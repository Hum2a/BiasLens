# Feed category/tag mapping to BiasLens verticals (PRJ-5595)

- **Code:** `packages/core/src/topics.ts` (`CATEGORY_TOPIC_ALIASES`, `mapCategoriesToTopics`, `classifyTopicsDetailed({ categories })`), wired in `packages/core/src/pipeline.ts` (`normalizeArticle` passes `item.categories`).
- **Purpose:** feed-provided categories/tags (RSS `<category>`/`dc:subject`, Atom categories, JSON Feed tags, Guardian section/pillar/tags, GDELT themes) are mapped to the canonical BiasLens top-level verticals even when the headline/excerpt copy contains no taxonomy cues.

## Alias table (`CATEGORY_TOPIC_ALIASES`)

| Topic | Example aliases (normalised substring/equality match) |
| --- | --- |
| `politics` | politics, uk politics, westminster, government, parliament, election(s), policy, campaign |
| `world` | world, international, foreign, global, europe, asia, africa, americas, middle east, uk news |
| `business` | business, economy, economics, markets, finance, money, companies/company, city, personal finance |
| `tech` | tech, technology, software, gadgets, computing, ai, artificial intelligence, startups |
| `science` | science, research, space, environment, climate, nature, discovery |
| `health` | health, wellbeing, medicine, medical, nhs, vaccines, mental health |
| `sport` | sport(s), football, cricket, rugby, tennis, olympics, formula 1/f1, athletics, golf |
| `culture` | culture, arts, entertainment, music, film/movies, tv/television, books, celebrity, media, lifestyle |
| `weird` | weird, offbeat, odd, quirky, viral, fun/funny, pets, animals |
| `crime` | crime, courts, crime and justice, police |
| `emergencies` | weather, disasters, natural disasters, emergencies, accidents |
| `general` | general, news, local, world news, top stories |

## Behaviour

- `mapCategoriesToTopics(categories)` returns `{ raw, topic, matchedAlias, method: "alias" | "taxonomy" }` with normalisation (trim/lowercase, `_`/`/` to spaces); duplicate raw tags dedupe. Unknown tags return no mapping.
- `classifyTopicsDetailed(text, { categories })`: text cue labels are computed first; each mapped category adds its canonical topic (new label with `score 1.5`, `confidence 0.6`, `matchedTerms: [rawTag]`, or boosts an existing label +0.5 score/+0.05 confidence and appends the raw tag). Results are sorted and capped by `max` (3), so category-only items still get the right vertical and `topicLabels` exposes the source tag as evidence.
- Pipeline cross-feed category mapping: `normalizeArticle` passes `item.categories ?? []` so RSS/Atom/JSON Feed/Guardian/GDELT tags flow into `story.topicLabels` and `story.topics` (legacy top-2 topics).

**Tests:** `apps/api/test/category-mapping-image-rights.test.ts` checks alias mapping across verticals, category-only classification, evidence tags, pipeline `story.topics`/`topicLabels` from a category-only item and docs.
