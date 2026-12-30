# Outside neutrality audit (PRJ-6191)

We test our own fairness every month ([BIAS_AUDIT_PLAN.md](BIAS_AUDIT_PLAN.md)). That cannot show we are neutral, because we wrote the tests. This is the scope for people who do not work on BiasLens to check it.

**Status:** scope written. No auditor yet, and no date agreed. Humza decided in December 2026 to ask a volunteer or academic after the first release, with no paid auditor.

## Who

At least three reviewers: one who describes themselves as left of centre, one right, and one with no strong side or who studies media bias. Each works alone before they compare notes.

Not eligible: anyone who built BiasLens, works for an outlet it covers, or works for a party or campaign. Each states their affiliations, politics and any payment. These are published only with their consent.

## What they check

| Question | How | Worrying result |
| --- | --- | --- |
| Do left and right headlines get the same treatment? | Score 100 blind headlines by hand, then compare | Our scores differ from theirs more on one side |
| Does the feed favour a side? | Record the top 60 of each public preset daily for two weeks | One side gets more places than its share of stories |
| Is the choice of outlets balanced? | Read the source list and the reasons for each refusal | A side missing with no good reason |
| Are the words neutral? | Read labels, explanations and the methodology page | Wording that takes a side |
| Are complaints handled evenly? | Read decided reports and appeals, without names | Different outcomes for like cases |

They choose the headlines and dates. They may add questions.

## What they get

Everything needed is public: the code, prompts, word lists, test sets, [ranking history](../legal/RANKING_CHANGELOG.md), the API and the methodology page. We add read-only answers to questions, in writing. No keys, no reader data.

## Ground rules

- We see the report 10 working days before it is published, to correct facts. We cannot change conclusions or stop publication.
- The summary is published whole, good or bad, with our reply beside it.
- If reviewers disagree with each other, both views are published.
- Nobody is paid by result.

## When

Once a year, and again after a change to how lean is scored. **Proposed first audit:** start by 1 March 2027, publish by 30 April 2027. It is not a commitment until Humza agrees it and a reviewer accepts.

## Tracking findings

Each finding gets a ticket and a row here. It is closed only when the reviewer who raised it, or another one, agrees it is fixed. Unfixed findings stay listed with the reason.

| # | Found by | Finding | Ticket | State |
| --- | --- | --- | --- | --- |
| S1 | Us, 30 Dec 2026 | Only 2 of the 27 outlets that were on have a recorded lean. One is left, one centre, none right. Most political balance is therefore unknown | PRJ-6191 | Open |
| S2 | Us, 30 Dec 2026 | One outlet held 24 of the first 60 places in the default feed | PRJ-6191 | Open |
| S3 | Us, 30 Dec 2026 | The labelled test sets were made by one AI labeller, so they carry its slant | PRJ-6191 | Open |

Rows starting with S are our own, listed so that a reviewer starts from what we know.

## Letter to a reviewer

> BiasLens groups news reports of the same event and estimates how each is slanted. We would like someone outside the project to test whether it treats left and right alike. The scope is attached. It should take about three days, spread over a month. We cannot pay. You keep full control of your conclusions, we publish them whole, and you may publish them yourself. Would you be willing, or can you suggest someone?
