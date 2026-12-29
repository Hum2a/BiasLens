/** Meme-level dedupe: angle/format/caption fingerprint registry and near-duplicate detection (PRJ-5872). */
export const MEME_DEDUPE_VERSION = "meme-dedupe-v1";
export const DEFAULT_MEME_DEDUPE_WINDOW_HOURS = 168;

export interface MemeFingerprintRecord {
  fingerprint: string;
  clusterId: string;
  storyId: string;
  agent: string;
  format: string | null;
  angleKey: string;
  captionHash: string;
  handoffId: string;
  createdAt: string;
}

export function normalizeCaptionText(text: string | null | undefined): string {
  return String(text ?? "").toLowerCase().replace(/[#@]/g, " ").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

/** Stable 64-bit FNV-1a hex digest (non-cryptographic; used only for dedupe keys). */
export function hashText64(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export function memeDedupeWindowHours(env: Record<string, string | undefined> = {}): number {
  const n = Number(env.MEME_DEDUPE_WINDOW_HOURS ?? "");
  return Number.isFinite(n) && n >= 1 && n <= 24 * 90 ? Math.floor(n) : DEFAULT_MEME_DEDUPE_WINDOW_HOURS;
}

/** Stable angle key from brief angle ids/tags (order-insensitive) plus optional explicit angle label. */
export function angleKeyFor(angles: (string | null | undefined)[]): string {
  const keys = angles.map((a) => normalizeCaptionText(a)).filter(Boolean);
  return [...new Set(keys)].sort().join("+") || "default";
}

export interface MemeFingerprintInput {
  clusterId: string;
  storyId: string;
  agent: string;
  format: string | null;
  angleTags: (string | null | undefined)[];
  caption?: string | null;
}

export function computeMemeFingerprint(input: MemeFingerprintInput): MemeFingerprintRecord & { angleKey: string; captionHash: string } {
  const angleKey = angleKeyFor(input.angleTags);
  const captionHash = hashText64(normalizeCaptionText(input.caption));
  const formatKey = (input.format ?? "").toLowerCase().trim();
  const seed = [input.agent, formatKey, angleKey, captionHash].join("|");
  const storySeed = [input.agent, input.clusterId, input.storyId, formatKey, angleKey].join("|");
  return {
    fingerprint: hashText64(`${seed}|${hashText64(storySeed)}`),
    clusterId: input.clusterId,
    storyId: input.storyId,
    agent: input.agent,
    format: input.format ?? null,
    angleKey,
    captionHash,
    handoffId: "",
    createdAt: "",
  };
}

export interface MemeDuplicateMatch {
  prior: MemeFingerprintRecord;
  reason: "same_fingerprint" | "same_format_caption" | "same_cluster_angle_format";
  similarity: number;
}

/**
 * Find a near-duplicate prior meme submission within the dedupe window:
 * - identical fingerprint, or
 * - same format + same normalized caption hash (same joke across different stories), or
 * - same cluster + same angle tags + same format (same joke re-rolled).
 */
export function findNearDuplicateMeme(
  candidate: Pick<MemeFingerprintRecord, "fingerprint" | "clusterId" | "format" | "angleKey" | "captionHash">,
  registry: MemeFingerprintRecord[],
  opts: { windowHours?: number; now?: Date } = {},
): MemeDuplicateMatch | null {
  const windowHours = opts.windowHours ?? DEFAULT_MEME_DEDUPE_WINDOW_HOURS;
  const nowMs = (opts.now ?? new Date()).getTime();
  const since = nowMs - windowHours * 3600_000;
  const formatKey = (candidate.format ?? "").toLowerCase().trim();
  const candidates = registry.filter((r) => {
    const t = Date.parse(r.createdAt);
    return Number.isFinite(t) && t >= since && t <= nowMs;
  });
  const exact = candidates.find((r) => r.fingerprint === candidate.fingerprint);
  if (exact) return { prior: exact, reason: "same_fingerprint", similarity: 1 };
  if (formatKey && candidate.captionHash && candidate.captionHash !== hashText64("")) {
    const sameCaption = candidates.find((r) => (r.format ?? "").toLowerCase().trim() === formatKey && r.captionHash === candidate.captionHash);
    if (sameCaption) return { prior: sameCaption, reason: "same_format_caption", similarity: 0.9 };
  }
  if (formatKey) {
    const sameClusterAngle = candidates.find(
      (r) => r.clusterId === candidate.clusterId && (r.format ?? "").toLowerCase().trim() === formatKey && r.angleKey === candidate.angleKey,
    );
    if (sameClusterAngle) return { prior: sameClusterAngle, reason: "same_cluster_angle_format", similarity: 0.85 };
  }
  return null;
}
