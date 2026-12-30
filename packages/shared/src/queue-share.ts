import { z } from "zod";

export const QUEUE_SHARE_PERMISSIONS = ["read_only", "assignable"] as const;
export type QueueSharePermission = (typeof QUEUE_SHARE_PERMISSIONS)[number];

export const QUEUE_SHARE_PERMISSION_LABELS: Record<QueueSharePermission, string> = {
  read_only: "Read-only (view packet + completion state, cannot update)",
  assignable: "Assignable (assigned agent/human can mark drafting/posted/dropped)",
};

export const QueueShareCardSchema = z.object({
  clusterId: z.string().min(1).max(120),
  column: z.enum(["candidate", "drafting", "posted", "dropped"]),
  assignee: z.enum(["unassigned", "agent", "human"]).optional(),
  postedUrl: z.string().nullable().optional(),
  dropReason: z.string().nullable().optional(),
  title: z.string().max(500).optional(),
  sourceName: z.string().max(160).optional(),
  memeability: z.number().nullable().optional(),
  risk: z.number().nullable().optional(),
  note: z.string().max(1000).optional(),
  addedAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
export type QueueShareCard = z.infer<typeof QueueShareCardSchema>;

export const CreateQueueShareSchema = z.object({
  title: z.string().min(1).max(100),
  permission: z.enum(QUEUE_SHARE_PERMISSIONS).optional(),
  instructions: z.string().max(1000).optional(),
  board: z.record(z.string(), QueueShareCardSchema).default({}),
  expiresInHours: z.number().int().min(1).max(720).optional(),
});
export type CreateQueueShareRequest = z.infer<typeof CreateQueueShareSchema>;

export const QueueShareCompletionSchema = z.object({
  clusterId: z.string().min(1).max(120),
  status: z.enum(["candidate", "drafting", "posted", "dropped"]),
  postedUrl: z.string().max(2000).optional(),
  dropReason: z.string().max(300).optional(),
  assignee: z.enum(["unassigned", "agent", "human"]).optional(),
  actorName: z.string().min(1).max(120).optional(),
  note: z.string().max(500).optional(),
  /** The card's `updatedAt` when you read it. If it has changed since, the update is refused with 409 (PRJ-6031). */
  expectedUpdatedAt: z.string().max(40).optional(),
});
export type QueueShareCompletion = z.infer<typeof QueueShareCompletionSchema>;

export interface SharedQueueRecord {
  shareId: string;
  token: string;
  ownerAgent: string;
  title: string;
  permission: QueueSharePermission;
  board: Record<string, QueueShareCard>;
  instructions: string;
  revokedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastCompletionAt: string | null;
}

export interface SharedQueueEvent {
  id: string;
  shareId: string;
  type: "created" | "completion" | "revoked";
  clusterId: string | null;
  actor: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

export function queueSharePermissionLabel(permission: QueueSharePermission): string {
  return QUEUE_SHARE_PERMISSION_LABELS[permission];
}

/** Public shape returned for a share (never exposes owner secret material; token only in URL/owner list). */
export function publicQueueShare(record: SharedQueueRecord, events: SharedQueueEvent[] = [], nowMs: number = Date.now()) {
  const expired = Boolean(record.expiresAt && Date.parse(record.expiresAt) <= nowMs);
  const status = record.revokedAt ? "revoked" : expired ? "expired" : "active";
  return {
    shareId: record.shareId,
    title: record.title,
    permission: record.permission,
    permissionsLabel: QUEUE_SHARE_PERMISSION_LABELS[record.permission],
    instructions: record.instructions,
    board: record.board,
    status,
    revokedAt: record.revokedAt,
    expiresAt: record.expiresAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastCompletionAt: record.lastCompletionAt,
    completionCount: events.filter((e) => e.type === "completion").length,
    events: events.map((e) => ({ id: e.id, type: e.type, clusterId: e.clusterId, actor: e.actor, payload: e.payload, createdAt: e.createdAt })),
  };
}
