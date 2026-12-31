/**
 * Public activity feed: who ingested, grouped, flagged or corrected what (PRJ-5999).
 *
 * Built from the internal audit log, so it only shows actions listed here and only copies named fields.
 * Free-text reasons, key ids, request ids and editor names never leave the audit log.
 */
export const ACTIVITY_VERSION = "activity-v1";

export const ACTIVITY_KINDS = ["agent", "human", "system"] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
export const ACTIVITY_ACTIONS = ["ingested", "clustered", "meme_flagged", "feedback", "corrected", "edited", "source_changed", "task"] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

type TargetType = "cluster" | "source" | "run";

interface Rule {
  action: ActivityAction;
  /** Actions that need the admin key are human: ADR 0006 says only Humza and ops hold it. */
  kind: "agent" | "human";
  summary: string;
}

/** Audit actions that may be shown in public. Anything missing here stays private. */
export const PUBLIC_AUDIT_ACTIONS: Record<string, Rule> = {
  "claim.create": { action: "meme_flagged", kind: "agent", summary: "Reserved this story for a meme" },
  "handoff.create": { action: "meme_flagged", kind: "agent", summary: "Sent this story to be made into a meme" },
  "meme.artifact_created": { action: "meme_flagged", kind: "agent", summary: "Made a meme from this story" },
  "feedback.submit": { action: "feedback", kind: "agent", summary: "Gave feedback on this story" },
  "cluster.merged": { action: "clustered", kind: "human", summary: "Merged two groups covering this story" },
  "cluster.unmerged": { action: "clustered", kind: "human", summary: "Split this story back out of a merged group" },
  "correction.create": { action: "corrected", kind: "human", summary: "Recorded a correction to this story" },
  "cluster.version_recorded": { action: "edited", kind: "human", summary: "Recorded an update to this story" },
  "cluster.summary_refreshed": { action: "edited", kind: "human", summary: "Refreshed this story's summary" },
  "cluster.status_override": { action: "edited", kind: "human", summary: "Changed this story's status" },
  "label.override_created": { action: "edited", kind: "human", summary: "Changed a label on this story" },
  "label.override_revoked": { action: "edited", kind: "human", summary: "Removed a label change from this story" },
  "review.decided": { action: "edited", kind: "human", summary: "Checked an automatic call" },
  "moderation.decision": { action: "edited", kind: "human", summary: "Reviewed this story" },
  "source.quarantined": { action: "source_changed", kind: "human", summary: "Paused this source for review" },
  "task.created": { action: "task", kind: "agent", summary: "Gave an agent a task on this story" },
  "task.done": { action: "task", kind: "agent", summary: "Finished a task on this story" },
  "task.declined": { action: "task", kind: "agent", summary: "Declined a task on this story" },
  "source.quarantine_released": { action: "source_changed", kind: "human", summary: "Restored this source" },
};

const FEEDBACK_TEXT: Record<string, string> = {
  dud: "a dud",
  stale: "stale",
  risky: "risky",
  duplicate: "a duplicate",
  great: "great",
  unsafe: "unsafe",
  wrong_facts: "having wrong facts",
};

export interface ActivityAuditEvent {
  ts: string;
  actor: string;
  action: string;
  targetType: string;
  targetId: string;
  meta: Record<string, unknown>;
}

export interface ActivityRun {
  runId: string;
  finishedAt: string;
  feedsOk: number;
  feedsNotModified: number;
  stories: number;
  clusters: number;
}

/** A story that readers can currently see. Hidden and removed stories must not be passed in. */
export interface ActivityStory {
  clusterId: string;
  storyId: string;
  headline: string;
  url: string;
  sourceName: string;
  confidence: number | null;
}

export interface ActivityItem {
  id: string;
  at: string;
  actor: { kind: ActivityKind; name: string };
  action: ActivityAction;
  summary: string;
  target: { type: TargetType; id: string; label: string; href: string; articleUrl: string | null };
  /** `merge_score` is how alike two merged groups were; `grouping` is how sure BiasLens is that the articles belong together. */
  confidence: { value: number; basis: "merge_score" | "grouping" } | null;
}

/** The cluster or story id an event is about, or null for sources. */
export function activityStoryRef(e: ActivityAuditEvent): string | null {
  if (e.targetType === "source") return null;
  if (typeof e.meta?.clusterId === "string") return e.meta.clusterId;
  if (e.targetType === "cluster" || e.targetType === "story") return e.targetId;
  return typeof e.meta?.storyId === "string" ? e.meta.storyId : null;
}

function actorOf(e: ActivityAuditEvent, rule: Rule): ActivityItem["actor"] {
  if (e.action === "cluster.merged" && (e.meta?.actorType === "rule" || e.meta?.actorType === "model")) return { kind: "system", name: "BiasLens" };
  if (rule.kind === "human" || (rule.action === "task" && e.meta?.byAdmin === true)) return { kind: "human", name: "Editor" };
  return { kind: "agent", name: e.actor === "erased_subject" ? "Deleted agent" : e.actor };
}

const unit = (v: unknown) => (typeof v === "number" && v >= 0 && v <= 1 ? v : null);

export function auditToActivity(e: ActivityAuditEvent, storyFor: (ref: string) => ActivityStory | undefined, sourceNameFor: (id: string) => string | undefined): ActivityItem | null {
  const rule = Object.hasOwn(PUBLIC_AUDIT_ACTIONS, e.action) ? PUBLIC_AUDIT_ACTIONS[e.action] : undefined;
  if (!rule) return null;
  const base = { at: e.ts, actor: actorOf(e, rule), action: rule.action };
  if (e.targetType === "source") {
    const label = sourceNameFor(e.targetId);
    if (!label) return null;
    return { ...base, id: `${e.ts}:${e.action}:${e.targetId}`, summary: rule.summary, confidence: null, target: { type: "source", id: e.targetId, label, href: `/api/v1/sources/${encodeURIComponent(e.targetId)}/reliability`, articleUrl: null } };
  }
  const ref = activityStoryRef(e);
  const story = ref ? storyFor(ref) : undefined;
  if (!story) return null;
  const feedback = e.action === "feedback.submit" ? FEEDBACK_TEXT[String(e.meta?.reasonCode)] : undefined;
  const mergeScore = e.action === "cluster.merged" ? unit(e.meta?.score) : null;
  const grouping = unit(story.confidence);
  return {
    ...base,
    id: `${e.ts}:${e.action}:${e.targetId}`,
    summary: feedback ? `Marked this story as ${feedback}` : rule.summary,
    target: { type: "cluster", id: story.clusterId, label: story.headline, href: `/api/v1/stories/${encodeURIComponent(story.clusterId)}`, articleUrl: story.url },
    confidence: mergeScore !== null ? { value: mergeScore, basis: "merge_score" } : grouping !== null ? { value: grouping, basis: "grouping" } : null,
  };
}

export function runToActivity(run: ActivityRun): ActivityItem[] {
  const base = {
    at: run.finishedAt,
    actor: { kind: "system" as const, name: "BiasLens" },
    target: { type: "run" as const, id: run.runId, label: `Ingestion run ${run.runId}`, href: "/api/v1/health/pipeline", articleUrl: null },
    confidence: null,
  };
  return [
    { ...base, id: `${run.runId}:clustered`, action: "clustered", summary: `Grouped stories into ${run.clusters} clusters` },
    { ...base, id: `${run.runId}:ingested`, action: "ingested", summary: `Read ${run.feedsOk + run.feedsNotModified} feeds and found ${run.stories} stories` },
  ];
}
