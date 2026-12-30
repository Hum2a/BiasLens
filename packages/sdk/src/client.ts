import type {
  ClaimRequest,
  FeedbackRequest,
  HandoffRequest,
  MemeBrief,
  PickRequest,
  RankRequest,
  SearchQuery,
} from "@biaslens/shared";

export const SDK_VERSION = "1.0.0";
export const SDK_API_VERSION = "v1";
export const DEFAULT_BASE_URL = "https://biaslens.humza.website";

export interface BiasLensClientOptions {
  baseUrl?: string;
  apiKey?: string;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  /** Total attempts for 429/5xx/network errors (default 3). */
  maxAttempts?: number;
  retryBaseMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Abort each request after this many ms (default 15000). */
  timeoutMs?: number;
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  code: string;
  hint?: string;
  retryable?: boolean;
  [key: string]: unknown;
}

export class BiasLensApiError extends Error {
  status: number;
  code: string;
  hint?: string;
  retryable?: boolean;
  problem: ProblemDetails;
  constructor(problem: ProblemDetails) {
    super(problem.detail || problem.title || `HTTP ${problem.status}`);
    this.name = "BiasLensApiError";
    this.status = problem.status;
    this.code = problem.code;
    this.hint = problem.hint;
    this.retryable = problem.retryable;
    this.problem = problem;
  }
}

export class BiasLensNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BiasLensNetworkError";
  }
}

export interface HealthResult {
  status: string;
  version: string;
  time: string;
  freshness: { latestFetchedAt: string | null; latestPublishedAt: string | null; lagMinutes: number | null; stale: boolean; targetMinutes: number };
  sources: { enabled: number; ok: number; registryErrors: number; registryWarnings: number };
  counts: { stories: number; clusters: number; activeClaims: number };
  killSwitches: { ingestionEnabled: boolean; mcpWritesEnabled: boolean; blockedPresets: string[] };
  mcpWritesEnabled: boolean;
}

export interface ClaimResult {
  claimId: string;
  storyId: string;
  clusterId?: string;
  agent: string;
  status: "active" | "released" | "expired" | "converted";
  intent?: string;
  expiresAt: string;
  createdAt?: string;
  reused?: boolean;
}

export interface BriefResult {
  brief: MemeBrief;
  handoffPayload: MemeBrief;
  claim: { claimId: string; expiresAt: string; agent: string } | null;
  story?: unknown;
  cluster?: unknown;
}

export interface HandoffResult {
  handoffId: string;
  briefId: string;
  storyId: string;
  clusterId: string;
  claimId: string | null;
  deepLink?: string;
  expiresAt: string;
  payload: MemeBrief;
  format: string | null;
}

export interface PickResult {
  story: any;
  cluster: any;
  brief: MemeBrief;
  ranking: any;
  claimHint: { tool: string; args: Record<string, unknown>; note: string; activeClaim: { claimId: string; expiresAt: string } | null };
  members?: unknown[];
}

export interface BatchResult<T = any> {
  items: ({ id: string; ok: true } & T | { id: string; ok: false; error: ProblemDetails })[];
  requested: number;
  ok: number;
}

export interface BatchClaimResult {
  results: ({ storyId: string; ok: true } & ClaimResult | { storyId: string; ok: false; error: ProblemDetails })[];
  requested: number;
  claimed: number;
  reused: number;
  failed: number;
}

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);

function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `sdk-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export class BiasLensClient {
  readonly baseUrl: string;
  private apiKey?: string;
  private fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
  private maxAttempts: number;
  private retryBaseMs: number;
  private sleep: (ms: number) => Promise<void>;
  private timeoutMs: number;

  constructor(opts: BiasLensClientOptions = {}) {
    const base = opts.baseUrl ?? (typeof process !== "undefined" ? process.env?.BIASLENS_BASE_URL : undefined) ?? DEFAULT_BASE_URL;
    this.baseUrl = base.replace(/\/+$/, "");
    this.apiKey = opts.apiKey ?? (typeof process !== "undefined" ? process.env?.BIASLENS_API_KEY : undefined);
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
    this.maxAttempts = Math.max(1, opts.maxAttempts ?? 3);
    this.retryBaseMs = opts.retryBaseMs ?? 300;
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  private qs(params: Record<string, string | number | boolean | undefined>): string {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === "" || v === false) continue;
      q.set(k, String(v));
    }
    const s = q.toString();
    return s ? `?${s}` : "";
  }

  private async request<T>(method: "GET" | "POST" | "DELETE", path: string, opts: { body?: unknown; idempotencyKey?: string; auth?: boolean } = {}): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    const idem = opts.idempotencyKey ?? (method !== "GET" ? newIdempotencyKey() : undefined);
    if (idem) headers["Idempotency-Key"] = idem;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      let res: Response;
      try {
        res = await this.fetchImpl(url, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, signal: controller.signal });
      } catch (e) {
        clearTimeout(timer);
        if (attempt < this.maxAttempts) {
          await this.sleep(this.retryBaseMs * Math.pow(2, attempt - 1));
          continue;
        }
        throw new BiasLensNetworkError(`Network error contacting ${this.baseUrl}: ${(e as Error)?.message ?? "request failed"}`);
      }
      clearTimeout(timer);
      const text = await res.text();
      let data: any = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }
      if (res.ok) return data as T;
      if (RETRY_STATUSES.has(res.status) && attempt < this.maxAttempts) {
        let delay = this.retryBaseMs * Math.pow(2, attempt - 1);
        const ra = res.headers.get("retry-after");
        if (ra) {
          const secs = Number(ra);
          if (Number.isFinite(secs)) delay = Math.min(secs * 1000, 5000);
        }
        await this.sleep(delay);
        continue;
      }
      const problem: ProblemDetails =
        data && typeof data === "object" && data.code
          ? (data as ProblemDetails)
          : { type: "about:blank", title: "HTTP error", status: res.status, detail: typeof data === "string" && data ? data : `HTTP ${res.status}`, code: `HTTP_${res.status}` };
      throw new BiasLensApiError(problem);
    }
    throw new BiasLensNetworkError(`Request failed after ${this.maxAttempts} attempts`);
  }

  // ---- System ----
  health(): Promise<HealthResult> {
    return this.request("GET", "/api/v1/health");
  }
  openApi(): Promise<Record<string, unknown>> {
    return this.request("GET", "/api/v1/openapi.json");
  }

  // ---- Reads ----
  searchStories(query: Partial<SearchQuery> = {}): Promise<{ items: any[]; total: number; limit: number; nextCursor: string | null }> {
    return this.request("GET", `/api/v1/stories${this.qs({ ...query } as Record<string, string | number | boolean | undefined>)}`);
  }
  getStory(id: string, opts: { mode?: "compact" | "full" } = {}): Promise<any> {
    return this.request("GET", `/api/v1/stories/${encodeURIComponent(id)}${this.qs({ mode: opts.mode })}`);
  }
  getStories(ids: string[], opts: { mode?: "compact" | "full" } = {}): Promise<BatchResult> {
    return this.request("POST", "/api/v1/stories/batch", { body: { ids, mode: opts.mode } });
  }
  rankStories(req: RankRequest = {}): Promise<any> {
    return this.request("POST", "/api/v1/rank", { body: req });
  }
  pickForMeme(req: PickRequest = {}): Promise<PickResult> {
    return this.request("POST", "/api/v1/pick", { body: req });
  }
  getBrief(id: string, opts: { preset?: string; tone?: string; mode?: "compact" | "full" } = {}): Promise<BriefResult> {
    return this.request("GET", `/api/v1/stories/${encodeURIComponent(id)}/brief${this.qs({ preset: opts.preset, tone: opts.tone, mode: opts.mode })}`);
  }
  validateCaption(text: string, sourceUrl?: string, storyId?: string): Promise<{ ok: boolean; violations: { code: string; message: string; term?: string }[]; voice: { ok: boolean; violations: any[] } }> {
    return this.request("POST", "/api/v1/captions/validate", { body: { text, sourceUrl, storyId } });
  }

  // ---- Claims ----
  claimStory(id: string, req: ClaimRequest = {}, idempotencyKey?: string): Promise<ClaimResult> {
    return this.request("POST", `/api/v1/stories/${encodeURIComponent(id)}/claim`, { body: req, idempotencyKey: idempotencyKey ?? req.idempotencyKey });
  }
  reserveStory(id: string, req: ClaimRequest = {}, idempotencyKey?: string): Promise<ClaimResult> {
    return this.claimStory(id, req, idempotencyKey);
  }
  claimBatch(req: { storyIds: string[]; intent?: "meme" | "research" | "other"; ttlSeconds?: number; idempotencyKey?: string }, idempotencyKey?: string): Promise<BatchClaimResult> {
    return this.request("POST", "/api/v1/claims/batch", { body: req, idempotencyKey: idempotencyKey ?? req.idempotencyKey });
  }
  releaseStory(claimId: string): Promise<{ claimId: string; status: string; releasedAt: string | null }> {
    return this.request("POST", `/api/v1/claims/${encodeURIComponent(claimId)}/release`, { body: {} });
  }
  heartbeatClaim(claimId: string, ttlSeconds?: number): Promise<{ claimId: string; status: string; expiresAt: string }> {
    return this.request("POST", `/api/v1/claims/${encodeURIComponent(claimId)}/heartbeat`, { body: ttlSeconds ? { ttlSeconds } : {} });
  }
  listMyClaims(opts: { status?: string; includeExpired?: boolean } = {}): Promise<{ items: ClaimResult[]; count: number }> {
    return this.request("GET", `/api/v1/claims/mine${this.qs({ status: opts.status, includeExpired: opts.includeExpired })}`);
  }

  // ---- Feedback / handoff ----
  submitFeedback(req: FeedbackRequest, idempotencyKey?: string): Promise<{ feedbackId: string; recorded: boolean; claimStatus?: string }> {
    return this.request("POST", "/api/v1/feedback", { body: req, idempotencyKey: idempotencyKey ?? req.idempotencyKey });
  }
  reportStoryIssue(storyId: string, issue: "wrong_facts" | "stale" | "unsafe" | "duplicate" | "other", note?: string, idempotencyKey?: string) {
    return this.request("POST", `/api/v1/stories/${encodeURIComponent(storyId)}/report`, { body: { issue, note }, idempotencyKey });
  }
  createHandoff(req: HandoffRequest, idempotencyKey?: string): Promise<HandoffResult> {
    return this.request("POST", "/api/v1/handoff", { body: req, idempotencyKey });
  }
  getHandoff(handoffId: string): Promise<any> {
    return this.request("GET", `/api/v1/handoffs/${encodeURIComponent(handoffId)}`);
  }

  /**
   * Hand-written helper: pick -> claim -> brief in one call sequence.
   * Throws BiasLensApiError on any failing step (e.g. CLAIM_CONFLICT); caller can retry pick with excludeStoryIds.
   */
  async pickClaimAndBrief(opts: { pick?: PickRequest; claim?: ClaimRequest } = {}): Promise<{ pick: PickResult; claim: ClaimResult; brief: BriefResult }> {
    if (!this.apiKey) throw new BiasLensApiError({ type: "about:blank", title: "unauthorized", status: 401, detail: "apiKey is required for pickClaimAndBrief", code: "UNAUTHORIZED" });
    const pick = await this.pickForMeme(opts.pick ?? {});
    const claim = await this.claimStory(pick.story.id, opts.claim ?? { intent: "meme" });
    const brief = await this.getBrief(pick.story.id, { preset: pick.brief.provenance.preset });
    return { pick, claim, brief };
  }
}
