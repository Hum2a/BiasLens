/** Raw payload archive metadata (PRJ-6089): content-addressed in private R2, metadata in D1. */
export const RAW_ARCHIVE_VERSION = "raw-archive-v1";
export type RawArchiveEncoding = "gzip" | "identity";

export interface RawArchiveRecord {
  contentHash: string;
  feedId: string;
  sourceId: string | null;
  r2Key: string;
  fetchedAt: string;
  expiresAt: string;
  /** Stored (possibly compressed) byte length in R2. */
  bytes: number;
  /** Original uncompressed UTF-8 byte length. */
  originalBytes: number;
  contentType: string | null;
  encoding: RawArchiveEncoding;
  createdAt: string;
}
