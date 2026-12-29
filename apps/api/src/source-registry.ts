import { SourceRegistrySchema, type SourceRegistry } from "@biaslens/shared";
import type { Store } from "./store";

type RevisionReader = Pick<Store, "getLatestSourceRegistryRevision">;

/**
 * Active source registry: the latest admin revision, or the seed when none was ever saved (PRJ-5487).
 * Throws when the revision cannot be read or parsed, so callers decide whether to fail open or closed.
 */
export async function resolveActiveSourceRegistry(store: RevisionReader, seed: SourceRegistry): Promise<SourceRegistry> {
  let latest;
  try {
    latest = await store.getLatestSourceRegistryRevision();
  } catch (err) {
    // Code can deploy before its migration runs; with no table there can be no admin revision.
    if (/no such table/i.test(String((err as Error)?.message ?? err))) return seed;
    throw err;
  }
  return latest ? SourceRegistrySchema.parse(latest.registry) : seed;
}

/** Caches the active registry per Worker isolate, so admin edits reach other isolates within the TTL. */
export class SourceRegistryCache {
  private active: SourceRegistry | null = null;
  private expiresAt = 0;

  constructor(private seed: SourceRegistry, private ttlMs = 60_000, private now: () => number = Date.now) {}

  set(registry: SourceRegistry): void {
    this.active = registry;
    this.expiresAt = this.now() + this.ttlMs;
  }

  /** Read traffic stays up on a failed lookup, using the last known registry. */
  async forReaders(store: RevisionReader): Promise<SourceRegistry> {
    if (this.active && this.now() < this.expiresAt) return this.active;
    try {
      return await this.forIngestion(store);
    } catch (err) {
      console.error(JSON.stringify({ event: "source_registry_read_error", errorMessage: String((err as Error)?.message ?? err).slice(0, 300) }));
      return this.active ?? this.seed;
    }
  }

  /** Ingestion always needs the current revision, so this skips the cache and lets failures through. */
  async forIngestion(store: RevisionReader): Promise<SourceRegistry> {
    const registry = await resolveActiveSourceRegistry(store, this.seed);
    this.set(registry);
    return registry;
  }
}
