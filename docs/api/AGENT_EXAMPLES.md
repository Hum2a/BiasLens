# Worked examples: three end-to-end agent personas (PRJ-5931)

Run all three against the offline sandbox seed data (`npm run examples:agents`, JSON with `-- --json`). Script: `scripts/agent-examples.ts` (`agent-examples-v1`). Three personas: breaking-news picker, evergreen batch planner and cautious reviewer. Every persona goes through **brief -> caption -> action -> feedback** using the same REST/MCP contract as production.

```bash
npm run examples:agents            # PASS/FAIL summary per persona
npm run examples:agents -- --json  # machine-readable full transcript
```

## 1. Breaking-news picker

**Goal:** pick a fresh breaking story, ship a validated caption variant, hand off and report the posted outcome.

Steps: `POST /api/v1/pick { preset: "breaking" }` -> read `story`, `brief.captionDrafts[0]` -> `POST /api/v1/captions/validate` -> `POST /api/v1/stories/:id/claim` -> `POST /api/v1/handoff { claimId, format: "headline-remix", captionVariantId }` -> `POST /api/v1/feedback { outcome: "posted", postedUrl, captionVariantId, captionStyle }`.

Example output (sandbox seed):

```json
{
  "persona": "breaking-news-picker",
  "headline": "Anime studio confirms sequel season after record finale",
  "caption": "No notes. Just the headline.",
  "captionVariantId": "cv_deadpan_40561421",
  "captionStyle": "deadpan",
  "lintOk": true,
  "handoffId": "ho_...",
  "deepLinkIssued": true,
  "claimStatus": "converted",
  "feedbackRecorded": true
}
```

Why this is safe: the caption comes from the brief's guardrail-validated variants, the handoff returns a signed single-purpose deep link, and feedback joins the selected variant/style for the admin breakdown.

## 2. Evergreen batch planner

**Goal:** plan a small batch of non-time-critical drafts without hoarding claims or hitting review-tier risks.

Steps: `GET /api/v1/stories?limit=10&mode=compact` -> keep low-risk stories ((risk < 60)) -> `POST /api/v1/claims/batch { storyIds, intent: "meme" }` -> per story `GET /api/v1/stories/:id/brief?preset=wholesome` -> validate caption variant -> `POST /api/v1/feedback { outcome: "draft", ... }`.

Example output (sandbox seed): `requested: 3`, `claimed: 3`, `reused: 0`, `failed: 0`, three planned rows with `lintOk: true`, caption variant ids/styles and `feedbackRecorded: true`.

Why this is good behaviour: respects active-claim caps, skips high-risk clusters instead of trying `allowRisky`, validates each caption before planning, and submits draft feedback per story.

## 3. Cautious reviewer

**Goal:** check the flagged queue, let caption lint catch unsafe copy, fall back to a safe draft and report the issue.

Steps: `GET /api/v1/admin/review` (admin demo key) -> `POST /api/v1/captions/validate` on a risky caption attempt -> lint returns `ok: false` with violations -> validate safe fallback -> `POST /api/v1/stories/:id/report { issue: "unsafe" }`.

Risky example lint catching it (actual sandbox output):

```json
{
  "persona": "cautious-reviewer",
  "riskyExample": {
    "captionAttempt": "Chancellor is a clown slams rivals and Donald Trump backs him",
    "lintOk": false,
    "caught": true,
    "violationCodes": ["PERSONAL_NAME", "LOADED_LANGUAGE"],
    "violations": [
      { "code": "PERSONAL_NAME", "message": "Personal name detected: \"Donald Trump\". Automated captions must not contain personal names." },
      { "code": "LOADED_LANGUAGE", "message": "Loaded or mocking term detected: \"clown\". Use neutral voice." }
    ]
  },
  "safeCaption": "Framing check: compare how outlets told this story. #news",
  "safeLintOk": true,
  "reportRecorded": true
}
```

The script exits non-zero unless all three personas pass and `riskyExampleLintCaught` is true. `apps/api/test/agent-sandbox-auth-handbook.test.ts` runs the script and asserts these outcomes; see `docs/api/SANDBOX.md` for the offline server and demo keys.
