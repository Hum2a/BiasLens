# Handoff caption passthrough, edit-back sync and A/B variants (PRJ-5886, PRJ-5897)

## MemeBrief caption variants (`caption-variants-v1`)

- `buildMemeBrief` returns 3 guardrail-validated `captionDrafts`, each with a stable `variantId` (`cv_<style>_<hash8>`), `style`, `text` and `passesGuardrails: true` (`packages/shared/src/captionVariants.ts`).
- Drafts failing caption guardrails are skipped; safe fallbacks fill the 3 slots. `variantId` is derived from `style + text`, so the card, editor and feedback can join the same variant.
- `POST /api/v1/handoff` accepts optional `captionVariantId`: unknown ids return `400 UNKNOWN_CAPTION_VARIANT` with the list of valid variants. Selecting a variant stores its text as caption version 1 (`source: "variant_selection"`, `captionVariantId`, `captionStyle`) and returns `captionVariants { version, count, variants[] }`.

## Caption passthrough and edit-back sync (`caption-history-v1`)

- Every handoff stores a caption (`handoff.caption`, `captionVersion`, immutable `captionHistory[]`) with entries `{ version, text, at, actor, source: "handoff_draft" | "variant_selection" | "edit_back", variantId?, style?, note? }`. Migration `0023_handoff_caption_sync` adds `caption`, `caption_version`, `caption_history_json` to `handoffs`, matching fields to `claims`, and caption variant fields to `feedback`.
- On handoff creation the caption is `request.caption`, else the selected variant's text, else the first brief caption draft. The active claim is synced with `caption`, `captionVersion`, `captionUpdatedAt` (CNT-ready record), and version 1 is retained in history.
- **Edit-back endpoint:** `PATCH /api/v1/handoffs/:handoffId/caption` (owner agent with `handoff:write`, or admin; body `{ caption, variantId?, style?, note? }`).
  - Validates with caption guardrails (`validateCaption`); failures return `400 CAPTION_INVALID` with `violations[]` (personal names, links, loaded/defamatory language, etc.).
  - Unknown `variantId` returns `400 UNKNOWN_CAPTION_VARIANT`.
  - Appends a new immutable `edit_back` version; `captionVersion` increments (1, 2, 3...). Previous entries are never overwritten.
  - Updates the handoff (and its payload deep link/preload), syncs the linked claim (`syncedToClaim: true`), and re-computes the meme dedupe fingerprint/caption hash for the handoff (old fingerprint removed).
  - Writes audit event `handoff.caption_updated` with `handoffId`, `claimId`, `previousVersion`, `version`, `captionHash`, `captionVariantId`, `captionStyle`, `requestId`; visible via `GET /api/v1/admin/audit?action=handoff.caption_updated`.
  - Returns `{ handoffId, briefId, storyId, claimId, caption, captionVersion, captionHistory, captionVariantId, captionStyle, syncedToClaim, memeFingerprint, updatedAt }`.
- `GET /api/v1/handoffs/:handoffId` returns the current caption fields and full history. Expired/taken-down handoffs return `410 GONE`.

## Selection feedback by variant style

- `POST /api/v1/feedback` accepts `captionVariantId` and/or `captionStyle`; style is derived from `variantId` when omitted (`styleFromCaptionVariantId`). Feedback stores and returns both fields, and near-duplicate detection includes them.
- `GET /api/v1/admin/feedback/summary` adds `totalCaptionFeedback` and `byCaptionStyle[]`: `{ captionStyle, total, posted, rejected, draft, postedRate, topReasons[] }`, broken down by caption style (e.g. deadpan/contrast/plain/today).
- Caption feedback joins the persisted handoff variant selection (`captionVariantId` on handoff, claim caption and feedback), so a posted meme's outcome maps back to the brief variant/style.

**Tests:** `apps/api/test/handoff-caption-remix-deeplink-longdesc.test.ts` covers 3 variants/stable IDs, selected variant persistence, unknown variant rejection, edit-back version increments/history retention, claim + fingerprint sync, audit, guardrail rejection, and feedback breakdown by style.
