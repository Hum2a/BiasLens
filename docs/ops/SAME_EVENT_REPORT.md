# Same-event grouping report

Made by `npm run eval:same-event`. Rules: `same-event-v4`. Labels: `same-event-gold-v1`, real headlines from 28 to 30 December 2026.

| Set | Stories | Same-event pairs | Precision | Recall | Wrong pairs | Of those, unrelated | Largest group |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Tuning | 167 | 95 | 1 | 0.632 | 0 | 0 | 11 |
| Check | 207 | 54 | 0.976 | 0.759 | 1 | 1 | 8 |
| Unseen | 298 | 55 | 0.818 | 0.818 | 10 | 0 | 8 |

Floors, enforced by `same-event.test.ts`: precision 0.95 and recall 0.55 on the check set, precision 0.95 and recall 0.55 on the tuning set, precision 0.75 and recall 0.75 on the unseen set.

The unseen set is every English story from the night of 29 to 30 December, labelled before `same-event-v4` was written. Its scores did not change with that version.

Precision is the share of grouped pairs that are the same event. Recall is the share of same-event pairs that were grouped. A wrong merge does more harm than a missed one, so the rules favour precision. Wrong pairs that are not unrelated join two events in one wider story, such as the US strikes on Cuba and the UK's response.

## Suggested merges

Groups that may still be one event are offered to reviewers in the review inbox (`group-repair-v2`). They are never joined automatically. If a reviewer accepted every one:

| Set | Merges | F1 before | F1 after | Precision after | Recall after | Wrong pairs | Of those, unrelated |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Tuning | 1 | 0.775 | 0.849 | 1 | 0.737 | 0 | 0 |
| Check | 1 | 0.854 | 0.854 | 0.976 | 0.759 | 1 | 1 |
| Unseen | 1 | 0.818 | 0.811 | 0.804 | 0.818 | 11 | 1 |

The limits were chosen on the tuning set. The gain there comes from the strikes on Cuba, so it is not confirmed on headlines the rule has not seen. The one suggestion on the unseen set is wrong: two photo round-ups from the same agency. With an earlier version, on 1,837 real stories grouped from scratch there were 10 suggestions, about 7 of them right, which is why a person decides.

## Limits

- One labeller (Claude) labelled all three sets, and saw results on the check set while comparing approaches. Treat its score as optimistic.
- Pairs in one wider story with no single event, such as two opinion pieces on the same war, are not scored.
- Almost all labels are in English and cover three days. One story, the US strikes on Cuba, makes up most of the tuning pairs.
- `minBestRare` was lowered from 0.20 to 0.18 to keep a pair labelled in the older `golden-clusters.json`. On the full three-day pool that added one wrong pair.
- Different wording for one event is often missed, so recall is low on big stories.

## Wrong pairs, tuning set

None.

## Wrong pairs, check set

| Story | Grouped with |
| --- | --- |
| Tamil Nadu CM Vijay inaugurates projects worth ₹418.64 crore in Tirunelveli district | ‘Is fest necessary amid drought?’: Udhayanidhi questions Vijay’s Tamil Nadu Pongal heritage festival plan |

## Wrong pairs, unseen set

| Story | Grouped with |
| --- | --- |
| Man City drop Gianluigi Donnarumma for Everton clash | Rulli justifies Donnarumma call but Man City fail to put pressure on Arsenal |
| Man City drop Gianluigi Donnarumma for Everton clash | Manchester City drop Donnarumma then two points at improved Everton |
| Man City drop Gianluigi Donnarumma for Everton clash | Manchester City miss opportunity to close gap on Arsenal after Everton stalemate |
| Man City drop Gianluigi Donnarumma for Everton clash | Everton left to rue missed chances in goalless draw against Man City |
| Man City drop Gianluigi Donnarumma for Everton clash | Manchester City draw at Everton to stumble in Premier League title race |
| Gianluigi Donnarumma ‘in talks over Man City exit’ as Enzo Maresca brutally drops struggling keeper | Rulli justifies Donnarumma call but Man City fail to put pressure on Arsenal |
| Gianluigi Donnarumma ‘in talks over Man City exit’ as Enzo Maresca brutally drops struggling keeper | Manchester City drop Donnarumma then two points at improved Everton |
| Gianluigi Donnarumma ‘in talks over Man City exit’ as Enzo Maresca brutally drops struggling keeper | Manchester City miss opportunity to close gap on Arsenal after Everton stalemate |
| Gianluigi Donnarumma ‘in talks over Man City exit’ as Enzo Maresca brutally drops struggling keeper | Everton left to rue missed chances in goalless draw against Man City |
| Gianluigi Donnarumma ‘in talks over Man City exit’ as Enzo Maresca brutally drops struggling keeper | Manchester City draw at Everton to stumble in Premier League title race |

## Missed pairs, check set (first 15)

| Story | Should be with |
| --- | --- |
| Warnings millions of UK TVs could stop working in 2038 | Millions of televisions could be broken by Y2K-style bug within years |
| England heading for heavy defeat after Kagiso Rabada rips through top order | South Africa beat England by 191 runs in second men’s cricket Test, day four – live reaction |
| All you need to know about the new smoking law coming in to play on Friday | UK’s new smoking ban explained - including whether vapes are exempt |
| Man arrested after woman found dead in Dulwich | ‘Lovely’ tennis club chairwoman found ‘murdered’ in affluent London neighbourhood |
| Man arrested after woman found dead in Dulwich | Woman found dead after suspected murder in London was ‘a lovely lady’ |
| Poundstretcher puts administrators on notice, with 3,000 jobs at risk | Discount retailer Poundstretcher on brink of administration |
| Poundstretcher puts administrators on notice, with 3,000 jobs at risk | Poundstretcher stores to remain open as chain confirms administration |
| Patsy Kensit says she ‘feels terrible’ for Emmerdale co-star | Emmerdale star feels ‘terrible’ about romantic storyline |
| Thousands of jobs at risk as Poundstretcher to appoint administrators | Discount retailer Poundstretcher on brink of administration |
| Thousands of jobs at risk as Poundstretcher to appoint administrators | Poundstretcher stores to remain open as chain confirms administration |
| Discount retailer Poundstretcher on brink of administration | Poundstretcher to appoint administrators with thousands of jobs at risk |
| Poundstretcher stores to remain open as chain confirms administration | Poundstretcher to appoint administrators with thousands of jobs at risk |
| ‘Lovely’ tennis club chairwoman found ‘murdered’ in affluent London neighbourhood | Woman found dead after suspected murder in London was ‘a lovely lady’ |
