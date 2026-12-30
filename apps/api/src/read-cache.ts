/**
 * Keeps the story and cluster rows in Worker memory between requests (PRJ-6142).
 *
 * Nearly every public read lists all stories and clusters, about 6,600 D1 rows a time, and the free tier allows
 * 5,000,000 a day. Each request now reads one version stamp and reuses the rows while it is unchanged. D1Store changes
 * the stamp after every write to those tables. A new Worker instance starts with the copy shared by its data centre.
 */
import type { SharedRows } from "./edge-cache";

/** Rows changed outside the Worker (for example with wrangler) do not change the stamp, so rows also expire. */
export const READ_CACHE_MAX_AGE_MS = 60 * 60_000;

export class ReadCache {
  private entries = new Map<string, { version: string; at: number; rows: readonly unknown[]; set?: string }>();

  constructor(private now: () => number = Date.now, private shared?: () => SharedRows | undefined) {}

  /**
   * Lists that belong together. `load` runs when any is missing, changed or too old, and copies loaded at different times
   * are never mixed (PRJ-6082). Callers must not change the returned rows.
   */
  async together<K extends string>(keys: readonly K[], version: string, load: () => Promise<Record<K, unknown[]>>): Promise<Record<K, readonly unknown[]>> {
    const usable = (e?: { version: string; at: number }) => e !== undefined && e.version === version && this.now() - e.at < READ_CACHE_MAX_AGE_MS;
    const pick = (list: ({ version: string; at: number; rows: readonly unknown[]; set?: string } | undefined)[]) =>
      list.every((e) => usable(e) && e!.set !== undefined && e!.set === list[0]!.set) ? (Object.fromEntries(keys.map((k, i) => [k, list[i]!.rows])) as Record<K, readonly unknown[]>) : undefined;
    const held = pick(keys.map((k) => this.entries.get(k)));
    if (held) return held;
    const shared = this.shared?.();
    if (shared) {
      const copies = await Promise.all(keys.map((k) => shared.get(k).catch(() => undefined)));
      const found = pick(copies);
      if (found) {
        keys.forEach((k, i) => this.entries.set(k, copies[i]!));
        return found;
      }
    }
    const at = this.now();
    const loaded = await load();
    const set = crypto.randomUUID();
    for (const k of keys) {
      const entry = { version, at, rows: loaded[k], set };
      this.entries.set(k, entry);
      await shared?.set(k, entry).catch(() => undefined);
    }
    return loaded;
  }
}
