# ADR: Cloudflare resources as code — Wrangler config + scripts (PRJ-6129)

- **Decision:** **A) Wrangler config (`apps/api/wrangler.toml`, migrations) + idempotent bootstrap scripts** for v1. Terraform/Pulumi (B/C) deferred until account resources/environments outgrow scripts.
- **Version:** `cloudflare-iac-v1` (`CLOUDFLARE_IAC_ADR`, `planCloudflareBootstrap`, `diffCloudflareConfig` in `packages/shared/src/cloudflareIaC.ts`; `scripts/cf-bootstrap.ts`, `npm run cf:bootstrap`).
- **Reviewed in PR:** `wrangler.toml`/migrations/desired resource list changes are diff-reviewed in PRs via `diffCloudflareConfig`.

## Options considered

| Option | Pros | Cons | Selected |
| --- | --- | --- | --- |
| A. Wrangler config + scripts | Native Cloudflare support, no remote state backend, fits free-tier/solo v1 | Manual drift detection, script maintenance as resources grow | **Yes** |
| B. Terraform Cloudflare provider | Declarative state/diff, multi-provider | Remote state/secrets handling, heavier for tiny v1 | Deferred |
| C. Pulumi | TypeScript DSL | State/secrets overhead | No |

Migration trigger: adopt Terraform when resource/environment count outgrows scripts (e.g. >10 environments/resources or multi-account).

## Bootstrap plan

`planCloudflareBootstrap({env, desired, existing})` compares desired resources (`STAGING_DESIRED_RESOURCES`: D1 `biaslens-db-staging`, R2 `biaslens-raw-staging`, KV `biaslens-config-staging`, Queue `biaslens-pipeline-staging`, Worker `biaslens-staging`) against inventory; returns deterministic `create`/`noop` actions with idempotent wrangler commands (e.g. `wrangler d1 create ... --env staging`), `orphans` (reported, never auto-destroyed), `inventoryMatchesAccount`, and confirms rerunning with created resources yields all noops (`creates:0`). Dry-run plan is printed by `npm run cf:bootstrap`; actual creation requires Cloudflare credentials (external operator step).

## Secrets & drift

Secrets are **never** written to repo/state/plan (`secretsWritten:false`); use `wrangler secret put`/vault. Secrets policy documented in `CLOUDFLARE_IAC_ADR.secretsPolicy`. Inventory should be refreshed against account and compared in PRs; drift is detected by rerunning plan.

## Limitations

Actual Cloudflare account creation/inventory listing requires `CLOUDFLARE_API_TOKEN`/account access not available in this environment; script is dry-run planner only. Staging resource IDs/secrets are operator-provided, never committed.
