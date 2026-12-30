import { Hono, type Context } from "hono";
import { SOURCE_REGISTRY_SEED, corsHeaders, securityHeaders, type SourceRegistry } from "@biaslens/shared";
import { ApiError, validationError } from "./errors";
import { authenticateRequest, requireAdminScope, loadApiKeysFromEnv, type ApiKeyRecord, type AuthContext } from "./auth";
import { sha256Hex } from "@biaslens/core";
import { registryToOpml, type SafeFetcher } from "@biaslens/ingestion";
import type { FetchLike, HostResolver } from "./webhooks";
import { QueueShareService } from "./queue-share";
import { BiasLensService } from "./service";
import { runIngestion } from "./ingest";
import { runBudgetedIngestion, type IngestionEnv } from "./ingestion-runner";
import { addLedgerUsage, evaluateGate, gateStatus, meterD1, type D1Meter, type LedgerBuffer } from "./usage-gate";
import type { D1Like } from "./d1";
import { MCP_SERVER_INFO, MCP_TOOLS, handleMcpRequest } from "./mcp";
import { buildOpenApi } from "./openapi";
import { briefingMarkdown, renderBriefing, renderSitemap, storyPage, renderComparePage, renderSourcePage } from "./source-page";
import { TokenBucketLimiter } from "./rate-limit";
import type { Store } from "./store";
import type { RawArchiveBucket } from "./archive";

export interface CreateAppOptions {
  store: Store;
  registry?: SourceRegistry;
  /** True when `registry` is already the active admin revision, so requests skip the revision lookup (PRJ-5487). */
  registryResolved?: boolean;
  /** Called after an admin edit so the caller can refresh its cached registry. */
  onRegistryChange?: (registry: SourceRegistry) => void;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  apiKeys?: ApiKeyRecord[];
  deepLinkBase?: string;
  /** Optional fetcher override for tests (mock network). */
  ingestionFetcher?: SafeFetcher;
  /** Optional webhook delivery fetch override for tests. */
  fetchImpl?: FetchLike;
  /** Optional DNS resolver override to simulate webhook DNS rebinding checks. */
  resolveHost?: HostResolver;
  /** Private R2-compatible bucket for the content-addressed raw payload archive (PRJ-6089). */
  archiveBucket?: RawArchiveBucket;
  /** Raw Worker env (bindings: DB, RAW, HYPERDRIVE) for budgeted ingestion runs. */
  workerEnv?: IngestionEnv;
  /** D1 usage meter shared with the Worker entry (free-tier ledger). */
  meter?: D1Meter;
  rawDb?: D1Like;
  /** The Worker makes an app for every request, so it must pass one that outlives them. */
  limiter?: TokenBucketLimiter;
  /** Saves up read-only usage between requests. Without it, usage is saved after every request. */
  ledger?: LedgerBuffer;
  /** Keeps the Worker running for work that can finish after the reply. */
  waitUntil?: (work: Promise<unknown>) => void;
}

/** ETag + Cache-Control responder for public GET reads (PRJ-5853). Supports If-None-Match -> 304. */
function sendCached(c: Context, data: unknown, opts: { maxAge: number; swr?: number }) {
  const body = JSON.stringify(data);
  const etag = `"${sha256Hex(body).slice(0, 32)}"`;
  const cacheControl = `public, max-age=${opts.maxAge}${opts.swr !== undefined ? `, stale-while-revalidate=${opts.swr}` : ""}`;
  c.header("Cache-Control", cacheControl);
  c.header("ETag", etag);
  const inm = c.req.header("if-none-match");
  if (inm && inm.split(",").map((s) => s.trim()).includes(etag)) {
    return c.body(null, 304);
  }
  return c.body(body, 200, { "Content-Type": "application/json; charset=utf-8" });
}

/** The biggest real request is a registry import, well under this. */
const MAX_BODY_BYTES = 1_000_000;
const tooLarge = () => new ApiError(413, "PAYLOAD_TOO_LARGE", "The request body is over 1 MB");

async function readJson(c: Context): Promise<unknown> {
  const text = await c.req.text();
  if (text.length > MAX_BODY_BYTES) throw tooLarge();
  if (!text || !text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, "VALIDATION_ERROR", "Request body is not valid JSON");
  }
}

/**
 * Requests that still work when the daily budget has run out. Either they are not GET but only read, or stopping them
 * would leave harm in place: switches, complaints, takedowns, corrections, privacy requests and withdrawing access.
 * The second kind write a few rows each and are rate limited or need an admin key.
 */
const WORKS_OVER_BUDGET = new RegExp(
  `^/api/v1/(?:${[
    // only read
    "stories/batch",
    "rank",
    "pick",
    "captions/validate",
    "scores/normalise",
    "scores/extreme-lean/assess",
    "admin/experiments/validate",
    "admin/experiments/ranking",
    // must not wait until tomorrow
    "reports",
    "reports/[^/]+/appeal",
    "outlet-appeals",
    "stories/[^/]+/report",
    "queues/shares/[^/]+/revoke",
    "admin/kill",
    "admin/cost/kill",
    "admin/election-mode",
    "admin/editions/[^/]+/rollback",
    "admin/reports/[^/]+/decide",
    "admin/outlet-appeals/[^/]+/decide",
    "admin/meme-artifacts/[^/]+/moderate",
    "admin/sources/[^/]+/quarantine",
    "admin/corrections",
    "admin/dsar(?:/[^/]+/complete)?",
    "admin/incidents(?:/.+)?",
    "admin/keys/[^/]+(?:/rotate)?",
    "admin/session",
    "admin/mfa/.+",
  ].join("|")})$`,
);

export function createApp(opts: CreateAppOptions) {
  const registry = opts.registry ?? SOURCE_REGISTRY_SEED;
  const env = opts.env ?? {};
  const service = new BiasLensService({
    store: opts.store,
    registry,
    registryResolved: opts.registryResolved,
    onRegistryChange: opts.onRegistryChange,
    env,
    now: opts.now,
    deepLinkBase: opts.deepLinkBase,
    fetchImpl: opts.fetchImpl,
    resolveHost: opts.resolveHost,
    ingestionFetcher: opts.ingestionFetcher,
    archiveBucket: opts.archiveBucket,
    waitUntil: opts.waitUntil,
  });
  const queueShares = new QueueShareService({ store: opts.store, now: opts.now });
  const envKeysPromise = loadApiKeysFromEnv(env).catch(() => [] as ApiKeyRecord[]);
  const explicitKeys = new Map((opts.apiKeys ?? []).map((k) => [k.prefix, k]));
  const lookup = {
    async findApiKeyByPrefix(prefix: string) {
      const local = explicitKeys.get(prefix);
      if (local) return local;
      const envKeys = await envKeysPromise;
      const fromEnv = envKeys.find((k) => k.prefix === prefix);
      if (fromEnv) return fromEnv;
      return service.store.findApiKeyByPrefix(prefix);
    },
    async findApiKeyByHash(hash: string) {
      const local = [...explicitKeys.values()].find((k) => k.hash === hash);
      if (local) return local;
      const envKeys = await envKeysPromise;
      const fromEnv = envKeys.find((k) => k.hash === hash);
      if (fromEnv) return fromEnv;
      const stored = await service.store.listApiKeys();
      return stored.find((k) => k.hash === hash);
    },
  };

  const app = new Hono();

  app.use("*", async (c, next) => {
    // Incoming X-Request-Id is honoured when it is a safe correlation id, otherwise a new one is generated (PRJ-5856).
    const inboundRequestId = c.req.header("x-request-id");
    const requestId = inboundRequestId && /^[A-Za-z0-9_.:-]{6,80}$/.test(inboundRequestId) ? inboundRequestId : `req_${crypto.randomUUID()}`;
    c.set("requestId" as never, requestId as never);
    const origin = c.req.header("origin") ?? null;
    const cors = corsHeaders(origin, env.ALLOWED_ORIGINS);
    if (c.req.method === "OPTIONS") {
      const headers: Record<string, string> = { ...cors, ...securityHeaders(), "X-Request-Id": requestId };
      return new Response(null, { status: 204, headers });
    }
    if (Number(c.req.header("content-length") ?? 0) > MAX_BODY_BYTES) throw tooLarge();
    // Before anything is read or written, whatever key or address the caller sends (PRJ-6198).
    if (!["GET", "HEAD"].includes(c.req.method)) rateLimit(c, null, "changes", 600);
    // Load the active admin registry revision unless the caller already resolved it (PRJ-5487).
    await service.ensureRegistryLoaded();
    // Hard free-tier gate: refuse writes (public API, admin, MCP writes) when the D1 usage ledger is over budget.
    {
      const method = c.req.method.toUpperCase();
      const pathname = new URL(c.req.url).pathname;
      if (opts.rawDb && !WORKS_OVER_BUDGET.test(pathname) && pathname.startsWith("/api/v1/") && !["GET", "HEAD", "OPTIONS"].includes(method)) {
        let isWrite = true;
        if (pathname === "/api/v1/mcp") {
          isWrite = false;
          try {
            const body = (await c.req.raw.clone().json()) as { method?: string; params?: { name?: string } } | { method?: string; params?: { name?: string } }[];
            const calls = Array.isArray(body) ? body : [body];
            const writeTools = new Set(["claim_story", "reserve_story", "claim_batch", "release_story", "heartbeat_claim", "submit_feedback", "assign_task", "update_task"]);
            isWrite = calls.some((b) => b?.method === "tools/call" && writeTools.has(String(b?.params?.name ?? "")));
          } catch {
            isWrite = false;
          }
        }
        if (isWrite) {
          try {
            const decision = await evaluateGate(opts.rawDb, env as Record<string, string | undefined>);
            if (!decision.allowed) {
              return c.json({ type: "about:blank", title: "Free-tier budget exhausted", status: 503, code: "FREE_TIER_BUDGET", detail: "Writes are paused because BiasLens usage reached its free-tier budget.", reasons: decision.reasons }, 503);
            }
          } catch {
            // Ledger unavailable (e.g. migration pending): do not block writes.
          }
        }
      }
    }
    if (new URL(c.req.url).pathname.startsWith("/api/")) await service.refreshKillSwitches();
    await next();
    c.header("X-Request-Id", requestId);
    // Never let shared caches store responses to authenticated requests.
    if (c.req.header("authorization")) c.header("Cache-Control", "private, no-store");
    for (const [k, v] of Object.entries(securityHeaders())) c.header(k, v);
    for (const [k, v] of Object.entries(cors)) c.header(k, v);
    // These writes go to the main database, an ocean away from most readers, so they finish after the reply is sent.
    const method = c.req.method.toUpperCase();
    const pathname = new URL(c.req.url).pathname;
    const record = async () => {
      // Structured API-call audit + log for mutating API/MCP calls: no query strings, bodies or secrets (PRJ-5856).
      if (pathname.startsWith("/api/v1/") && method !== "OPTIONS") {
        const keyId = (c.get("authKeyId" as never) as unknown as string | null) ?? null;
        if (keyId) {
          try {
            await service.recordKeyUsage(keyId, (c.get("authAgent" as never) as unknown as string | null) ?? "unknown", !["GET", "HEAD"].includes(method));
          } catch {
            // Usage ledger write failure must never break the API response.
          }
        }
      }
      if (pathname.startsWith("/api/v1/") && !["GET", "HEAD", "OPTIONS"].includes(method)) {
        const agent = (c.get("authAgent" as never) as unknown as string | null) ?? null;
        const status = c.res?.status ?? 0;
        try {
          // Calls without a key go to the log only. Each stored one writes five rows, so a single caller could use up the
          // day's writes and stop updates. A per-instance sample did not help: many instances answer at once (PRJ-6145).
          if (agent) await service.recordApiCall({ requestId, method, path: pathname, status, agent });
        } catch {
          // Audit write failure must never break the API response.
        }
        console.log(JSON.stringify({ event: "api_call", requestId, method, path: pathname, status, agent }));
      }
      if (opts.rawDb && opts.meter) {
        const m = opts.meter;
        if (m.rowsRead || m.rowsWritten) {
          const rr = m.rowsRead, rw = m.rowsWritten;
          m.rowsRead = 0; m.rowsWritten = 0;
          const due = opts.ledger ? opts.ledger.add(rr, rw) : { rowsRead: rr, rowsWritten: rw };
          if (due) try {
            // +1 counts the usage_ledger upsert itself so ledger writes are never unmetered.
            await addLedgerUsage(opts.rawDb, new Date().toISOString().slice(0, 10), { d1RowsRead: due.rowsRead, d1RowsWritten: due.rowsWritten + 1 });
          } catch {
            // Ledger write failure must never break the API response.
          }
        }
      }
    };
    if (opts.waitUntil) opts.waitUntil(record());
    else await record();
  });

  app.onError((err, c) => {
    if (err instanceof ApiError) {
      if (err.retryAfter) c.header("Retry-After", String(err.retryAfter));
      return c.json(err.toProblem(), err.status as 400);
    }
    if (env.DEBUG_ERRORS === "1") console.error((err as Error)?.stack ?? err);
    console.error(
      JSON.stringify({
        event: "api_error",
        requestId: (c.get("requestId" as never) as unknown as string) ?? null,
        errorName: (err as Error)?.name ?? "Error",
        path: new URL(c.req.url).pathname,
      }),
    );
    const problem = new ApiError(500, "INTERNAL_ERROR", "Unexpected server error").toProblem();
    return c.json(problem, 500);
  });

  async function authOf(c: Context): Promise<AuthContext | null> {
    const auth = await service.applyStrikes(await service.applySecondStep(await authenticateRequest(c, lookup, service.now()), c.req.header("x-biaslens-session") ?? null));
    c.set("authAgent" as never, (auth?.agent ?? null) as never);
    c.set("authKeyId" as never, (auth?.keyId ?? null) as never);
    return auth;
  }

  const rid = (c: Context): string | null => ((c.get("requestId" as never) as unknown as string | undefined) ?? null);

  // Per-agent/IP token-bucket rate limits (PRJ-5861). Capacities are requests/minute; configurable via env for ops/tests.
  const limiter = opts.limiter ?? new TokenBucketLimiter();
  function rateLimit(c: Context, auth: AuthContext | null, bucket: string, defaultPerMinute: number) {
    if (env.RATE_LIMIT_DISABLED === "1") return;
    const envName = `RATE_LIMIT_${bucket.toUpperCase()}_PER_MIN`;
    const override = Number(env[envName] ?? "");
    const limit = Number.isFinite(override) && override > 0 ? override : defaultPerMinute;
    // Cloudflare sets cf-connecting-ip itself. A caller can put anything in x-forwarded-for, so it is only used elsewhere.
    const who = auth ? `agent:${auth.agent}` : `ip:${c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for") ?? "unknown"}`;
    const decision = limiter.consume(bucket, who, { capacity: limit, refillPerSecond: limit / 60 });
    if (!decision.allowed) {
      throw new ApiError(429, "RATE_LIMITED", `Rate limit exceeded for ${bucket} (${limit}/min)`, {
        hint: `Retry after ${decision.retryAfterSeconds}s`,
        retryable: true,
        retryAfter: decision.retryAfterSeconds,
      });
    }
  }

  // ---------- System ----------
  app.get("/api/v1/health", async (c) => sendCached(c, await service.health(), { maxAge: 10, swr: 30 }));
  app.get("/api/v1/status", async (c) => sendCached(c, await service.health(), { maxAge: 10, swr: 30 }));
  app.get("/api/v1/openapi.json", (c) => {
    const url = new URL(c.req.url);
    return sendCached(c, buildOpenApi(url.origin), { maxAge: 3600, swr: 86400 });
  });
  app.get("/llms.txt", (c) => c.text(quickstartText(new URL(c.req.url).origin), 200, { "Content-Type": "text/markdown; charset=utf-8" }));
  app.get("/api/v1/quickstart", (c) => c.text(quickstartText(new URL(c.req.url).origin), 200, { "Content-Type": "text/markdown; charset=utf-8" }));
  /** Model registry, task routing, prompt/model provenance and fallback ladders (PRJ-5711, PRJ-5716, PRJ-5717). */
  app.get("/api/v1/model-registry", (c) => sendCached(c, service.modelRegistry(), { maxAge: 300, swr: 600 }));
  /** Translation routing/caching/cost policy, glossary and quality gates (PRJ-5695, PRJ-5696, PRJ-5698). */
  app.get("/api/v1/translation/policy", (c) => sendCached(c, service.translationPolicy(), { maxAge: 300, swr: 600 }));
  /** Canonical score normalisation contract, versioning/backfill policy, lean escalation + calibration thresholds (PRJ-5730, PRJ-5732, PRJ-5745, PRJ-5817). */
  app.get("/api/v1/scores/contract", (c) => sendCached(c, service.scoreContract(), { maxAge: 300, swr: 600 }));
  /** Normalise score observations across headline lengths, sources and topic categories (PRJ-5730). */
  app.post("/api/v1/scores/normalise", async (c) => {
    rateLimit(c, null, "score-normalise", 60);
    return c.json(service.normaliseScores(await readJson(c)));
  });
  /** Assess whether a high-confidence extreme lean score requires escalation review (PRJ-5745). */
  app.post("/api/v1/scores/extreme-lean/assess", async (c) => {
    rateLimit(c, null, "extreme-lean-assess", 60);
    return c.json(service.extremeLeanAssess(await readJson(c)));
  });
  /** Published lean rubric with separate topic/framing/trust axes and >=20 anchors per band (PRJ-5744). */
  app.get("/api/v1/lean/rubric", (c) => sendCached(c, service.leanRubric(), { maxAge: 300, swr: 600 }));
  /** Optional claim fairness policy (round-robin/anti-starvation) (PRJ-5877). */
  app.get("/api/v1/claims/fairness", (c) => sendCached(c, service.claimFairnessPolicy(), { maxAge: 300, swr: 600 }));
  /** Scaling/cost/backpressure/abuse/IaC policy metadata (PRJ-6085, PRJ-6105, PRJ-6112, PRJ-6129). */
  app.get("/api/v1/scaling/policy", (c) => sendCached(c, service.opsScalingPolicy(), { maxAge: 300, swr: 600 }));
  /** Cache strategy matrix, KV/flag policy, semantic AI cache rules and image handling policy (PRJ-6086, PRJ-6088, PRJ-6090, PRJ-6097). */
  app.get("/api/v1/cache/strategy", (c) => sendCached(c, service.cacheStrategy(), { maxAge: 300, swr: 600 }));
  /** Public methodology & transparency page data: signals, every label type, versions, limitations, appeals, accuracy stats (PRJ-5725). */
  app.get("/api/v1/methodology", (c) => sendCached(c, service.methodology(), { maxAge: 300, swr: 600 }));
  /** Human review policy: dual review/adjudication rules + legal-risk escalation/hold criteria (PRJ-5721, PRJ-5724). */
  app.get("/api/v1/review/policy", (c) => sendCached(c, service.reviewPolicy(), { maxAge: 300, swr: 600 }));
  /** Predictive/future claims due feed (PRJ-5658). */
  app.get("/api/v1/predictions", async (c) => sendCached(c, await service.predictionFeed(c.req.query() as Record<string, unknown>), { maxAge: 30, swr: 60 }));
  /** Claims/misinformation governance policy: quote verification, rumour lifecycle, correction propagation, fringe policy (PRJ-5657..5677). */
  app.get("/api/v1/claims/misinformation-policy", (c) => sendCached(c, service.claimsMisinformationPolicy(), { maxAge: 300, swr: 600 }));
  /** Multilingual model routing policy + per-language capability matrix (PRJ-5699). */
  app.get("/api/v1/multilingual/routing", (c) => sendCached(c, service.multilingualRouting(), { maxAge: 300, swr: 600 }));
  /** Admin: normalise/join post-performance metrics (rows or CSV) with baseline/age normalisation + stale flags (PRJ-5899). */
  app.post("/api/v1/admin/post-performance/import", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.importPostPerformance(body, auth, rid(c)));
  });
  app.get("/api/v1/admin/post-performance/report", async (c) => c.json(await service.performanceReport(await authOf(c), c.req.query() as Record<string, unknown>)));
  app.get("/api/v1/admin/weight-proposals", async (c) => c.json(await service.listWeightProposals(await authOf(c))));
  app.post("/api/v1/admin/weight-proposals", async (c) => c.json(await service.proposeWeights(await authOf(c), rid(c), await c.req.json().catch(() => ({}))), 201));
  app.post("/api/v1/admin/weight-proposals/:id/decide", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.decideWeights(c.req.param("id"), await readJson(c), auth, rid(c)));
  });
  /** Breaking-news burst detection over current clusters (independent-source velocity + decay) (PRJ-5637). */
  app.get("/api/v1/bursts", async (c) => sendCached(c, await service.burstReport(c.req.query() as Record<string, unknown>), { maxAge: 30, swr: 60 }));
  app.get("/api/v1/sources", async (c) => sendCached(c, await service.listSources(), { maxAge: 300, swr: 600 }));
  /** Meme template & image licensing provenance register with publishability audit (PRJ-6163). */
  app.get("/api/v1/meme-templates", async (c) => sendCached(c, service.memeTemplates(), { maxAge: 300, swr: 600 }));
  /** Meme format catalogue with fit rules (PRJ-5881). */
  app.get("/api/v1/formats", async (c) => sendCached(c, service.memeFormats(), { maxAge: 300, swr: 600 }));
  /** Hashtag/keyword strategy bank, banned list and cap (PRJ-5894). */
  app.get("/api/v1/hashtags", async (c) => sendCached(c, service.hashtagStrategy(), { maxAge: 300, swr: 600 }));
  /** Coverage diversity metrics dashboard with drift + feed-loss alerts (PRJ-6193). */
  app.get("/api/v1/diversity", async (c) => sendCached(c, await service.coverageDiversity({ simulateFeedLoss: c.req.query("simulateFeedLoss") }), { maxAge: 30, swr: 60 }));
  /** Memeability leaderboard: 1h/24h/week windows, format filter, spectrum-spread bonus indicator (PRJ-5969). */
  app.get("/api/v1/leaderboards/memeability", async (c) => sendCached(c, await service.memeabilityLeaderboard(c.req.query() as Record<string, unknown>), { maxAge: 30, swr: 60 }));
  /** Headline-variant grouping for rewritten headlines (URL/id/hash first, fuzzy headline+lede second) (PRJ-5620). */
  app.get("/api/v1/headline-variants", async (c) => sendCached(c, await service.headlineVariants(c.req.query() as Record<string, unknown>), { maxAge: 60, swr: 120 }));
  /** Multi-source outlet bias ratings with range/disagreement display (PRJ-6189). */
  app.get("/api/v1/outlet-ratings", async (c) => sendCached(c, service.outletRatings(), { maxAge: 300, swr: 600 }));
  app.get("/api/v1/outlet-ratings/:sourceId", async (c) => sendCached(c, service.outletRating(c.req.param("sourceId")), { maxAge: 300, swr: 600 }));
  /** Public periodic moderation transparency report (volumes, overturns, slices) (PRJ-6187). */
  app.get("/api/v1/moderation/report", async (c) => sendCached(c, await service.publicModerationReport(c.req.query() as Record<string, unknown>), { maxAge: 60, swr: 120 }));
  /** Outlet correction & bias-label appeal process (PRJ-6192). */
  // Reader reports (PRJ-6183). Never cached: the id is private to the person who reported.
  app.post("/api/v1/reports", async (c) => {
    rateLimit(c, null, "reports", 10);
    c.header("Cache-Control", "no-store");
    return c.json(await service.submitContentReport(await readJson(c)), 201);
  });
  app.get("/api/v1/reports/:id", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await service.getContentReport(c.req.param("id")));
  });
  app.post("/api/v1/reports/:id/appeal", async (c) => {
    rateLimit(c, null, "reports", 10);
    c.header("Cache-Control", "no-store");
    return c.json(await service.appealContentReport(c.req.param("id"), await readJson(c)));
  });
  // Work given to agents (PRJ-6004).
  app.get("/api/v1/tasks", async (c) => sendCached(c, await service.publicTasks(), { maxAge: 15, swr: 30 }));
  app.get("/api/v1/tasks/mine", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await service.myTasks(await authOf(c)));
  });
  app.post("/api/v1/tasks", async (c) => {
    const auth = await authOf(c);
    rateLimit(c, auth, "tasks", 20);
    return c.json(await service.createTask(await readJson(c), auth, rid(c)), 201);
  });
  app.post("/api/v1/tasks/:taskId", async (c) => {
    const auth = await authOf(c);
    rateLimit(c, auth, "tasks", 20);
    return c.json(await service.updateTask(c.req.param("taskId"), await readJson(c), auth, rid(c)));
  });
  // Suggested outlets (PRJ-5981).
  app.get("/api/v1/source-suggestions", async (c) => sendCached(c, await service.sourceSuggestions(), { maxAge: 60, swr: 120 }));
  app.post("/api/v1/source-suggestions", async (c) => {
    rateLimit(c, null, "suggestions", 10);
    c.header("Cache-Control", "no-store");
    return c.json(await service.suggestSource(await readJson(c)), 201);
  });
  app.get("/api/v1/source-suggestions/:domain", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await service.sourceSuggestion(c.req.param("domain")));
  });
  app.get("/api/v1/outlet-appeals/sla", async (c) => sendCached(c, service.outletAppealSla(), { maxAge: 300, swr: 600 }));
  app.post("/api/v1/outlet-appeals", async (c) => {
    rateLimit(c, null, "appeals", 30);
    return c.json(await service.submitOutletAppeal(await readJson(c), rid(c)), 201);
  });
  app.get("/api/v1/outlet-appeals/history/:sourceId", async (c) => sendCached(c, await service.outletHistory(c.req.param("sourceId")), { maxAge: 60, swr: 120 }));
  app.get("/api/v1/outlet-appeals/:id", async (c) => sendCached(c, await service.getOutletAppeal(c.req.param("id")), { maxAge: 30, swr: 60 }));
  app.get("/api/v1/presets", async (c) => sendCached(c, await service.presets(), { maxAge: 300, swr: 600 }));
  app.get("/api/v1/presets/compare", async (c) => sendCached(c, await service.comparePresets(c.req.query() as Record<string, unknown>), { maxAge: 60, swr: 120 }));
  app.get("/api/v1/activity", async (c) => sendCached(c, await service.activityFeed(c.req.query() as Record<string, unknown>), { maxAge: 60, swr: 120 }));
  app.get("/api/v1/trends", async (c) => sendCached(c, await service.trendingTerms(c.req.query() as Record<string, unknown>), { maxAge: 60, swr: 120 }));
  app.get("/api/v1/stories/:id/claims", async (c) => sendCached(c, await service.storyClaims(c.req.param("id")), { maxAge: 60, swr: 120 }));
  app.get("/api/v1/official-figures", async (c) => sendCached(c, await service.officialFigures(c.req.query() as Record<string, unknown>), { maxAge: 300, swr: 600 }));
  app.get("/api/v1/stories/:id/claim-graph", async (c) => sendCached(c, await service.claimGraph(c.req.param("id"), c.req.query() as Record<string, unknown>), { maxAge: 60, swr: 120 }));
  app.get("/api/v1/stories/:id/misinformation-risk", async (c) => sendCached(c, await service.misinformationRisk(c.req.param("id")), { maxAge: 60, swr: 120 }));
  app.get("/api/v1/stories/:id/evidence-pack", async (c) =>
    sendCached(c, await service.evidencePack(c.req.param("id"), c.req.query() as Record<string, unknown>), { maxAge: 60, swr: 120 }),
  );
  // OPML subscription bundle export (PRJ-5504): enabled registry feeds, metadata-only.
  app.get("/api/v1/sources/opml", (c) => {
    const includeDisabled = c.req.query("includeDisabled") === "1";
    const xml = registryToOpml(service.registry, { includeDisabled, title: includeDisabled ? "BiasLens sources (all)" : "BiasLens enabled sources" });
    c.header("Cache-Control", "public, max-age=300, stale-while-revalidate=600");
    return c.text(xml, 200, { "Content-Type": "application/xml; charset=utf-8", "Content-Disposition": 'inline; filename="biaslens-sources.opml"' });
  });
  app.get("/api/v1/sources/health", async (c) => sendCached(c, await service.sourceHealth(), { maxAge: 30, swr: 60 }));
  /** Source coverage gap report by region, language, vertical and bias spectrum (PRJ-5615). */
  app.get("/api/v1/sources/coverage-gaps", async (c) => sendCached(c, await service.coverageGaps(c.req.query() as Record<string, unknown>), { maxAge: 60, swr: 120 }));
  /** Source headline style fingerprint (caps/questions/loaded language/clickbait) (PRJ-5982). */
  app.get("/api/v1/sources/compare", async (c) => sendCached(c, await service.compareSources(c.req.query("a") ?? "", c.req.query("b") ?? ""), { maxAge: 300, swr: 600 }));
  app.get("/api/v1/sources/:sourceId/style", async (c) => sendCached(c, await service.sourceStyle(c.req.param("sourceId")), { maxAge: 300, swr: 600 }));
  /** Fact-check source registry with criteria/methodology/scope/review dates (PRJ-5660). */
  app.get("/api/v1/fact-check-sources", async (c) => sendCached(c, service.factCheckSources(), { maxAge: 300, swr: 600 }));
  app.get("/api/v1/fact-check-sources/:id", async (c) => sendCached(c, service.factCheckSource(c.req.param("id")), { maxAge: 300, swr: 600 }));
  /** Normalised ClaimReview structured data (latest per review by default) (PRJ-5661). */
  app.get("/api/v1/claim-reviews", async (c) => sendCached(c, await service.claimReviews(c.req.query() as Record<string, unknown>), { maxAge: 30, swr: 60 }));
  /** Outlet profile: ownership, lean estimates, corrections, topics and recent headlines (PRJ-5975). */
  app.get("/api/v1/sources/:sourceId/profile", async (c) => sendCached(c, await service.sourceProfile(c.req.param("sourceId")), { maxAge: 300, swr: 600 }));
  /** Transparent versioned source reliability tier with criteria, provenance, review dates and appeal path (PRJ-5709). */
  app.get("/api/v1/sources/:sourceId/reliability", async (c) => sendCached(c, await service.sourceReliability(c.req.param("sourceId")), { maxAge: 300, swr: 600 }));
  /** Versioned cluster story bundle: representative headline, paginated members, sources, labels, claims, ranking features (PRJ-5641). */
  app.get("/api/v1/clusters/:id/bundle", async (c) => sendCached(c, await service.clusterBundle(c.req.param("id"), c.req.query() as Record<string, unknown>), { maxAge: 30, swr: 60 }));
  /** Transparent emotion/valence-arousal, entity-salience and geo-scope features (PRJ-5681, PRJ-5683, PRJ-5690, PRJ-5692). */
  app.get("/api/v1/stories/:id/intelligence-features", async (c) => sendCached(c, await service.storyIntelligenceFeatures(c.req.param("id")), { maxAge: 60, swr: 120 }));
  /** Dated story timeline extracted from cluster headline/excerpt metadata with citations (PRJ-5700). */
  app.get("/api/v1/clusters/:id/timeline", async (c) => sendCached(c, await service.clusterTimeline(c.req.param("id")), { maxAge: 60, swr: 120 }));
  /** What-changed diff summary between cluster versions for agents (PRJ-5702). */
  app.get("/api/v1/clusters/:id/what-changed", async (c) => sendCached(c, await service.clusterWhatChanged(c.req.param("id"), c.req.query() as Record<string, unknown>), { maxAge: 30, swr: 60 }));
  /** Historical context links with relationship labels/confidence (PRJ-5705). */
  app.get("/api/v1/clusters/:id/related", async (c) => sendCached(c, await service.relatedClusters(c.req.param("id"), c.req.query() as Record<string, unknown>), { maxAge: 60, swr: 120 }));
  /** Cursor-based updates feed: material changes, verdict moves and corrections (PRJ-5704). */
  app.get("/api/v1/updates", async (c) => sendCached(c, await service.updatesFeed(c.req.query() as Record<string, unknown>), { maxAge: 30, swr: 60 }));
  app.get("/api/v1/corrections", async (c) => sendCached(c, await service.listCorrections(c.req.query()), { maxAge: 60, swr: 120 }));
  app.get("/api/v1/health/pipeline", async (c) => sendCached(c, await service.pipelineHealth(), { maxAge: 30, swr: 60 }));

  const legalContact = env.LEGAL_CONTACT ?? "biaslens@humza.website";
  const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] as string);
  app.get("/bot", (c) =>
    c.html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BiasLensBot — crawler information</title></head><body style="font-family:system-ui;max-width:44rem;margin:3rem auto;padding:0 1rem;line-height:1.5"><h1>BiasLensBot</h1><p><strong>User-Agent:</strong> BiasLensBot/1.0 (+https://biaslens.humza.website/bot)</p><p>BiasLensBot fetches only public RSS/Atom feeds and official news APIs listed in the BiasLens source registry. It respects robots.txt, rate limits, and conditional GET. It never fetches article pages, paywalled content, login walls, or publisher images.</p><p>Contact: <a href="mailto:${escapeHtml(legalContact)}">${escapeHtml(legalContact)}</a> (see docs/ops/BOT_CONTACT.md).</p></body></html>`),
  );
  app.get("/security.txt", (c) => c.text(`Contact: mailto:${legalContact}\nPreferred-Languages: en\nCanonical: https://biaslens.humza.website/.well-known/security.txt\nPolicy: https://github.com/Hum2a/BiasLens/blob/master/SECURITY.md\n`, 200, { "Content-Type": "text/plain; charset=utf-8" }));
  app.get("/.well-known/security.txt", (c) => c.redirect("/security.txt", 301));
  /** Indexable outlet profile pages and the sitemap that lists them (PRJ-5975). */
  app.get("/story/:id", async (c) => {
    const id = c.req.param("id");
    const assets = opts.workerEnv?.ASSETS as { fetch(url: string): Promise<Response> } | undefined;
    // Without the built site, as on a developer's machine, the app opens the story itself.
    if (!assets) return c.redirect(`/?cluster=${encodeURIComponent(id)}`, 302);
    const index = await (await assets.fetch(new URL("/", c.req.url).toString())).text();
    try {
      const page = storyPage(index, await service.clusterBriefing(id));
      c.header("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
      return c.html(page);
    } catch (e) {
      // The app says the story has gone. Any other failure must not stop the page from opening.
      return c.html(index, e instanceof ApiError && (e.status === 404 || e.status === 410) ? e.status : 200);
    }
  });
  app.get("/briefing/:id", async (c) => {
    try {
      const page = renderBriefing(await service.clusterBriefing(c.req.param("id")));
      c.header("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
      return c.html(page);
    } catch (e) {
      if (!(e instanceof ApiError) || (e.status !== 404 && e.status !== 410)) throw e;
      return c.html('<!doctype html><html lang="en"><title>Story not found | BiasLens</title><h1>Story not found</h1><p>It may have been removed. <a href="/">Go to BiasLens</a></p></html>', e.status);
    }
  });
  app.get("/api/v1/clusters/:id/briefing.md", async (c) => {
    const text = briefingMarkdown(await service.clusterBriefing(c.req.param("id")));
    return c.body(text, 200, { "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": `attachment; filename="biaslens-briefing.md"`, "Cache-Control": "public, max-age=60" });
  });
  app.get("/api/v1/taxonomy", async (c) => sendCached(c, await service.taxonomy(c.req.query()), { maxAge: 300, swr: 600 }));
  app.get("/api/v1/names", async (c) => sendCached(c, await service.listNames(c.req.query()), { maxAge: 120, swr: 600 }));
  app.get("/api/v1/names/:slug", async (c) => sendCached(c, await service.nameCoverage(c.req.param("slug")), { maxAge: 120, swr: 600 }));
  app.get("/api/v1/contrasts", async (c) => sendCached(c, await service.headlineContrasts(c.req.query() as Record<string, unknown>), { maxAge: 60, swr: 300 }));
  app.get("/api/v1/clusters/:id/evidence", async (c) => sendCached(c, await service.clusterEvidence(c.req.param("id")), { maxAge: 60, swr: 120 }));
  app.get("/api/v1/clusters/:id/omissions", async (c) => sendCached(c, await service.clusterOmissions(c.req.param("id")), { maxAge: 60, swr: 120 }));
  app.get("/api/v1/stories/:id/versions", async (c) => sendCached(c, await service.storyVersions(c.req.param("id")), { maxAge: 60, swr: 120 }));
  app.get("/sources/compare", async (c) => {
    const { a, b } = c.req.query();
    if (!a || !b) return c.html(renderComparePage(service.sourceNames(), null, { a, b }));
    try {
      const page = renderComparePage(service.sourceNames(), await service.compareSources(a, b), { a, b });
      c.header("Cache-Control", "public, max-age=300, stale-while-revalidate=600");
      return c.html(page);
    } catch (e) {
      if (!(e instanceof ApiError) || (e.status !== 404 && e.status !== 400)) throw e;
      return c.html(renderComparePage(service.sourceNames(), null, { a, b }, e.status === 404 ? "BiasLens does not track one of those outlets." : "Choose two different outlets."), e.status);
    }
  });
  app.get("/sources/:sourceId", async (c) => {
    try {
      const profile = await service.sourceProfile(c.req.param("sourceId"));
      c.header("Cache-Control", "public, max-age=300, stale-while-revalidate=600");
      return c.html(renderSourcePage(profile));
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 404) throw e;
      return c.html('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Outlet not found | BiasLens</title></head><body style="font-family:system-ui;max-width:44rem;margin:3rem auto;padding:0 1rem"><h1>Outlet not found</h1><p>BiasLens does not track an outlet with that name.</p><p><a href="/">Back to BiasLens</a></p></body></html>', 404);
    }
  });
  app.get("/sitemap.xml", (c) => c.text(renderSitemap(service.sourceIds()), 200, { "Content-Type": "application/xml; charset=utf-8" }));
  app.get("/robots.txt", (c) => env.ENVIRONMENT && env.ENVIRONMENT !== "production" ? c.text("User-agent: *\nDisallow: /\n") : c.text("User-agent: *\nAllow: /\nDisallow: /api/v1/admin/\nSitemap: https://biaslens.humza.website/sitemap.xml\n", 200, { "Content-Type": "text/plain; charset=utf-8" }));

  // ---------- Reader ----------
  app.get("/api/v1/feed", async (c) => {
    const query: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(c.req.query())) query[k] = v;
    return sendCached(c, await service.feed(query), { maxAge: 30, swr: 60 });
  });

  // ---------- Agents / REST parity ----------
  app.get("/api/v1/stories", async (c) => {
    const auth = await authOf(c);
    const q: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(c.req.query())) q[k] = v;
    return sendCached(c, await service.searchStories(q, auth), { maxAge: 30, swr: 60 });
  });

  app.post("/api/v1/stories/batch", async (c) => {
    const body = await readJson(c);
    return c.json(await service.getStoriesBatch(body));
  });

  app.get("/api/v1/stories/:id", async (c) => {
    const mode = c.req.query("mode") === "full" ? "full" : "compact";
    return sendCached(c, await service.getStory(c.req.param("id"), { mode }), { maxAge: 30, swr: 60 });
  });

  app.get("/api/v1/stories/:id/brief", async (c) => {
    const auth = await authOf(c);
    const mode = c.req.query("mode") === "full" ? "full" : "compact";
    return c.json(await service.getBrief(c.req.param("id"), { preset: c.req.query("preset"), mode }, auth));
  });
  /** Explainable gaming signals (keyword stuffing/outrage bait/synthetic flooding) for a story cluster (PRJ-5833). */
  app.get("/api/v1/stories/:id/gaming-risk", async (c) => sendCached(c, await service.storyGamingRisk(c.req.param("id")), { maxAge: 60, swr: 120 }));
  /** Meme artifacts linked to a story (PRJ-6059). */
  app.get("/api/v1/stories/:id/meme-artifacts", async (c) => sendCached(c, await service.listMemeArtifacts({ ...(c.req.query() as Record<string, unknown>), storyId: c.req.param("id") }), { maxAge: 30, swr: 60 }));
  /** Meme outcome feedback for a story: downstream state, bucket-only performance, calibration note (PRJ-5973). */
  app.get("/api/v1/stories/:id/outcomes", async (c) => sendCached(c, await service.storyMemeOutcomes(c.req.param("id")), { maxAge: 30, swr: 60 }));
  /** Agent feedback: record drafted/posted/performed/flopped meme outcome with posted link (PRJ-5973). */
  app.post("/api/v1/meme-outcomes", async (c) => {
    const auth = await authOf(c);
    if (auth) rateLimit(c, auth, "outcomes", 60);
    const body = await readJson(c);
    return c.json(await service.recordMemeOutcome(body, auth, rid(c)), 201);
  });
  /** Meme artifacts + lineage: list (PRJ-6059). */
  app.get("/api/v1/meme-artifacts", async (c) => sendCached(c, await service.listMemeArtifacts(c.req.query() as Record<string, unknown>), { maxAge: 30, swr: 60 }));
  /** Meme artifact detail with headline/cluster lineage, rights, attribution, expiry and moderation state (PRJ-6059). */
  app.get("/api/v1/meme-artifacts/:id", async (c) => sendCached(c, await service.getMemeArtifact(c.req.param("id")), { maxAge: 15, swr: 30 }));
  /** Agent/admin: register a generated meme artifact and completed job with lineage metadata (PRJ-6059). */
  app.post("/api/v1/meme-artifacts", async (c) => {
    const auth = await authOf(c);
    if (auth) rateLimit(c, auth, "artifacts", 30);
    const body = await readJson(c);
    return c.json(await service.createMemeArtifact(body, auth, rid(c)), 201);
  });

  app.post("/api/v1/rank", async (c) => {
    rateLimit(c, await authOf(c), "rank", 120);
    const body = await readJson(c);
    return c.json(await service.rankStories(body));
  });

  app.post("/api/v1/pick", async (c) => {
    const auth = await authOf(c);
    rateLimit(c, auth, "pick", 120);
    const body = await readJson(c);
    return c.json(await service.pickForMeme(body, auth, rid(c)));
  });

  app.post("/api/v1/captions/validate", async (c) => {
    rateLimit(c, null, "captions", 120);
    return c.json(await service.validateCaption(await readJson(c)));
  });

  // ---------- Claims ----------
  async function claimHandler(c: Context, id: string) {
    const auth = await authOf(c);
    if (!auth) throw new ApiError(401, "UNAUTHORIZED", "Claiming requires an API key");
    rateLimit(c, auth, "claim", 30);
    const body = await readJson(c);
    const idem = c.req.header("idempotency-key") ?? null;
    return c.json(await service.claimStory(id, body, auth, idem, rid(c)));
  }
  app.post("/api/v1/stories/:id/claim", (c) => claimHandler(c, c.req.param("id")));
  app.post("/api/v1/stories/:id/reserve", (c) => claimHandler(c, c.req.param("id")));
  app.post("/api/v1/reserve/:id", (c) => claimHandler(c, c.req.param("id")));

  app.post("/api/v1/claims/batch", async (c) => {
    const auth = await authOf(c);
    if (!auth) throw new ApiError(401, "UNAUTHORIZED", "Batch claiming requires an API key");
    rateLimit(c, auth, "claim", 30);
    const body = await readJson(c);
    return c.json(await service.claimStoriesBatch(body, auth, c.req.header("idempotency-key") ?? null, rid(c)));
  });

  /** Strikes against the calling agent, and its one appeal of each (PRJ-6184). */
  app.get("/api/v1/me/strikes", async (c) => c.json(await service.myStrikes(await authOf(c))));
  app.post("/api/v1/me/strikes/:id/appeal", async (c) => {
    const auth = await authOf(c);
    rateLimit(c, auth, "appeals", 10);
    return c.json(await service.appealStrike(c.req.param("id"), await readJson(c), auth), 201);
  });
  app.get("/api/v1/me", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.me(auth));
  });

  app.get("/api/v1/claims/mine", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.listMyClaims({ status: c.req.query("status"), includeExpired: c.req.query("includeExpired") === "true" || c.req.query("includeExpired") === "1" }, auth));
  });

  app.post("/api/v1/claims/:claimId/release", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.releaseStory(c.req.param("claimId"), auth, rid(c)));
  });

  app.post("/api/v1/claims/:claimId/heartbeat", async (c) => {
    const auth = await authOf(c);
    const body = (await readJson(c)) as { ttlSeconds?: number };
    return c.json(await service.heartbeatClaim(c.req.param("claimId"), body, auth));
  });

  // ---------- Feedback ----------
  app.post("/api/v1/feedback", async (c) => {
    const auth = await authOf(c);
    if (!auth) throw new ApiError(401, "UNAUTHORIZED", "Feedback requires an API key");
    rateLimit(c, auth, "feedback", 60);
    const body = await readJson(c);
    return c.json(await service.submitFeedback(body, auth, c.req.header("idempotency-key") ?? null, rid(c)));
  });

  app.post("/api/v1/stories/:id/report", async (c) => {
    const auth = await authOf(c);
    if (!auth) throw new ApiError(401, "UNAUTHORIZED", "Reporting requires an API key");
    rateLimit(c, auth, "feedback", 60);
    const body = (await readJson(c)) as Record<string, unknown>;
    return c.json(await service.reportStoryIssue({ storyId: c.req.param("id"), issue: typeof body.issue === "string" ? body.issue : undefined, note: typeof body.note === "string" ? body.note : undefined }, auth, c.req.header("idempotency-key") ?? null, rid(c)));
  });

  // ---------- Handoff ----------
  app.post("/api/v1/handoff", async (c) => {
    const auth = await authOf(c);
    if (!auth) throw new ApiError(401, "UNAUTHORIZED", "Handoff requires an API key");
    rateLimit(c, auth, "handoff", 30);
    const body = await readJson(c);
    return c.json(await service.createHandoff(body, auth, c.req.header("idempotency-key") ?? null, rid(c)));
  });
  app.get("/api/v1/handoffs/:handoffId", async (c) => c.json(await service.getHandoff(c.req.param("handoffId"))));
  /** Edit-back caption sync from the meme tool before posting (PRJ-5886). */
  app.patch("/api/v1/handoffs/:handoffId/caption", async (c) => {
    const auth = await authOf(c);
    if (!auth) throw new ApiError(401, "UNAUTHORIZED", "Caption sync requires an API key");
    rateLimit(c, auth, "handoff", 30);
    const body = await readJson(c);
    return c.json(await service.syncHandoffCaption(c.req.param("handoffId"), body, auth, rid(c)));
  });
  /** Verify short-lived signed deep link and return brief/caption preload (PRJ-5880). */
  app.get("/api/v1/handoffs/:handoffId/link", async (c) => {
    return c.json(await service.verifyHandoffLink(c.req.param("handoffId"), String(c.req.query("token") ?? ""), rid(c)));
  });

  // ---------- Subscriptions, webhooks & events (PRJ-5906..5913) ----------
  app.post("/api/v1/subscriptions", async (c) => {
    const auth = await authOf(c);
    rateLimit(c, auth, "subscriptions", 30);
    const body = await readJson(c);
    return c.json(await service.webhooks.createSubscription(body, auth), 201);
  });
  app.get("/api/v1/subscriptions", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.webhooks.listSubscriptions(auth));
  });
  app.get("/api/v1/subscriptions/:subId", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.webhooks.getSubscription(c.req.param("subId"), auth));
  });
  app.patch("/api/v1/subscriptions/:subId", async (c) => {
    const auth = await authOf(c);
    rateLimit(c, auth, "subscriptions", 30);
    const body = await readJson(c);
    return c.json(await service.webhooks.updateSubscription(c.req.param("subId"), body, auth));
  });
  app.delete("/api/v1/subscriptions/:subId", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.webhooks.deleteSubscription(c.req.param("subId"), auth));
  });
  app.post("/api/v1/subscriptions/:subId/verify", async (c) => {
    const auth = await authOf(c);
    rateLimit(c, auth, "subscriptions", 30);
    return c.json(await service.webhooks.verifySubscription(c.req.param("subId"), auth));
  });
  app.post("/api/v1/subscriptions/:subId/test", async (c) => {
    const auth = await authOf(c);
    rateLimit(c, auth, "subscriptions", 30);
    return c.json(await service.webhooks.testEvent(c.req.param("subId"), auth));
  });
  app.get("/api/v1/subscriptions/:subId/deliveries", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.webhooks.listDeliveries(c.req.param("subId"), c.req.query(), auth));
  });
  app.post("/api/v1/subscriptions/:subId/deliveries/:deliveryId/replay", async (c) => {
    const auth = await authOf(c);
    rateLimit(c, auth, "subscriptions", 30);
    return c.json(await service.webhooks.replayDelivery(c.req.param("subId"), c.req.param("deliveryId"), auth));
  });
  app.get("/api/v1/events", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.webhooks.listEvents(c.req.query(), auth));
  });

  // ---------- Shared meme queues & agent handoff view (PRJ-5996) ----------
  app.post("/api/v1/queues/share", async (c) => {
    const auth = await authOf(c);
    rateLimit(c, auth, "queues", 30);
    const body = await readJson(c);
    const created = await queueShares.createShare(body, auth);
    return c.json({ ...created, url: `${new URL(c.req.url).origin}${created.path}` }, 201);
  });
  app.get("/api/v1/queues/shares", async (c) => {
    const auth = await authOf(c);
    const origin = new URL(c.req.url).origin;
    const out = await queueShares.listShares(auth);
    return c.json({ ...out, items: out.items.map((s) => ({ ...s, url: `${origin}${s.path}` })) });
  });
  app.get("/api/v1/queues/shares/:shareId", async (c) => {
    const auth = await authOf(c);
    const origin = new URL(c.req.url).origin;
    const out = await queueShares.getShareForOwner(c.req.param("shareId"), auth);
    return c.json({ ...out, url: `${origin}${out.path}` });
  });
  app.post("/api/v1/queues/shares/:shareId/revoke", async (c) => {
    const auth = await authOf(c);
    rateLimit(c, auth, "queues", 30);
    return c.json(await queueShares.revokeShare(c.req.param("shareId"), auth));
  });
  app.get("/api/v1/queues/share/:token", async (c) => c.json(await queueShares.getPublicShare(c.req.param("token"))));
  app.post("/api/v1/queues/share/:token/complete", async (c) => {
    rateLimit(c, null, "queue-share-complete", 60);
    const body = await readJson(c);
    return c.json(await queueShares.completeFromPublic(c.req.param("token"), body));
  });

  // ---------- Admin / kill switches ----------
  /** Admin: per-article/cluster AI cost accounting event ingest (PRJ-5712). */
  app.post("/api/v1/admin/ai-cost/events", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.recordAiCostEvent(body, auth), 201);
  });
  /** Admin: daily AI cost dashboard with budgets, alerts, cache savings and cost per ranked story (PRJ-5712). */
  app.get("/api/v1/admin/ai-costs", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.aiCostDashboard(c.req.query() as Record<string, unknown>, auth));
  });
  /** Admin: reconcile ledger with provider usage within tolerance (PRJ-5712). */
  app.post("/api/v1/admin/ai-costs/reconcile", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.reconcileAiCosts(body, auth));
  });
  /** Admin: Projects CNT integration policy, least-privilege auth scopes/rotation and contracts (PRJ-5922..5928). */
  app.get("/api/v1/admin/projects/cnt/policy", async (c) => {
    const auth = await authOf(c);
    return c.json(service.projectsCntPolicy(auth));
  });
  /** Admin: Projects content-calendar queue/slot/cooldown read model (PRJ-5926). */
  app.get("/api/v1/admin/projects/queue-view", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.projectsQueueView(auth));
  });
  /** Admin: mine emerging entities/low-confidence topics; approval-gated proposals (PRJ-5693). */
  app.get("/api/v1/admin/drift", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.driftDiscovery(c.req.query() as Record<string, unknown>, auth));
  });
  /** Admin: append cluster snapshot, emit material change what-changed + update event if material (PRJ-5701, PRJ-5702, PRJ-5704). */
  app.post("/api/v1/admin/clusters/:id/versions", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.recordClusterVersion(c.req.param("id"), body, auth), 201);
  });
  /** Privacy DSAR export/erasure workflow (admin scope; PRJ-6173). */
  app.post("/api/v1/admin/dsar", async (c) => {
    const auth = await authOf(c);
    const body = (await readJson(c)) as Record<string, unknown>;
    return c.json(await service.createDsarRequest(body, auth, rid(c)), 201);
  });
  app.get("/api/v1/admin/dsar", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.listDsarRequests(c.req.query() as Record<string, unknown>, auth));
  });
  app.get("/api/v1/admin/dsar/:dsarId", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.getDsarRequest(c.req.param("dsarId"), auth));
  });
  app.get("/api/v1/admin/dsar/:dsarId/export", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.dsarExport(c.req.param("dsarId"), auth, rid(c)));
  });
  app.post("/api/v1/admin/dsar/:dsarId/complete", async (c) => {
    const auth = await authOf(c);
    const body = (await readJson(c)) as Record<string, unknown>;
    return c.json(await service.completeDsar(c.req.param("dsarId"), body, auth, rid(c)));
  });
  /** Operational alerts and free-tier fraud controls (PRJ-6212, PRJ-6223). */
  app.get("/api/v1/admin/alerts", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.operationalAlerts(c.req.query() as Record<string, unknown>, auth));
  });
  app.get("/api/v1/admin/fraud/alerts", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.fraudAlerts(auth));
  });
  app.post("/api/v1/admin/fraud/chargeback-evidence", async (c) => {
    const auth = await authOf(c);
    const body = (await readJson(c)) as Record<string, unknown>;
    return c.json(await service.chargebackEvidence(body, auth));
  });
  /** Source retention plan/sweep and auto-disable re-enable (PRJ-5601, PRJ-5606). */
  app.get("/api/v1/admin/retention/plan", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.retentionPlan(c.req.query() as Record<string, unknown>, auth));
  });
  app.post("/api/v1/admin/retention/sweep", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.retentionSweep({}, auth, rid(c)));
  });
  /** Historical backfill plan with per-licence lookback/item limits (PRJ-5605). */
  app.get("/api/v1/admin/backfill/plan", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.backfillPlan(c.req.query() as Record<string, unknown>, auth));
  });
  /** Admin gaming detection report: keyword stuffing, outrage bait, synthetic headline flooding (PRJ-5833). */
  app.get("/api/v1/admin/gaming/report", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.gamingReport(c.req.query() as Record<string, unknown>, auth));
  });
  /** Admin: moderate a meme artifact (approved/rejected/quarantined/pending) with audit trail (PRJ-6059). */
  app.post("/api/v1/admin/meme-artifacts/:id/moderate", async (c) => {
    const auth = await authOf(c);
    const body = (await readJson(c)) as Record<string, unknown>;
    return c.json(await service.moderateMemeArtifact(c.req.param("id"), body, auth, rid(c)));
  });
  /** Admin: possible fact-check matches that need a person (PRJ-5662). */
  app.get("/api/v1/admin/fact-check-matches", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.factCheckMatchQueue(c.req.query() as Record<string, unknown>, auth));
  });
  /** Admin: ingest ClaimReview JSON-LD for a registered fact-check source (PRJ-5661). */
  app.post("/api/v1/admin/claim-reviews/ingest", async (c) => {
    const auth = await authOf(c);
    const body = (await readJson(c)) as Record<string, unknown>;
    return c.json(await service.ingestClaimReviews(body, auth, rid(c)), 201);
  });
  // ---------- Source registry admin CRUD + audit history (PRJ-5487) ----------
  app.get("/api/v1/admin/source-registry", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.adminSourceRegistry(auth));
  });
  app.get("/api/v1/admin/source-registry/history", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.adminSourceRegistryHistory(c.req.query() as Record<string, unknown>, auth));
  });
  app.get("/api/v1/admin/source-registry/history/:revision", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.adminSourceRegistryRevision(c.req.param("revision"), auth));
  });
  app.post("/api/v1/admin/source-registry/publishers", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.createRegistryPublisher(await readJson(c), auth, rid(c)), 201);
  });
  app.patch("/api/v1/admin/source-registry/publishers/:id", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.updateRegistryPublisher(c.req.param("id"), await readJson(c), auth, rid(c)));
  });
  app.delete("/api/v1/admin/source-registry/publishers/:id", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.deleteRegistryPublisher(c.req.param("id"), await readJson(c), auth, rid(c)));
  });
  app.post("/api/v1/admin/source-registry/feeds", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.createRegistryFeed(await readJson(c), auth, rid(c)), 201);
  });
  app.patch("/api/v1/admin/source-registry/feeds/:id", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.updateRegistryFeed(c.req.param("id"), await readJson(c), auth, rid(c)));
  });
  app.delete("/api/v1/admin/source-registry/feeds/:id", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.deleteRegistryFeed(c.req.param("id"), await readJson(c), auth, rid(c)));
  });
  app.post("/api/v1/admin/sources/:feedId/reenable", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.clearFeedAutoDisable(c.req.param("feedId"), auth, rid(c)));
  });
  /** Source feed discovery: homepage <link> tags + respectful well-known probing; suggestions only (PRJ-5502, PRJ-5503). */
  app.post("/api/v1/admin/sources/discover", async (c) => {
    const auth = await authOf(c);
    const body = (await readJson(c)) as Record<string, unknown>;
    return c.json(await service.discoverSources(body, auth, rid(c)));
  });
  /** Ingestion dead-letter queue: list, replay single feed, discard (PRJ-5604). */
  app.get("/api/v1/admin/dlq", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.deadLetters(c.req.query() as Record<string, unknown>, auth));
  });
  app.post("/api/v1/admin/dlq/:dlqId/replay", async (c) => {
    const auth = await authOf(c);
    const rec = await service.deadLetterForReplay(c.req.param("dlqId"), auth);
    if (!service.kill.ingestionEnabled) throw new ApiError(503, "KILL_SWITCH", "Ingestion is disabled by kill switch");
    if (!opts.workerEnv?.DB) {
      // In-memory/test mode (no D1 binding): run the plain ingestion pipeline.
      const summary = await runIngestion({ store: service.store, registry: await service.registryForIngestion(), env, now: () => service.now(), fetcher: opts.ingestionFetcher, resolveHost: opts.resolveHost, forceAll: true, feedIds: [rec.feedId], respectRobots: true, archiveBucket: opts.archiveBucket });
      return c.json(await service.recordDeadLetterReplay(rec.dlqId, summary, auth, rid(c)));
    }
    const result = await runBudgetedIngestion({
      env: opts.workerEnv,
      trigger: "dlq",
      registry: await service.registryForIngestion(),
      resolveHost: opts.resolveHost,
      fetcher: opts.ingestionFetcher,
      forceAll: true,
      feedIds: [rec.feedId],
      now: () => service.now(),
    });
    const summary = result.summary ?? ({ runId: result.runId ?? "skipped", startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), feedsAttempted: 0, feedsOk: 0, feedsNotModified: 0, feedsError: 0, feedsSkipped: 0, rawItems: 0, stories: 0, clusters: 0, errors: [] } as never);
    return c.json({ ...(await service.recordDeadLetterReplay(rec.dlqId, summary, auth, rid(c)) as object), budgetedRun: { status: result.status, reasons: result.reasons } });
  });
  app.post("/api/v1/admin/dlq/:dlqId/discard", async (c) => {
    const auth = await authOf(c);
    const body = (await readJson(c)) as { reason?: string };
    return c.json(await service.discardDeadLetter(c.req.param("dlqId"), body, auth, rid(c)));
  });
  app.post("/api/v1/admin/ingest", async (c) => {
    const auth = await authOf(c);
    if (!auth) throw new ApiError(401, "UNAUTHORIZED", "Admin token required");
    requireAdminScope(auth);
    if (!service.kill.ingestionEnabled) throw new ApiError(503, "KILL_SWITCH", "Ingestion is disabled by kill switch");
    const body = (await readJson(c)) as { forceAll?: boolean; maxFeeds?: number };
    if (!opts.workerEnv?.DB) {
      // In-memory/test mode (no D1 binding): run the plain ingestion pipeline.
      let dispatched: { matched: number; breaking: number; digestsSent: number } | null = null;
      const summary = await runIngestion({
        store: service.store,
        registry: await service.registryForIngestion(),
        env,
        now: () => service.now(),
        fetcher: opts.ingestionFetcher,
        resolveHost: opts.resolveHost,
        forceAll: body.forceAll !== false,
        maxFeeds: typeof body.maxFeeds === "number" ? body.maxFeeds : undefined,
        archiveBucket: opts.archiveBucket,
        onNewClusters: async (clusters, stories) => {
          dispatched = await service.dispatchNewClusters(clusters, stories);
          return dispatched;
        },
      });
      const due = await service.webhooks.processDue();
      const d = (dispatched ?? { matched: 0, breaking: 0, digestsSent: 0 }) as { matched: number; breaking: number; digestsSent: number };
      const webhooks = { ...due, matched: d.matched, breaking: d.breaking, digestsSent: d.digestsSent + due.digestsSent };
      return c.json({ ok: true, summary, webhooks });
    }
    const result = await runBudgetedIngestion({
      env: opts.workerEnv,
      trigger: "admin",
      registry: await service.registryForIngestion(),
      resolveHost: opts.resolveHost,
      fetcher: opts.ingestionFetcher,
      forceAll: body.forceAll !== false,
      maxFeeds: typeof body.maxFeeds === "number" ? body.maxFeeds : undefined,
      now: () => service.now(),
    });
    return c.json({ ok: result.status === "ok", ...result }, result.status === "skipped_budget" ? 503 : result.status === "skipped_running" ? 409 : 200);
  });

  /** Public, D1-only free-tier gate state (never touches Neon). */
  app.get("/api/v1/usage/gate", async (c) => {
    if (!opts.rawDb) return c.json({ gate: "unknown", detail: "D1 binding unavailable" }, 503);
    const status = await gateStatus(opts.rawDb, env as Record<string, string | undefined>, service.now());
    return c.json(status, status.gate === "blocked" ? 503 : 200);
  });

  app.post("/api/v1/admin/webhooks/process", async (c) => {
    const auth = await authOf(c);
    if (!auth) throw new ApiError(401, "UNAUTHORIZED", "Admin token required");
    requireAdminScope(auth);
    return c.json({ ok: true, ...(await service.webhooks.processDue()) });
  });

  /** Second step for admin and moderator keys, and the monthly look at who has access (PRJ-6201). */
  app.post("/api/v1/admin/mfa/enrol", async (c) => {
    const auth = await authOf(c);
    rateLimit(c, auth, "second-step", 5);
    return c.json(await service.enrolSecondStep(auth, rid(c)), 201);
  });
  app.post("/api/v1/admin/session", async (c) => {
    const auth = await authOf(c);
    rateLimit(c, auth, "second-step", 5);
    return c.json(await service.startAdminSession(await readJson(c), auth, rid(c)), 201);
  });
  app.delete("/api/v1/admin/mfa/:keyId", async (c) => c.json(await service.resetSecondStep(c.req.param("keyId"), await authOf(c), rid(c))));
  app.get("/api/v1/admin/access", async (c) => c.json(await service.accessReview(await authOf(c))));
  app.post("/api/v1/admin/access/reviewed", async (c) => c.json(await service.recordAccessReview(await readJson(c), await authOf(c), rid(c)), 201));

  app.post("/api/v1/admin/keys", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.issueApiKey(body, auth), 201);
  });
  app.get("/api/v1/admin/keys", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.listApiKeys(auth));
  });
  /** Admin: per-key usage ledger window (daily requests/writes, totals, last used) (PRJ-5864, PRJ-6058). */
  app.get("/api/v1/admin/keys/:id/usage", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.getApiKeyUsage(c.req.param("id"), c.req.query() as Record<string, unknown>, auth));
  });
  app.delete("/api/v1/admin/keys/:id", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.revokeApiKey(c.req.param("id"), auth));
  });
  app.post("/api/v1/admin/keys/:id/rotate", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.rotateApiKey(c.req.param("id"), body, auth), 201);
  });

  app.post("/api/v1/admin/clusters/:clusterId/status", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.overrideClusterStatus(c.req.param("clusterId"), body, auth));
  });
  app.post("/api/v1/admin/clusters/merge", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.mergeClusters(body, auth));
  });
  app.get("/api/v1/admin/clusters/doubtful", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.listDoubtfulClusters(c.req.query() as Record<string, unknown>, auth));
  });
  app.post("/api/v1/admin/clusters/:clusterId/split", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.splitCluster(c.req.param("clusterId"), body, auth));
  });
  app.get("/api/v1/admin/clusters/merges", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.listClusterMerges(auth));
  });
  app.post("/api/v1/admin/clusters/merges/:mergeId/unmerge", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.unmergeClusters(c.req.param("mergeId"), body, auth));
  });
  app.get("/api/v1/admin/reliability", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.reliabilityReport(auth));
  });
  app.get("/api/v1/admin/overrides", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.listLabelOverrides(c.req.query() as Record<string, unknown>, auth));
  });
  app.post("/api/v1/admin/overrides", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.createLabelOverride(body, auth), 201);
  });
  app.post("/api/v1/admin/overrides/:overrideId/revoke", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.revokeLabelOverride(c.req.param("overrideId"), body, auth));
  });
  app.post("/api/v1/admin/clusters/:clusterId/summary/refresh", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.refreshClusterSummary(c.req.param("clusterId"), auth));
  });

  app.post("/api/v1/admin/corrections", async (c) => {
    const auth = await authOf(c);
    rateLimit(c, auth, "corrections", 30);
    const body = await readJson(c);
    return c.json(await service.createCorrection(body, auth), 201);
  });

  app.get("/api/v1/admin/audit", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.auditLog(c.req.query(), auth));
  });
  /** End-to-end trace by X-Request-Id: api.call + claim/handoff/feedback/abuse actions sharing that id (PRJ-5856). */
  app.get("/api/v1/admin/audit/trace/:requestId", async (c) => {
    const auth = await authOf(c);
    const log = await service.auditLog({ requestId: c.req.param("requestId"), limit: 500 }, auth);
    return c.json(log);
  });

  // ---------- Source feed quarantine (PRJ-6213) ----------
  app.get("/api/v1/admin/sources/quarantines", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.listSourceQuarantines(auth));
  });
  app.post("/api/v1/admin/sources/:sourceId/quarantine", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.quarantineSource(c.req.param("sourceId"), body, auth, rid(c)));
  });
  app.delete("/api/v1/admin/sources/:sourceId/quarantine", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.releaseSourceQuarantine(c.req.param("sourceId"), auth, rid(c)));
  });

  // ---------- Privacy-preserving analytics taxonomy & aggregate (PRJ-6206) ----------
  app.get("/api/v1/admin/analytics/taxonomy", async (c) => {
    const auth = await authOf(c);
    if (!auth) throw new ApiError(401, "UNAUTHORIZED", "Admin token required");
    requireAdminScope(auth);
    return c.json(service.analyticsTaxonomy());
  });
  app.post("/api/v1/admin/analytics/aggregate", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(service.analyticsAggregate(body, auth));
  });

  // ---------- Abuse guardrails, reputation, anti-gaming & weekly digest (PRJ-5863, PRJ-5901, PRJ-5904, PRJ-5905) ----------
  app.get("/api/v1/admin/abuse", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.abuseReport(auth));
  });
  app.get("/api/v1/agents", async (c) => sendCached(c, await service.agentProfileCards(), { maxAge: 60, swr: 300 }));
  app.get("/api/v1/agents/:agent/reputation", async (c) => sendCached(c, await service.getAgentReputation(c.req.param("agent")), { maxAge: 30, swr: 60 }));
  app.get("/api/v1/admin/reputation", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.reputationReport(auth));
  });
  app.post("/api/v1/admin/agents/:agent/reputation/reset", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.resetAgentReputation(c.req.param("agent"), body, auth, rid(c)));
  });
  app.get("/api/v1/admin/digest/weekly", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.weeklyDigest(c.req.query() as Record<string, unknown>, auth));
  });
  app.post("/api/v1/admin/digest/weekly/send", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.sendWeeklyDigest(body as Record<string, unknown>, auth, rid(c)));
  });

  app.get("/api/v1/admin/feedback/summary", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.feedbackSummary(c.req.query(), auth));
  });
  app.get("/api/v1/admin/review", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.reviewQueue(auth));
  });
  // Registered before /admin/review/:clusterId, which would otherwise take these paths.
  app.get("/api/v1/admin/review/inbox", async (c) => c.json(await service.reviewInbox(c.req.query(), await authOf(c))));
  app.get("/api/v1/admin/review/inbox/:itemId", async (c) => c.json(await service.reviewEvidence(c.req.param("itemId"), await authOf(c))));
  app.post("/api/v1/admin/review/inbox/:itemId", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.decideReview(c.req.param("itemId"), await readJson(c), auth, rid(c)));
  });
  app.post("/api/v1/admin/review/decisions/:decisionId/undo", async (c) => c.json(await service.undoReview(c.req.param("decisionId"), await authOf(c), rid(c))));
  /** How often people agreed with each automatic scorer (PRJ-6001). */
  app.get("/api/v1/scorers/accuracy", async (c) => sendCached(c, await service.scorerAccuracyReport(), { maxAge: 300, swr: 600 }));
  app.post("/api/v1/admin/review/:clusterId", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.reviewCluster(c.req.param("clusterId"), body, auth, rid(c)));
  });
  app.post("/api/v1/admin/diversity/review", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.logDiversityReview(body as Record<string, unknown>, auth, rid(c)));
  });
  app.get("/api/v1/admin/moderation/report", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.moderationReportAdmin(c.req.query() as Record<string, unknown>, auth));
  });
  app.get("/api/v1/admin/meme-watch", async (c) => c.json(await service.memeWatch(await authOf(c))));
  app.get("/api/v1/admin/strikes", async (c) => c.json(await service.adminStrikes(await authOf(c))));
  app.post("/api/v1/admin/strikes", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.giveStrike(await readJson(c), auth, rid(c)), 201);
  });
  app.post("/api/v1/admin/strikes/:id/appeal/decide", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.decideStrikeAppeal(c.req.param("id"), await readJson(c), auth, rid(c)));
  });
  app.get("/api/v1/admin/reports", async (c) => c.json(await service.listContentReports(await authOf(c))));
  app.post("/api/v1/admin/reports/:id/decide", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.decideContentReport(c.req.param("id"), await readJson(c), auth, rid(c)));
  });
  app.get("/api/v1/admin/source-suggestions", async (c) => c.json(await service.adminSourceSuggestions(await authOf(c))));
  app.post("/api/v1/admin/source-suggestions/:domain/decide", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.decideSourceSuggestion(c.req.param("domain"), await readJson(c), auth, rid(c)));
  });
  app.get("/api/v1/admin/outlet-appeals", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.listOutletAppeals(c.req.query() as Record<string, unknown>, auth));
  });
  app.post("/api/v1/admin/outlet-appeals/:id/decide", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.decideOutletAppeal(c.req.param("id"), body, auth, rid(c)));
  });
  app.get("/api/v1/admin/usage/headroom", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.usageHeadroom(auth));
  });
  app.get("/api/v1/admin/memes/fingerprints", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.listMemeFingerprints(c.req.query() as Record<string, unknown>, auth));
  });
  app.get("/api/v1/admin/experiments/template", async (c) => {
    const auth = await authOf(c);
    if (!auth) throw new ApiError(401, "UNAUTHORIZED", "Admin token required");
    requireAdminScope(auth);
    return c.json(service.rankingQualitySpec());
  });
  /** Trying new ranking weights in random time slots, with an automatic stop (PRJ-6209). */
  app.get("/api/v1/admin/experiments/ranking", async (c) => c.json(await service.rankingExperiment(await authOf(c))));
  app.post("/api/v1/admin/experiments/ranking", async (c) => c.json(await service.setRankingExperiment(await readJson(c), await authOf(c), rid(c))));
  app.post("/api/v1/admin/experiments/validate", async (c) => {
    const auth = await authOf(c);
    if (!auth) throw new ApiError(401, "UNAUTHORIZED", "Admin token required");
    requireAdminScope(auth);
    const body = await readJson(c);
    return c.json(service.validateExperimentTemplate(body));
  });

  /** Election mode: official voting links, labels, faster review and a pause on memes about voting (PRJ-6185). */
  app.get("/api/v1/election-mode", async (c) => sendCached(c, await service.electionMode(), { maxAge: 60, swr: 60 }));
  app.post("/api/v1/admin/election-mode", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.setElectionMode(await readJson(c), auth));
  });
  app.get("/api/v1/admin/rankings", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.listRankingRuns(c.req.query() as Record<string, unknown>, auth));
  });
  app.get("/api/v1/admin/editions", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.listEditions(auth));
  });
  app.post("/api/v1/admin/editions/:id/rollback", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.rollbackEdition(c.req.param("id"), auth));
  });
  app.post("/api/v1/admin/kill", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.updateKillSwitches(await readJson(c), auth));
  });

  // ---------- Raw payload archive admin (PRJ-6089) ----------
  app.get("/api/v1/admin/archive", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.listArchive(auth));
  });
  app.post("/api/v1/admin/archive/purge", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.purgeArchive(auth));
  });
  app.post("/api/v1/admin/archive/replay", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.replayArchive(await readJson(c), auth, rid(c)));
  });
  app.get("/api/v1/admin/archive/:hash", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.getArchive(c.req.param("hash"), { raw: c.req.query("raw") === "1" }, auth));
  });

  // ---------- Trying new model versions on live stories (PRJ-5715) ----------
  app.get("/api/v1/admin/model-rollout", async (c) => c.json(await service.modelRollout(await authOf(c))));
  app.post("/api/v1/admin/model-rollout", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.setModelRollout(await readJson(c), auth, rid(c)));
  });

  // ---------- Agent cost analytics + runaway-job kill switch (PRJ-6210) ----------
  app.post("/api/v1/agents/cost/events", async (c) => {
    const auth = await authOf(c);
    rateLimit(c, auth, "cost", 240);
    const body = await readJson(c);
    return c.json(await service.recordCostEvent(body, auth, c.req.header("idempotency-key") ?? null), 201);
  });
  /** Per-source/API cost tracking and free-tier budget alerts (PRJ-5610). */
  app.get("/api/v1/admin/cost/sources", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.sourceApiCosts(c.req.query() as Record<string, unknown>, auth));
  });
  app.get("/api/v1/admin/cost/dashboard", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.costDashboard(c.req.query() as Record<string, unknown>, auth));
  });
  app.post("/api/v1/admin/cost/kill", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.killJob(body, auth));
  });

  // ---------- Status page + incident communications (PRJ-6217) ----------
  app.get("/api/v1/status/incidents", async (c) => sendCached(c, await service.publicStatus(), { maxAge: 10, swr: 30 }));
  app.get("/status", async (c) => {
    const s = await service.publicStatus();
    const esc = (v: unknown) => escapeHtml(String(v ?? ""));
    const color = (st: string) => (st === "operational" ? "#15803d" : st === "degraded" ? "#a16207" : "#b91c1c");
    const componentRows = s.components
      .map(
        (comp) =>
          `<li style="display:flex;justify-content:space-between;gap:1rem;padding:.55rem 0;border-bottom:1px solid #e5e7eb"><span><strong>${esc(comp.name)}</strong><br><small>${esc(comp.detail)}</small></span><span style="color:${color(comp.status)};font-weight:600">${esc(comp.status)}</span></li>`,
      )
      .join("");
    const incidentBlocks = s.activeIncidents.length
      ? s.activeIncidents
          .map((inc) => {
            const updates = inc.publishedUpdates.length
              ? inc.publishedUpdates
                  .map((u) => `<li><strong>${esc(u.status)}</strong> — ${esc(u.message)} <small>(${esc(u.publishedAt ?? u.createdAt)})</small></li>`)
                  .join("")
              : `<li><em>Awaiting approved public update.</em></li>`;
            return `<section style="border:1px solid #e5e7eb;border-radius:8px;padding:1rem;margin:1rem 0"><h3>${esc(inc.title)}</h3><p><small>${esc(inc.type)} · ${esc(inc.severity)} · ${esc(inc.status)} · started ${esc(inc.createdAt)}</small></p><ul>${updates}</ul></section>`;
          })
          .join("")
      : `<p>No active incidents.</p>`;
    const recent = s.recentUpdates.length
      ? s.recentUpdates.map((u) => `<li><strong>${esc(u.publishedAt)}</strong> — ${esc(u.incidentTitle ?? u.incidentId)} [${esc(u.status)}]: ${esc(u.message)}</li>`).join("")
      : `<li>No published incident updates yet.</li>`;
    const quarantineBanner = s.quarantinedSources.length
      ? `<div role="status" style="border:1px solid #a16207;background:#fffbeb;border-radius:8px;padding:.75rem 1rem;margin:1rem 0"><strong>Source temporarily quarantined:</strong> ${s.quarantinedSources.map((q) => esc(q.sourceName)).join(", ")}. Stories from ${s.quarantinedSources.length === 1 ? "this source are" : "these sources are"} hidden from the feed while we review a feed issue.</div>`
      : "";
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BiasLens status</title><meta name="description" content="BiasLens service status and incident updates"></head><body style="font-family:system-ui;max-width:48rem;margin:2.5rem auto;padding:0 1rem;line-height:1.5;color:#111"><header><h1>BiasLens status</h1><p style="font-size:1.2rem;color:${color(s.status)};font-weight:700">${esc(s.statusLabel)}</p><small>Generated ${esc(s.generatedAt)} · <a href="/api/v1/status/incidents">JSON</a> · <a href="/status.xml">RSS</a> · Contact <a href="mailto:${esc(s.contact)}">${esc(s.contact)}</a></small></header>${quarantineBanner}<h2>Components</h2><ul style="list-style:none;padding:0">${componentRows}</ul><h2>Active incidents</h2>${incidentBlocks}<h2>Recent updates</h2><ul>${recent}</ul><footer style="margin-top:2rem;color:#6b7280"><small>BiasLens status page v${esc(s.version)}. Incident updates are published only after the approval chain completes. Subscribe via <a href="/status.xml">RSS</a>.</small></footer></body></html>`;
    c.header("Cache-Control", "public, max-age=10, stale-while-revalidate=30");
    return c.html(html);
  });
  app.get("/status.xml", async (c) => {
    const s = await service.publicStatus();
    const esc = (v: unknown) => escapeHtml(String(v ?? ""));
    const items = s.recentUpdates
      .map(
        (u) =>
          `<item><title>${esc(`${u.incidentTitle ?? u.incidentId} — ${u.status}`)}</title><description>${esc(u.message)}</description><pubDate>${esc(new Date(u.publishedAt ?? s.generatedAt).toUTCString())}</pubDate><guid isPermaLink="false">${esc(u.updateId)}</guid></item>`,
      )
      .join("");
    c.header("Cache-Control", "public, max-age=10");
    return c.text(
      `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>BiasLens status updates</title><link>https://biaslens.humza.website/status</link><description>Incident communications for BiasLens</description><lastBuildDate>${esc(new Date(s.generatedAt).toUTCString())}</lastBuildDate>${items}</channel></rss>`,
      200,
      { "Content-Type": "application/rss+xml; charset=utf-8" },
    );
  });
  app.get("/api/v1/admin/incidents", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.listIncidents(auth));
  });
  app.post("/api/v1/admin/incidents", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.createIncident(body, auth), 201);
  });
  app.get("/api/v1/admin/incidents/:id", async (c) => {
    const auth = await authOf(c);
    return c.json(await service.getIncidentAdmin(c.req.param("id"), auth));
  });
  app.post("/api/v1/admin/incidents/:id/updates", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.addIncidentUpdate(c.req.param("id"), body, auth), 201);
  });
  app.post("/api/v1/admin/incidents/:id/updates/:updateId/approve", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c);
    return c.json(await service.approveIncidentUpdate(c.req.param("id"), c.req.param("updateId"), body, auth));
  });

  // ---------- MCP JSON-RPC ----------
  app.get("/api/v1/mcp", (c) =>
    c.json({
      name: MCP_SERVER_INFO.name,
      version: MCP_SERVER_INFO.version,
      transport: "streamable-http",
      endpoint: "/api/v1/mcp",
      protocolVersion: "2025-06-18",
      auth: "Bearer API key for write tools (claim_story, release_story, heartbeat_claim, submit_feedback, report_story_issue, list_my_claims); read tools are public",
      tools: MCP_TOOLS,
    }),
  );

  app.post("/api/v1/mcp", async (c) => {
    const auth = await authOf(c);
    const body = await readJson(c).catch((err) => {
      if (err instanceof ApiError) throw new ApiError(400, "VALIDATION_ERROR", "Invalid JSON-RPC request");
      throw err;
    });
    rateLimit(c, auth, "mcp", 240);
    const result = await handleMcpRequest(body, service, auth, c.req.header("idempotency-key") ?? null, rid(c));
    if (result.status === 202 && result.body === null) return c.body(null, 202);
    return new Response(JSON.stringify(result.body), { status: result.status, headers: { "Content-Type": "application/json" } });
  });

  app.notFound((c) => {
    const problem = new ApiError(404, "NOT_FOUND", `Route not found: ${c.req.method} ${new URL(c.req.url).pathname}`).toProblem();
    return c.json(problem, 404);
  });

  return app;
}

function quickstartText(base: string): string {
  return `# BiasLens agent quickstart

Base URL: ${base}
MCP endpoint: POST ${base}/api/v1/mcp (JSON-RPC 2.0, \`tools/list\`, \`tools/call\`)
OpenAPI: ${base}/api/v1/openapi.json

## 1. Pick a story (no key needed for read)
\`\`\`json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"pick_for_meme","arguments":{"preset":"meme-hunt"}}}
\`\`\`
Or REST: \`POST /api/v1/pick\` with \`{"preset":"meme-hunt"}\`.

## 2. Claim it (needs stories:claim key)
\`claim_story\` \`{ "id": "<story.id>", "intent": "meme", "ttlSeconds": 1800 }\`
or \`reserve_story\` (alias). 409 returns the current holder + expiry.

## 3. Build the meme on meme.humza.website
Use \`brief.angles\`, \`brief.facts\` (cited), \`brief.captionDrafts\` (guardrail-clean), \`brief.suggestedFormats\` and \`brief.deepLink\`. Always include \`brief.attributionLine\`. Automated captions must contain no personal names; validate with \`POST /api/v1/captions/validate\`.

## 4. Report back (needs feedback:write key)
\`submit_feedback\` \`{ "storyId": "...", "claimId": "...", "reasonCode": "great", "outcome": "posted", "postedUrl": "https://..." }\`
or for rejection: reasonCode \`dud|stale|risky|duplicate|unsafe|wrong_facts\`.

## Tools
pick_for_meme, search_stories, get_story, rank_stories, meme_brief, claim_story (alias reserve_story), release_story, heartbeat_claim, list_my_claims, submit_feedback, report_story_issue, health_check.

## Rules
- Scores are explainable estimates, not verdicts.
- Metadata only: headline, link, excerpt <=280 chars; never republish full text or bypass paywalls.
- Risk >=85 is never returned; risk 60-84 needs \`allowRisky: true\` (human approved).
- Errors are structured: \`{ "error": { "code", "detail", "hint", "retryable" } }\`.
`;
}

