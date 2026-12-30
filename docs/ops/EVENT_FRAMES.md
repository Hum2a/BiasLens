# Event frames

Made by `npm run eval:event-frames`. Rules: `event-frame-v1`. Labels: `event-frames-gold-v1`.

A frame says what happened, who was involved, where and when, read from the headline by rules. No AI model is used. Each field has its own confidence. It is worked out when asked for, so nothing is stored and a new version applies to every story at once.

Types: attack, protest, death, accident, court, crime, weather, health, science, business, politics, sport, culture, travel, or none.

## Accuracy

Type is right for 52 of 60 headlines (0.87).

| Field | Precision | Recall | F1 |
| --- | ---: | ---: | ---: |
| Who | 0.66 | 0.79 | 0.72 |
| Where | 0.98 | 0.85 | 0.91 |

On the first run, before any of these headlines had been looked at against the rules, type was 0.87, who had F1 0.70 and where had F1 0.91. Three faults in reading names were then fixed after seeing the misses, so the who score above is slightly flattering.

Floors, enforced by `event-frame.test.ts`: type 0.8, who 0.65, where 0.85.

## Use in grouping

Only strikes use the frame for grouping. Headlines that report a strike and nothing else join each other within 12 hours. A country's reaction groups with other reports of the same reaction, not with the strike. Results are in `SAME_EVENT_REPORT.md`.

| Set | Embeddings only, best of four models (F1) | Words only (F1) | Words and frames (F1) |
| --- | ---: | ---: | ---: |
| Tuning | 0.762 | 0.273 | 0.775 |
| Check | 0.962 | 0.854 | 0.854 |

Frames beat embeddings on the tuning set, which the rule was written from, and not on the check set.

## Limits

- One labeller (Claude). The 60 headlines are every fifth one from a single night.
- Dates are read against the day of publication. Few headlines give one, so dates are covered by unit tests and have no score here.
- Names are the weakest field. Laws, events and phrases in capitals are sometimes read as names, and the only word that opens a headline is missed unless the excerpt repeats it.
- The list of places covers countries, large cities, UK nations, and Indian, Australian and some US states. Smaller places are missed or read as names.
- A few leaders stand for their country in strike headlines (`SPEAKS_FOR`). The list must be updated when they leave office.
- The strike rule was written from one story, the US strikes on Cuba. Other strikes are covered by made-up tests only.

## Wrong types

| Headline | Read as | Label |
| --- | --- | --- |
| Love can be refashioned: what my parents’ divorce taught me about marriage | culture | none |
| Macaulay Culkin reveals influence behind his reunion with Catherine O’Hara before her death | death | culture |
| Lewandowski and Noem got his-and-hers DHS badges before they got fired: report | none | politics |
| Could Havana invoke Cuba’s ‘War of the Whole People’ doctrine? | politics | none |
| We did not need to lose our cool - Parkinson | culture | sport |
| How to get around London on New Year’s Eve and New Year’s Day | none | travel |
| In Jharkhand, over 45 lakh names deleted in SIR, ruling JMM raises questions | none | politics |
| Dune: Part Three gets China release despite row over Dalai Lama remarks | politics | culture |
