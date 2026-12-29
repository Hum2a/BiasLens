/**
 * Cloudflare resources-as-code decision + deterministic bootstrap planner
 * (PRJ-6129). Decision: Wrangler config + scripts (A) in v1; Terraform/Pulumi later
 * when account resources outgrow scripts. Secrets never in state/repo.
 */
export const CLOUDFLARE_IAC_VERSION = "cloudflare-iac-v1";

export const CLOUDFLARE_IAC_ADR = {
  version: CLOUDFLARE_IAC_VERSION,
  decision: "A_wrangler_config_and_scripts",
  options: [
    { id: "A", name: "Wrangler config + bootstrap scripts", selected: true, pros: ["native Cloudflare support", "no extra state backend", "fits free tier/solo ops"], cons: ["manual drift detection", "script maintenance as resources grow"] },
    { id: "B", name: "Terraform Cloudflare provider", selected: false, pros: ["declarative state/diff", "multi-provider"], cons: ["remote state/secrets handling", "heavier for tiny v1"] },
    { id: "C", name: "Pulumi", selected: false, pros: ["TypeScript DSL"], cons: ["state/secrets management overhead"] },
  ],
  rationale: "v1 has few resources (D1, R2, worker, route); Wrangler config is versioned in PRs and bootstrap scripts create staging resources idempotently. Revisit Terraform when resource count/accounts grow.",
  secretsPolicy: "Never store secrets/tokens in repo or state; wrangler secret put/vault only; API keys hashed in D1.",
  migrationTrigger: "Adopt Terraform (B) when staging+production resources or environments outgrow Wrangler config/scripts (e.g. >10 environments/resources or multi-account).",
  configReview: "wrangler.toml/migrations changes reviewed in PR; bootstrap plan diff attached to PR.",
};

export interface DesiredCloudflareResource {
  env: "preview" | "staging" | "production";
  type: "d1" | "r2" | "kv" | "queue" | "worker" | "route";
  name: string;
  description?: string;
}

export interface ExistingCloudflareResource {
  env: string;
  type: string;
  name: string;
  id?: string;
}

export const STAGING_DESIRED_RESOURCES: DesiredCloudflareResource[] = [
  { env: "staging", type: "d1", name: "biaslens-db-staging", description: "Staging D1 database for migrations/tests" },
  { env: "staging", type: "r2", name: "biaslens-raw-staging", description: "Staging raw metadata archive bucket" },
  { env: "staging", type: "kv", name: "biaslens-config-staging", description: "Staging KV flags/pointers/kill switches" },
  { env: "staging", type: "queue", name: "biaslens-pipeline-staging", description: "Staging pipeline queue (future queue mode)" },
  { env: "staging", type: "worker", name: "biaslens-staging", description: "Staging Worker service" },
];

function commandFor(r: DesiredCloudflareResource): string {
  const envFlag = r.env === "production" ? "" : ` --env ${r.env}`;
  if (r.type === "d1") return `wrangler d1 create ${r.name}${envFlag}`;
  if (r.type === "r2") return `wrangler r2 bucket create ${r.name}${envFlag}`;
  if (r.type === "kv") return `wrangler kv namespace create ${r.name}${envFlag}`;
  if (r.type === "queue") return `wrangler queues create ${r.name}${envFlag}`;
  if (r.type === "worker") return `wrangler deploy --config apps/api/wrangler.toml${envFlag}`;
  return `wrangler routes add ${r.name}${envFlag}`;
}

export interface CloudflareBootstrapPlan {
  version: string;
  generatedAt: string;
  env: string;
  dryRun: true;
  decision: string;
  actions: { action: "create" | "noop"; type: string; name: string; command: string; reason: string }[];
  creates: number;
  noops: number;
  orphans: ExistingCloudflareResource[];
  inventoryMatchesAccount: boolean;
  secretsWritten: false;
  secretsPolicy: string;
  configDiffReviewedInPr: true;
  notes: string[];
}

/** Plan idempotent staging/preview/production resource bootstrap from desired vs existing inventory. */
export function planCloudflareBootstrap(input: {
  env?: string;
  desired: DesiredCloudflareResource[];
  existing: ExistingCloudflareResource[];
  now?: Date;
}): CloudflareBootstrapPlan {
  const env = input.env ?? input.desired[0]?.env ?? "staging";
  const desired = input.desired.filter((r) => r.env === env);
  const existing = input.existing.filter((r) => r.env === env);
  const key = (r: { type: string; name: string }) => `${r.type}|${r.name}`;
  const existingKeys = new Set(existing.map(key));
  const desiredKeys = new Set(desired.map(key));
  const actions = desired
    .slice()
    .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name))
    .map((r) => {
      const present = existingKeys.has(key(r));
      return present
        ? { action: "noop" as const, type: r.type, name: r.name, command: commandFor(r), reason: "resource already present; no create needed (idempotent)" }
        : { action: "create" as const, type: r.type, name: r.name, command: commandFor(r), reason: "desired resource missing from inventory; run bootstrap command (dry-run plan only)" };
    });
  const orphans = existing.filter((r) => !desiredKeys.has(key(r)));
  const creates = actions.filter((a) => a.action === "create").length;
  const noops = actions.filter((a) => a.action === "noop").length;
  return {
    version: CLOUDFLARE_IAC_VERSION,
    generatedAt: (input.now ?? new Date()).toISOString(),
    env,
    dryRun: true,
    decision: CLOUDFLARE_IAC_ADR.decision,
    actions,
    creates,
    noops,
    orphans,
    inventoryMatchesAccount: creates === 0 && orphans.length === 0,
    secretsWritten: false,
    secretsPolicy: CLOUDFLARE_IAC_ADR.secretsPolicy,
    configDiffReviewedInPr: true,
    notes: [
      "Bootstrap plan is deterministic/idempotent: rerunning with created resources yields all noops and empty creates.",
      "No secrets are written by bootstrap; use wrangler secret put/vault separately.",
      "Orphan resources are reported, never destroyed automatically.",
    ],
  };
}

/** Compare two config/inventory snapshots for PR diff review. */
export function diffCloudflareConfig(previous: DesiredCloudflareResource[], next: DesiredCloudflareResource[]): { added: DesiredCloudflareResource[]; removed: DesiredCloudflareResource[]; unchanged: DesiredCloudflareResource[]; changed: boolean } {
  const k = (r: DesiredCloudflareResource) => `${r.env}|${r.type}|${r.name}`;
  const p = new Map(previous.map((r) => [k(r), r]));
  const n = new Map(next.map((r) => [k(r), r]));
  const added = next.filter((r) => !p.has(k(r)));
  const removed = previous.filter((r) => !n.has(k(r)));
  const unchanged = next.filter((r) => p.has(k(r)));
  return { added, removed, unchanged, changed: added.length > 0 || removed.length > 0 };
}
