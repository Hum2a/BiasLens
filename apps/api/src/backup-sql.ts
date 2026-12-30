/** Checks that a D1 export can really be restored, by loading it into a new database (PRJ-6140). Runs in Node only. */
import { readdirSync } from "node:fs";
import { createRequire } from "node:module";

export interface BackupCheck {
  ok: boolean;
  problems: string[];
  /** Migrations to apply after restoring it. */
  migrationsToApply: string[];
  counts: Record<string, number>;
  /** When the newest story in the backup was fetched. */
  newestStoryAt: string | null;
  restoreMs: number;
}

export function checkBackupSql(sql: string, opts: { now: Date; maxAgeHours: number; restoring?: boolean }): BackupCheck {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  const problems: string[] = [];
  let migrationsToApply: string[] = [];
  const counts: Record<string, number> = {};
  let newestStoryAt: string | null = null;
  const started = performance.now();
  try {
    db.exec(`BEGIN;\n${sql}\nCOMMIT;`);
    const restoreMs = Math.round(performance.now() - started);
    const integrity = (db.prepare("PRAGMA integrity_check").all() as { integrity_check: string }[])[0]?.integrity_check;
    if (integrity !== "ok") problems.push(`integrity check: ${integrity}`);
    const orphans = db.prepare("PRAGMA foreign_key_check").all().length;
    if (orphans) problems.push(`${orphans} rows point at a missing row`);
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]) {
      counts[name] = (db.prepare(`SELECT count(*) AS n FROM "${name}"`).get() as { n: number }).n;
    }
    for (const t of ["articles", "story_clusters", "cluster_articles", "publishers", "feeds"]) if (!counts[t]) problems.push(`${t} is empty or missing`);
    const applied = "d1_migrations" in counts ? new Set((db.prepare("SELECT name FROM d1_migrations").all() as { name: string }[]).map((r) => r.name)) : new Set<string>();
    migrationsToApply = readdirSync(new URL("../../../migrations/", import.meta.url)).filter((f) => f.endsWith(".sql") && !applied.has(f));
    // A new backup without a migration means a deploy went wrong. An older one is usable; it only needs the later migrations.
    if (migrationsToApply.length && !opts.restoring) problems.push(`migrations not applied: ${migrationsToApply.join(", ")}`);
    if (counts.articles) newestStoryAt = (db.prepare("SELECT max(fetched_at) AS at FROM articles").get() as { at: string | null }).at;
    if (counts.articles && !(opts.now.getTime() - Date.parse(newestStoryAt ?? "") <= opts.maxAgeHours * 3_600_000)) problems.push(`newest story is from ${newestStoryAt}`);
    return { ok: problems.length === 0, problems, migrationsToApply, counts, newestStoryAt, restoreMs };
  } catch (err) {
    // The message can quote stored data, and CI logs are public.
    problems.push(`the file does not load: ${(err as { code?: string }).code ?? (err as Error).name}`);
    return { ok: false, problems, migrationsToApply, counts, newestStoryAt, restoreMs: Math.round(performance.now() - started) };
  } finally {
    db.close();
  }
}
