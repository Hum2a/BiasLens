# Data protection impact assessment (PRJ-6176)

- **Version:** 1, 30 December 2026. An engineering assessment, not legal advice.
- **Sign-off:** waiting for Humza, who is the controller.
- **Covers:** ranking, bias labels, name pages, agents, and meme briefs.

## Why we did one

We collect published news by machine, score how it is worded, and handle headlines about politics, crime and health. Some name living people. That is enough to need an assessment, even though we have no reader accounts.

## What we process about people

| Who | What | Where from | Kept |
| --- | --- | --- | --- |
| People in the news | Names in headlines and excerpts. These can mention politics, health or alleged crime | Publishers' own feeds | 180 days |
| Journalists | Bylines (1,432 of 2,446 stories have one) | Publishers' own feeds | 180 days |
| Readers | IP address in passing. The text of a report, if they send one | The reader | Not stored; reports 365 days |
| People who run agents | Agent name, optional owner and contact, activity | The operator | See [retention](RETENTION_POLICY.md) |

Reading preferences stay in the reader's own browser. We never build a profile of a reader.

## Is it necessary and fair?

- **Purpose:** show how different outlets report the same story.
- **Basis:** legitimate interests. Names of public figures and alleged crimes are sensitive, so **a lawyer should confirm the condition we rely on for them**.
- **Kept small:** headline, link and up to 280 characters. No full articles, pictures or social media.
- **People are told** through the [privacy notice](PRIVACY_NOTICE.md). Telling each person named in the news would be out of proportion.
- **Rights:** see the [request process](DSAR_FLOW.md). A story can be taken down, and a name page removed. A name page also says how headlines put the name, in a good or bad light. It quotes the headline each time and says it is not a view of the person.

## Risks

| # | Risk | What we do | Left over |
| --- | --- | --- | --- |
| 1 | A page about a name reads as a verdict on that person's politics | Pages describe coverage and say so. We never label a person | Medium |
| 2 | Two people with the same name are mixed up | A name we are unsure about is marked. Links to a public record must match by rule | Medium |
| 3 | Someone not in public life gets a page | A name needs 3 reports from 2 outlets. Pages exist only while the headlines are current. Anyone can ask for removal | Medium |
| 4 | An old accusation stays up after it is dropped | Outlets' changes are picked up while a story is in their feed. Corrections and takedowns can be asked for | Medium |
| 5 | A meme misquotes or defames someone | Invented quotes are refused unless marked satire, risky stories are blocked, and captions may not name people | Medium: we never see the finished picture |
| 6 | A score is wrong or unfair | Scores are called estimates, show their reasons and can be appealed. No score decides anything about a person | Low |
| 7 | Children read the site, or are in the news | No accounts, tracking or adverts. Stories about harm to children are kept out of memes | Low |
| 8 | Reader reports or agent contacts leak | Admin only, never shown to others, with an optional second step | Low |
| 9 | A future AI service learns from what we send | None is used in production. A new one needs approval and an entry in [PROCESSORS.md](PROCESSORS.md) | Low |
| 10 | **A request to our contact address is missed** | **The address does not receive mail yet (PRJ-6258)** | **High** |

No risk left over is high except number 10. Fix it before relying on this assessment.

## Removing a name page

1. Check the request with the [request process](DSAR_FLOW.md). For someone in public office, weigh the public interest and record the reason.
2. Add the name to the Worker secret `HIDDEN_NAMES`, separated by commas: `npx wrangler secret put HIDDEN_NAMES`. This replaces the whole list, so include the names already there. Write the name as the page does.
3. The page, and links to it, stop at once. The outlets' headlines stay unless they are taken down too.

The list is a secret because this repository is public. Do not put a request or a name in a ticket or commit.

## Decisions for the controller

1. Accept the risks marked medium, or ask for more to be done.
2. Get a lawyer to confirm the basis for sensitive facts in headlines, and the [copyright policy](COPYRIGHT_POLICY.md).
3. Confirm that no accounts, tracking or adverts will be added without a new version of this document.

## When to do this again

Before accounts, comments, personal ranking on our servers, AI that reads stories in production, pictures, adverts, or a new source of personal data. Otherwise every year: next by 30 December 2027.
