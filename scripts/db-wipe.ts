#!/usr/bin/env tsx
/**
 * Safe BiasLens database wipe CLI (D1 + Neon + optional R2 raw archive).
 *
 * Defaults to a DRY RUN that inspects tables, row counts, and estimated D1 writes.
 * Requires an explicit --target (production|preview|staging|local), --yes, AND
 * typed confirmation ("WIPE <target>") to actually delete anything.
 *
 * Never deletes backups/, databases, schema, or migration tables (d1_migrations, schema_migrations).
 * Reseeds the essential source registry (publishers + feeds) so the app stays operational.
 *
 * Usage:
 *   npm run db:wipe -- --target preview
 *   npm run db:wipe -- --target preview --yes
 *   npm run db:wipe -- --target production --yes --include-r2
 *   npm run db:wipe -- --target local --sqlite /path/to/local.sqlite --yes --confirm "WIPE local"
 */
import { createRequire } from "node:module";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { Client } from "pg";
import type { D1Like } from "../apps/api/src/d1";
import {
  executeWipe,
  expectedConfirmPhrase,
  isProtectedR2Key,
  type NeonExecutor,
  type R2WipeAdapter,
  type WipeTarget,
} from "../apps/api/src/db-wipe";

const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || "e6d408ebc85e159e6e22ee963641d342";
const D1_TARGET_IDS: Record<Exclude<WipeTarget, "local">, { id: string; name: string; searchId?: string }> = {
  production: { id: "27d52a71-621c-4486-87db-963229329ecd", name: "biaslens-db", searchId: "7122fe80-9385-47f2-a59b-501ba2698590" },
  staging: { id: "54e46e7a-91f9-4517-8ecf-964b4e57118e", name: "biaslens-db-staging" },
  preview: { id: "f42e5e10-c553-47d6-b94e-6eba05487fd9", name: "biaslens-db-preview" },
};

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function createRemoteD1Adapter(databaseId: string, token: string): D1Like {
  const runSql = async <T = Record<string, unknown>>(sql: string, params: unknown[]) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/d1/database/${databaseId}/query`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sql, params }),
    });
    const body = (await res.json()) as { success?: boolean; errors?: { message?: string }[]; result?: { results?: T[]; meta?: Record<string, unknown> }[] };
    if (!res.ok || !body.success) {
      throw new Error(`D1 query failed (HTTP ${res.status}): ${(body.errors ?? []).map((e) => e.message).join("; ")}`);
    }
    const first = body.result?.[0];
    return { results: (first?.results ?? []) as T[], meta: first?.meta };
  };
  return {
    prepare(sql: string) {
      let params: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) { params = values; return stmt; },
        async first<T = Record<string, unknown>>() { const r = await runSql<T>(sql, params); return r.results[0] ?? null; },
        async all<T = Record<string, unknown>>() { return runSql<T>(sql, params); },
        async run() { return runSql(sql, params); },
      };
      return stmt;
    },
  };
}

function createLocalSqliteD1(filePath: string): { db: D1Like; close: () => void } {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
  const sqlite = new DatabaseSync(filePath);
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db: D1Like = {
    prepare(sql: string) {
      let params: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) { params = values; return stmt; },
        async first<T = Record<string, unknown>>() { return (sqlite.prepare(sql).get(...(params as never[])) ?? null) as T | null; },
        async all<T = Record<string, unknown>>() { return { results: sqlite.prepare(sql).all(...(params as never[])) as T[] }; },
        async run() { const info = sqlite.prepare(sql).run(...(params as never[])); return { success: true, meta: { changes: Number(info.changes) } }; },
      };
      return stmt;
    },
  };
  return { db, close: () => sqlite.close() };
}

function createRemoteR2Adapter(bucket: string, token: string): R2WipeAdapter {
  const base = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/r2/buckets/${bucket}/objects`;
  return {
    async listKeys() {
      const keys: string[] = [];
      let cursor: string | undefined;
      do {
        const url = cursor ? `${base}?cursor=${encodeURIComponent(cursor)}` : base;
        const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
        const body = (await res.json()) as { success?: boolean; result?: { key: string }[]; result_info?: { cursor?: string; is_truncated?: boolean } };
        if (!res.ok || !body.success) throw new Error(`R2 list failed (HTTP ${res.status})`);
        for (const obj of body.result ?? []) keys.push(obj.key);
        cursor = body.result_info?.is_truncated ? body.result_info?.cursor : undefined;
      } while (cursor);
      return keys;
    },
    async deleteKeys(keys: string[]) {
      let deleted = 0;
      for (const k of keys) {
        if (isProtectedR2Key(k)) continue;
        const res = await fetch(`${base}/${encodeURIComponent(k)}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error(`R2 delete failed for ${k} (HTTP ${res.status})`);
        deleted++;
      }
      return deleted;
    },
  };
}

async function main() {
  const targetArg = argValue("--target") as WipeTarget | undefined;
  if (!targetArg || !["local", "preview", "staging", "production"].includes(targetArg)) {
    console.error("ERROR: You must pass an explicit --target production|preview|staging|local");
    console.error("Example (dry run): npm run db:wipe -- --target preview");
    process.exit(1);
  }

  const yes = process.argv.includes("--yes");
  const includeR2 = process.argv.includes("--include-r2");
  const allowOverBudget = process.argv.includes("--allow-over-budget");
  let confirm = argValue("--confirm");

  let db: D1Like;
  let closeLocal: (() => void) | null = null;
  let neonClient: Client | null = null;
  let neon: NeonExecutor | null = null;
  let r2: R2WipeAdapter | null = null;

  if (targetArg === "local") {
    const sqlitePath = argValue("--sqlite");
    if (!sqlitePath) {
      console.error("ERROR: --target local requires --sqlite <path-to-sqlite-file>");
      process.exit(1);
    }
    const local = createLocalSqliteD1(sqlitePath);
    db = local.db;
    closeLocal = local.close;
  } else {
    const token = process.env.CLOUDFLARE_API_TOKEN;
    if (!token) {
      console.error("ERROR: CLOUDFLARE_API_TOKEN is required for remote targets.");
      process.exit(1);
    }
    const cfg = D1_TARGET_IDS[targetArg];
    db = createRemoteD1Adapter(cfg.id, token);
    if (targetArg === "production" && process.env.NEON_DATABASE_URL) {
      neonClient = new Client({ connectionString: process.env.NEON_DATABASE_URL });
      await neonClient.connect();
      neon = { query: (sql: string) => neonClient!.query(sql) };
    }
    if (targetArg === "production" && includeR2) {
      r2 = createRemoteR2Adapter("biaslens-raw", token);
    }
  }

  try {
    // Always run dry-run plan first so the user sees exact counts and D1 write warnings
    const preview = await executeWipe({ target: targetArg, db, neon, r2, includeR2, yes: false });
    const p = preview.plan;
    console.log(`=== BiasLens DB Wipe Plan (target=${p.target}) ===`);
    const nonEmpty = p.d1Tables.filter((t) => t.rows > 0);
    console.log(`D1 tables to empty: ${p.d1Tables.length} (${nonEmpty.length} non-empty, ${p.totalD1Rows.toLocaleString("en-US")} total rows)`);
    for (const t of nonEmpty) console.log(`  - ${t.table}: ${t.rows.toLocaleString("en-US")} rows`);
    console.log(`Protected (never deleted): d1_migrations, schema_migrations, schema/tables, backups/`);
    console.log(`Source registry reseed after wipe: ${p.reseedPublishers} publishers, ${p.reseedFeeds} feeds`);
    console.log(`Neon tables to TRUNCATE: ${p.neonTables.length ? p.neonTables.join(", ") : "(none — pass NEON_DATABASE_URL for production Neon)"}`);
    console.log(`R2 raw archive (--include-r2): ${p.includeR2 ? "YES (preserving backups/)" : "NO (skipped)"}`);
    for (const w of p.warnings) console.log(`WARN: ${w}`);

    if (!yes) {
      console.log(`\nDRY RUN ONLY — nothing was deleted. To execute, pass --yes and confirm "${expectedConfirmPhrase(targetArg)}".`);
      return;
    }

    if (targetArg !== "local" && p.estimatedD1Writes >= 50_000 && !allowOverBudget) {
      console.error("BLOCKED: Estimated D1 writes meet/exceed 50,000/day free-tier gate budget. Pass --allow-over-budget to proceed intentionally.");
      process.exit(1);
    }

    const expected = expectedConfirmPhrase(targetArg);
    if (!confirm) {
      if (!process.stdin.isTTY) {
        console.error(`ERROR: Non-interactive shell requires --confirm "${expected}" alongside --yes.`);
        process.exit(1);
      }
      const rl = readline.createInterface({ input, output });
      try {
        confirm = (await rl.question(`Type "${expected}" to permanently empty ${targetArg}: `)).trim();
      } finally {
        rl.close();
      }
    }

    const res = await executeWipe({ target: targetArg, db, neon, r2, includeR2, yes: true, confirm });
    console.log(`\nWIPE COMPLETE (target=${targetArg}):`);
    console.log(`  D1 rows deleted: ${res.d1RowsDeleted.toLocaleString("en-US")}`);
    console.log(`  Source registry reseeded: ${res.reseeded?.publishers ?? 0} publishers, ${res.reseeded?.feeds ?? 0} feeds`);
    console.log(`  Neon truncated: ${res.neonTruncated}`);
    if (includeR2) console.log(`  R2 raw objects deleted: ${res.r2Deleted} (protected backups/ skipped: ${res.r2SkippedProtected})`);
  } finally {
    if (neonClient) await neonClient.end();
    if (closeLocal) closeLocal();
  }
}

main().catch((err) => {
  console.error(`ERROR: ${String(err?.message ?? err)}`);
  process.exit(1);
});
