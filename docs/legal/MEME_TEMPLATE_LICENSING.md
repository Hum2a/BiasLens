# Meme template & image licensing provenance register (PRJ-6163)

- **Version:** `meme-templates-v1` (`packages/shared/src/memeTemplates.ts`, public `GET /api/v1/meme-templates`).
- **Policy:** only owned, licensed, public-domain or CC0 templates/assets may be shipped or published. Every shipped template must carry a provenance record: id, name, kind (`layout`/`image_asset`/`texture`), provenance (`owned`/`licensed`/`public_domain`/`cc0`/`stock_licensed`), licence, source, author, acquisition date, expiry (`null` = perpetual), commercial-use permission and attribution requirement.

## Shipped register (all 11 records carry provenance)

| Template | Kind | Provenance | Licence | Commercial use | Expiry |
| --- | --- | --- | --- | --- | --- |
| `headline-remix`, `two-panel-pov`, `reaction-caption`, `before-after`, `lore-card`, `tier-list`, `chart`, `long-description` | layout | owned | BiasLens original layout (MIT) | yes | none |
| `halftone-pattern-cc0`, `paper-grain-cc0` | texture | cc0 | CC0-1.0 | yes | none |
| `speech-bubble-cc0` | image_asset | cc0 | CC0-1.0 | yes | none |

No film/TV/news stills, publisher images or unlicensed stock assets are shipped. User-supplied images must be their own or appropriately licensed; the brief never auto-embeds third-party imagery.

## Publish gate

`evaluateTemplatePublishable(template, now)` returns `publishable: false` with reasons when any of the following holds:

- no provenance record (unknown template id) or provenance `unknown`/`unlicensed`
- missing licence or missing source
- status `expired`, `quarantined` or `unknown`
- `expiresAt` is in the past (licence term ended)
- `allowedCommercialUse` is false
- attribution required but no author recorded

Expired, unknown or unlicensed templates cannot be published: `evaluateTemplatePublishable` returns `publishable: false` with the reasons above and brief/caption surfaces drop them.

`filterPublishableTemplates(ids, now)` is applied in `buildMemeBrief` so `suggestedFormats` only ever contains publishable templates; unknown or expired ids are dropped rather than suggested. `auditMemeTemplateRegistry` reports `allHaveProvenanceRecord`, publishable/blocked counts and per-template block reasons.

## Verification

`GET /api/v1/meme-templates` returns the register with `allHaveProvenanceRecord: true`, `blocked: []`, counts (total/publishable/withProvenanceRecord) and publishability per template. Tests (`apps/api/test/template-coverage-dr-outage-analytics.test.ts`) assert 100% provenance coverage, that an expired template and an unknown/unlicensed template are blocked with reasons, that unknown/expired ids are filtered out of publishable format lists, that brief `suggestedFormats` only contain publishable templates, and the API audit output.
