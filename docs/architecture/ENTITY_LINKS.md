# Linking names to records

- **Ticket:** PRJ-5689
- **Rules:** `entity-links-v1` in `packages/shared/src/entityLinks.ts`
- **Cost:** $0. No AI, and no outside call while the site runs.

## How a name is linked

1. **Full name or a clear alias.** "Andy Burnham", "UK", "BJP".
2. **A shared name.** Georgia, Spurs and AP each mean several things. The name is linked only when other words in the headline and summary fit one meaning better than the rest. A longer name in the same story also settles it: "Harry" beside "Harry Kane" is not the prince.
3. **A surname** used beside one full name across recent reports.
4. **A job title** with no name, such as "PM". It means whoever at least two recent reports give that title to, in the country the story names or else the outlet's own country.
5. **Anything else** gets an ID of ours, such as `bl:ruth-jones`, with status `provisional` and confidence 0.

Each link gives `id`, `status`, `confidence` and `rule`. The confidence is set by the rule, not measured. On a name page it is the lowest among that name's reports.

## Adding a name

Add a line to `data/entities.seed.txt` and run `npm run entities:build`. The script asks Wikidata for the ID and stops if no description fits. Read the ID and description it prints before you commit. For a shared name, list the words that tell its meanings apart.

## Checks

`fixtures/evals/entity-links.json` holds labelled headlines with same-name traps. The tests fail when fewer than 95% of links are right or fewer than 90% of known names are found. Results are in `docs/legal/RANKING_CHANGELOG.md`.
