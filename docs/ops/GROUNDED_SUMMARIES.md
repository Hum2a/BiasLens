# Grounded summaries (`grounded-summary-v2`)

- **Tickets:** PRJ-5646, PRJ-5648
- **Code:** `packages/core/src/groundedSummary.ts`

Before a summary is shown, each sentence is checked against the headlines and excerpts of the stories it covers. The check runs when a story is read, takes well under a millisecond, and stores nothing.

A sentence is kept if it matches a source sentence word for word, or only leaves out whole clauses and small words like "the". It is withheld if it:

- adds a number, a name or any other content word
- adds or removes a negation
- changes the order of the words, such as who beat whom
- drops that something was claimed, quoted, alleged or uncertain
- leaves out part of a clause ("Minister resigns as aide arrested" is not "Minister arrested")
- drops a word that changes the meaning, such as "fears", "cleared", "hoax" or "nearly"
- combines two source sentences

An outlet credit ("BBC News and Sky News report:") is dropped if any outlet named has no story in the cluster.

If nothing is left, the current headline of the lead story is used. The full story view returns `groundedSummary`, with the exact source text for each sentence and the reasons for anything withheld.

## Measured on live summaries, 2026-12-29

Of 1,974 live summaries, 28 (1.4%) did not match the lead story's current headline. Most of those checked quoted a headline the publisher had since rewritten. These are now replaced or checked against the current text. After replacement, every published sentence has a source span, because it is copied from one.

## Does it stop bad summaries?

88 labelled pairs in `fixtures/evals/summary-faithfulness.json`, most built on real headlines. The first set was seen while `v2` was written. The second was written afterwards and scored once.

| | First set | Second set |
| --- | ---: | ---: |
| Bad summaries stopped | 38 of 38 | 20 of 20 |
| Good summaries stopped by mistake | 2 of 15 | 0 of 10 |

`v1` stopped only 24 of the 38: it let through 14 cuts that changed the meaning. The agreed limits, enforced by `summary-faithfulness.test.ts`, are at least 95% of bad ones stopped and at most 10% of good ones.

A further 5 accurate summaries in entirely new wording were all withheld, on purpose. When a summary is withheld the lead headline is shown, so a mistake here costs nothing but variety. If a model writes summaries later, it can be asked once more before that fallback.

One person (Claude) wrote and labelled all of them.

## Known limits

- Today's summaries are a fixed template around a headline, so this mostly catches outdated ones. It is there for when summaries are written by a model.
- It is strict: accurate rewording that uses new words is withheld.
- It checks that a source said something, not that it is true.
- English word lists. In other languages the number, name and new-word checks still apply, but the negation and claim checks do not.
- The three cluster bullets are built from verbatim quotes and are not covered by this check.
