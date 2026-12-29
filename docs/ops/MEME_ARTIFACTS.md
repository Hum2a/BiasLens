# Meme jobs, artifacts and headline/cluster lineage (PRJ-6059)

- **Version:** `meme-artifact-v1` / `meme-job-v1` (`packages/shared/src/memeArtifact.ts`); migration `0031_meme_jobs_artifacts`.
- **Purpose:** model generated meme output as a reproducible, moderateable, shareable artifact traceable to source headlines/clusters without implying publisher endorsement.

## Data model

`meme_jobs`: `job_id`, `story_id`, `cluster_id`, `agent`, `template_id`, `status` (`queued|running|completed|failed`), `artifact_id`, `error`, `created_at`, `completed_at`.
`meme_artifacts`: `artifact_id`, `job_id`, `story_id`, `cluster_id`, `brief_id`, `claim_id`, `template_id`, `template_version`, `input_story_ids_json`, `input_cluster_ids_json`, `caption`, `caption_variant_id`, `caption_style`, `model_version`, `r2_keys_json`, `width`, `height`, `moderation_status` (`pending|approved|rejected|quarantined`), `moderation_reason`, `licence_json`, `attribution`, `source_url`, `agent`, `created_at`, `updated_at`, `expires_at`.

Artifact creation validates input (`MemeArtifactInputSchema`, Zod):
- `storyId` (`st_...`) required; story must exist/not takedown/quarantined; optional `clusterId` must match story's cluster (400 `CLUSTER_MISMATCH` otherwise) and cluster must exist; `briefId` (`br_...`) / `claimId` (`clm_...`) optional.
- `templateId` (safe id), `templateVersion` default `"1.0"`, `caption` (1..1000), `captionVariantId`/`captionStyle`, `modelVersion` default `"deterministic-v1"`.
- `r2Keys` optional array (max 20) of safe bucket keys (`^[A-Za-z0-9._/-]+$`, no `..`), dimensions width/height 64..4096.
- `licence {templateLicence, sourceAttribution, sourceUrl?, rightsNote?}`, `attribution` required, optional `sourceUrl`, `sourceStoryIds[]` max 50, `expiryDays` 1..90 (default 30).
- IDs deterministic from payload/time/agent: `jobId = mj_<16hex>`, `artifactId = ma_<16hex>`; duplicate artifact -> 409 `ARTIFACT_EXISTS`; expiry `expiresAt = createdAt + expiryDays`.

Lineage captures `inputStoryIds` (story + cluster members + extra source stories), `inputClusterIds`, brief/claim ids, source story title/url/sourceId/attribution, cluster representative/member/source counts and bundle link, template/version, caption/variant/style, model version, licence/attribution/sourceUrl, expiry flag and explicit warning that source attribution does not imply publisher endorsement.

## Endpoints

| Endpoint | Auth | Behaviour |
| --- | --- | --- |
| `POST /api/v1/meme-artifacts` | `handoff:write` or `admin` (401/403) | Validates/creates job + artifact, saves both, audits `meme.artifact_created` (ids/template/model/moderation/r2KeyCount only; no secrets), returns 201 `{version, job, artifact (public view), lineage}` |
| `GET /api/v1/meme-artifacts/:id` | public | Returns artifact public view + lineage + moderation state; 404 unknown or rejected/quarantined artifact |
| `GET /api/v1/meme-artifacts?storyId=&clusterId=&status=&limit=` | public | Lists visible (not rejected/quarantined) artifacts, newest first, limit max 200; validates status/limit |
| `GET /api/v1/stories/:id/meme-artifacts` | public | List visible artifacts for a story |
| `POST /api/v1/admin/meme-artifacts/:id/moderate` | `admin` | Body `{status: pending|approved|rejected|quarantined, reason?}`; updates status/reason/updatedAt, audits `meme.artifact_moderated` (previous/status/reason); returns updated artifact + lineage |

**Public view redaction:** `r2Keys` are stored in the artifact model but public responses replace them with `r2KeyCount`, `hasStorage` and never list bucket keys (private R2 keys are not public URLs). Captions should follow the normal no-personal-names automated caption rules.

## Limits / gaps

- Job lifecycle creates a completed job at artifact registration; no async rendering worker/queue yet (deterministic/free-tier v1; no paid model calls).
- No hard delete/purge endpoint yet; expiry is reported (`expired`) and retention/DSAR erasure should prune artifact rows in a future sweep.
- R2 object bytes are not uploaded by this API; `r2Keys` records expected keys for reproducible lineage.
- **Tests:** `apps/api/test/meme-leaderboard-artifacts.test.ts` covers schema validation/deterministic ids/public redaction/expiry, API auth/validation/404/409, create/get/list/story filter, moderation approve/reject visibility + audit, migration/docs/changelog.
