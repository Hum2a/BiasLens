# Signed deep-link handoff into the meme editor (PRJ-5880)

- **Version:** `handoff-link-v1` (`packages/shared/src/handoffLink.ts`).
- **Purpose:** hand a human (e.g. Humza) a short-lived signed URL that opens `https://meme.humza.website/editor` with the brief and caption preloaded so an agent's handoff can be finished/tweaked before posting.

## Issuance

- `POST /api/v1/handoff` returns `handoffLink { version, purpose: "meme-editor", url, token, expiresAt, ttlMinutes, devFallback }` and sets `deepLink` (response and `payload.deepLink`) to the signed URL: `https://meme.humza.website/editor?handoff=<handoffId>&token=<signed-token>`.
- Token payload (base64url JSON + HMAC-SHA256 signature): `{ v: 1, purpose: "meme-editor", handoffId, briefId, iat, exp }`.
- **Expiry:** default TTL 30 minutes (`HANDOFF_LINK_TTL_MINUTES`, 1-240; env override), never exceeding the handoff's own expiry (`notAfter`). Expired tokens are rejected.
- **Secret:** `HANDOFF_LINK_SECRET` Cloudflare secret (required in production). Local/test fallback is explicit (`devFallback: true`) and documented in `docs/ops/SECRETS.md`.

## Verification and preload

- The editor calls `GET /api/v1/handoffs/:handoffId/link?token=<token>` (no API key; the signed token is the capability).
- Checks: token format/signature, purpose equals `meme-editor`, token handoffId matches path, token not expired, handoff/story not expired or taken down.
- Success returns `{ version, purpose, singlePurpose: true, handoffId, briefId, storyId, clusterId, claimId, expiresAt, preload: { brief, caption, captionVersion, captionHistory, captionVariantId, captionStyle, format, targetSlot }, note }`.
- **Errors:** `401 INVALID_LINK` for malformed/tampered/wrong-purpose/handoff-mismatch tokens (`reason` in details); `410 LINK_EXPIRED` when the token expired; `404 NOT_FOUND` for unknown handoff; `410 GONE` when the handoff/story expired or was taken down.
- **Single-purpose capability:** tokens are bound to purpose `meme-editor` and only accepted by the link verification endpoint (a single-purpose signed link, not a general API token). A token is not an API key (Bearer on `/api/v1/...` returns 401), and a token signed for another purpose is rejected. Tampering with any token character invalidates the HMAC signature.

**Tests:** `apps/api/test/handoff-caption-remix-deeplink-longdesc.test.ts` covers signed issuance, preload, tampered token, wrong handoff, wrong purpose, token-as-Bearer rejection, link expiry (`LINK_EXPIRED`) and expiry capped by handoff expiry.
