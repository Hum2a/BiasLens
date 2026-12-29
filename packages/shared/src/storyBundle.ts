/** Versioned story/cluster bundle contract helpers (PRJ-5641). */

export const STORY_BUNDLE_VERSION = "story-bundle-v1";
export const STORY_BUNDLE_CONTRACT_VERSION = "1.0" as const;
export const STORY_BUNDLE_DEFAULT_LIMIT = 20;
export const STORY_BUNDLE_MAX_LIMIT = 100;

export interface StoryBundlePagination {
  limit: number;
  cursor: string | null;
  nextCursor: string | null;
  returned: number;
  total: number;
  hasMore: boolean;
}

export interface StoryBundleProvenance {
  version: string;
  contractVersion: string;
  bundleId: string;
  generatedAt: string;
  rules: string[];
  inputs: { clusterId: string; representativeArticleId: string; memberIds: string[]; claimCount: number; sourceIds: string[] };
}

export function stableBundleId(clusterId: string): string {
  // FNV-1a 64-bit hex, deterministic stable id (no random/time inputs).
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (let i = 0; i < clusterId.length; i++) {
    hash ^= BigInt(clusterId.charCodeAt(i));
    hash = (hash * prime) & 0xffffffffffffffffn;
  }
  return `sb_${hash.toString(16).padStart(16, "0")}`;
}
