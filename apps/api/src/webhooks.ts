import {
  BreakingConfigSchema,
  CreateSubscriptionRequestSchema,
  EVENT_VERSION,
  HELD_ALERT_HOURS,
  UpdateSubscriptionRequestSchema,
  inQuietHours,
  publicSubscription,
  validateEvent,
  type BiasLensEvent,
  type BreakingConfig,
  type CreateSubscriptionRequest,
  type EventType,
  type SourceRegistry,
  type Story,
  type StoryCluster,
  type StoryMatchedEventData,
  type SubscriptionFilters,
  type UpdateSubscriptionRequest,
  type WebhookDeliveryRecord,
  type WebhookEventRecord,
  type WebhookSubscription,
} from "@biaslens/shared";
import { idFromHash, matchesFilters } from "@biaslens/core";
import { checkSafeUrl, isPrivateIp, buildSourceMaps } from "@biaslens/ingestion";
import { ApiError } from "./errors";
import { requireAuth, requireScope, type AuthContext } from "./auth";
import type { Store } from "./store";

const NO_SCORES = { memeability: 0, risk: 0, virality: 0, freshness: 0, diversity: 0 };

function passesFilters(sub: WebhookSubscription, cluster: StoryCluster, members: Story[]): boolean {
  const filters = sub.filters ?? {};
  return !Object.values(filters).some((v) => v !== undefined && v !== "") || matchesFilters(cluster, members, filters);
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export type HostResolver = (hostname: string) => Promise<string[]>;

export interface WebhookServiceDeps {
  store: Store;
  registry: SourceRegistry;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  fetchImpl?: FetchLike;
  resolveHost?: HostResolver;
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(bytes = 24): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return toHex(buf);
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return toHex(new Uint8Array(sig));
}

/** Sign a webhook body: header value `t=<unix>,v1=<hex hmac(secret, "${t}.${body}")>` (PRJ-5907). */
export async function signWebhook(secret: string, timestampSec: number, body: string): Promise<string> {
  const v1 = await hmacSha256Hex(secret, `${timestampSec}.${body}`);
  return `t=${timestampSec},v1=${v1}`;
}

/** Receiver-side verification helper (constant-time-ish comparison, replay tolerance in seconds). */
export async function verifyWebhookSignature(
  secret: string,
  header: string,
  body: string,
  nowSec: number = Math.floor(Date.now() / 1000),
  toleranceSec = 300,
): Promise<boolean> {
  const parts = Object.fromEntries(
    header
      .split(",")
      .map((p) => p.trim().split("="))
      .filter((p) => p.length === 2)
      .map(([k, v]) => [k, v]),
  ) as Record<string, string | undefined>;
  const t = Number(parts.t);
  const v1 = parts.v1;
  if (!Number.isFinite(t) || !v1 || !/^[0-9a-f]{64}$/i.test(v1)) return false;
  if (Math.abs(nowSec - t) > toleranceSec) return false;
  const expected = await hmacSha256Hex(secret, `${t}.${body}`);
  if (expected.length !== v1.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.toLowerCase().charCodeAt(i) ^ v1.toLowerCase().charCodeAt(i);
  return diff === 0;
}

function parseOrThrow<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } }, raw: unknown, what: string): T {
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  const detail = r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
  throw new ApiError(400, "VALIDATION_ERROR", `Invalid ${what}: ${detail}`);
}

const MODE_INTERVAL_MS: Record<"hourly" | "daily", number> = { hourly: 3_600_000, daily: 86_400_000 };

export class WebhookService {
  private store: Store;
  private registry: SourceRegistry;
  private env: Record<string, string | undefined>;
  private nowFn: () => Date;
  private fetchImpl: FetchLike;
  private resolveHost?: HostResolver;
  private sourceNames: Record<string, string>;

  constructor(deps: WebhookServiceDeps) {
    this.store = deps.store;
    this.registry = deps.registry;
    this.env = deps.env ?? {};
    this.nowFn = deps.now ?? (() => new Date());
    this.fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
    this.resolveHost = deps.resolveHost;
    this.sourceNames = buildSourceMaps(deps.registry).sourceNameBySource;
  }

  /** Refresh registry-derived display names after an admin registry CRUD change (PRJ-5487). */
  updateRegistry(registry: SourceRegistry) {
    this.registry = registry;
    this.sourceNames = buildSourceMaps(registry).sourceNameBySource;
  }

  private now(): Date {
    return this.nowFn();
  }

  private maxAttempts(): number {
    const n = Number(this.env.WEBHOOK_MAX_ATTEMPTS ?? 5);
    return Number.isFinite(n) && n >= 1 ? Math.min(10, Math.floor(n)) : 5;
  }

  private retentionMs(): number {
    const days = Number(this.env.EVENT_RETENTION_DAYS ?? 14);
    return (Number.isFinite(days) && days > 0 ? Math.min(90, days) : 14) * 86_400_000;
  }

  private modeIntervalMs(mode: "hourly" | "daily"): number {
    const key = mode === "hourly" ? "SUBSCRIPTION_HOURLY_MS" : "SUBSCRIPTION_DAILY_MS";
    const raw = this.env[key];
    const n = raw !== undefined ? Number(raw) : NaN;
    return Number.isFinite(n) && n >= 0 ? n : MODE_INTERVAL_MS[mode];
  }

  private backoffBaseMs(): number {
    const n = Number(this.env.WEBHOOK_BACKOFF_BASE_MS ?? 30_000);
    return Number.isFinite(n) && n >= 0 ? n : 30_000;
  }

  private timeoutMs(): number {
    const n = Number(this.env.WEBHOOK_TIMEOUT_MS ?? 5000);
    return Number.isFinite(n) && n > 0 ? n : 5000;
  }

  /** SSRF guard: public https URL only; optional DNS resolver catches private-IP rebinding (PRJ-5909). */
  async assertSafeWebhookUrl(raw: string): Promise<URL> {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      throw new ApiError(400, "VALIDATION_ERROR", "Invalid webhook URL");
    }
    const bad = checkSafeUrl(u.toString());
    if (bad) throw new ApiError(400, "WEBHOOK_URL_BLOCKED", `Webhook URL rejected: ${bad}`);
    if (u.protocol !== "https:" && this.env.WEBHOOK_ALLOW_HTTP !== "true") {
      throw new ApiError(400, "WEBHOOK_URL_BLOCKED", "Webhook URL must use https://");
    }
    if (this.resolveHost) {
      let ips: string[];
      try {
        ips = await this.resolveHost(u.hostname);
      } catch {
        throw new ApiError(400, "WEBHOOK_URL_BLOCKED", "Webhook host could not be resolved");
      }
      if (ips.length === 0) throw new ApiError(400, "WEBHOOK_URL_BLOCKED", "Webhook host did not resolve to any address");
      for (const ip of ips) {
        if (isPrivateIp(ip)) throw new ApiError(400, "WEBHOOK_URL_BLOCKED", `Webhook host resolves to a private or unsafe address (${ip})`);
      }
    }
    return u;
  }

  private requireOwner(sub: WebhookSubscription | undefined, auth: AuthContext): WebhookSubscription {
    if (!sub || sub.agent !== auth.agent) throw new ApiError(404, "NOT_FOUND", "Subscription not found");
    return sub;
  }

  private async buildEvent(type: EventType, agent: string | null, subscriptionId: string | null, data: unknown, at: Date): Promise<{ record: WebhookEventRecord; payload: BiasLensEvent }> {
    const nowIso = at.toISOString();
    const eventId = idFromHash("evt", `${type}|${agent ?? "global"}|${subscriptionId ?? "none"}|${nowIso}|${Math.random()}`, 16);
    const candidate = { id: eventId, type, version: EVENT_VERSION, createdAt: nowIso, agent, subscriptionId, data };
    const validated = validateEvent(candidate);
    if (!validated.ok) {
      throw new ApiError(500, "EVENT_INVALID", `Event failed catalogue schema (${type}): ${validated.errors.join("; ")}`);
    }
    const record: WebhookEventRecord = {
      eventId,
      type,
      version: EVENT_VERSION,
      agent,
      subscriptionId,
      payload: validated.event,
      createdAt: nowIso,
      expiresAt: new Date(at.getTime() + this.retentionMs()).toISOString(),
    };
    return { record, payload: validated.event };
  }

  private newSubscriptionId(): string {
    return `sub_${randomToken(8)}`;
  }

  private async sendVerificationChallenge(sub: WebhookSubscription): Promise<{ ok: boolean; status: number | null; error?: string }> {
    const at = this.now();
    const token = sub.verificationToken ?? randomToken(16);
    const { record, payload } = await this.buildEvent(
      "webhook.verification",
      sub.agent,
      sub.subId,
      { subscriptionId: sub.subId, token, challenge: `${sub.subId}.${token}` },
      at,
    );
    void record;
    const body = JSON.stringify(payload);
    const ts = Math.floor(at.getTime() / 1000);
    const signature = await signWebhook(sub.secret, ts, body);
    try {
      const url = await this.assertSafeWebhookUrl(sub.url);
      const res = await this.fetchWithTimeout(url.toString(), {
        method: "POST",
        redirect: "manual",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "BiasLens-Webhooks/1.0",
          "X-BiasLens-Event-Id": record.eventId,
          "X-BiasLens-Event-Type": "webhook.verification",
          "BiasLens-Signature": signature,
          "BiasLens-Timestamp": String(ts),
        },
        body,
      });
      if (res.status >= 200 && res.status < 300) {
        sub.verified = true;
        sub.verificationToken = null;
        return { ok: true, status: res.status };
      }
      sub.verificationToken = token;
      return { ok: false, status: res.status, error: `Challenge endpoint returned HTTP ${res.status}` };
    } catch (err) {
      sub.verificationToken = token;
      return { ok: false, status: null, error: (err as Error)?.message ?? "Challenge delivery failed" };
    }
  }

  async createSubscription(raw: unknown, auth: AuthContext | null) {
    const a = requireScope(auth, "subscriptions:write");
    const req = parseOrThrow<CreateSubscriptionRequest>(CreateSubscriptionRequestSchema, raw ?? {}, "subscription request");
    await this.assertSafeWebhookUrl(req.url);
    const now = this.now();
    const nowIso = now.toISOString();
    const breaking: BreakingConfig = { minMeme: 70, minVelocity: 65, cooldownMinutes: 60, ...(req.breaking ?? {}) };
    const sub: WebhookSubscription = {
      subId: this.newSubscriptionId(),
      agent: a.agent,
      name: req.name ?? `subscription-${new URL(req.url).hostname}`,
      url: req.url,
      secret: `whsec_${randomToken(32)}`,
      filters: (req.filters ?? {}) as SubscriptionFilters,
      mode: req.mode ?? "realtime",
      digestLimit: req.digestLimit ?? 5,
      kind: req.kind ?? "watch",
      breaking,
      enabled: req.enabled ?? true,
      verified: false,
      verificationToken: randomToken(16),
      digestBuffer: [],
      lastDigestAt: null,
      lastDeliveryAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const challenge = await this.sendVerificationChallenge(sub);
    await this.store.saveSubscription(sub);
    return {
      ...publicSubscription(sub),
      signingSecret: sub.secret,
      verificationToken: sub.verified ? null : sub.verificationToken,
      verification: challenge,
    };
  }

  async listSubscriptions(auth: AuthContext | null) {
    const a = requireScope(auth, "subscriptions:write");
    const items = await this.store.listSubscriptions(a.agent);
    return { items: items.map(publicSubscription), count: items.length };
  }

  async getSubscription(subId: string, auth: AuthContext | null) {
    const a = requireScope(auth, "subscriptions:write");
    const sub = this.requireOwner(await this.store.getSubscription(subId), a);
    return publicSubscription(sub);
  }

  async updateSubscription(subId: string, raw: unknown, auth: AuthContext | null) {
    const a = requireScope(auth, "subscriptions:write");
    const sub = this.requireOwner(await this.store.getSubscription(subId), a);
    const req = parseOrThrow<UpdateSubscriptionRequest>(UpdateSubscriptionRequestSchema, raw ?? {}, "subscription update");
    const nowIso = this.now().toISOString();
    let challenge: { ok: boolean; status: number | null; error?: string } | undefined;
    if (req.url !== undefined && req.url !== sub.url) {
      await this.assertSafeWebhookUrl(req.url);
      sub.url = req.url;
      sub.verified = false;
      sub.verificationToken = randomToken(16);
    }
    if (req.name !== undefined) sub.name = req.name;
    if (req.filters !== undefined) sub.filters = req.filters as SubscriptionFilters;
    if (req.mode !== undefined) sub.mode = req.mode;
    if (req.digestLimit !== undefined) sub.digestLimit = req.digestLimit;
    if (req.kind !== undefined) sub.kind = req.kind;
    if (req.breaking !== undefined) sub.breaking = { ...sub.breaking, ...req.breaking };
    if (req.enabled !== undefined) sub.enabled = req.enabled;
    sub.updatedAt = nowIso;
    if (!sub.verified && (req.url !== undefined || req.enabled !== false)) {
      challenge = await this.sendVerificationChallenge(sub);
    }
    await this.store.updateSubscription(sub);
    return {
      ...publicSubscription(sub),
      ...(challenge ? { verification: challenge } : {}),
      ...(req.url !== undefined && !sub.verified ? { verificationToken: sub.verificationToken } : {}),
    };
  }

  async deleteSubscription(subId: string, auth: AuthContext | null) {
    const a = requireScope(auth, "subscriptions:write");
    const sub = this.requireOwner(await this.store.getSubscription(subId), a);
    await this.store.deleteSubscription(sub.subId);
    return { subscriptionId: sub.subId, deleted: true };
  }

  async verifySubscription(subId: string, auth: AuthContext | null) {
    const a = requireScope(auth, "subscriptions:write");
    const sub = this.requireOwner(await this.store.getSubscription(subId), a);
    if (sub.verified) return { ...publicSubscription(sub), verification: { ok: true, status: 200 } };
    if (!sub.verificationToken) sub.verificationToken = randomToken(16);
    const verification = await this.sendVerificationChallenge(sub);
    sub.updatedAt = this.now().toISOString();
    await this.store.updateSubscription(sub);
    return { ...publicSubscription(sub), verification, verificationToken: sub.verified ? null : sub.verificationToken };
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs());
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private async createDelivery(sub: WebhookSubscription, ev: WebhookEventRecord): Promise<WebhookDeliveryRecord> {
    const nowIso = this.now().toISOString();
    const delivery: WebhookDeliveryRecord = {
      deliveryId: idFromHash("dlv", `${ev.eventId}|${sub.subId}|${nowIso}|${Math.random()}`, 14),
      subscriptionId: sub.subId,
      eventId: ev.eventId,
      url: sub.url,
      attempt: 0,
      maxAttempts: this.maxAttempts(),
      status: "pending",
      responseCode: null,
      latencyMs: null,
      error: null,
      signature: null,
      createdAt: nowIso,
      deliveredAt: null,
      nextAttemptAt: nowIso,
    };
    await this.store.addDelivery(delivery);
    return this.attemptDelivery(delivery, sub, ev);
  }

  private async attemptDelivery(delivery: WebhookDeliveryRecord, sub: WebhookSubscription, ev: WebhookEventRecord): Promise<WebhookDeliveryRecord> {
    const now = this.now();
    const nowIso = now.toISOString();
    const attempt = delivery.attempt + 1;
    let updated: WebhookDeliveryRecord = { ...delivery, attempt };
    try {
      const url = await this.assertSafeWebhookUrl(delivery.url);
      const body = JSON.stringify(ev.payload);
      const ts = Math.floor(now.getTime() / 1000);
      const signature = await signWebhook(sub.secret, ts, body);
      updated.signature = signature;
      updated.url = url.toString();
      const started = Date.now();
      const res = await this.fetchWithTimeout(url.toString(), {
        method: "POST",
        redirect: "manual",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "BiasLens-Webhooks/1.0",
          "X-BiasLens-Event-Id": ev.eventId,
          "X-BiasLens-Event-Type": ev.type,
          "X-BiasLens-Delivery-Id": delivery.deliveryId,
          "X-BiasLens-Attempt": String(attempt),
          "BiasLens-Signature": signature,
          "BiasLens-Timestamp": String(ts),
        },
        body,
      });
      const latency = Math.max(0, Date.now() - started);
      updated.latencyMs = latency;
      updated.responseCode = res.status;
      if (res.status >= 200 && res.status < 300) {
        updated.status = "delivered";
        updated.deliveredAt = nowIso;
        updated.nextAttemptAt = null;
        updated.error = null;
        sub.lastDeliveryAt = nowIso;
        sub.updatedAt = nowIso;
        await this.store.updateSubscription(sub);
      } else {
        updated.error = `HTTP ${res.status}`;
        this.scheduleRetryOrDeadLetter(updated, attempt, now);
      }
    } catch (err) {
      updated.responseCode = null;
      updated.latencyMs = 0;
      updated.error = (err as Error)?.message ?? "delivery failed";
      this.scheduleRetryOrDeadLetter(updated, attempt, now);
    }
    await this.store.updateDelivery(updated);
    return updated;
  }

  private scheduleRetryOrDeadLetter(delivery: WebhookDeliveryRecord, attempt: number, now: Date) {
    if (attempt >= delivery.maxAttempts) {
      delivery.status = "dead_letter";
      delivery.nextAttemptAt = null;
      return;
    }
    const base = this.backoffBaseMs();
    const jitter = base > 0 ? idFromHash("jit", `${delivery.deliveryId}|${attempt}`, 6).replace(/\D/g, "").slice(0, 4) : "0";
    const jitterMs = base > 0 ? (Number(jitter || "0") % Math.max(1, Math.floor(base / 2))) : 0;
    const delay = Math.min(3_600_000, base * Math.pow(2, attempt - 1)) + jitterMs;
    delivery.status = "pending";
    delivery.nextAttemptAt = new Date(now.getTime() + delay).toISOString();
    delivery.deliveredAt = null;
  }

  private async emitToSubscription(sub: WebhookSubscription, type: EventType, data: unknown): Promise<{ event: WebhookEventRecord; delivery: WebhookDeliveryRecord }> {
    const at = this.now();
    const { record } = await this.buildEvent(type, sub.agent, sub.subId, data, at);
    await this.store.addEvent(record);
    const delivery = await this.createDelivery(sub, record);
    return { event: record, delivery };
  }

  /**
   * Deliver the weekly agent digest through the existing digest/webhook delivery channel (PRJ-5905).
   * Recipient agent defaults to env.WEEKLY_DIGEST_RECIPIENT or "operator"; only enabled+verified
   * subscriptions for that agent receive the `subscription.digest` event (mode "weekly").
   */
  async emitWeeklyDigest(digest: {
    weekStart: string;
    weekEnd: string;
    generatedAt: string;
    summary: string;
    empty: boolean;
    posts: { postedFeedback: number };
  }): Promise<{ eventIds: string[]; deliveries: WebhookDeliveryRecord[] }> {
    const recipient = this.env.WEEKLY_DIGEST_RECIPIENT || "operator";
    const subs = (await this.store.listSubscriptions(recipient)).filter((s) => s.enabled && s.verified);
    const eventIds: string[] = [];
    const deliveries: WebhookDeliveryRecord[] = [];
    for (const sub of subs) {
      const { event, delivery } = await this.emitToSubscription(sub, "subscription.digest", {
        subscriptionId: sub.subId,
        mode: "weekly",
        generatedAt: digest.generatedAt,
        items: [],
        totalMatched: digest.posts.postedFeedback,
        truncated: false,
        weeklyDigest: {
          weekStart: digest.weekStart,
          weekEnd: digest.weekEnd,
          summary: digest.summary,
          empty: digest.empty,
          digest: digest as unknown as Record<string, unknown>,
        },
      });
      eventIds.push(event.eventId);
      deliveries.push(delivery);
    }
    return { eventIds, deliveries };
  }

  /** Emit an event targeted at an agent (claim.expiring, meme.completed, post.published, ...). */
  async emitAgentEvent(agent: string, type: "claim.expiring" | "meme.completed" | "post.published" | "task.updated" | "meme.spike" | "report.urgent", data: unknown): Promise<{ eventId: string; deliveries: WebhookDeliveryRecord[] }> {
    const at = this.now();
    const { record } = await this.buildEvent(type, agent, null, data, at);
    await this.store.addEvent(record);
    const subs = (await this.store.listSubscriptions(agent)).filter((s) => s.enabled && s.verified);
    const deliveries: WebhookDeliveryRecord[] = [];
    for (const sub of subs) {
      deliveries.push(await this.createDelivery(sub, record));
    }
    return { eventId: record.eventId, deliveries };
  }

  private async claimStatusFor(storyId: string, clusterId: string | null): Promise<StoryMatchedEventData["claimStatus"]> {
    const active = await this.store.getActiveClaimForStory(storyId, clusterId);
    return active ? "claimed" : "unclaimed";
  }

  private async bufferOrDeliver(sub: WebhookSubscription, data: StoryMatchedEventData, at: Date): Promise<void> {
    if (sub.mode !== "realtime") {
      const atIso = at.toISOString();
      if (!sub.digestBuffer.some((b) => b.payload.storyId === data.storyId && b.payload.clusterId === data.clusterId)) {
        sub.digestBuffer.push({ at: atIso, payload: data });
        if (sub.digestBuffer.length > 200) sub.digestBuffer = sub.digestBuffer.slice(-200);
        sub.updatedAt = atIso;
        await this.store.updateSubscription(sub);
      }
      return;
    }
    await this.emitToSubscription(sub, "story.matched", data);
  }

  private async matchData(sub: WebhookSubscription, cluster: StoryCluster, rep: Story): Promise<StoryMatchedEventData> {
    const scores = cluster.scores ?? NO_SCORES;
    return {
      subscriptionId: sub.subId,
      clusterId: cluster.id,
      storyId: rep.id,
      headline: rep.title,
      sourceName: this.sourceNames[rep.sourceId] ?? rep.sourceId,
      url: rep.canonicalUrl || rep.url,
      publishedAt: rep.publishedAt ?? null,
      scores: { memeability: scores.memeability, risk: scores.risk, virality: scores.virality, freshness: scores.freshness, bias: cluster.bias.median },
      claimStatus: await this.claimStatusFor(rep.id, cluster.id),
    };
  }

  /**
   * Ingest-cycle dispatch (PRJ-5906, 5913): match new clusters against watch subscriptions and breaking-alert
   * subscriptions. `changed` holds older clusters this update touched: they can still become breaking (PRJ-5441).
   */
  async dispatchNewClusters(clusters: StoryCluster[], stories: Story[], at: Date = this.now(), changed: StoryCluster[] = []): Promise<{ matched: number; breaking: number; digestsSent: number }> {
    const subs = (await this.store.listSubscriptions()).filter((s) => s.enabled && s.verified);
    const storyById = new Map(stories.map((s) => [s.id, s]));
    let matched = 0;
    let breaking = 0;
    for (const cluster of clusters) {
      if (cluster.lifecycle === "takedown" || cluster.lifecycle === "quarantined") continue;
      const rep = storyById.get(cluster.representativeArticleId);
      if (!rep) continue;
      const members = cluster.articleIds.map((id) => storyById.get(id)).filter((s): s is Story => Boolean(s));
      for (const sub of subs) {
        if (sub.kind === "breaking" || !passesFilters(sub, cluster, members)) continue;
        await this.bufferOrDeliver(sub, await this.matchData(sub, cluster, rep), at);
        matched++;
      }
    }
    for (const sub of subs) if (sub.kind === "breaking") breaking += await this.dispatchBreaking(sub, [...clusters, ...changed], storyById, at);
    const digestsSent = await this.flushDigests(at);
    return { matched, breaking, digestsSent };
  }

  /** At most one alert per cooldown window: the strongest story, once per cluster. In quiet hours it is held (PRJ-5441). */
  private async dispatchBreaking(sub: WebhookSubscription, clusters: StoryCluster[], storyById: Map<string, Story>, at: Date): Promise<number> {
    const realtime = sub.mode === "realtime";
    const oldest = at.getTime() - HELD_ALERT_HOURS * 3_600_000;
    const held = sub.digestBuffer.filter((b) => Date.parse(b.at) >= oldest);
    const found: { at: string; payload: StoryMatchedEventData }[] = [];
    for (const cluster of clusters) {
      if (cluster.lifecycle === "takedown" || cluster.lifecycle === "quarantined") continue;
      const scores = cluster.scores ?? NO_SCORES;
      const velocity = Math.round(0.5 * scores.virality + 0.5 * scores.freshness);
      if (scores.memeability < sub.breaking.minMeme || velocity < sub.breaking.minVelocity) continue;
      if (await this.store.hasBreakingAlert(sub.subId, cluster.id)) continue;
      const members: Story[] = [];
      for (const id of new Set([cluster.representativeArticleId, ...cluster.articleIds])) {
        const story = storyById.get(id) ?? (await this.store.getStory(id));
        if (story) storyById.set(id, story), members.push(story);
      }
      const rep = storyById.get(cluster.representativeArticleId);
      if (!rep || !passesFilters(sub, cluster, members)) continue;
      found.push({ at: at.toISOString(), payload: { ...(await this.matchData(sub, cluster, rep)), reason: "breaking_alert", velocity } });
    }
    if (!realtime) {
      for (const { payload } of found) {
        await this.store.recordBreakingAlert(sub.subId, payload.clusterId, at.toISOString());
        await this.bufferOrDeliver(sub, payload, at);
      }
      return found.length;
    }
    const fresh = new Set(found.map((c) => c.payload.clusterId));
    const waiting = [...found, ...held.filter((h) => !fresh.has(h.payload.clusterId))].sort((a, b) => b.payload.scores.memeability - a.payload.scores.memeability || (b.payload.velocity ?? 0) - (a.payload.velocity ?? 0) || a.payload.clusterId.localeCompare(b.payload.clusterId));
    const keep = async (items: typeof waiting) => {
      if (!items.length && !sub.digestBuffer.length) return;
      sub.digestBuffer = items.slice(0, 5);
      sub.updatedAt = at.toISOString();
      await this.store.updateSubscription(sub);
    };
    if (inQuietHours(sub.breaking.quietHours, at)) {
      await keep(waiting);
      return 0;
    }
    if (!waiting.length) {
      await keep([]);
      return 0;
    }
    const cooldownStart = at.getTime() - sub.breaking.cooldownMinutes * 60_000;
    const recent = await this.store.listEvents({ agent: sub.agent, limit: 1000 });
    if (recent.some((e) => e.type === "story.matched" && e.subscriptionId === sub.subId && (e.payload as { data?: { reason?: string } }).data?.reason === "breaking_alert" && Date.parse(e.createdAt) > cooldownStart)) return 0;
    for (const { payload } of waiting) {
      if (!fresh.has(payload.clusterId)) {
        // Held for hours: it may have been taken down or claimed since.
        const now = await this.store.getCluster(payload.clusterId);
        if (!now || now.lifecycle === "takedown" || now.lifecycle === "quarantined") continue;
        payload.claimStatus = await this.claimStatusFor(payload.storyId, payload.clusterId);
      }
      await keep([]);
      await this.store.recordBreakingAlert(sub.subId, payload.clusterId, at.toISOString());
      await this.bufferOrDeliver(sub, payload, at);
      return 1;
    }
    await keep([]);
    return 0;
  }

  /** Send due hourly/daily digest events: top-N by memeability, deduped, claim status refreshed at send time (PRJ-5910). */
  async flushDigests(at: Date = this.now()): Promise<number> {
    const subs = (await this.store.listSubscriptions()).filter((s) => s.enabled && s.verified && s.mode !== "realtime");
    let sent = 0;
    for (const sub of subs) {
      if (sub.digestBuffer.length === 0) continue;
      if (sub.kind === "breaking" && inQuietHours(sub.breaking.quietHours, at)) continue;
      const interval = this.modeIntervalMs(sub.mode as "hourly" | "daily");
      const anchor = sub.lastDigestAt ? Date.parse(sub.lastDigestAt) : Date.parse(sub.createdAt);
      if (Number.isFinite(anchor) && at.getTime() - anchor < interval) continue;
      const seen = new Set<string>();
      const deduped = sub.digestBuffer.filter((b) => {
        const k = `${b.payload.clusterId}|${b.payload.storyId}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      const sorted = [...deduped].sort((a, b) => b.payload.scores.memeability - a.payload.scores.memeability || a.payload.clusterId.localeCompare(b.payload.clusterId));
      const top = sorted.slice(0, sub.digestLimit);
      const items = [];
      for (const entry of top) {
        items.push({
          storyId: entry.payload.storyId,
          clusterId: entry.payload.clusterId,
          headline: entry.payload.headline,
          sourceName: entry.payload.sourceName,
          url: entry.payload.url,
          memeability: entry.payload.scores.memeability,
          risk: entry.payload.scores.risk,
          claimStatus: await this.claimStatusFor(entry.payload.storyId, entry.payload.clusterId),
        });
      }
      await this.emitToSubscription(sub, "subscription.digest", {
        subscriptionId: sub.subId,
        mode: sub.mode,
        generatedAt: at.toISOString(),
        items,
        totalMatched: deduped.length,
        truncated: deduped.length > top.length,
      });
      sub.digestBuffer = [];
      sub.lastDigestAt = at.toISOString();
      sub.updatedAt = at.toISOString();
      await this.store.updateSubscription(sub);
      sent++;
    }
    return sent;
  }

  async testEvent(subId: string, auth: AuthContext | null) {
    const a = requireScope(auth, "subscriptions:write");
    const sub = this.requireOwner(await this.store.getSubscription(subId), a);
    const at = this.now();
    const deliveryId = idFromHash("dlv", `test|${sub.subId}|${at.toISOString()}|${Math.random()}`, 14);
    const { record } = await this.buildEvent("subscription.test", sub.agent, sub.subId, { subscriptionId: sub.subId, message: "BiasLens test event", deliveryId }, at);
    await this.store.addEvent(record);
    const nowIso = at.toISOString();
    const delivery: WebhookDeliveryRecord = {
      deliveryId,
      subscriptionId: sub.subId,
      eventId: record.eventId,
      url: sub.url,
      attempt: 0,
      maxAttempts: this.maxAttempts(),
      status: "pending",
      responseCode: null,
      latencyMs: null,
      error: null,
      signature: null,
      createdAt: nowIso,
      deliveredAt: null,
      nextAttemptAt: nowIso,
    };
    await this.store.addDelivery(delivery);
    const result = await this.attemptDelivery(delivery, sub, record);
    return { delivery: result, eventId: record.eventId, event: record.payload };
  }

  async listDeliveries(subId: string, raw: Record<string, unknown>, auth: AuthContext | null) {
    const a = requireScope(auth, "subscriptions:write");
    const sub = this.requireOwner(await this.store.getSubscription(subId), a);
    const status = typeof raw.status === "string" && raw.status ? raw.status : null;
    let items = await this.store.listDeliveries(sub.subId, 200);
    if (status) items = items.filter((d) => d.status === status);
    return { subscriptionId: sub.subId, items, count: items.length, deadLetters: items.filter((d) => d.status === "dead_letter").length };
  }

  async replayDelivery(subId: string, deliveryId: string, auth: AuthContext | null) {
    const a = requireScope(auth, "subscriptions:write");
    const sub = this.requireOwner(await this.store.getSubscription(subId), a);
    const original = await this.store.getDelivery(deliveryId);
    if (!original || original.subscriptionId !== sub.subId) throw new ApiError(404, "NOT_FOUND", "Delivery not found");
    const ev = await this.store.getEvent(original.eventId);
    if (!ev) throw new ApiError(404, "NOT_FOUND", "Event not found for delivery");
    const nowIso = this.now().toISOString();
    const replay: WebhookDeliveryRecord = {
      deliveryId: idFromHash("dlv", `replay|${original.deliveryId}|${nowIso}|${Math.random()}`, 14),
      subscriptionId: sub.subId,
      eventId: original.eventId,
      url: sub.url,
      attempt: 0,
      maxAttempts: this.maxAttempts(),
      status: "pending",
      responseCode: null,
      latencyMs: null,
      error: null,
      signature: null,
      createdAt: nowIso,
      deliveredAt: null,
      nextAttemptAt: nowIso,
    };
    await this.store.addDelivery(replay);
    const updated = await this.attemptDelivery(replay, sub, ev);
    return { replayOf: original.deliveryId, delivery: updated };
  }

  /** Process due retries (also used by cron). */
  async processPending(): Promise<{ processed: number; delivered: number; deadLetter: number }> {
    const nowIso = this.now().toISOString();
    const pending = await this.store.listPendingDeliveries(nowIso, 50);
    let delivered = 0;
    let deadLetter = 0;
    for (const d of pending) {
      const sub = await this.store.getSubscription(d.subscriptionId);
      const ev = await this.store.getEvent(d.eventId);
      if (!sub || !ev) {
        const failed = { ...d, status: "dead_letter" as const, error: !sub ? "subscription deleted" : "event purged", nextAttemptAt: null };
        await this.store.updateDelivery(failed);
        deadLetter++;
        continue;
      }
      const res = await this.attemptDelivery(d, sub, ev);
      if (res.status === "delivered") delivered++;
      else if (res.status === "dead_letter") deadLetter++;
    }
    return { processed: pending.length, delivered, deadLetter };
  }

  /** Cron helper: flush due digests and process retries. */
  async processDue(at: Date = this.now()): Promise<{ digestsSent: number; processed: number; delivered: number; deadLetter: number }> {
    const digestsSent = await this.flushDigests(at);
    const p = await this.processPending();
    return { digestsSent, ...p };
  }

  /** Pull-style replay/catch-up from a cursor event ID (PRJ-5911); shared IDs with webhook deliveries. */
  async listEvents(raw: Record<string, unknown>, auth: AuthContext | null) {
    const a = requireAuth(auth);
    const limit = Math.min(200, Math.max(1, Number(raw.limit ?? 100) || 100));
    const typeFilter = typeof raw.types === "string" && raw.types ? new Set(raw.types.split(",").map((t) => t.trim()).filter(Boolean)) : null;
    let sinceCreatedAt: string | undefined;
    let sinceEventId: string | undefined;
    if (typeof raw.since === "string" && raw.since) {
      const cursor = await this.store.getEvent(raw.since);
      if (!cursor) throw new ApiError(400, "INVALID_CURSOR", `Unknown event cursor: ${raw.since}`);
      sinceCreatedAt = cursor.createdAt;
      sinceEventId = cursor.eventId;
    }
    const rawEvents = await this.store.listEvents({ agent: a.agent, sinceCreatedAt, sinceEventId, limit: 1000 });
    const filtered = typeFilter ? rawEvents.filter((e) => typeFilter.has(e.type)) : rawEvents;
    const page = filtered.slice(0, limit);
    const nextCursor = filtered.length > limit ? page[page.length - 1]?.eventId ?? null : null;
    return {
      items: page.map((e) => e.payload),
      count: page.length,
      nextCursor,
      hasMore: filtered.length > limit,
      since: typeof raw.since === "string" ? raw.since : null,
    };
  }
}
