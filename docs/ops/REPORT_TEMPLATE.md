# Weekly BiasLens report template (PRJ-5475)

One page, archived weekly. Owner: operator (Humza); generated from metrics defined in `docs/product/METRICS_ROADMAP_RISK.md`.

```markdown
# BiasLens weekly report — week ending YYYY-MM-DD

## Headline
- North star: N picked stories converted to published memes (prev week: N; 4-week trend: …)
- Pick→claim: XX% · Claim→posted: XX% · Top-10 median age: XX min

## Freshness & sources
- Feeds healthy/degraded/quarantined/retired: N / N / N / N
- Latest ingest lag: XX min (target ≤30 min) · Alarms fired: N
- Data quality flags: completeness XX%, timestamp sanity XX%, broken-link sample XX%

## Agent loop
- Active agents: N (new: N) · `pick_for_meme` share vs search fallback: XX% / XX%
- Top reject reasons: stale N, dud N, duplicate N, risky/unsafe N, wrong_facts N, other N
- Top guardrail blocks / moderation events: N

## Safety & incidents
- Policy violations: N · Takedowns/complaints: N · Incidents: N (links)

## Decisions needed (numbered, with recommended default and decide-by)
1. <decision> — recommended: <default> — decide by: YYYY-MM-DD

_If none: "All green — no decisions needed." (silent option: no ping)_
```
