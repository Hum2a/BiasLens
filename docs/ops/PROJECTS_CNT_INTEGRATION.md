# Projects CNT integration (PRJ-5922, PRJ-5923, PRJ-5924, PRJ-5925, PRJ-5926, PRJ-5927, PRJ-5928)

- **Versions:** `projects-cnt-v1`, `projects-cnt-auth-v1`, `projects-queue-view-v1`, `projects-cnt-backfill-v1` (`packages/shared/src/projectsCnt.ts`).
- **API:** admin `GET /api/v1/admin/projects/cnt/policy` (scopes/rotation/contracts) and `GET /api/v1/admin/projects/queue-view` (calendar read model from live claims/artifacts).
- **CLI/report:** `npm run cnt:backfill` (`scripts/projects-cnt-backfill.ts`) over `fixtures/evals/projects-cnt-backfill.json` writes `docs/ops/PROJECTS_CNT_BACKFILL_REPORT.md`.
- **External dependency:** actual Projects workspace API write calls require Projects credentials; this build ships deterministic adapter contracts, idempotent records, sync/linkage logic and dry-run/read models with zero external writes.

## Draft creation & idempotency (PRJ-5922)

`createCntDraft` builds a `CntRecord` from handoff refs (`handoffId`, `briefId`, `storyId`, `clusterId`, `claimId`, `agent`, `caption`, rights flags, target slot). `cntId = cnt_<hash(handoffId)>`, `idempotencyKey = cnt:handoff:<handoffId>`; repeat handoff returns `created:false, duplicate:true` with the existing record (duplicate handoff never duplicates CNT). Record includes self/Projects/story/cluster/brief/claim links, rights flags, copy fields and timestamps.

## Status and copy sync (PRJ-5923, PRJ-5924)

`syncCntStatus` follows `CNT_ALLOWED_TRANSITIONS` (`draft→scheduled/failed`, `scheduled→posted/failed`, `posted` terminal, `failed→draft/scheduled`), stamps `updatedAt/syncedAt` and failure reasons, sets `postedAt` on posted, and refuses transitions when `manualEditedAt` is set (`conflict:true, reason:"manual_edit_conflict"`) so manual CNT edits are not silently overwritten unless explicit `force`. `syncCntCopy` pushes final caption/long-description/alt-text with version; older `version < captionVersion` returns `version_mismatch` conflict, manual edit also conflicts, success stores final copy + `captionVersion` + `copySyncedAt`. `detectCntCopyDrift(record, posted)` reports differing fields and version mismatch; `markCntManualEdit` marks manual edits.

## Bidirectional traceability (PRJ-5925)

`buildCntLinkIndex`/`resolveCntTraceability` index by `cntId`, story, cluster, brief and claim. From a CNT, story/cluster/brief/claim/agent resolve; from a story/cluster/brief/claim, matching CNT ids resolve. `links` on each record mirror API paths.

## Queue/calendar read model (PRJ-5926)

`buildProjectsQueueView({claims, cns, cooldowns, now, claimsAsOf, maxStaleMinutes})` combines active claims, CNT drafts/scheduled records and active cooldowns into upcoming slots (`claimIds`, `cntIds`, `doubleBooked`, `cooldownConflicts`), cooldown state, totals; data is timestamped with `generatedAt`/`asOf` and marks `stale` + `staleReason` when claims snapshot is missing/older than max stale minutes (default 15). Admin endpoint builds it from live store claims/artifacts.

## Least-privilege Projects credential (PRJ-5927)

`PROJECTS_CNT_ALLOWED_SCOPES = ["cnt:create","cnt:update","cnt:read"]`. `validateProjectsCredentialScopes` rejects any other scope (e.g. broad Projects admin/delete); `canProjectsCredentialPerform` allows only CNT actions and denies unrelated writes (`projects:delete` false). `buildProjectsServiceCredential` stores only credential metadata/vault ref (`vault://biaslens/projects-cnt`), never secrets. `rotateProjectsCredential` creates new id/scopes, deactivates previous, records audit `{at, previousCredentialId, nextCredentialId, reason, vaultRef}`; rotation policy recommends vault storage, quarterly/compromise rotation, no secret commits.

## Historical post backfill (PRJ-5928)

`planProjectsCntBackfill({posts, stories, minConfidence=0.6, ambiguityMargin=0.05})` matches only via exact `storyIdHint` or unique token-overlap above threshold with ambiguity margin; otherwise reports `no_confident_match`/`ambiguous_match`/`story_hint_not_found` with candidates. Report has matched/unmatched counts and `unmatchedRequiresApproval:true, neverGuess:true`. `createBackfillCntDrafts` materializes CNT drafts only for matched posts (and explicit `approvedUnmatchedPostIds`), skipping unmatched and duplicates. CLI report shows matched/unmatched counts.

## Limitations

- No live Projects API endpoint/credential in this environment: adapter contracts/payloads and read models are deterministic/offline; wiring actual HTTP writes/vault secret storage is deployment follow-up.
- Backfill fixtures are synthetic; real @unsolicited.lore.drops history needs export + Humza approval for unmatched items.
- Queue view uses current claims/artifacts; persisted CNT sync status/copy will populate once the Projects adapter runs.
