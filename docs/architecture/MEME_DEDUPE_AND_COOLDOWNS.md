# Meme-level dedupe & cooldown windows (PRJ-5872, PRJ-5873)

## Meme fingerprint dedupe (`meme-dedupe-v1`, PRJ-5872)

- **Registry:** table `meme_fingerprints` (migration `0022_meme_fingerprints`): `fingerprint` PK, `cluster_id`, `story_id`, `agent`, `format`, `angle_key`, `caption_hash`, `handoff_id`, `created_at`. Admin inspection: `GET /api/v1/admin/memes/fingerprints?agent=&since=`.
- **Fingerprint inputs (`computeMemeFingerprint`):** story cluster + story id, agent, canonical format (explicit format or first suggested format), angle tags (first two brief angle ids, order-insensitive normalized `angleKey`), and `captionHash` = FNV-1a 64 hash of normalized caption (request `caption`, else first caption draft, else first hook template). Non-cryptographic hash used only for dedupe keys.
- **Near-duplicate rules (`findNearDuplicateMeme`, window `MEME_DEDUPE_WINDOW_HOURS` default 168h):**
  1. `same_fingerprint` — identical agent/format/angle/caption fingerprint (similarity 1);
  2. `same_format_caption` — same format + same normalized caption hash across different stories (same joke on another story, similarity 0.9);
  3. `same_cluster_angle_format` — same cluster + same angle tags + same format (re-rolled joke, similarity 0.85).
- **Enforcement:** `POST /api/v1/handoff` checks the registry before storing the handoff. A match returns **`409 DUPLICATE_MEME`** with `duplicate { reason, similarity, windowHours, priorPost }` and top-level `priorPost { handoffId, fingerprint, clusterId, storyId, agent, format, angleKey, createdAt }` referencing the prior submission. Successful handoffs register a new fingerprint and return `memeFingerprint { version, fingerprint, format, angleKey, captionHash }`.
- **Tests:** same cluster+angle+format twice → `DUPLICATE_MEME` with prior handoff id; same caption+format on a different cluster → `DUPLICATE_MEME`; different format allowed; after the dedupe window expires the submission is allowed; admin fingerprint listing.

## Cooldown windows (`cooldowns-v1`, PRJ-5873)

- **Policy (`resolveCooldownPolicy`):** enabled unless `COOLDOWNS_ENABLED=false`; entity window `COOLDOWN_ENTITY_HOURS` default **24h**, topic window `COOLDOWN_TOPIC_HOURS` default **12h**, format window `COOLDOWN_FORMAT_HOURS` default **6h**.
- **History:** per-agent claims (all statuses created inside window) plus registered meme fingerprints (handoffs); each event resolves topics from cluster/story and entity names from story NER entities; handoffs carry format.
- **Pick enforcement:** `POST /api/v1/pick` (authenticated agent) skips candidate stories whose topics or entities are in an active cooldown window from the agent's claim/handoff history. Response includes `cooldown { version, policy, skipped, skippedCandidates[{storyId, clusterId, matches[{kind,value,priorAt,expiresAt}]}], override }` only when something was skipped or an override was used. `assessCooldowns` returns matches per entity/topic/format with prior timestamp and expiry.
- **Handoff enforcement:** `POST /api/v1/handoff` blocks format repetition when the requested canonical format is on cooldown for that agent → **`409 COOLDOWN_ACTIVE`** with `cooldown { format, matches[], policy }` and `Retry-After`-style guidance.
- **Override:** pick/handoff accept `ignoreCooldown: true` **and** `cooldownReason` (≥5 chars). Missing flag with reason or flag without reason returns `400 VALIDATION_ERROR`. Every accepted override writes audit event `cooldown.override` (`endpoint`, `reason`, `format`, `requestId`, actor) and responses report `override { applied: true, reason, auditLogged: true }`; admins can trace via `GET /api/v1/admin/audit?action=cooldown.override` or by request id.
- **Tests:** two clusters sharing topic/entity: after claim, next pick skips the cooled cluster (`cooldown.skipped ≥ 1`), override without reason rejected, override with flag+reason returns the cooled story and writes `cooldown.override`; handoff same format within window → `409 COOLDOWN_ACTIVE`, override with reason succeeds and audits; after advancing clock past window cooldown clears.
