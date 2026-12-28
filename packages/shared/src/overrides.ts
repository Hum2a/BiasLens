/** Editorial label overrides with audit + optional expiry (PRJ-5720). */
export const OVERRIDES_VERSION = "overrides-v1";

export const OVERRIDE_TARGET_TYPES = ["verdict", "cluster", "topics", "biasLabel"] as const;
export type OverrideTargetType = (typeof OVERRIDE_TARGET_TYPES)[number];

export const OVERRIDE_STATUSES = ["active", "expired", "revoked"] as const;
export type OverrideStatus = (typeof OVERRIDE_STATUSES)[number];

export interface LabelOverrideRecord {
  overrideId: string;
  version: string;
  targetType: OverrideTargetType;
  storyId: string | null;
  clusterId: string | null;
  value: unknown;
  reason: string;
  author: string;
  createdAt: string;
  expiresAt: string | null;
  status: OverrideStatus;
  expiredAt?: string | null;
  revokedAt?: string | null;
  revokedBy?: string | null;
  provenance: { version: string; rule: string };
}

export interface AppliedOverride {
  overrideId: string;
  targetType: OverrideTargetType;
  value: unknown;
  reason: string;
  author: string;
  createdAt: string;
  expiresAt: string | null;
}
