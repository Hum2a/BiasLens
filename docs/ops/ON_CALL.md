# On call: moderation, legal and fairness (PRJ-6218)

BiasLens has **one person** who can decide: the operator, Humza. There is no cover. Everything below assumes that, and it is the main weakness.

## Rota

**Proposed. It starts when Humza agrees it.** Weeks run Monday to Sunday, UK time.

| Week | On duty | Cover |
| --- | --- | --- |
| 4 to 10 January 2027 | Humza | None |
| 11 to 17 January 2027 | Humza | None |
| 18 to 24 January 2027 | Humza | None |
| 25 to 31 January 2027 | Humza | None |

Add a week each Monday, so four are always listed. A second reviewer can use the smaller `moderate` key scope and would also be needed to decide appeals. If nobody can be on duty, use "Away" below.

## How a problem reaches the person on duty

| Problem | How it arrives | How fast |
| --- | --- | --- |
| A reader says a story is harmful | `report.urgent` webhook | At once |
| Memes about a story are reported, or take off | `meme.spike` webhook ([MEME_WATCH.md](MEME_WATCH.md)) | At once |
| Any other report, or an appeal | Review page (`#review`) | When someone looks. Check daily |
| Legal letter, takedown, outlet complaint | Email to the published contact, or an outlet appeal on the review page | When someone looks. Check daily |

Webhooks go only to a reviewer who has set one up: use a key with `moderate` and `subscriptions:write`, and add an address with `POST /api/v1/subscriptions` ([WEBHOOKS.md](../api/WEBHOOKS.md)). It must be something that wakes a person, such as a phone notification service.

A story is alerted once in 6 hours, and at most 10 stories in 6 hours. Anyone can send a report, so a prankster can use up the 10. The rest are still in the queue.

## What to do, and by when

| Level | Examples | First action | Decide within |
| --- | --- | --- | --- |
| **Now** | A child is named or shown. A court order. A threat to someone. A meme about a death that is already posted | Hide the story (`quarantine`), then look | 1 hour |
| **Today** | An allegation about a living person that may be false. A harmful report. A takedown request | Hide it if in doubt | 24 hours |
| **This week** | Wrong lean score, wrong group, outlet appeal, fairness complaint | Leave it up. Check the evidence | 5 working days |

Hiding is quick and can be undone. Deleting cannot. When unsure, hide.

**Pass it on when:**

- a court, the police or a lawyer writes: keep every record, reply only to say it was received, and get legal advice first;
- personal data leaked: [RUNBOOK_BREACH.md](RUNBOOK_BREACH.md), which has a 72-hour limit;
- the decision is about your own earlier decision: someone else must decide it;
- a whole outlet or side is affected, not one story: [FAIRNESS_REMEDIATION_PLAYBOOK.md](FAIRNESS_REMEDIATION_PLAYBOOK.md).

## At night

Nobody is awake to decide, so the system stays cautious by itself. Stories with a risk score of 85 or more are never offered for memes. Reports do not hide a story, because anyone could then hide anything. A harmful story that scored low stays up until a person acts.

## Away

If nobody can look for more than a day, stop meme picks by adding the meme presets to `blockedPresets` in the admin kill switches, and say so on the status page ([STATUS_AND_INCIDENTS.md](STATUS_AND_INCIDENTS.md)). Reading the news carries on.

## Handover

Write four lines: what is open and its deadline, what is hidden and why, who is waiting for a reply, anything expected this week. Use story links and report numbers. No names of people who complained.

## Drill

`apps/api/test/meme-watch.test.ts` sends a harmful report and checks that the signed alert goes out in the same request, once, without the reader's note or private code. It uses a stand-in address.

**That does not prove a person is reached.** The real drill, once a webhook is set up:

1. At an hour the person does not expect, report a harmless test story as harmful.
2. Note when they open the review page and decide it. Target: under 1 hour.
3. Reject the report as "no error found" and write the time below. Repeat every three months.

| Date | Time to decision | Notes |
| --- | --- | --- |
| Not yet run | | Needs a webhook on the reviewer's phone |
