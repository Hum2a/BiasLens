# Subscriptions, events, webhooks and replay

- **Tickets:** PRJ-5906 (subscriptions), PRJ-5907 (delivery signing/retries/dead-letter), PRJ-5908 (event catalogue), PRJ-5909 (endpoint verification + SSRF), PRJ-5910 (digest mode), PRJ-5911 (event replay/cursor), PRJ-5912 (delivery log + test event), PRJ-5913 (breaking-news alert)
- **Status:** v1, 2026-12-28 · migration `0004_webhooks_subscriptions.sql` · implementation `apps/api/src/webhooks.ts`, `packages/shared/src/events.ts`
- **Auth scope:** subscription routes require an API key with scope `subscriptions:write` (admin keys bypass). `GET /api/v1/events` requires any valid API key and returns only that agent's events.

## Subscriptions (PRJ-5906)

`POST /api/v1/subscriptions` body: `{ name?, url, filters?, mode?: "realtime"|"hourly"|"daily", digestLimit?, kind?: "watch"|"breaking", breaking?: { minMeme, minVelocity, cooldownMinutes }, enabled? }`.

- `filters` reuses search filters: `q` (entity/keyword), `topic`, `sourceId` (comma list allowed), `minBias`/`maxBias`, `minMeme`, `maxRisk`, `lifecycle`. Empty filters match all new clusters.
- `mode`: `realtime` pushes `story.matched` immediately; `hourly`/`daily` buffer matches and send a `subscription.digest` event (top-N by memeability, deduped by cluster+story, claim status refreshed at send time, `totalMatched`/`truncated`).
- `kind: "breaking"` sends `story.matched` with `reason: "breaking_alert"` and `velocity` when `memeability >= minMeme` and `velocity = round(0.5*virality + 0.5*freshness) >= minVelocity`. Alerts fire once per cluster per subscription and are rate-capped to one per `cooldownMinutes` window.
- New clusters are dispatched in the same ingest cycle (`runIngestion` `onNewClusters` hook → `WebhookService.dispatchNewClusters`); already-seen clusters do not emit duplicates.

Routes: `GET /api/v1/subscriptions`, `GET/PATCH/DELETE /api/v1/subscriptions/:subId`, `POST /api/v1/subscriptions/:subId/verify`, `POST /api/v1/subscriptions/:subId/test`, `GET /api/v1/subscriptions/:subId/deliveries[?status=dead_letter]`, `POST /api/v1/subscriptions/:subId/deliveries/:deliveryId/replay`. All owner-scoped (other agents get 404). The signing secret (`signingSecret`, `whsec_…`) is returned **once** at creation and never in lists/logs.

## Endpoint verification and SSRF protection (PRJ-5909)

- URLs must be `https://` (`WEBHOOK_ALLOW_HTTP=true` only for local testing) and pass `checkSafeUrl` from ingestion: no localhost/private/link-local/metadata IPs, no credentials in URL, no non-standard ports.
- Registration sends a signed `webhook.verification` challenge; a 2xx response sets `verified: true` (otherwise the subscription stays unverified and runtime events are not delivered until `POST .../verify` succeeds). Changing the URL resets verification.
- Each delivery re-validates the URL and uses `redirect: "manual"` so redirects to private hosts are never followed. An optional injectable DNS resolver (`resolveHost`) rejects private resolved addresses at registration and re-checks on every delivery, covering DNS-rebinding simulation; production relies on Cloudflare egress plus the URL/redirect guards.

## Event catalogue v1 (PRJ-5908)

Every emitted event is validated with Zod (`validateEvent` / `EventSchema`) before storage or delivery; fields are additive-only within `version: "1"`. Envelope: `{ id: "evt_…", type, version: "1", createdAt, agent, subscriptionId, data }`.

| Type | Data |
| --- | --- |
| `story.matched` | `subscriptionId, clusterId, storyId, headline, sourceName, url, publishedAt, scores{memeability,risk,virality,freshness,bias}, claimStatus(unclaimed/claimed/expired/released/converted), reason?, velocity?` |
| `claim.expiring` | `claimId, storyId, clusterId, agent, expiresAt, graceUntil, nudgeAt` — emitted once when a claim passes 75% TTL |
| `meme.completed` | `handoffId, storyId, clusterId, claimId, preset, format` — emitted when a handoff/brief is created |
| `post.published` | `storyId, claimId, postedUrl, feedbackId` — emitted when feedback reports `outcome: posted` with `postedUrl` |
| `task.updated` | `taskId, storyId, clusterId, kind, status, assignee, resultUrl`. Sent to an agent when it is given a task, and to the other side when a task changes. Read the instructions with `GET /api/v1/tasks/mine` |
| `subscription.test` | `subscriptionId, message, deliveryId` |
| `subscription.digest` | `subscriptionId, mode, generatedAt, items[{storyId,clusterId,headline,sourceName,url,memeability,risk,claimStatus}], totalMatched, truncated` |
| `webhook.verification` | `subscriptionId, token, challenge` |

## Delivery: signing, retries, backoff, dead-letter (PRJ-5907)

- Each POST is JSON signed with HMAC-SHA256: `BiasLens-Signature: t=<unix-seconds>,v1=<hex hmac(secret, "${t}.${body}")>`, plus `BiasLens-Timestamp`, `X-BiasLens-Event-Id`, `X-BiasLens-Event-Type`, `X-BiasLens-Delivery-Id`, `X-BiasLens-Attempt`.
- Receivers verify with `verifyWebhookSignature(secret, header, rawBody, nowSec, tolerance=300)` (constant-time comparison, timestamp tolerance rejects replays; exported from `apps/api/src/webhooks.ts`).
- Any non-2xx response, network error or timeout (`WEBHOOK_TIMEOUT_MS`, default 5 s) retries with exponential backoff + deterministic jitter (`WEBHOOK_BACKOFF_BASE_MS` default 30 s, ×2 per attempt, capped 1 h). After `WEBHOOK_MAX_ATTEMPTS` (default 5) the delivery becomes `dead_letter`.
- Retries are processed by the cron (`processDue` in `apps/api/src/index.ts`) and admin `POST /api/v1/admin/webhooks/process`.
- Delivery log (`GET .../deliveries`) records status, attempt, response code, latency ms, error, signature, deliveredAt, nextAttemptAt per delivery; `deadLetters` count included. `POST .../deliveries/:deliveryId/replay` creates a new delivery for the same event ID and attempts it immediately.

## Test event (PRJ-5912)

`POST /api/v1/subscriptions/:subId/test` validates and signs a `subscription.test` event, attempts delivery immediately, records it in the delivery log (same event ID as headers), and returns `{ delivery, eventId, event }`. Log entries match what the receiver observes (headers, body, response code, latency).

## Replay / catch-up cursor (PRJ-5911)

- Events are retained `EVENT_RETENTION_DAYS` (default 14, max 90) in D1 (`events` table) and MemoryStore.
- `GET /api/v1/events?since=<eventId>&types=story.matched,claim.expiring&limit=100` returns the authenticated agent's events (plus broadcast events with `agent: null`) after the cursor in `(createdAt, eventId)` order, oldest first; response `{ items, count, nextCursor, hasMore, since }`. Unknown cursor → `400 INVALID_CURSOR`.
- Webhook deliveries and pull replay share the same event IDs (`X-BiasLens-Event-Id` === `items[].id`), so duplicates are detectable by ID.

## Digest mode (PRJ-5910)

Hourly/daily subscriptions buffer matches in `digestBuffer` (deduped, capped at 200 pending). On the due interval (`SUBSCRIPTION_HOURLY_MS` / `SUBSCRIPTION_DAILY_MS`, default 1 h / 24 h) `flushDigests` sends one `subscription.digest` with the top `digestLimit` (default 5, max 20) by `memeability`, deduped, `claimStatus` fetched at send time, `totalMatched` and `truncated` flags, then clears the buffer.
