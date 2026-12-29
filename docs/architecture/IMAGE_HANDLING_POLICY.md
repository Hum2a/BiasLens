# Image / thumbnail handling, rights and hotlink policy (PRJ-6090)

- **Decision:** v1 defaults to **no publisher/source images**; visuals are original layouts, owned/generated graphics or explicitly licensed assets with records. Proxied/cached thumbnails are allowed only per-source with recorded permission+licence, size caps and purge path.
- **Version:** `image-handling-policy-v1` (`IMAGE_HANDLING_POLICY`, `validateProxiedImageRequest` in `packages/shared/src/cachingStrategy.ts`); exposed at `GET /api/v1/cache/strategy`.

## Rationale

Publisher images carry copyright, licensing and privacy risk; hotlinking leaks reader data, creates broken layouts and can violate publisher terms. Text-only/owned visuals keep memes legal and reliable (no publisher images in memes without explicit licensed/owned/CC0 rights).

## Rules

- `noSourceImagesDefault: true`, `hotlinkingAllowed: false`, `uiWorksWithoutSourceImages: true`.
- Allowed visual sources: `original_layouts`, `owned_generated_graphics`, `licensed_assets_with_record`.
- Proxied thumbnail requirements (future/opt-in): source permission record, licence record, formats `webp/jpeg/png`, max 800×800 px, max 200 KB, EXIF stripped, `Referrer-Policy: no-referrer`, purge path `DELETE /api/v1/admin/images/:assetId` (takedown purge).
- Validation rejects missing permission/licence, oversized dimensions/bytes and disallowed formats.

## Limitations

No proxied thumbnail handler/storage is deployed in v1 (no licensed source assets/Cloudflare image binding configured); any future enablement must ship with rights record storage, caps, cache TTL and purge tests.
