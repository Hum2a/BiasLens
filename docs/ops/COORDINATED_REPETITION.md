# The same text at the same time (PRJ-5673)

- **Version:** `coordination-v1`, `packages/core/src/coordination.ts`
- **Where:** `coordination` in `GET /api/v1/clusters/:id/bundle` (and `get_story_bundle`), `GET /api/v1/stories/:id/gaming-risk`, and for every stored story in `GET /api/v1/admin/gaming/report`

## What it looks for

A group is flagged when all of these are true:

1. At least 3 outlets published headlines that share 70% of their three-word runs. Headlines under 5 words are skipped.
2. They did so within 30 minutes.
3. At least 3 of them, and 60% of the group, are little known: trust tier 3 or higher, or not in the registry.
4. The first copy did not come from a well-known outlet.
5. No news agency is credited.

Two copies from one outlet count once. A shared website or owner is listed and raises the confidence, but is not needed.

## What it means

It is a sign, not proof. It can be a paid campaign, or sites that share a supplier we do not know. It never says the story is false. `ordinary` counts repeats that had a normal explanation.

**It does not change ranking or alerts.** It should run on real data with little-known outlets first, and any effect on ranking needs its own version and changelog entry.

## Checks

- **Pairs:** `apps/api/test/coordination.test.ts` has each seeded campaign next to an ordinary burst that looks like it.
- **Real stories, 30 December 2026:** 2,107 live stories took about 60 ms. Nothing was flagged, and nothing was flagged when every outlet was treated as little known. So there were no false alarms, but no real campaign has been seen either.

## Limits

- Nearly all our outlets are well known, so today this should find nothing. It matters once suggested outlets are added.
- A campaign that rewrites every headline, waits longer than 30 minutes, or falsely credits an agency is missed.
- We only see headlines and links. We do not look up who hosts or registered a website.
