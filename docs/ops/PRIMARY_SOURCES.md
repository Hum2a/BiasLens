# Finding the primary source (PRJ-5663)

`primary-source-v2`. `GET /api/v1/stories/:id/evidence-pack` and the MCP `evidence_pack` tool now have `primarySources`:

- `found`: up to two official publications behind the report, each with its link, a `relevance` from 0 to 1, and `because` (shared words, whether the report names the body, matching figures).
- `namedButNotFound`: bodies the report names whose own publication was not found, with their site.
- `isPrimary`: the story is itself from an official body.
- `compared`: how many official items were checked. At 0, "not found" means nothing.

The older `primaryEvidence` list is outlets' own reports. Its name is misleading, but agents read it, so it stays.

## How it decides

It compares the headline and excerpt with official items already read from the feeds of the ONS, GOV.UK, NHS England, WHO, ECDC, European Commission, White House, BLS, Federal Reserve, SEC, NASA, CDC, FDA and Pew. No page is fetched and no AI is used.

The report must name the body or repeat one of its figures, and also share at least two subject words. Sharing a subject alone is not enough. The two headlines must also share a subject word, or two for the White House, because "Trump" counts as naming it. A report about a body's minutes is linked to that body's minutes. The official item may be up to 7 days older than the report, or 3 days newer, because outlets are often sent releases early. Round-ups are skipped.

## Results

| Test | Result |
| --- | --- |
| 22 invented reports with a known source | 22 found |
| 16 invented reports naming the same bodies about something else | 0 matched |
| 1,036 real reports against 380 real official items, 31 December | 6 matched, 1 of them irrelevant. The first version matched 9, with 5 irrelevant |
| 2,107 stored reports against the same items | 23 matched, 3 of them irrelevant (13%) |

The real matches include the BBC's report on liver disease, linked to the NHS England release behind it, and The Guardian's report on the Federal Reserve's minutes, linked to the minutes. Most of the others are about one event, the US strikes on Cuba, so these shares are rough. The irrelevant ones: a heart attack warning linked to an NHS release about discharges, travel advice linked to the government's position on Cuba, and Cuba's leader linked to a European Commission statement.

The rules were adjusted on these same sets, and one labeller (Claude) wrote and judged them, so expect live results to be worse, as they were for the first version. `fixtures/evals/primary-source.json` holds the first two tests.

## Limits

- Only bodies whose feeds are read. Court documents, datasets, police statements and original video are not covered.
- A feed holds recent items only. A report on an older document finds nothing.
- The White House and European Commission publish their own side. A primary source shows what a body said, not that it is true.
