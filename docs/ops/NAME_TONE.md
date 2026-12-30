# The light a headline puts a name in

PRJ-5682. Code: `packages/core/src/nameTone.ts` (`name-tone-v1`). Test set: `fixtures/evals/name-tone.json`.

For each name on a name page, we read the stored headlines and say whether each puts the name in a good light, a bad light or neither. The words that decided it are always given.

- **Bad:** doing harm, being blamed or criticised, failing, losing.
- **Good:** winning, helping, being praised.
- **Neither:** speaking, being a victim, being unlucky, and anything the rules do not cover.

## Results

| Set | Names | Right | Called good or bad, and right | Good or bad ones found |
|---|---|---|---|---|
| Tuning | 50 | 92% | 100% | 80% |
| Second set | 49 | 90% | 100% | 76% |
| Second set, using the whole headline's tone | 49 | 51% | 41% | 57% |

Both sets were labelled before any rule was written. The rules were first scored on the second set at 92% right. They were then changed after a run over all stored headlines, which includes that set, so it is no longer fully unseen. The change lowered its score.

**On about 2,400 stored stories:** 2,494 uses of names on 30 December, 74 called good or bad. Read by hand, about 70 were right. Mistakes include a place in the path of a storm read as criticised.

**The bar in CI:** at least 90% of names called good or bad must be right, and at least 70% of those in a good or bad light found.

## Limits

- Headlines only, English only. One person (Claude) labelled both sets.
- It misses about one in four. "Neither" can mean that no rule matched.
- Nothing extra is stored. The counts are read from stored headlines when the page is asked for, at about 0.02 ms a headline.
- Ranking and lean do not use it. The older whole-headline sentiment stays as it was.
