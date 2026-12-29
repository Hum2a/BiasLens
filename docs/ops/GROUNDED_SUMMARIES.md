# Grounded summaries (`grounded-summary-v1`)

- **Ticket:** PRJ-5646
- **Code:** `packages/core/src/groundedSummary.ts`

Before a summary is shown, each sentence is checked against the headlines and excerpts of the stories it covers. The check runs when a story is read, takes well under a millisecond, and stores nothing.

A sentence is kept if it matches a source sentence word for word, or only leaves words out. It is withheld if it:

- adds a number, a name or any other content word
- adds or removes a negation
- changes the order of the words, such as who beat whom
- drops that something was claimed, quoted, alleged or uncertain
- combines two source sentences

An outlet credit ("BBC News and Sky News report:") is dropped if any outlet named has no story in the cluster.

If nothing is left, the current headline of the lead story is used. The full story view returns `groundedSummary`, with the exact source text for each sentence and the reasons for anything withheld.

## Measured on live summaries, 2026-12-29

Of 1,974 live summaries, 28 (1.4%) did not match the lead story's current headline. Most of those checked quoted a headline the publisher had since rewritten. These are now replaced or checked against the current text. After replacement, every published sentence has a source span, because it is copied from one.

## Known limits

- Today's summaries are a fixed template around a headline, so this mostly catches outdated ones. It is there for when summaries are written by a model.
- It is strict: accurate rewording that uses new words is withheld.
- It checks that a source said something, not that it is true.
- English word lists. In other languages the number, name and new-word checks still apply, but the negation and claim checks do not.
- The three cluster bullets are built from verbatim quotes and are not covered by this check.
