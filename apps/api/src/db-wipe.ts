/**
 * Safe BiasLens database wipe engine (D1 + Neon + optional R2 raw archive).
 *
 * Guarantees:
 * - Never drops tables, databases, or migration history (d1_migrations, schema_migrations).
 * - Never deletes backups/ (local or R2 backups/ prefix).
 * - Handles foreign keys in safe order (PRAGMA defer_foreign_keys = ON + child-first ordering).
 * - Reseeds the essential source registry (publishers + feeds) so the app stays operational.
 * - Defaults to dry-run and requires explicit target + confirmation to execute.
 */
import { SOURCE_REGISTRY_SEED, type SourceRegistry } from "@biaslens/shared";
import type { D1Like } from "./d1";

export type WipeTarget = "local" | "preview" | "staging" | "production";

export const PROTECTED_TABLES = new Set([
  "d1_migrations",
  "schema_migrations",
  "_cf_KV",
  "_cf_METADATA",
]);

export const NEON_DATA_TABLES = [
  "neon_raw_archive_links",
  "neon_cluster_articles",
  "neon_stories",
  "neon_clusters",
  "neon_fetch_attempts",
  "neon_ingestion_runs",
  "neon_feed_states",
  "neon_raw_archive",
  "neon_meta",
] as const;

/**
 * Child-before-parent deletion order for D1 tables so FK constraints stay satisfied
 * even when PRAGMA foreign_keys = ON. Any additional user tables discovered dynamically
 * are wiped before publishers/feeds.
 */
export const PREFERRED_DELETE_ORDER = [
  "picture_first_seen",
  "story_versions",
  "ranking_snapshot_parts",
  "ranking_snapshots",
  "read_model_edition_rows",
  "read_model_editions",
  "cluster_articles",
  "cluster_versions",
  "update_events",
  "cluster_merges",
  "cluster_cannot_links",
  "raw_archive_links",
  "scores",
  "claims",
  "claim_reviews",
  "feedback",
  "handoffs",
  "corrections",
  "content_reports",
  "source_suggestions",
  "agent_tasks",
  "review_decisions",
  "label_overrides",
  "meme_artifacts",
  "meme_outcomes",
  "meme_jobs",
  "meme_fingerprints",
  "shared_queue_events",
  "shared_queues",
  "webhook_deliveries",
  "events",
  "subscriptions",
  "breaking_alerts",
  "incident_updates",
  "incidents",
  "outlet_appeals",
  "source_quarantines",
  "source_registry_revisions",
  "moderation_events",
  "audit_events",
  "api_key_usage",
  "admin_mfa",
  "agent_strikes",
  "meme_performance",
  "weight_proposals",
  "api_keys",
  "idempotency_keys",
  "daily_usage",
  "agent_cost_events",
  "agent_job_kills",
  "ai_cost_events",
  "reputation_resets",
  "dsar_requests",
  "ingest_dlq",
  "fetch_attempts",
  "ingestion_runs",
  "raw_archive",
  "usage_runs",
  "usage_alerts",
  "usage_ledger",
  "runtime_settings",
  "articles",
  "story_clusters",
  "feeds",
  "publishers",
];

export interface TableWipePlan {
  table: string;
  rows: number;
}

export interface WipePlan {
  target: WipeTarget;
  d1Tables: TableWipePlan[];
  totalD1Rows: number;
  /** Conservative estimate including secondary index + trigger writes (~2x row count + reseed). */
  estimatedD1Writes: number;
  reseedPublishers: number;
  reseedFeeds: number;
  neonTables: string[];
  includeR2: boolean;
  r2PrefixProtected: string;
  warnings: string[];
}

export interface NeonExecutor {
  query(sql: string): Promise<{ rows?: Record<string, unknown>[] }>;
}

export interface R2WipeAdapter {
  listKeys(): Promise<string[]>;
  deleteKeys(keys: string[]): Promise<number>;
}

export function expectedConfirmPhrase(target: WipeTarget): string {
  return `WIPE ${target}`;
}

export function isProtectedR2Key(key: string): boolean {
  const normalized = key.replace(/^\/+/, "");
  return normalized === "backups" || normalized.startsWith("backups/");
}

export async function listWipeableD1Tables(db: D1Like): Promise<string[]> {
  const res = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name`)
    .all<{ name: string }>();
  const names = (res.results ?? [])
    .map((r) => r.name)
    .filter((name) => !PROTECTED_TABLES.has(name) && !name.startsWith("articles_fts"));

  const rank = new Map(PREFERRED_DELETE_ORDER.map((t, i) => [t, i]));
  return names.sort((a, b) => {
    const ra = rank.get(a) ?? PREFERRED_DELETE_ORDER.length - 5;
    const rb = rank.get(b) ?? PREFERRED_DELETE_ORDER.length - 5;
    if (ra !== rb) return ra - rb;
    return a.localeCompare(b);
  });
}

export async function buildWipePlan(opts: {
  target: WipeTarget;
  db: D1Like;
  hasNeon?: boolean;
  includeR2?: boolean;
  registry?: SourceRegistry;
}): Promise<WipePlan> {
  const registry = opts.registry ?? SOURCE_REGISTRY_SEED;
  const tables = await listWipeableD1Tables(opts.db);
  const d1Tables: TableWipePlan[] = [];
  let totalD1Rows = 0;

  for (const table of tables) {
    const r = await opts.db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).all<{ n: number }>();
    const rows = Number(r.results?.[0]?.n ?? 0);
    d1Tables.push({ table, rows });
    totalD1Rows += rows;
  }

  const reseedPublishers = registry.publishers.length;
  const reseedFeeds = registry.feeds.length;
  // Every deleted row counts as a D1 write (plus index/trigger overhead), plus reseeded publishers & feeds.
  const estimatedD1Writes = totalD1Rows * 2 + reseedPublishers + reseedFeeds;

  const warnings: string[] = [];
  warnings.push(
    `Mass DELETEs in Cloudflare D1 count every deleted row (plus index/trigger updates) as D1 writes. Estimated D1 writes: ~${estimatedD1Writes.toLocaleString("en-US")}.`,
  );
  if (estimatedD1Writes >= 50_000) {
    warnings.push(
      `Estimated writes (${estimatedD1Writes.toLocaleString("en-US")}) meet or exceed the 50,000/day free-tier gate budget (D1 free limit: 100,000/day). Consider wiping during low usage or using --allow-over-budget.`,
    );
  }
  if (opts.target === "production") {
    warnings.push("Target is PRODUCTION. All live stories, clusters, rankings, editions and logs will be emptied.");
  }

  return {
    target: opts.target,
    d1Tables,
    totalD1Rows,
    estimatedD1Writes,
    reseedPublishers,
    reseedFeeds,
    neonTables: opts.hasNeon ? [...NEON_DATA_TABLES] : [],
    includeR2: Boolean(opts.includeR2),
    r2PrefixProtected: "backups/",
    warnings,
  };
}

export async function reseedSourceRegistry(db: D1Like, registry: SourceRegistry = SOURCE_REGISTRY_SEED, nowIso = new Date().toISOString()): Promise<{ publishers: number; feeds: number }> {
  for (const p of registry.publishers) {
    await db
      .prepare(
        `INSERT INTO publishers (id,name,homepage,ownership,ownership_type,region,language,verticals_json,trust_tier,attribution_text,notes,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, homepage=excluded.homepage, ownership=excluded.ownership, ownership_type=excluded.ownership_type,
           region=excluded.region, language=excluded.language, verticals_json=excluded.verticals_json, trust_tier=excluded.trust_tier,
           attribution_text=excluded.attribution_text, notes=excluded.notes, updated_at=excluded.updated_at`,
      )
      .bind(
        p.id, p.name, p.homepage, p.ownership ?? "", p.ownershipType ?? "unknown", p.region ?? "GLOBAL",
        p.language ?? "en", JSON.stringify(p.verticals ?? []), p.trustTier ?? 3, p.attributionText, p.notes ?? null, nowIso, nowIso,
      )
      .run();
  }
  for (const f of registry.feeds) {
    await db
      .prepare(
        `INSERT INTO feeds (id,source_id,kind,url,enabled,requires_key,key_env,cadence_minutes,priority,licence_status,paywall,excerpt_limit,image_rights,attribution_text,tos_url,tos_checked_at,robots_status,region,language,query,notes,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET source_id=excluded.source_id, kind=excluded.kind, url=excluded.url, enabled=excluded.enabled,
           requires_key=excluded.requires_key, key_env=excluded.key_env, cadence_minutes=excluded.cadence_minutes, priority=excluded.priority,
           licence_status=excluded.licence_status, paywall=excluded.paywall, excerpt_limit=excluded.excerpt_limit, image_rights=excluded.image_rights,
           attribution_text=excluded.attribution_text, tos_url=excluded.tos_url, tos_checked_at=excluded.tos_checked_at, robots_status=excluded.robots_status,
           region=excluded.region, language=excluded.language, query=excluded.query, notes=excluded.notes, updated_at=excluded.updated_at`,
      )
      .bind(
        f.id, f.sourceId, f.kind, f.url, f.enabled ? 1 : 0, f.requiresKey ? 1 : 0, f.keyEnv ?? null,
        f.cadenceMinutes ?? 15, f.priority ?? 3, f.licenceStatus ?? "unknown", f.paywall ? 1 : 0,
        f.excerptLimit ?? 280, f.imageRights ?? "none", f.attributionText, f.tosUrl ?? null,
        f.tosCheckedAt ?? null, f.robotsStatus ?? "pending", f.region ?? "GLOBAL", f.language ?? "en",
        f.query ?? null, f.notes ?? null, nowIso, nowIso,
      )
      .run();
  }
  return { publishers: registry.publishers.length, feeds: registry.feeds.length };
}

export interface WipeExecutionResult {
  executed: boolean;
  dryRun: boolean;
  plan: WipePlan;
  d1RowsDeleted: number;
  neonTruncated: boolean;
  r2Deleted: number;
  r2SkippedProtected: number;
  reseeded: { publishers: number; feeds: number } | null;
}

export async function executeWipe(opts: {
  target: WipeTarget;
  db: D1Like;
  neon?: NeonExecutor | null;
  r2?: R2WipeAdapter | null;
  includeR2?: boolean;
  yes?: boolean;
  confirm?: string;
  registry?: SourceRegistry;
}): Promise<WipeExecutionResult> {
  const plan = await buildWipePlan({
    target: opts.target,
    db: opts.db,
    hasNeon: Boolean(opts.neon),
    includeR2: Boolean(opts.includeR2),
    registry: opts.registry,
  });

  if (!opts.yes) {
    return { executed: false, dryRun: true, plan, d1RowsDeleted: 0, neonTruncated: false, r2Deleted: 0, r2SkippedProtected: 0, reseeded: null };
  }

  const expected = expectedConfirmPhrase(opts.target);
  if (opts.confirm !== expected) {
    throw new Error(`Confirmation mismatch: pass --confirm "${expected}" (or type "${expected}" at the prompt).`);
  }

  let d1RowsDeleted = 0;
  try {
    await opts.db.prepare("PRAGMA foreign_keys = OFF").run();
  } catch {
    // Fall back to explicit circular FK clearing below.
  }
  try {
    await opts.db.prepare("UPDATE articles SET cluster_id = NULL, duplicate_of = NULL").run();
  } catch {
    // Table may be empty or lack column.
  }

  try {
    for (const t of plan.d1Tables) {
      if (t.rows === 0) continue;
      await opts.db.prepare(`DELETE FROM "${t.table}"`).run();
      d1RowsDeleted += t.rows;
    }
  } finally {
    try {
      await opts.db.prepare("PRAGMA foreign_keys = ON").run();
    } catch {
      // Ignore if driver doesn't support PRAGMA toggle.
    }
  }

  const reseeded = await reseedSourceRegistry(opts.db, opts.registry ?? SOURCE_REGISTRY_SEED);

  let neonTruncated = false;
  if (opts.neon) {
    const existingRes = await opts.neon.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'neon_%'`,
    );
    const existing = (existingRes.rows ?? []).map((r) => String(r.tablename)).filter((n) => (NEON_DATA_TABLES as readonly string[]).includes(n));
    if (existing.length > 0) {
      const quoted = existing.map((t) => `"${t}"`).join(", ");
      await opts.neon.query(`TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE`);
      neonTruncated = true;
    }
  }

  let r2Deleted = 0;
  let r2SkippedProtected = 0;
  if (opts.includeR2 && opts.r2) {
    const allKeys = await opts.r2.listKeys();
    const safeKeys: string[] = [];
    for (const k of allKeys) {
      if (isProtectedR2Key(k)) r2SkippedProtected++;
      else safeKeys.push(k);
    }
    if (safeKeys.length > 0) {
      r2Deleted = await opts.r2.deleteKeys(safeKeys);
    }
  }

  return {
    executed: true,
    dryRun: false,
    plan,
    d1RowsDeleted,
    neonTruncated,
    r2Deleted,
    r2SkippedProtected,
    reseeded,
  };
}
