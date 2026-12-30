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

## Dates of feed pictures (`picture-dates-v1`, PRJ-5665)

An old picture on a new story can mislead: a report of a mine explosion in December 2026 came with a picture put online in February. This check says how old a feed's picture is and whether we have seen it before.

**No picture is fetched.** The date comes from the picture's web address when the feed is read. The address is then thrown away. What is kept is a fingerprint (a hash), the upload date and how it was found, plus the first story seen with that fingerprint.

| Result | Meaning |
| --- | --- |
| `older_than_story` | Put online at least 30 days before the story. It may not show what the story reports |
| `seen_before` | The same file came with a story about something else, at least a day earlier |
| `recent` | Nothing older was found. **Not** proof that the picture is what it claims to be |
| `unknown` | No picture, or no date and never seen before |

Shown as `picture` in evidence packs and `pictures` in story bundles, in the API and MCP. It does not change any score, rank or meme pick.

**Measured on 30 December 2026** on 925 stories with pictures from the live feeds: 513 recent, 66 older, 12 seen before, 334 unknown. The Guardian, ABC Australia, The Hindu and EFF put no date in their addresses, so theirs are unknown until a file is used twice. The test set is 18 made-up addresses (`fixtures/evals/picture-dates.json`); nobody has checked the 66 by eye.

**Limits**

- Many old pictures are fine: portraits, buildings, logos. The result is a reason to look, not an accusation.
- The date is when the file was uploaded, not when the photo was taken. An old photo uploaded again looks new.
- Camera data (EXIF) and content credentials (C2PA) are inside the file, so they are always `not_read`. Reading them would mean copying publishers' pictures.
- No search by image, for the same reason. To check one, open the story and search from there.
- Video is not covered. Feeds rarely give it.
- The same photo saved as another file, or used by another outlet, has another fingerprint.
- Stories read before this was added show `unknown` until the outlet edits them.

## Images in meme briefs (`brief-images-v1`)

When a feed is recorded as `licensed`, `owned` or `cc0`, its image URL is kept in `story.rights.image` and offered in `MemeBrief.images.usable`. The feed's rights are checked again when the brief is built, so a story whose recorded rights are withdrawn stops offering its image. For every other feed the image URL is discarded at normalisation, after its date and fingerprint are read. All briefs also carry `images.searches`: Openverse and Wikimedia Commons links limited to CC0 or public-domain results. Search terms never include people's names. BiasLens does not fetch or store the results.
