/**
 * Keeps the story and cluster rows in Worker memory between requests (PRJ-6142).
 *
 * Nearly every public read lists all stories and clusters, about 6,600 D1 rows a time, and the free tier allows
 * 5,000,000 a day. Each request now reads one version stamp and reuses the rows while it is unchanged. D1Store changes
 * the stamp after every write to those tables.
 */

/** Rows changed outside the Worker (for example with wrangler) do not change the stamp, so rows also expire. */
export const READ_CACHE_MAX_AGE_MS = 60 * 60_000;

export class ReadCache {
  private entries = new Map<string, { version: string; at: number; rows: readonly unknown[] }>();

  constructor(private now: () => number = Date.now) {}

  /** `load` runs when the rows are missing, changed or too old. Callers must not change the returned rows. */
  async rows<T>(key: string, version: string, load: () => Promise<T[]>): Promise<readonly T[]> {
    const hit = this.entries.get(key);
    if (hit && hit.version === version && this.now() - hit.at < READ_CACHE_MAX_AGE_MS) return hit.rows as readonly T[];
    const at = this.now();
    const rows = await load();
    this.entries.set(key, { version, at, rows });
    return rows;
  }
}
