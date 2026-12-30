/**
 * Review inbox: a person confirms, corrects or overturns what the automatic scorers decided (PRJ-6001).
 * Items are ordered by how much a mistake would matter and how unsure the scorer was.
 */
export const REVIEW_INBOX_VERSION = "review-inbox-v1";

export const REVIEW_KINDS = ["safety", "grouping", "merge", "lean"] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];

export const REVIEW_DECISIONS = ["approve", "correct", "overturn"] as const;
export type ReviewDecisionType = (typeof REVIEW_DECISIONS)[number];

/** Which scorer made each kind of call. Accuracy is kept per scorer. */
export const REVIEW_SCORERS: Record<ReviewKind, string> = { safety: "safety-scorer", grouping: "story-grouper", merge: "story-grouper", lean: "lean-scorer" };

export const REVIEW_LEAN_LABELS = ["left", "centre-left", "centre", "centre-right", "right", "unclear"] as const;
export const REVIEW_SAFETY_ACTIONS = ["quarantine", "takedown"] as const;

/** Hours a new item may wait before it counts as late. Safety items carry their own, shorter target. */
export const REVIEW_TARGET_HOURS = 24;
/** A reviewer can take back their own decision for this long. */
export const REVIEW_UNDO_HOURS = 24;
/** Accuracy from fewer decisions than this is shown as an early figure. */
export const REVIEW_ACCURACY_MIN_SAMPLE = 20;

export interface ReviewInboxItem {
  itemId: string;
  /** Identifies this exact call. If the scorer changes its mind, the item comes back with a new key. */
  callKey: string;
  kind: ReviewKind;
  scorer: string;
  clusterId: string;
  storyId: string;
  headline: string;
  url: string | null;
  sources: string[];
  /** The call in plain words, and what it was based on. */
  call: string;
  evidence: string[];
  /** Grouping items: the stories in the group, so some can be moved out. */
  stories?: { storyId: string; title: string; source: string; suspect: boolean }[];
  /** Merge items: the two groups being kept apart, larger first. */
  groups?: { clusterId: string; headline: string; stories: { storyId: string; title: string; source: string }[] }[];
  impact: number;
  confidence: number;
  priority: number;
  queuedAt: string;
  dueAt: string;
  age: "ok" | "due_soon" | "late";
}

/** Everything behind one call, on one screen (PRJ-5719). */
export interface ReviewEvidenceStory {
  storyId: string;
  title: string;
  excerpt: string | null;
  source: string;
  url: string | null;
  publishedAt: string | null;
  /** The one that fits its group worst. */
  suspect: boolean;
  lean: { score: number; band: string; confidence: number; cues: string[] } | null;
  risk: { score: number; confidence: number; cues: string[] } | null;
  /** What the text says, not what is true. */
  claims: { text: string; speaker: string | null; alleged: boolean; confidence: number }[];
}
export interface ReviewEvidence {
  version: string;
  itemId: string;
  callKey: string;
  /** One group, or both sides of a possible merge. */
  groups: { clusterId: string; headline: string; storyCount: number; stories: ReviewEvidenceStory[] }[];
  corrections: { at: string; text: string }[];
  /** Rule versions behind the figures. */
  versions: Record<string, string>;
  computedAt: string;
}

/** A decision on one automatic call. Undoing it removes the row; the audit log keeps both. */
export interface ReviewDecisionRecord {
  decisionId: string;
  itemId: string;
  callKey: string;
  kind: ReviewKind;
  scorer: string;
  clusterId: string;
  storyId: string;
  decision: ReviewDecisionType;
  reason: string | null;
  call: string;
  correction: Record<string, unknown> | null;
  /** What it takes to put things back. */
  undo?: { lifecycle?: string; newClusterId?: string; group?: Record<string, unknown>; mergeId?: string; overrideId?: string };
  reviewer: string;
  decidedAt: string;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Impact counts in full when the scorer is unsure and by half when it is certain. Late items move up a little. */
export function reviewPriority(input: { impact: number; confidence: number; age: ReviewInboxItem["age"] }): number {
  const base = clamp(input.impact, 0, 100) * (1 - clamp(input.confidence, 0, 1) / 2);
  return Math.round(Math.min(100, base + (input.age === "late" ? 10 : input.age === "due_soon" ? 5 : 0)));
}

export function reviewAge(queuedAt: string, dueAt: string, now: Date): ReviewInboxItem["age"] {
  const due = Date.parse(dueAt);
  const left = due - now.getTime();
  if (left < 0) return "late";
  return left <= (due - Date.parse(queuedAt)) * 0.25 ? "due_soon" : "ok";
}

/** Leaves out calls already decided, then puts the most important first. */
export function orderInbox(items: ReviewInboxItem[], decidedCallKeys: ReadonlySet<string>): ReviewInboxItem[] {
  return items
    .filter((i) => !decidedCallKeys.has(i.callKey))
    .sort((a, b) => b.priority - a.priority || a.queuedAt.localeCompare(b.queuedAt) || a.itemId.localeCompare(b.itemId));
}

export interface ScorerAccuracy {
  scorer: string;
  kind: ReviewKind;
  decided: number;
  approved: number;
  corrected: number;
  overturned: number;
  /** Share of reviewed calls a person left as they were. Null until something has been reviewed. */
  accuracy: number | null;
  early: boolean;
  lastDecidedAt: string | null;
}

/** Only calls a person reviewed count, and reviewers see the doubtful ones first, so this reads low. */
export function scorerAccuracy(decisions: Pick<ReviewDecisionRecord, "kind" | "decision" | "decidedAt">[]): ScorerAccuracy[] {
  return REVIEW_KINDS.map((kind) => {
    const rows = decisions.filter((d) => d.kind === kind);
    const count = (t: ReviewDecisionType) => rows.filter((d) => d.decision === t).length;
    const approved = count("approve");
    return {
      scorer: REVIEW_SCORERS[kind],
      kind,
      decided: rows.length,
      approved,
      corrected: count("correct"),
      overturned: count("overturn"),
      accuracy: rows.length ? Math.round((approved / rows.length) * 1000) / 1000 : null,
      early: rows.length < REVIEW_ACCURACY_MIN_SAMPLE,
      lastDecidedAt: rows.reduce<string | null>((m, d) => (m === null || d.decidedAt > m ? d.decidedAt : m), null),
    };
  });
}
