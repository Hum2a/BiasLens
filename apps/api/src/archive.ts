/**
 * Content-addressed raw payload archive in private R2 with D1 metadata (PRJ-6089).
 * Payloads are keyed by SHA-256 of the original bytes, gzip-compressed when smaller, de-duplicated across
 * fetches, linked to parsed articles and expired by a retention sweep. Never exposed through public routes.
 */
import { RAW_ARCHIVE_VERSION, type RawArchiveEncoding, type RawArchiveRecord } from "@biaslens/shared";
import type { Store } from "./store";

export interface RawArchiveBucketObject {
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** Minimal subset of the Cloudflare R2Bucket binding used by the archive. */
export interface RawArchiveBucket {
  put(key: string, value: ArrayBuffer | Uint8Array | string, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<RawArchiveBucketObject | null>;
  delete(key: string): Promise<void>;
}

export class MemoryRawArchiveBucket implements RawArchiveBucket {
  private objects = new Map<string, Uint8Array>();
  public puts = 0;
  public gets = 0;
  public deletes = 0;

  async put(key: string, value: ArrayBuffer | Uint8Array | string): Promise<void> {
    this.puts++;
    if (typeof value === "string") this.objects.set(key, new TextEncoder().encode(value));
    else if (value instanceof Uint8Array) this.objects.set(key, new Uint8Array(value));
    else this.objects.set(key, new Uint8Array(value.slice(0)));
  }

  async get(key: string): Promise<RawArchiveBucketObject | null> {
    this.gets++;
    const v = this.objects.get(key);
    if (!v) return null;
    const copy = new Uint8Array(v);
    return { async arrayBuffer() { return copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength) as ArrayBuffer; } };
  }

  async delete(key: string): Promise<void> {
    this.deletes++;
    this.objects.delete(key);
  }

  has(key: string): boolean {
    return this.objects.has(key);
  }

  get size(): number {
    return this.objects.size;
  }
}

export const DEFAULT_ARCHIVE_RETENTION_DAYS = 30;
export { RAW_ARCHIVE_VERSION };

export function archiveRetentionDays(env: Record<string, string | undefined> = {}): number {
  const n = Number(env.ARCHIVE_RETENTION_DAYS ?? "");
  return Number.isFinite(n) && n >= 1 && n <= 365 ? Math.floor(n) : DEFAULT_ARCHIVE_RETENTION_DAYS;
}

export async function sha256BytesHex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function gzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  await writer.write(bytes as unknown as BufferSource);
  await writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(buf);
}

export async function gunzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  await writer.write(bytes as unknown as BufferSource);
  await writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

export interface ArchiveRawInput {
  store: Pick<Store, "getRawArchive" | "saveRawArchive" | "listRawArchive" | "deleteRawArchive" | "linkRawArchive">;
  bucket: RawArchiveBucket;
  feedId: string;
  sourceId?: string | null;
  body: string;
  contentType?: string | null;
  fetchedAt: string;
  now?: Date;
  retentionDays?: number;
  linkArticleIds?: string[];
}

export interface ArchiveRawResult {
  record: RawArchiveRecord;
  /** True when identical bytes were already archived (same SHA-256) and no second object was written. */
  deduped: boolean;
  archived: boolean;
  compressed: boolean;
}

function r2KeyFor(hash: string, encoding: RawArchiveEncoding): string {
  return `raw/sha256/${hash.slice(0, 2)}/${hash}${encoding === "gzip" ? ".gz" : ".bin"}`;
}

async function bucketHas(bucket: RawArchiveBucket, key: string): Promise<boolean> {
  try {
    return (await bucket.get(key)) !== null;
  } catch {
    return false;
  }
}

/** Store raw payload bytes by SHA-256 in private R2, compress if smaller, dedupe identical payloads. */
export async function archiveRawPayload(input: ArchiveRawInput): Promise<ArchiveRawResult> {
  const originalBytesArr = new TextEncoder().encode(input.body);
  const contentHash = await sha256BytesHex(originalBytesArr);
  const retentionDays = input.retentionDays ?? DEFAULT_ARCHIVE_RETENTION_DAYS;
  const fetchedAtMs = Date.parse(input.fetchedAt);
  const baseMs = Number.isFinite(fetchedAtMs) ? fetchedAtMs : (input.now ?? new Date()).getTime();
  const expiresAt = new Date(baseMs + retentionDays * 86_400_000).toISOString();

  const existing = await input.store.getRawArchive(contentHash);
  if (existing && (await bucketHas(input.bucket, existing.r2Key))) {
    if (input.linkArticleIds?.length) {
      for (const articleId of input.linkArticleIds) await input.store.linkRawArchive(contentHash, articleId);
    }
    return { record: existing, deduped: true, archived: false, compressed: existing.encoding === "gzip" };
  }

  let encoding: RawArchiveEncoding = "identity";
  let stored: Uint8Array = originalBytesArr;
  if (originalBytesArr.length > 64) {
    try {
      const gz = await gzipBytes(originalBytesArr);
      if (gz.length < originalBytesArr.length) {
        stored = gz;
        encoding = "gzip";
      }
    } catch {
      // Compression failure must not block ingestion; fall back to identity encoding.
    }
  }
  const r2Key = r2KeyFor(contentHash, encoding);
  await input.bucket.put(r2Key, stored, { httpMetadata: { contentType: "application/octet-stream" } });
  const record: RawArchiveRecord = {
    contentHash,
    feedId: input.feedId,
    sourceId: input.sourceId ?? null,
    r2Key,
    fetchedAt: input.fetchedAt,
    expiresAt,
    bytes: stored.byteLength,
    originalBytes: originalBytesArr.byteLength,
    contentType: input.contentType ?? null,
    encoding,
    createdAt: input.now ? input.now.toISOString() : new Date().toISOString(),
  };
  await input.store.saveRawArchive(record);
  if (input.linkArticleIds?.length) {
    for (const articleId of input.linkArticleIds) await input.store.linkRawArchive(contentHash, articleId);
  }
  return { record, deduped: false, archived: true, compressed: encoding === "gzip" };
}

export interface RestoredRawArchive {
  record: RawArchiveRecord;
  body: string;
  linkedArticleIds: string[];
}

/** Restore/replay: read the archived object and return the original (decompressed) payload text. */
export async function restoreRawArchive(input: {
  store: Pick<Store, "getRawArchive" | "listRawArchiveLinks">;
  bucket: RawArchiveBucket;
  contentHash: string;
}): Promise<RestoredRawArchive | null> {
  const record = await input.store.getRawArchive(input.contentHash);
  if (!record) return null;
  const obj = await input.bucket.get(record.r2Key);
  if (!obj) return null;
  const raw = new Uint8Array(await obj.arrayBuffer());
  const bytes = record.encoding === "gzip" ? await gunzipBytes(raw) : raw;
  if (bytes.byteLength !== record.originalBytes) {
    throw new Error(`archive integrity check failed for ${record.contentHash}: expected ${record.originalBytes} bytes, got ${bytes.byteLength}`);
  }
  const links = await input.store.listRawArchiveLinks(record.contentHash);
  return { record, body: new TextDecoder().decode(bytes), linkedArticleIds: links.map((l) => l.articleId) };
}

/** Retention sweep: delete expired archive objects from R2 and their metadata/links from the store. */
export async function purgeExpiredRawArchive(input: {
  store: Pick<Store, "listRawArchive" | "deleteRawArchive">;
  bucket: RawArchiveBucket;
  now?: Date;
}): Promise<{ checked: number; purged: number; purgedHashes: string[] }> {
  const nowMs = (input.now ?? new Date()).getTime();
  const all = await input.store.listRawArchive();
  const purgedHashes: string[] = [];
  for (const rec of all) {
    if (Date.parse(rec.expiresAt) <= nowMs) {
      await input.bucket.delete(rec.r2Key);
      await input.store.deleteRawArchive(rec.contentHash);
      purgedHashes.push(rec.contentHash);
    }
  }
  return { checked: all.length, purged: purgedHashes.length, purgedHashes };
}
