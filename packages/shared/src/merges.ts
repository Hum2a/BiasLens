/** Reversible soft-merge + cannot-link records for clusters (PRJ-5622). */
export const MERGE_VERSION = "cluster-merge-v1";

export type MergeStatus = "active" | "reverted";

export interface ClusterMergeRecord {
  mergeId: string;
  version: string;
  fromClusterId: string;
  toClusterId: string;
  pairKey: string;
  reason: string;
  score: number | null;
  actor: string;
  actorType: "human" | "rule" | "model";
  note: string | null;
  status: MergeStatus;
  movedStoryIds: string[];
  priorStoryClusterIds: Record<string, string | null>;
  fromSnapshot: unknown;
  toSnapshot: unknown;
  createdAt: string;
  revertedAt?: string | null;
  revertedBy?: string | null;
  revertReason?: string | null;
}

export interface CannotLinkRecord {
  pairKey: string;
  mergeId: string;
  createdAt: string;
  createdBy: string;
}

export function pairKeyFor(a: string, b: string): string {
  return [a, b].sort().join("|");
}
