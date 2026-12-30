# Official figures (PRJ-5666)

`official-data-v1` compares a statistic in a report with the official figure that was out when the report was published.

| Figure | ONS series |
| --- | --- |
| CPI, CPIH and RPI inflation, annual rate | D7G7, L55O, CZBH |
| Unemployment rate, aged 16 and over | MGSX |
| Annual growth in total and regular pay | KAC3, KAI9 |
| GDP growth on the previous quarter | IHYQ, first estimate and later revision |

Source: Office for National Statistics, licensed under the Open Government Licence v3.0. The site has no robots file (checked 30 December 2026).

## Answers

| Status | Meaning |
| --- | --- |
| `match` | The same figure, allowing for rounding and words like "nearly" |
| `earlier_figure` | Right for the period before the latest one |
| `mismatch` | A different figure from the official one |
| `unverified` | Could not be compared. **It does not mean false** |

`mismatch` needs a report that says it is about the UK and names no other place. Forecasts, targets, earlier years, narrower measures (food inflation, youth unemployment) and monthly GDP are always `unverified`.

Checks are in the story bundle (`officialFigures`, only when there is something to check), the evidence pack, `GET /api/v1/official-figures?text=…&at=…` and the MCP tool `official_figures`. They do not change ranking.

## Revisions

ONS replaces a figure when it revises it. GDP growth for July to September 2026 was 0.7% on 12 November and 0.6% from 22 December. Every value is kept with its date, so a November report saying 0.7% still matches. For reports from before our first read, the first value may be lost, so those are never called a mismatch.

## Reading the data

After each update, a series is read only if its next release is due. It is one row in `runtime_settings` (`official_data`, about 8 KB). If a read fails, the held figures stay. Once a release is overdue, a different figure in a report is `unverified`.

## Results

- 53 labelled lines, 10 of them real headlines from release days: all give the expected answer. The rules were adjusted on this set, so expect live results to be worse.
- 2,405 real stories from 29 and 30 December: none had a figure to check, so there were no false alarms and no live matches.

## Limits

- UK only. Crime, health and weather are not covered: I have not added a source for them.
- One statistic per clause. Words only, so unusual wording is missed.
- One labeller (Claude).
