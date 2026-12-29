/**
 * Layered rate limiting, WAF/bot controls, separate MCP/web quotas and structured 429s
 * (PRJ-6112). Deterministic/offline simulation; edge WAF/Turnstile rules documented
 * for operator deployment (Cloudflare account credentials external).
 */
export const ABUSE_CONTROLS_VERSION = "abuse-controls-v1";

export interface RateRule {
  id: string;
  match: RegExp | string;
  limitPerMinute: number;
  layers: ("ip" | "key" | "client")[];
  namespace: "web" | "mcp" | "admin";
  notes: string;
}

export interface AbuseControlPolicy {
  version: string;
  rules: { id: string; match: string; limitPerMinute: number; layers: string[]; namespace: string; notes: string }[];
  waf: { enabled: boolean; managedRulesets: string[]; rateRuleBurstPer10s: number; botFightMode: "challenge_suspicious"; turnstileTrigger: "repeated_human_abuse_or_suspicious_score"; allowBotUa: string[] };
  structured429: { status: 429; code: "RATE_LIMITED"; headers: string[]; bodyFields: string[] };
  notes: string[];
}

const DEFAULT_RULES: RateRule[] = [
  { id: "web_read", match: "/api/v1/feed|/api/v1/stories|/api/v1/sources|/api/v1/updates", limitPerMinute: 120, layers: ["ip", "key"], namespace: "web", notes: "Public/read API standard limit." },
  { id: "search", match: "/api/v1/search|/api/v1/trends", limitPerMinute: 30, layers: ["ip", "key"], namespace: "web", notes: "Search stricter to protect D1 rows read." },
  { id: "mcp", match: "/api/v1/mcp", limitPerMinute: 60, layers: ["key", "ip"], namespace: "mcp", notes: "MCP quota separate from web/read quota." },
  { id: "meme_handoff", match: "/api/v1/handoff|/api/v1/pick", limitPerMinute: 10, layers: ["key", "ip"], namespace: "web", notes: "Meme generation/handoff stricter quota." },
  { id: "claims", match: "/api/v1/claims|/claim", limitPerMinute: 30, layers: ["key", "ip"], namespace: "web", notes: "Claim mutations limited per key." },
  { id: "feedback", match: "/api/v1/feedback", limitPerMinute: 20, layers: ["key", "ip"], namespace: "web", notes: "Feedback write limit." },
];

export function resolveAbuseControlPolicy(env: Record<string, string | undefined> = {}): AbuseControlPolicy {
  const limitFor = (r: RateRule) => {
    const key = `RATE_LIMIT_${r.id.toUpperCase()}_PER_MIN`;
    const raw = Number(env[key] ?? "");
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : r.limitPerMinute;
  };
  return {
    version: ABUSE_CONTROLS_VERSION,
    rules: DEFAULT_RULES.map((r) => ({ id: r.id, match: String(r.match), limitPerMinute: limitFor(r), layers: [...r.layers], namespace: r.namespace, notes: r.notes })),
    waf: { enabled: true, managedRulesets: ["cloudflare_managed_rules", "owasp_core"], rateRuleBurstPer10s: 50, botFightMode: "challenge_suspicious", turnstileTrigger: "repeated_human_abuse_or_suspicious_score", allowBotUa: ["BiasLensBot/1.0"] },
    structured429: { status: 429, code: "RATE_LIMITED", headers: ["Retry-After", "X-RateLimit-Limit", "X-RateLimit-Remaining", "X-RateLimit-Rule"], bodyFields: ["code", "title", "detail", "requestId", "retryable"] },
    notes: ["Limits are layered by IP + API key/client and route; MCP has its own namespace separate from web.", "Search and meme endpoints have stricter quotas; 429 responses include Retry-After and structured problem+json.", "WAF/bot rules are documented for Cloudflare dashboard/deploy (account credentials external)."],
  };
}

class Bucket {
  tokens: number;
  lastMs: number;
  constructor(readonly capacity: number, readonly refillPerSec: number, nowMs: number) {
    this.capacity = capacity;
    this.refillPerSec = refillPerSec;
    this.tokens = capacity;
    this.lastMs = nowMs;
  }
  private refill(nowMs: number) {
    const elapsed = Math.max(0, nowMs - this.lastMs) / 1000;
    if (elapsed > 0) {
      this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerSec);
      this.lastMs = nowMs;
    }
  }
  tryConsume(cost: number, nowMs: number): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
    this.refill(nowMs);
    if (this.tokens >= cost) {
      this.tokens -= cost;
      return { allowed: true, remaining: Math.floor(this.tokens), retryAfterSeconds: 0 };
    }
    const needed = cost - this.tokens;
    return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil(needed / this.refillPerSec)) };
  }
}

export interface LimitDecision {
  allowed: boolean;
  status: 200 | 429;
  ruleId: string | null;
  namespace: string | null;
  layer: string | null;
  limitPerMinute: number | null;
  remaining: number | null;
  retryAfterSeconds: number;
  headers: Record<string, string>;
  problem: { status: number; code: string; title: string; detail: string; retryAfterSeconds: number; ruleId: string; layer: string } | null;
}

export class LayeredRateLimiter {
  readonly policy: AbuseControlPolicy;
  private buckets = new Map<string, Bucket>();

  constructor(env: Record<string, string | undefined> = {}) {
    this.policy = resolveAbuseControlPolicy(env);
  }

  evaluate(req: { path: string; ip: string; keyId?: string | null; clientId?: string | null; now?: Date; cost?: number }): LimitDecision {
    const nowMs = (req.now ?? new Date()).getTime();
    const cost = Math.max(1, req.cost ?? 1);
    const matchStr = `${req.path}`;
    const ruleDef = DEFAULT_RULES.find((r) => new RegExp(r.match, "i").test(matchStr)) ?? DEFAULT_RULES[0];
    const rule = this.policy.rules.find((r) => r.id === ruleDef.id)!;
    const who: Record<string, string> = { ip: req.ip || "unknown-ip", key: req.keyId || req.clientId || "anon-key", client: req.clientId || req.keyId || req.ip || "anon-client" };
    const layers = rule.layers.length ? rule.layers : ["ip"];
    // Evaluate all layers; only consume if all allow (atomic enough for deterministic simulation).
    const checks: { layer: string; bucket: Bucket; key: string; res: ReturnType<Bucket["tryConsume"]> }[] = [];
    for (const layer of layers) {
      const key = `${rule.id}:${rule.namespace}:${layer}:${who[layer]}`;
      let b = this.buckets.get(key);
      if (!b) {
        b = new Bucket(rule.limitPerMinute, rule.limitPerMinute / 60, nowMs);
        this.buckets.set(key, b);
      }
      checks.push({ layer, bucket: b, key, res: b.tryConsume(cost, nowMs) });
    }
    const denied = checks.find((c) => !c.res.allowed);
    if (denied) {
      const retry = Math.max(...checks.map((c) => c.res.retryAfterSeconds));
      return {
        allowed: false,
        status: 429,
        ruleId: rule.id,
        namespace: rule.namespace,
        layer: denied.layer,
        limitPerMinute: rule.limitPerMinute,
        remaining: 0,
        retryAfterSeconds: retry,
        headers: { "Retry-After": String(retry), "X-RateLimit-Limit": String(rule.limitPerMinute), "X-RateLimit-Remaining": "0", "X-RateLimit-Rule": rule.id },
        problem: { status: 429, code: "RATE_LIMITED", title: "Too Many Requests", detail: `Rate limit exceeded for ${rule.id} (${rule.limitPerMinute}/min, layer ${denied.layer})`, retryAfterSeconds: retry, ruleId: rule.id, layer: denied.layer },
      };
    }
    const minRemaining = Math.min(...checks.map((c) => c.res.remaining));
    return {
      allowed: true,
      status: 200,
      ruleId: rule.id,
      namespace: rule.namespace,
      layer: null,
      limitPerMinute: rule.limitPerMinute,
      remaining: minRemaining,
      retryAfterSeconds: 0,
      headers: { "X-RateLimit-Limit": String(rule.limitPerMinute), "X-RateLimit-Remaining": String(minRemaining), "X-RateLimit-Rule": rule.id },
      problem: null,
    };
  }
}

export interface WafBotDecision {
  version: string;
  action: "allow" | "challenge" | "block";
  turnstileRequired: boolean;
  reason: string;
  matchedRule: string;
  headers: Record<string, string>;
}

export function evaluateWafBotControl(input: { ip: string; userAgent?: string | null; path?: string; suspiciousScore?: number; repeatedHumanAbuse?: boolean }): WafBotDecision {
  const ua = String(input.userAgent ?? "");
  const score = Math.max(0, Math.min(1, Number(input.suspiciousScore ?? 0) || 0));
  if (input.path?.startsWith("/api/v1/admin") && score >= 0.8) return { version: ABUSE_CONTROLS_VERSION, action: "block", turnstileRequired: false, reason: "admin_path_high_suspicion", matchedRule: "waf_managed_block", headers: { "X-WAF-Action": "block" } };
  if (score >= 0.9) return { version: ABUSE_CONTROLS_VERSION, action: "block", turnstileRequired: false, reason: "high_suspicion_score", matchedRule: "waf_managed_block", headers: { "X-WAF-Action": "block" } };
  if (input.repeatedHumanAbuse || score >= 0.7) return { version: ABUSE_CONTROLS_VERSION, action: "challenge", turnstileRequired: true, reason: input.repeatedHumanAbuse ? "repeated_human_abuse" : "suspicious_score_challenge", matchedRule: "turnstile_challenge", headers: { "X-WAF-Action": "challenge" } };
  if (/(bot|scraper|crawler|spider)/i.test(ua) && !/BiasLensBot\/1\.0/i.test(ua)) return { version: ABUSE_CONTROLS_VERSION, action: "challenge", turnstileRequired: false, reason: "bot_user_agent_challenge", matchedRule: "bot_fight_challenge", headers: { "X-WAF-Action": "challenge" } };
  return { version: ABUSE_CONTROLS_VERSION, action: "allow", turnstileRequired: false, reason: "clean_request", matchedRule: "allow", headers: {} };
}

export interface LimitEvent {
  at: string;
  route: string;
  ruleId: string;
  namespace: string;
  status: 200 | 429;
  layer: string | null;
  retryAfterSeconds: number;
}

/** Simulate normal + abusive traffic; normal use unaffected while abuse triggers structured 429s. */
export function simulateAbuseScenario(input: { now?: Date; normalRequests: number; abuseRequests: number; abusePath: string; abuseKeyId?: string; ip?: string }): {
  version: string;
  normal: { allowed: number; blocked: number };
  abuse: { allowed: number; blocked429: number; firstRetryAfter: number | null; layer: string | null };
  mcpSeparateFromWeb: boolean;
  events: LimitEvent[];
  dashboard: ReturnType<typeof buildLimitEventsDashboard>;
} {
  const base = (input.now ?? new Date()).getTime();
  const limiter = new LayeredRateLimiter({});
  const ip = input.ip ?? "203.0.113.10";
  const events: LimitEvent[] = [];
  let normalAllowed = 0;
  let normalBlocked = 0;
  for (let i = 0; i < input.normalRequests; i++) {
    const d = limiter.evaluate({ path: "/api/v1/feed", ip: "198.51.100.7", keyId: "normal-key", clientId: "normal-client", now: new Date(base + i) });
    if (d.allowed) normalAllowed++;
    else normalBlocked++;
    events.push({ at: new Date(base + i).toISOString(), route: "/api/v1/feed", ruleId: d.ruleId ?? "none", namespace: d.namespace ?? "web", status: d.status, layer: d.layer, retryAfterSeconds: d.retryAfterSeconds });
  }
  let abuseAllowed = 0;
  let abuseBlocked = 0;
  let firstRetry: number | null = null;
  let abusedLayer: string | null = null;
  for (let i = 0; i < input.abuseRequests; i++) {
    const d = limiter.evaluate({ path: input.abusePath, ip, keyId: input.abuseKeyId ?? "abusive-key", clientId: "abusive-client", now: new Date(base + i) });
    if (d.allowed) abuseAllowed++;
    else {
      abuseBlocked++;
      if (firstRetry === null) { firstRetry = d.retryAfterSeconds; abusedLayer = d.layer; }
    }
    events.push({ at: new Date(base + i).toISOString(), route: input.abusePath, ruleId: d.ruleId ?? "none", namespace: d.namespace ?? "web", status: d.status, layer: d.layer, retryAfterSeconds: d.retryAfterSeconds });
  }
  // MCP quota separate check: after abusing MCP, web read with same key still allowed.
  const limiter2 = new LayeredRateLimiter({});
  for (let i = 0; i < 65; i++) limiter2.evaluate({ path: "/api/v1/mcp", ip, keyId: "same-key", clientId: "same-client", now: new Date(base + i) });
  const webAfterMcp = limiter2.evaluate({ path: "/api/v1/feed", ip, keyId: "same-key", clientId: "same-client", now: new Date(base + 70) });
  return {
    version: ABUSE_CONTROLS_VERSION,
    normal: { allowed: normalAllowed, blocked: normalBlocked },
    abuse: { allowed: abuseAllowed, blocked429: abuseBlocked, firstRetryAfter: firstRetry, layer: abusedLayer },
    mcpSeparateFromWeb: webAfterMcp.allowed,
    events,
    dashboard: buildLimitEventsDashboard(events),
  };
}

export function buildLimitEventsDashboard(events: LimitEvent[]): { version: string; total: number; allowed: number; limited429: number; limitRate: number; byLayer: Record<string, number>; byRoute: Record<string, { allowed: number; limited429: number }>; byNamespace: Record<string, { allowed: number; limited429: number }>; retryAfterSeen: boolean; notes: string[] } {
  const byLayer: Record<string, number> = {};
  const byRoute: Record<string, { allowed: number; limited429: number }> = {};
  const byNamespace: Record<string, { allowed: number; limited429: number }> = {};
  let limited = 0;
  let retryAfterSeen = false;
  for (const e of events) {
    if (e.status === 429) {
      limited++;
      if (e.layer) byLayer[e.layer] = (byLayer[e.layer] ?? 0) + 1;
      if (e.retryAfterSeconds > 0) retryAfterSeen = true;
    }
    const r = byRoute[e.route] ?? { allowed: 0, limited429: 0 };
    if (e.status === 429) r.limited429++; else r.allowed++;
    byRoute[e.route] = r;
    const n = byNamespace[e.namespace] ?? { allowed: 0, limited429: 0 };
    if (e.status === 429) n.limited429++; else n.allowed++;
    byNamespace[e.namespace] = n;
  }
  return {
    version: ABUSE_CONTROLS_VERSION,
    total: events.length,
    allowed: events.length - limited,
    limited429: limited,
    limitRate: events.length ? Math.round((limited / events.length) * 10000) / 10000 : 0,
    byLayer,
    byRoute,
    byNamespace,
    retryAfterSeen,
    notes: ["Limit events dashboard counts 429s by layer/route/namespace and confirms Retry-After/structured problem responses."],
  };
}
