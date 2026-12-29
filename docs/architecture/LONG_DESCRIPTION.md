# Long-description generator inputs spec for @unsolicited.lore.drops (PRJ-5890)

- **Version:** `long-description-v1` (`packages/shared/src/longDescription.ts`, `buildLongDescription`); exposed as `longDescription` on full MemeBriefs and handoff payloads; compact pick briefs omit it.
- **Purpose:** standardise long descriptions/captions for the @unsolicited.lore.drops style instead of ad-hoc agent prose: consistent inputs, required source receipts and hashtag discipline.

## Inputs

`buildLongDescription(input)` accepts:

- **Story dossier:** `headline`, optional `excerpt` (metadata-only, capped), `sourceName`, canonical `sourceUrl`, `topics`.
- **Angle:** `{ id, label, description? }` from the brief's recommended angle.
- **Meme text:** optional `memeText` (editor caption/line).
- **Entities:** metadata NER `{ name, type }` (persons are masked in generated text; only non-person entities feed hashtags).
- **Source links:** optional extra `{ label, url }` citations; the original `sourceUrl` is always included in `receipts`/`sourceLinks` first.
- **Hashtags:** optional pre-ranked tags from `discoverability` (banned-checked and capped), plus `maxHashtags` (default and max 5).

## Output sections (`sections`, fixed order `hook -> lore -> receipts -> hashtags`)

- **`hook`:** angle label/description + the (name-masked) headline + optional meme line; starts with the angle so the post leads with framing contrast.
- **`lore`:** excerpt context + key non-person/organisation entities + topics; falls back to an honest "no extra context" note if none supplied.
- **`receipts`:** source name and every source link (`Label — URL`), plus the receipts rule: quote the headline with attribution, link back to the original, no publisher images. `sourceLinks[]` is returned as structured data and always includes the original source URL.
- **`hashtags`:** requested/suggested hashtags filtered through `isHashtagAllowed` and capped at `maxHashtags` (<=5); never converts personal names into hashtags; defaults to `#news` if nothing safe matches.

## Safety and provenance

- `generated: true`, `label: "generated_long_description"`, `captionSafetyNote` explains personal names are replaced with `[name omitted]` so automated posts stay within caption guardrails; verify facts/attribution before posting.
- `inputsUsed[]` lists the input classes; `provenance { version, spec: "hook -> lore -> receipts -> hashtags", computedAt }`.

## Style examples

**Example 1 - framing contrast (politics):**

```
Angle: Same story, different headlines — show how outlets framed the same story differently.
Hook: "Chancellor unveils budget with tax changes for working families" — the framing is the meme.
Lore: Westminster budget coverage; key context: Bank of England (org), working families (topic). Topics: politics, business.
Receipts: Source: BBC News — https://bbc.co.uk/news/... ; Guardian Like — https://theguardian.com/...
Hashtags: #ukpolitics #ukeconomy #politics #business #uknews
```

**Example 2 - deadpan absurdity (weird):**

```
Angle: Deadpan absurdity — play the straight headline against an everyday reaction.
Hook: "Village elects cat as honorary mayor" — no notes, just the headline.
Lore: Residents of a small village elected a cat as honorary mayor; keep lore limited to the linked source.
Receipts: Source: BBC News — https://bbc.co.uk/news/...
Hashtags: #uknews #culture #memes
```

**Example 3 - lore drop (fandom/entertainment):**

```
Angle: Lore drop — lean into fandom knowledge with a deep-cut reference while staying accurate.
Hook: "Anime studio confirms sequel season after record finale" — for the canon-watchers.
Lore: Studio announcement and finale context; entities/topics from the dossier only.
Receipts: Source: BBC News — https://bbc.co.uk/news/... ; link back to the original article.
Hashtags: #anime #culture #uknews
```

**Tests:** `apps/api/test/handoff-caption-remix-deeplink-longdesc.test.ts` verifies the four sections, source links present in receipts/sourceLinks, hashtag banned-check/cap, personal-name masking, schema validation in full brief/handoff and compact stripping.
