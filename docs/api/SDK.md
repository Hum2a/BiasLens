# BiasLens TypeScript SDK

- **Ticket:** PRJ-5916 (also PRJ-5919)
- **Package:** `@biaslens/sdk` (`packages/sdk`), source exports in `src/index.ts` (`BiasLensClient`, `BiasLensApiError`, `BiasLensNetworkError`, `SDK_VERSION`)

## Quick start

```ts
import { BiasLensClient, BiasLensApiError } from "@biaslens/sdk";

const client = new BiasLensClient({
  baseUrl: "https://biaslens.humza.website", // default; or BIASLENS_BASE_URL
  apiKey: process.env.BIASLENS_API_KEY,       // needed for claim/feedback/handoff; or BIASLENS_API_KEY
});

// Read (no key needed)
const pick = await client.pickForMeme({ preset: "meme-hunt" });
console.log(pick.story.title, pick.brief.deepLink);

// Pick → claim → brief helper (needs apiKey)
const { claim, brief } = await client.pickClaimAndBrief({ pick: { preset: "lore-drop" }, claim: { intent: "meme", ttlSeconds: 1800 } });
console.log(claim.claimId, brief.brief.briefId);

// Report outcome
await client.submitFeedback({ storyId: pick.story.id, claimId: claim.claimId, reasonCode: "great", outcome: "posted", postedUrl: "https://..." });
```

## Methods

| Method | Endpoint |
| --- | --- |
| `health()` / `openApi()` | `GET /api/v1/health`, `/api/v1/openapi.json` |
| `searchStories(query)` | `GET /api/v1/stories` (`q`, `preset`, `topic`, `sourceId`, `minMeme`, `maxRisk`, `limit`, `cursor`, `mode`, …) |
| `getStory(id, {mode})` | `GET /api/v1/stories/:id` |
| `getStories(ids, {mode})` | `POST /api/v1/stories/batch` |
| `rankStories(req)` | `POST /api/v1/rank` |
| `pickForMeme(req)` | `POST /api/v1/pick` |
| `getBrief(id, opts)` | `GET /api/v1/stories/:id/brief` |
| `claimStory(id, req)` / `reserveStory(id, req)` | `POST /api/v1/stories/:id/claim` |
| `claimBatch(req)` | `POST /api/v1/claims/batch` |
| `releaseStory(claimId)` / `heartbeatClaim(claimId, ttl?)` | `POST /api/v1/claims/:id/release`, `/heartbeat` |
| `listMyClaims({status, includeExpired})` | `GET /api/v1/claims/mine` |
| `submitFeedback(req)` / `reportStoryIssue(storyId, issue, note?)` | `POST /api/v1/feedback`, `/api/v1/stories/:id/report` |
| `createHandoff(req)` / `getHandoff(id)` | `POST /api/v1/handoff`, `GET /api/v1/handoffs/:id` |
| `validateCaption(text, sourceUrl?)` | `POST /api/v1/captions/validate` |
| `pickClaimAndBrief({pick?, claim?})` | Helper: pick → claim → brief (requires apiKey) |

## Behaviour

- **Retries:** up to `maxAttempts` (default 3) on network errors and HTTP 429/500/502/503/504, exponential backoff (`retryBaseMs` default 300), respects `Retry-After` (capped 5s). Non-retryable 4xx throw immediately.
- **Idempotency:** every POST/DELETE generates one `Idempotency-Key` per method call and reuses it across retries (`claimStory`, `claimBatch`, `createHandoff`, etc. accept an explicit `idempotencyKey` too).
- **Timeout:** `timeoutMs` default 15000 via `AbortController`.
- **Errors:** `BiasLensApiError` carries `status`, `code`, `hint`, `retryable`, `problem`; `BiasLensNetworkError` for exhausted network retries. API keys are sent only in `Authorization` header and never included in error messages.
- **Types:** request types come from `@biaslens/shared` (`SearchQuery`, `RankRequest`, `PickRequest`, `ClaimRequest`, `FeedbackRequest`, `HandoffRequest`, `MemeBrief`); response types exported in `client.ts`.
