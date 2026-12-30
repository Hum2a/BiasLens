import {
  CreateQueueShareSchema,
  QueueShareCompletionSchema,
  publicQueueShare,
  queueSharePermissionLabel,
  type CreateQueueShareRequest,
  type QueueShareCard,
  type QueueShareCompletion,
  type SharedQueueEvent,
  type SharedQueueRecord,
} from "@biaslens/shared";
import { idFromHash } from "@biaslens/core";
import { ApiError } from "./errors";
import { requireAuth, type AuthContext } from "./auth";
import type { Store } from "./store";

function randomToken(bytes = 18): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function parseOrThrow<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: { path: (string | number)[]; message: string }[] } } }, raw: unknown, what: string): T {
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  const detail = r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
  throw new ApiError(400, "VALIDATION_ERROR", `Invalid ${what}: ${detail}`);
}

function isHttpUrl(value: string | undefined | null): boolean {
  if (!value) return false;
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export class QueueShareService {
  private store: Store;
  private nowFn: () => Date;

  constructor(deps: { store: Store; now?: () => Date }) {
    this.store = deps.store;
    this.nowFn = deps.now ?? (() => new Date());
  }

  private nowIso(): string {
    return this.nowFn().toISOString();
  }

  private assertUsable(rec: SharedQueueRecord | undefined): SharedQueueRecord {
    if (!rec) throw new ApiError(404, "NOT_FOUND", "Shared queue link not found");
    if (rec.revokedAt) {
      throw new ApiError(410, "QUEUE_SHARE_REVOKED", "This shared queue link was revoked by its owner.", { hint: "Ask the owner for a new link." });
    }
    if (rec.expiresAt && Date.parse(rec.expiresAt) <= this.nowFn().getTime()) {
      throw new ApiError(410, "QUEUE_SHARE_EXPIRED", "This shared queue link has expired.", { hint: "Ask the owner for a new link." });
    }
    return rec;
  }

  private requireOwner(rec: SharedQueueRecord | undefined, auth: AuthContext): SharedQueueRecord {
    if (!rec || rec.ownerAgent !== auth.agent) throw new ApiError(404, "NOT_FOUND", "Shared queue link not found");
    return rec;
  }

  async createShare(raw: unknown, auth: AuthContext | null) {
    const a = requireAuth(auth);
    const req = parseOrThrow<CreateQueueShareRequest>(CreateQueueShareSchema, raw ?? {}, "queue share request");
    const now = this.nowIso();
    const shareId = `qs_${randomToken(8)}`;
    const token = `qsh_${randomToken(20)}`;
    const board: Record<string, QueueShareCard> = {};
    for (const [key, card] of Object.entries(req.board ?? {})) {
      board[card.clusterId || key] = { ...card, clusterId: card.clusterId || key, updatedAt: card.updatedAt ?? now };
    }
    const rec: SharedQueueRecord = {
      shareId,
      token,
      ownerAgent: a.agent,
      title: req.title,
      permission: req.permission ?? "read_only",
      board,
      instructions: req.instructions ?? "",
      revokedAt: null,
      expiresAt: req.expiresInHours ? new Date(this.nowFn().getTime() + req.expiresInHours * 3_600_000).toISOString() : null,
      createdAt: now,
      updatedAt: now,
      lastCompletionAt: null,
    };
    await this.store.saveSharedQueue(rec);
    await this.store.addSharedQueueEvent({
      id: idFromHash("qse", `${shareId}|created|${now}`, 14),
      shareId,
      type: "created",
      clusterId: null,
      actor: a.agent,
      payload: { title: rec.title, permission: rec.permission, cards: Object.keys(board).length },
      createdAt: now,
    });
    return {
      shareId,
      token,
      path: `/?queue=${encodeURIComponent(token)}`,
      title: rec.title,
      permission: rec.permission,
      permissionsLabel: queueSharePermissionLabel(rec.permission),
      expiresAt: rec.expiresAt,
      createdAt: rec.createdAt,
      status: "active",
    };
  }

  async listShares(auth: AuthContext | null) {
    const a = requireAuth(auth);
    const shares = await this.store.listSharedQueues(a.agent);
    const items = [];
    for (const s of shares) {
      const events = await this.store.listSharedQueueEvents(s.shareId);
      items.push({
        ...publicQueueShare(s, events, this.nowFn().getTime()),
        token: s.token,
        path: `/?queue=${encodeURIComponent(s.token)}`,
      });
    }
    return { items, count: items.length };
  }

  async getShareForOwner(shareId: string, auth: AuthContext | null) {
    const a = requireAuth(auth);
    const rec = this.requireOwner(await this.store.getSharedQueue(shareId), a);
    const events = await this.store.listSharedQueueEvents(shareId);
    return { ...publicQueueShare(rec, events, this.nowFn().getTime()), token: rec.token, path: `/?queue=${encodeURIComponent(rec.token)}` };
  }

  async revokeShare(shareId: string, auth: AuthContext | null) {
    const a = requireAuth(auth);
    const rec = this.requireOwner(await this.store.getSharedQueue(shareId), a);
    const now = this.nowIso();
    if (!rec.revokedAt) {
      rec.revokedAt = now;
      rec.updatedAt = now;
      await this.store.updateSharedQueue(rec);
      await this.store.addSharedQueueEvent({
        id: idFromHash("qse", `${rec.shareId}|revoked|${now}`, 14),
        shareId: rec.shareId,
        type: "revoked",
        clusterId: null,
        actor: a.agent,
        payload: {},
        createdAt: now,
      });
    }
    const events = await this.store.listSharedQueueEvents(shareId);
    return publicQueueShare(rec, events, this.nowFn().getTime());
  }

  private async publicView(rec: SharedQueueRecord) {
    // Public handoff view exposes completion state only (never owner identity or internal audit events).
    const events = (await this.store.listSharedQueueEvents(rec.shareId)).filter((e) => e.type === "completion");
    return {
      ...publicQueueShare(rec, events, this.nowFn().getTime()),
      allowedActions: rec.permission === "assignable" ? ["complete"] : [],
    };
  }

  async getPublicShare(token: string) {
    const rec = this.assertUsable(await this.store.getSharedQueueByToken(token));
    return this.publicView(rec);
  }

  async completeFromPublic(token: string, raw: unknown) {
    const rec = this.assertUsable(await this.store.getSharedQueueByToken(token));
    if (rec.permission !== "assignable") {
      throw new ApiError(403, "SHARE_READ_ONLY", "This shared queue link is read-only (view only).", {
        hint: "Ask the owner for an assignable link to update completion.",
      });
    }
    const req = parseOrThrow<QueueShareCompletion>(QueueShareCompletionSchema, raw ?? {}, "completion");
    const card = rec.board[req.clusterId];
    if (!card) throw new ApiError(404, "NOT_FOUND", `Cluster ${req.clusterId} is not on this shared board`);
    if (req.expectedUpdatedAt && card.updatedAt && req.expectedUpdatedAt !== card.updatedAt) {
      throw new ApiError(409, "CARD_CHANGED", "Someone else changed this card after you opened it.", { hint: "Compare with `current`, then send again with its updatedAt.", extra: { current: card } });
    }
    if (req.status === "posted" && !isHttpUrl(req.postedUrl)) {
      throw new ApiError(400, "VALIDATION_ERROR", "postedUrl must be a valid http(s) URL when completing as posted");
    }
    if (req.status === "dropped" && !(req.dropReason ?? "").trim()) {
      throw new ApiError(400, "VALIDATION_ERROR", "dropReason is required when completing as dropped");
    }
    const now = this.nowIso();
    const updatedCard: QueueShareCard = {
      ...card,
      column: req.status,
      assignee: req.assignee ?? card.assignee,
      postedUrl: req.status === "posted" ? (req.postedUrl ?? "").trim() : req.status === "dropped" ? card.postedUrl ?? null : req.status === "candidate" || req.status === "drafting" ? card.postedUrl ?? null : null,
      dropReason: req.status === "dropped" ? (req.dropReason ?? "").trim() : null,
      updatedAt: now,
    };
    rec.board = { ...rec.board, [req.clusterId]: updatedCard };
    rec.updatedAt = now;
    rec.lastCompletionAt = now;
    await this.store.updateSharedQueue(rec);
    const event: SharedQueueEvent = {
      id: idFromHash("qse", `${rec.shareId}|completion|${req.clusterId}|${now}|${Math.random()}`, 14),
      shareId: rec.shareId,
      type: "completion",
      clusterId: req.clusterId,
      actor: req.actorName ?? req.assignee ?? "agent",
      payload: { status: req.status, postedUrl: updatedCard.postedUrl ?? null, dropReason: updatedCard.dropReason ?? null, note: req.note ?? null, assignee: updatedCard.assignee ?? null },
      createdAt: now,
    };
    await this.store.addSharedQueueEvent(event);
    return { ...(await this.publicView(rec)), event: { id: event.id, type: event.type, clusterId: event.clusterId, actor: event.actor, payload: event.payload, createdAt: event.createdAt } };
  }
}
