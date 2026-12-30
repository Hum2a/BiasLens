import { connect as tlsConnect } from "node:tls";

export interface SyntheticCheckResult {
  name: string;
  ok: boolean;
  durationMs: number;
  detail: string;
}

export interface TlsInfo {
  ok: boolean;
  daysRemaining: number | null;
  validTo?: string;
  detail?: string;
}

export interface SyntheticDeps {
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  tlsCheck?: (hostname: string) => Promise<TlsInfo>;
  timeoutMs?: number;
  now?: () => Date;
  allowStale?: boolean;
  allowGateBlocked?: boolean;
}

export function defaultTlsCheck(hostname: string): Promise<TlsInfo> {
  return new Promise((resolve) => {
    const socket = tlsConnect({ host: hostname, port: 443, servername: hostname, timeout: 8000 }, () => {
      try {
        const cert = socket.getPeerCertificate();
        const authorized = socket.authorized;
        const validTo = cert?.valid_to ? new Date(cert.valid_to) : null;
        const daysRemaining = validTo && Number.isFinite(validTo.getTime()) ? Math.floor((validTo.getTime() - Date.now()) / 86400_000) : null;
        resolve({ ok: Boolean(authorized) && daysRemaining !== null && daysRemaining >= 7, daysRemaining, validTo: validTo?.toISOString(), detail: authorized ? undefined : String(socket.authorizationError ?? "certificate not authorized") });
      } catch (e) {
        resolve({ ok: false, daysRemaining: null, detail: (e as Error).message });
      } finally {
        socket.end();
      }
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve({ ok: false, daysRemaining: null, detail: "TLS handshake timeout" });
    });
    socket.on("error", (e) => resolve({ ok: false, daysRemaining: null, detail: e.message }));
  });
}

export async function runSyntheticChecks(baseUrl: string, deps: SyntheticDeps = {}): Promise<{ baseUrl: string; generatedAt: string; ok: boolean; checks: SyntheticCheckResult[] }> {
  const base = baseUrl.replace(/\/+$/, "");
  const fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const tlsCheck = deps.tlsCheck ?? defaultTlsCheck;
  const timeoutMs = deps.timeoutMs ?? 10_000;
  const now = deps.now ?? (() => new Date());
  const allowStale = deps.allowStale ?? false;
  let healthFreshness: { stale?: boolean; lagMinutes?: number | null; targetMinutes?: number | null; latestFetchedAt?: string | null } | null = null;
  const checks: SyntheticCheckResult[] = [];

  async function request(url: string, init?: RequestInit): Promise<{ status: number; text: string; headers: Headers }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { ...init, signal: controller.signal });
      const text = await res.text();
      return { status: res.status, text, headers: res.headers };
    } finally {
      clearTimeout(timer);
    }
  }

  async function check(name: string, fn: () => Promise<string>) {
    const started = Date.now();
    try {
      const detail = await fn();
      checks.push({ name, ok: true, durationMs: Date.now() - started, detail });
    } catch (e) {
      checks.push({ name, ok: false, durationMs: Date.now() - started, detail: (e as Error)?.message ?? String(e) });
    }
  }

  const expect = (cond: unknown, msg: string) => {
    if (!cond) throw new Error(msg);
  };

  await check("homepage", async () => {
    const r = await request(`${base}/`);
    expect(r.status === 200, `HTTP ${r.status}`);
    expect(/BiasLens/i.test(r.text), "homepage does not mention BiasLens");
    return `HTTP 200, ${r.text.length} bytes`;
  });

  await check("api-health", async () => {
    const r = await request(`${base}/api/v1/health`);
    expect(r.status === 200, `HTTP ${r.status}`);
    const j = JSON.parse(r.text);
    expect(j.status === "ok", `status=${j.status}`);
    expect(j.freshness, "missing freshness");
    healthFreshness = j.freshness;
    return `status=ok stories=${j.counts?.stories ?? "?"} stale=${j.freshness?.stale}`;
  });

  await check("freshness", async () => {
    expect(healthFreshness, "missing freshness from /api/v1/health");
    const f = healthFreshness!;
    const lag = f.lagMinutes ?? "?";
    const target = f.targetMinutes ?? 30;
    const latest = f.latestFetchedAt ?? "none";
    if (f.stale) {
      if (allowStale) return `WARN stale (allowed): lag=${lag}m target=${target}m latestFetchedAt=${latest}`;
      throw new Error(`ingestion data is stale: lag=${lag}m (target ${target}m), latestFetchedAt=${latest}`);
    }
    return `fresh lag=${lag}m target=${target}m latestFetchedAt=${latest}`;
  });

  await check("free-tier-gate", async () => {
    const res = await request(`${base}/api/v1/usage/gate`);
    let j: { gate?: string; enabled?: boolean; reasons?: string[]; today?: { d1RowsWritten?: number; d1RowsRead?: number }; accountAnalytics?: { status?: string; error?: string } } = {};
    try {
      j = JSON.parse(res.text);
    } catch {
      throw new Error(`gate endpoint returned non-JSON (status ${res.status})`);
    }
    if (j.accountAnalytics?.status === "error") {
      throw new Error(`account analytics failed: ${j.accountAnalytics.error ?? "unknown"}`);
    }
    if (j.gate === "blocked" || res.status === 503) {
      if (deps.allowGateBlocked && (res.status === 200 || res.status === 503) && j.enabled !== false) {
        return `gate=blocked (allowed during burst cooldown) todayWrites=${j.today?.d1RowsWritten ?? "?"} reasons=${(j.reasons ?? []).join("; ")}`;
      }
      throw new Error(`free-tier gate is blocked: ${(j.reasons ?? []).join("; ")}`);
    }
    if (j.gate !== "open") throw new Error(`unexpected gate state ${String(j.gate)} (status ${res.status})`);
    return `gate=open todayWrites=${j.today?.d1RowsWritten ?? "?"} todayReads=${j.today?.d1RowsRead ?? "?"}`;
  });

  // The page behind every shared link loads its story this way. It only reads, so a spent budget must not stop it.
  await check("shared-link", async () => {
    const feed = JSON.parse((await request(`${base}/api/v1/feed?preset=meme-hunt`)).text);
    const id = feed.items?.[0]?.clusterId;
    if (!id) return "no stories to open";
    const r = await request(`${base}/api/v1/stories/batch`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: [id] }) });
    expect(r.status === 200, `HTTP ${r.status} ${r.text.slice(0, 120)}`);
    return `opened ${id}`;
  });

  await check("openapi", async () => {
    const r = await request(`${base}/api/v1/openapi.json`);
    expect(r.status === 200, `HTTP ${r.status}`);
    const j = JSON.parse(r.text);
    expect(String(j.openapi ?? "").startsWith("3.1"), `openapi=${j.openapi}`);
    return `openapi ${j.openapi}, paths=${Object.keys(j.paths ?? {}).length}`;
  });

  await check("feed", async () => {
    const r = await request(`${base}/api/v1/feed?preset=meme-hunt`);
    expect(r.status === 200, `HTTP ${r.status}`);
    const j = JSON.parse(r.text);
    expect(Array.isArray(j.items), "items is not an array");
    return `items=${j.items.length}`;
  });

  await check("search", async () => {
    const r = await request(`${base}/api/v1/stories?limit=1`);
    expect(r.status === 200, `HTTP ${r.status}`);
    const j = JSON.parse(r.text);
    expect(Array.isArray(j.items), "items is not an array");
    return `total=${j.total ?? j.items.length}`;
  });

  await check("mcp", async () => {
    const call = async (body: unknown) => {
      const r = await request(`${base}/api/v1/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) });
      expect(r.status === 200, `HTTP ${r.status}`);
      return JSON.parse(r.text);
    };
    const init = await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "synthetic", version: "1.0" } } });
    expect(init.result?.protocolVersion, "missing protocolVersion");
    const tools = await call({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    expect(Array.isArray(tools.result?.tools) && tools.result.tools.length >= 10, `tools=${tools.result?.tools?.length}`);
    return `protocol=${init.result.protocolVersion} tools=${tools.result.tools.length}`;
  });

  await check("security-txt", async () => {
    const r = await request(`${base}/security.txt`);
    expect(r.status === 200, `HTTP ${r.status}`);
    expect(/contact:/i.test(r.text), "missing Contact field");
    return r.text.split(/\r?\n/)[0] ?? "ok";
  });

  await check("domain-tls", async () => {
    const u = new URL(base);
    if (u.protocol !== "https:") return "skipped (http base)";
    const info = await tlsCheck(u.hostname);
    expect(info.ok, info.detail ?? `TLS daysRemaining=${info.daysRemaining}`);
    return `cert valid, ${info.daysRemaining} days remaining`;
  });

  return { baseUrl: base, generatedAt: now().toISOString(), ok: checks.every((c) => c.ok), checks };
}
