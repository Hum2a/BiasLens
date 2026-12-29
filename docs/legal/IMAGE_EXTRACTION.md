# Image metadata extraction with rights flags (PRJ-5597)

- **Code:** `FeedImageSchema` / `FeedItem.image` (`packages/shared/src/schemas.ts`), parsers `packages/ingestion/src/{rss,jsonfeed,guardian}.ts`, rights attachment `applyImageRights` in `packages/ingestion/src/adapters.ts`.
- **Status:** metadata-only extraction. BiasLens never downloads image bytes, never stores publisher images in D1/R2/static assets and never displays publisher images in the reader UI or memes unless an explicit licence/owner record says otherwise.

## Extracted fields

`FeedItem.image = { url, source, altText?, rights?, usableInMemes? }`:

| Source | Where parsed |
| --- | --- |
| `media_content` | RSS/Atom `<media:content url type=image/* ...>` (image type/medium only) |
| `media_thumbnail` | RSS/Atom `<media:thumbnail url ...>` |
| `enclosure` | RSS `<enclosure type=image/* url>` or Atom `<link rel="enclosure" type=image/* href>` |
| `image_tag` | RSS `<image><url>...</url><title>...</title></image>` |
| `json_feed_image` | JSON Feed `image` / `banner_image` (+ `image_alt`) |
| `guardian_thumbnail` | Guardian Content API `fields.thumbnail` (requested via `show-fields=trailText,byline,headline,thumbnail`) |

Only absolute http(s) URLs with no credentials are kept (`resolveUrl`/`sanitizeUrl`); alt text is sanitised/capped at 300 chars.

## Rights flag

`applyImageRights(items, feed)` runs after fetch/parse and sets:

- `rights = feed.imageRights` (registry value; default `none` for publisher images);
- `usableInMemes = true` only when the feed registry explicitly records `licensed`, `owned` or `cc0` image rights; `none`/`unknown` -> `false`.

Default enabled feeds are `imageRights: "none"`, so extracted image metadata is **not** usable and is not persisted on the normalised `Story` (normalizeArticle keeps only the feed rights flag `story.rights.imageRights`). The policy remains: no publisher images/logos or ripped assets in memes; only original layouts, CC0, licensed or owned assets from the template register. See `docs/legal/COPYRIGHT_POLICY.md` and `docs/legal/MEME_TEMPLATE_LICENSING.md`.

**Tests:** `apps/api/test/category-mapping-image-rights.test.ts` verifies extraction from RSS media:content/media:thumbnail/enclosure/image tag, Atom enclosure, JSON Feed image, Guardian thumbnail, rights/usable flags for `none` vs `licensed`, and that image URLs are not copied onto normalised stories.

## Images in meme briefs (`brief-images-v1`)

When a feed is recorded as `licensed`, `owned` or `cc0`, its image URL is kept in `story.rights.image` and offered in `MemeBrief.images.usable`. The feed's rights are checked again when the brief is built, so a story whose recorded rights are withdrawn stops offering its image. For every other feed the image URL is discarded at normalisation. All briefs also carry `images.searches`: Openverse and Wikimedia Commons links limited to CC0 or public-domain results. Search terms never include people's names. BiasLens does not fetch or store the results.
