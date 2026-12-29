# Meme handoff contract v1 (BiasLens → meme.humza.website)

- **Tickets:** PRJ-5456, PRJ-5878, PRJ-5879, PRJ-5883, PRJ-5884, PRJ-5889, PRJ-5891, PRJ-5892, PRJ-5896
- **Schema:** `schemas/meme-handoff.schema.json`; runtime `packages/shared/src/handoff.ts`
- **Example:** `examples/meme-handoff.example.json` (fictional story; no real person)

## Contract principles

- Versioned (`contractVersion: "1.0"`), additive changes only within v1; breaking change → `/v2` + migration note.
- No full article text; headline + excerpt ≤ 280 chars + facts derived from metadata; no fabricated quotes.
- Rights flags required on every payload; `imageRights` must not be `none`/`unknown` for image use.
- No personal names in automated caption drafts. Captions are commentary/satire drafts, not statements of fact about people.
- Provenance chain IDs: `storyId → clusterId → briefId → claimId → handoffId` (meme site adds `memeId`/`postUrl` and calls feedback/handoff status).

## MemeBrief v1

```json
{
  "contractVersion": "1.0",
  "briefId": "br_...",
  "storyId": "st_...",
  "clusterId": "cl_...",
  "generatedAt": "2026-12-28T12:00:00Z",
  "expiresAt": "2026-12-28T18:00:00Z",
  "headline": "Original headline verbatim",
  "source": { "sourceId": "bbc-news", "name": "BBC News", "url": "https://...", "attributionLine": "Source: BBC News — https://..." },
  "excerpt": "Short excerpt if permitted, <=280 chars",
  "framing": { "bias": -12, "confidence": 0.55, "spread": 48, "otherHeadlines": [ { "sourceName": "...", "headline": "...", "url": "..." } ] },
  "scores": { "virality": 55, "memeability": 78, "freshness": 90, "risk": 18 },
  "angles": [
    { "id": "contrast", "label": "Same story, wild headlines", "description": "Show how outlets framed it differently", "safety": "safe" },
    { "id": "deadpan", "label": "Deadpan absurdity", "description": "Play the straight headline against an everyday reaction", "safety": "safe" }
  ],
  "facts": [ { "text": "Fact derived from headline/excerpt", "citation": { "sourceId": "bbc-news", "url": "https://...", "field": "headline" } } ],
  "captionDrafts": [ { "text": "Draft caption without personal names", "style": "deadpan", "passesGuardrails": true } ],
  "suggestedFormats": ["headline-remix", "two-panel-pov", "reaction-caption"],
  "risk": { "level": "low", "flags": [], "requiresReview": false, "allowRiskyRequired": false },
  "rights": { "headlineUse": "quote_with_attribution", "excerptMaxChars": 280, "imageRights": "none", "allowedAssetSources": ["original", "cc0", "generated"] },
  "attributionLine": "Source: BBC News — https://...",
  "sourceCredit": "Headline via BBC News",
  "altText": "Text-only meme card: \"<headline>\" — via BBC News",
  "provenance": { "storyId": "st_...", "clusterId": "cl_...", "briefId": "br_...", "claimId": "clm_...", "handoffId": null, "rubricVersion": "scores-v1", "preset": "meme-hunt" },
  "deepLink": "https://meme.humza.website/editor?handoff=...",
  "captionPolicy": "No personal names; label satire/commentary; no defamatory claims; include source credit."
}
```

## Caption guardrails (validated in code, `validateCaption`)

- **No personal names:** block proper-name patterns and a denylist of public figures/politicians; block @mentions of people; allow outlet names only in attribution (not in caption body? keep source in credit line). Return `{ ok, violations[] }`.
- **Length:** caption <= 2200 chars (Instagram limit with buffer), hashtags <= 10, no URLs except source credit line.
- **Loaded language:** neutral voice; block slurs/hate, harassment, protected-characteristic targeting, explicit calls to violence, medical misinformation claims, unverified accusation phrasing ("X is a fraud").
- **Attribution:** `attributionLine` required in long description/caption; outlet name only, no logos.
- **Satire label:** if tone = satire, include `#satire` or "Satire/commentary" label.

## Handoff status / feedback

- `POST /api/v1/handoff` returns `handoffId`, `deepLink` (short-lived signed token; no secrets in URL query beyond opaque token), payload and expiry.
- Meme site/agent later calls `submit_feedback` with `outcome: "posted"|"rejected"|"draft"`, `postedUrl`, `reasonCode` (`dud|stale|risky|duplicate|great|unsafe|wrong_facts`). `submit_feedback` on an active claim marks it `converted`; expired claims allowed.
- Polling: `GET /api/v1/handoffs/:handoffId` (fast-follow); v1 status via feedback + claims.

## Failure modes

| Failure | Behaviour |
| --- | --- |
| Story expired/stale before pick | `pick_for_meme` filters freshness; brief `expiresAt` = min(now+6h, story expiry); handoff returns 410 if expired |
| Claim conflict | `claim_story` 409 with holder + expiry; agent picks another |
| Risk block | 422 `UNSAFE_STORY`; brief hidden unless `allowRisky` and even then risk ≥85 never handed off |
| Images | `images.usable[]` lists cleared images only (feed recorded as licensed, owned or CC0). `images.searches[]` links to CC0/public-domain results for the subject. Publisher image URLs are never included. |
| Image rights unknown | `imageRights: "none"`, formats limited to text-only; caption/alt-text included |
| Meme site down | Brief/deepLink payload self-contained; agent can render/queue locally or retry; no data loss |
| Duplicate meme | Agent checks `excludeStoryIds`/recent feedback; angle/format fingerprint registry fast-follow |
| Rights revoked/takedown | Handoff lookup returns 410; agents should not post; existing posted URL recorded for takedown |
