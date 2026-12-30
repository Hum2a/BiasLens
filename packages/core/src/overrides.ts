/** Editorial label overrides: active/expired resolution and constraint application (PRJ-5720). */
import type { AppliedOverride, LabelOverrideRecord, Story, StoryCluster } from "@biaslens/shared";
import { TOPIC_CLASSIFIER_VERSION } from "./topics";

export const OVERRIDES_CORE_VERSION = "overrides-v1";

export function isOverrideActive(record: LabelOverrideRecord, now: Date): boolean {
  if (record.status !== "active") return false;
  if (!record.expiresAt) return true;
  const exp = Date.parse(record.expiresAt);
  return Number.isFinite(exp) && exp > now.getTime();
}

/** Returns updated records with newly-expired active overrides marked expired (never silently lapsed). */
export function expireOverrides(records: LabelOverrideRecord[], now: Date): { records: LabelOverrideRecord[]; newlyExpired: LabelOverrideRecord[] } {
  const nowIso = now.toISOString();
  const newlyExpired: LabelOverrideRecord[] = [];
  const updated = records.map((r) => {
    if (r.status === "active" && r.expiresAt && Date.parse(r.expiresAt) <= now.getTime()) {
      const expired: LabelOverrideRecord = { ...r, status: "expired", expiredAt: nowIso };
      newlyExpired.push(expired);
      return expired;
    }
    return r;
  });
  return { records: updated, newlyExpired };
}

export function toAppliedOverride(r: LabelOverrideRecord): AppliedOverride {
  return {
    overrideId: r.overrideId,
    targetType: r.targetType,
    value: r.value,
    reason: r.reason,
    author: r.author,
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
  };
}

function matchesTarget(r: LabelOverrideRecord, story: Story, cluster: StoryCluster | undefined): boolean {
  if (r.storyId && r.storyId === story.id) return true;
  if (r.clusterId) {
    if (cluster && r.clusterId === cluster.id) return true;
    if (cluster?.articleIds?.includes(story.id)) return true;
    if (story.clusterId === r.clusterId) return true;
  }
  return false;
}

function topicValues(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((s) => s.trim());
  if (typeof value === "string") return value.split(",").map((s) => s.trim()).filter(Boolean);
  return [];
}

/**
 * Apply active, non-expired editorial overrides as constraints (topics, biasLabel, cluster label).
 * Verdict overrides are returned in `applied` for the evidence pack. Deterministic and side-effect free.
 */
export function applyOverrides(
  story: Story,
  cluster: StoryCluster | undefined,
  records: LabelOverrideRecord[],
  now: Date,
): { story: Story; cluster: StoryCluster | undefined; applied: AppliedOverride[]; newlyExpired: LabelOverrideRecord[] } {
  const { records: expiredChecked, newlyExpired } = expireOverrides(records, now);
  const active = expiredChecked.filter((r) => isOverrideActive(r, now));
  let nextStory: Story = {
    ...story,
    scores: story.scores
      ? { ...story.scores, bias: { ...story.scores.bias, signals: [...story.scores.bias.signals] } }
      : story.scores,
    topics: [...(story.topics ?? [])],
  };
  let nextCluster = cluster ? { ...cluster, articleIds: [...cluster.articleIds], sourceIds: [...cluster.sourceIds] } : undefined;
  const applied: AppliedOverride[] = [];
  // Deterministic order: newest first per target type; story-targeted before cluster-targeted.
  const ordered = [...active]
    .filter((r) => matchesTarget(r, story, cluster))
    .sort((a, b) => a.targetType.localeCompare(b.targetType) || b.createdAt.localeCompare(a.createdAt) || a.overrideId.localeCompare(b.overrideId));
  for (const r of ordered) {
    if (r.targetType === "topics") {
      const values = topicValues(r.value);
      if (!values.length) continue;
      nextStory = {
        ...nextStory,
        topics: values,
        topicLabels: {
          version: TOPIC_CLASSIFIER_VERSION,
          labels: values.map((topic) => ({ topic, score: 100, confidence: 1, matchedTerms: ["override"], subtopics: [] })),
        },
      };
      applied.push(toAppliedOverride(r));
    } else if (r.targetType === "biasLabel") {
      const label = typeof r.value === "string" ? r.value : typeof (r.value as { label?: unknown })?.label === "string" ? String((r.value as { label: string }).label) : "";
      if (!label) continue;
      if (nextStory.scores) {
        nextStory = { ...nextStory, scores: { ...nextStory.scores, bias: { ...nextStory.scores.bias, label } } };
      }
      applied.push(toAppliedOverride(r));
    } else if (r.targetType === "cluster") {
      const label = typeof r.value === "string" ? r.value : typeof (r.value as { headline?: unknown })?.headline === "string" ? String((r.value as { headline: string }).headline) : "";
      if (!label) continue;
      if (nextCluster) {
        nextCluster = { ...nextCluster, representativeHeadline: label, summary: `Editorial cluster label: ${label}` };
      }
      applied.push(toAppliedOverride(r));
    } else if (r.targetType === "verdict") {
      applied.push(toAppliedOverride(r));
    }
  }
  if (applied.length) nextStory = { ...nextStory, appliedOverrides: applied };
  return { story: nextStory, cluster: nextCluster, applied, newlyExpired };
}

/** Latest active verdict override for a story/cluster (null when none). */
export function verdictOverrideFor(story: Story, cluster: StoryCluster | undefined, records: LabelOverrideRecord[], now: Date): AppliedOverride | null {
  const active = records
    .filter((r) => r.targetType === "verdict" && isOverrideActive(r, now) && matchesTarget(r, story, cluster))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.overrideId.localeCompare(b.overrideId));
  return active.length ? toAppliedOverride(active[0]) : null;
}
