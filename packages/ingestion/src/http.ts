import { USER_AGENT } from "@biaslens/shared";
import { sha256Hex } from "@biaslens/core";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
/** Resolve a hostname to all A/AAAA addresses before fetching (SSRF/DNS-rebinding guard, PRJ-5613). */
export type HostResolver = (hostname: string) => Promise<string[]>;

export type FetchErrorCode =
  | "INVALID_URL"
  | "BLOCKED_URL"
  | "TOO_MANY_REDIRECTS"
  | "TIMEOUT"
  | "TOO_LARGE"
  | "BAD_CONTENT_TYPE"
  | "HTTP_ERROR"
  | "CIRCUIT_OPEN"
  | "NETWORK_ERROR";

export class FetchError extends Error {
  code: FetchErrorCode;
  status?: number;
  retryable: boolean;
  constructor(code: FetchErrorCode, message: string, opts: { status?: number; retryable?: boolean } = {}) {
    super(message);
    this.name = "FetchError";
    this.code = code;
    this.status = opts.status;
    this.retryable = opts.retryable ?? false;
  }
}

/** Returns a reason string if the URL is unsafe to fetch, otherwise null. */
export function checkSafeUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "INVALID_URL";
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "BLOCKED_URL:protocol";
  if (u.username || u.password) return "BLOCKED_URL:credentials";
  if (u.port && u.port !== "80" && u.port !== "443") return "BLOCKED_URL:port";
  let host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (!host) return "BLOCKED_URL:empty_host";
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return "BLOCKED_URL:local";
  if (host === "metadata.google.internal" || host === "metadata" || host === "instance-data") return "BLOCKED_URL:metadata";
  if (isPrivateIp(host)) return "BLOCKED_URL:private_ip";
  // Host must be a dotted domain or a public IP
  if (!host.includes(".") && !host.includes(":")) return "BLOCKED_URL:host";
  return null;
}

/** True when a string is a syntactically valid IPv4 or IPv6 literal (no DNS names). */
export function isIpLiteral(value: string): boolean {
  const h = value.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h.includes("%")) return false;
  if (h.includes(":")) return /^[0-9a-f:.]+$/.test(h);
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  return Boolean(m && m.slice(1).every((p) => Number(p) >= 0 && Number(p) <= 255));
}

/**
 * Validate every address returned for a hostname. Returns a reason string when unusable,
 * otherwise null. Any private/reserved address in the answer set fails closed.
 */
export function checkResolvedHostIps(hostname: string, ips: string[]): string | null {
  if (!ips || ips.length === 0) return "dns_no_answer";
  for (const raw of ips) {
    const ip = String(raw ?? "").trim().replace(/^\[|\]$/g, "");
    if (!isIpLiteral(ip)) return `dns_invalid_ip:${hostname}`;
    if (isPrivateIp(ip)) return `dns_private_ip:${ip}`;
  }
  return null;
}

export interface DohResolverOptions {
  fetchImpl?: FetchLike;
  endpoint?: string;
  timeoutMs?: number;
  cacheTtlMs?: number;
  now?: () => number;
}

/**
 * DNS-over-HTTPS resolver using the free Cloudflare JSON API (PRJ-5613).
 * Works in Workers and Node without node:dns. Caches answers for a short TTL to limit
 * subrequests; SafeFetcher re-validates on every request/redirect so rebinding is caught.
 */
export function createDohHostResolver(opts: DohResolverOptions = {}): HostResolver {
  const fetchImpl: FetchLike = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const endpoint = opts.endpoint ?? "https://cloudflare-dns.com/dns-query";
  const timeoutMs = opts.timeoutMs ?? 4000;
  const cacheTtlMs = opts.cacheTtlMs ?? 30_000;
  const now = opts.now ?? (() => Date.now());
  const cache = new Map<string, { ips: string[]; expiresAt: number }>();
  return async (hostname: string): Promise<string[]> => {
    const key = hostname.toLowerCase().replace(/\.$/, "");
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now()) return [...hit.ips];
    const lookup = async (type: "A" | "AAAA"): Promise<string[]> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchImpl(`${endpoint}?name=${encodeURIComponent(key)}&type=${type}`, {
          method: "GET",
          headers: { Accept: "application/dns-json" },
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`DoH HTTP ${res.status}`);
        const body = (await res.json()) as { Answer?: { type?: number; data?: string }[] };
        return (body.Answer ?? [])
          .filter((a) => (type === "A" ? a.type === 1 : a.type === 28) && typeof a.data === "string")
          .map((a) => a.data as string);
      } finally {
        clearTimeout(timer);
      }
    };
    const [v4, v6] = await Promise.all([lookup("A"), lookup("AAAA")]);
    const ips = [...new Set([...v4, ...v6].map((ip) => ip.trim()).filter(Boolean))];
    if (ips.length === 0) throw new Error(`No DNS answers for ${key}`);
    cache.set(key, { ips, expiresAt: now() + cacheTtlMs });
    return [...ips];
  };
}

export function isPrivateIp(host: string): boolean {
  const h = host.toLowerCase();
  // IPv6
  if (h.includes(":")) {
    if (h === "::1" || h === "::" || h === "0:0:0:0:0:0:0:0") return true;
    const mapped = h.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    const hexMapped = h.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMapped) {
      const hi = parseInt(hexMapped[1], 16);
      const lo = parseInt(hexMapped[2], 16);
      const ipv4 = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
      return isPrivateIp(ipv4);
    }
    if (h.startsWith("fc") || h.startsWith("fd")) return true; // unique local fc00::/7
    if (/^fe[89ab][0-9a-f]:/.test(h)) return true; // link-local fe80::/10
    if (h.startsWith("ff")) return true; // multicast
    if (h.startsWith("64:ff9b:") || h.startsWith("2001:db8:")) return true;
    return false;
  }
  // IPv4
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p < 0 || p > 255)) return true;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // Reserved. The rest of 192.0.x.x is public: nasa.gov and whitehouse.gov are on 192.0.66.x.
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

export interface SafeFetcherOptions {
  userAgent?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  retries?: number;
  perHostMinIntervalMs?: number;
  circuitFailureThreshold?: number;
  circuitOpenMs?: number;
  fetchImpl?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  useTimeout?: boolean;
  /** Optional DNS resolver: when provided, every hostname is resolved and checked against private ranges before fetch and on each redirect. */
  resolveHost?: HostResolver;
  /** Resolver lookup timeout in ms (default 4000); applies around resolver calls. */
  resolveTimeoutMs?: number;
}

export interface FetchTextOptions {
  etag?: string | null;
  lastModified?: string | null;
  accept?: string;
  allowedContentTypes?: string[];
  headers?: Record<string, string>;
  allowReservedContentType?: boolean;
  /** Skip rate limiting/retry for robots.txt? Keep false. */
}

export interface RedirectHop {
  from: string;
  to: string;
  status: number;
}

export interface FetchedText {
  status: number;
  notModified: boolean;
  body: string;
  /** Final URL after followed redirects (same as url; kept for explicit canonical/redirect tracking, PRJ-5505). */
  url: string;
  requestedUrl: string;
  finalUrl: string;
  redirectChain: RedirectHop[];
  etag?: string | null;
  lastModified?: string | null;
  contentType?: string;
}

const DEFAULT_ALLOWED_TYPES = [
  "application/rss+xml",
  "application/atom+xml",
  "application/xml",
  "text/xml",
  "application/json",
  "application/feed+json",
  "text/json",
];

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class SafeFetcher {
  readonly userAgent: string;
  private timeoutMs: number;
  private maxBytes: number;
  private maxRedirects: number;
  private retries: number;
  private perHostMinIntervalMs: number;
  private circuitThreshold: number;
  private circuitOpenMs: number;
  private fetchImpl: FetchLike;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;
  private useTimeout: boolean;
  private resolveHost?: HostResolver;
  private resolveTimeoutMs: number;
  private lastHostRequest = new Map<string, number>();
  private hostFailures = new Map<string, { failures: number; openUntil: number }>();

  constructor(opts: SafeFetcherOptions = {}) {
    this.userAgent = opts.userAgent ?? USER_AGENT;
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.maxBytes = opts.maxBytes ?? 2_000_000;
    this.maxRedirects = opts.maxRedirects ?? 3;
    this.retries = opts.retries ?? 2;
    this.perHostMinIntervalMs = opts.perHostMinIntervalMs ?? 2000;
    this.circuitThreshold = opts.circuitFailureThreshold ?? 5;
    this.circuitOpenMs = opts.circuitOpenMs ?? 15 * 60_000;
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
    this.now = opts.now ?? (() => Date.now());
    this.sleep = opts.sleep ?? defaultSleep;
    this.useTimeout = opts.useTimeout ?? true;
    this.resolveHost = opts.resolveHost;
    this.resolveTimeoutMs = Math.max(100, opts.resolveTimeoutMs ?? 4000);
  }

  /** Resolve and validate a hostname against private/reserved ranges; fail closed when a resolver is configured. */
  private async assertHostAllowed(hostname: string): Promise<void> {
    if (!this.resolveHost) return;
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (isIpLiteral(host)) {
      if (isPrivateIp(host)) throw new FetchError("BLOCKED_URL", `Unsafe URL rejected: BLOCKED_URL:private_ip`);
      return;
    }
    let ips: string[];
    try {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("DNS resolution timed out")), this.resolveTimeoutMs);
      });
      try {
        ips = await Promise.race([this.resolveHost(host), timeout]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (err) {
      throw new FetchError("BLOCKED_URL", `DNS resolution failed for ${host}: ${(err as Error)?.message ?? "unknown"}`);
    }
    const bad = checkResolvedHostIps(host, ips);
    if (bad) throw new FetchError("BLOCKED_URL", `Unsafe URL rejected: BLOCKED_URL:${bad} (${host})`);
  }

  private async rateLimit(host: string): Promise<void> {
    if (this.perHostMinIntervalMs <= 0) return;
    const last = this.lastHostRequest.get(host);
    const now = this.now();
    if (last !== undefined && now - last < this.perHostMinIntervalMs) {
      await this.sleep(this.perHostMinIntervalMs - (now - last));
    }
    this.lastHostRequest.set(host, this.now());
  }

  private isCircuitOpen(host: string): boolean {
    const st = this.hostFailures.get(host);
    if (!st) return false;
    if (st.failures < this.circuitThreshold) return false;
    if (this.now() >= st.openUntil) {
      // half-open: reset failures count
      this.hostFailures.set(host, { failures: this.circuitThreshold - 1, openUntil: 0 });
      return false;
    }
    return true;
  }

  private noteFailure(host: string): void {
    const st = this.hostFailures.get(host) ?? { failures: 0, openUntil: 0 };
    st.failures += 1;
    if (st.failures >= this.circuitThreshold) st.openUntil = this.now() + this.circuitOpenMs;
    this.hostFailures.set(host, st);
  }

  private noteSuccess(host: string): void {
    this.hostFailures.delete(host);
  }

  async fetchText(rawUrl: string, opts: FetchTextOptions = {}): Promise<FetchedText> {
    const allowed = (opts.allowedContentTypes ?? DEFAULT_ALLOWED_TYPES).map((t) => t.toLowerCase());
    const requestedUrl = rawUrl;
    const redirectChain: RedirectHop[] = [];
    let current = rawUrl;
    let redirects = 0;

    for (let attempt = 0; attempt <= this.retries; attempt++) {
      const unsafe = checkSafeUrl(current);
      if (unsafe) throw new FetchError(unsafe.startsWith("INVALID") ? "INVALID_URL" : "BLOCKED_URL", `Unsafe URL rejected: ${unsafe}`);
      const u = new URL(current);
      // DNS check before every attempt/redirect hop (catches hostnames resolving to private IPs and DNS rebinding).
      await this.assertHostAllowed(u.hostname);
      if (this.isCircuitOpen(u.hostname)) {
        throw new FetchError("CIRCUIT_OPEN", `Circuit open for ${u.hostname}`);
      }

      await this.rateLimit(u.hostname);

      const headers: Record<string, string> = {
        "User-Agent": this.userAgent,
        Accept: opts.accept ?? "application/rss+xml, application/atom+xml, application/xml;q=0.9, application/json;q=0.8, text/xml;q=0.7",
        "Accept-Encoding": "gzip, deflate, br",
        ...(opts.headers ?? {}),
      };
      if (opts.etag) headers["If-None-Match"] = opts.etag;
      if (opts.lastModified) headers["If-Modified-Since"] = opts.lastModified;

      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      if (this.useTimeout) {
        timer = setTimeout(() => controller.abort(), this.timeoutMs);
      }
      let res: Response;
      try {
        res = await this.fetchImpl(current, { method: "GET", redirect: "manual", headers, signal: controller.signal });
      } catch (err) {
        if (timer) clearTimeout(timer);
        const isAbort = (err as { name?: string })?.name === "AbortError" || (err as { name?: string })?.name === "TimeoutError";
        this.noteFailure(u.hostname);
        if (attempt < this.retries) {
          await this.sleep(500 * Math.pow(2, attempt));
          continue;
        }
        throw new FetchError(isAbort ? "TIMEOUT" : "NETWORK_ERROR", `Fetch failed for ${u.hostname}: ${(err as Error)?.message ?? "unknown"}`, { retryable: true });
      }
      if (timer) clearTimeout(timer);

      // Redirects (manual follow with re-validation)
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const loc = res.headers.get("location");
        if (!loc) throw new FetchError("HTTP_ERROR", `Redirect without Location from ${u.hostname}`, { status: res.status });
        if (redirects >= this.maxRedirects) throw new FetchError("TOO_MANY_REDIRECTS", "Too many redirects");
        let next: string;
        try {
          next = new URL(loc, current).toString();
        } catch {
          throw new FetchError("INVALID_URL", "Invalid redirect target");
        }
        const bad = checkSafeUrl(next);
        if (bad) throw new FetchError("BLOCKED_URL", `Redirect blocked: ${bad}`);
        // Next loop iteration re-validates the redirect target URL and its DNS answers before fetching.
        redirectChain.push({ from: current, to: next, status: res.status });
        current = next;
        redirects++;
        attempt--; // redirects don't consume retry budget
        continue;
      }

      if (res.status === 304) {
        this.noteSuccess(u.hostname);
        return {
          status: 304,
          notModified: true,
          body: "",
          url: current,
          requestedUrl,
          finalUrl: current,
          redirectChain: [...redirectChain],
          etag: res.headers.get("etag") ?? opts.etag ?? null,
          lastModified: res.headers.get("last-modified") ?? opts.lastModified ?? null,
          contentType: res.headers.get("content-type") ?? undefined,
        };
      }

      if (res.status === 429 || res.status >= 500) {
        this.noteFailure(u.hostname);
        if (attempt < this.retries) {
          let delay = 500 * Math.pow(2, attempt) + Math.floor(Math.random() * 100);
          const ra = res.headers.get("retry-after");
          if (ra) {
            const secs = Number(ra);
            if (Number.isFinite(secs)) delay = Math.min(secs * 1000, 30_000);
          }
          await this.sleep(delay);
          continue;
        }
        throw new FetchError("HTTP_ERROR", `Upstream returned ${res.status} for ${u.hostname}`, { status: res.status, retryable: true });
      }
      if (res.status < 200 || res.status >= 300) {
        this.noteFailure(u.hostname);
        throw new FetchError("HTTP_ERROR", `Upstream returned ${res.status} for ${u.hostname}`, { status: res.status, retryable: res.status === 408 });
      }

      const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
      const ctBase = contentType.split(";")[0].trim();
      if (!opts.allowReservedContentType && ctBase && !allowed.some((a) => ctBase === a || ctBase.startsWith(a))) {
        throw new FetchError("BAD_CONTENT_TYPE", `Unexpected content-type ${ctBase} for ${u.hostname}`);
      }
      const contentLength = Number(res.headers.get("content-length"));
      if (Number.isFinite(contentLength) && contentLength > this.maxBytes) {
        throw new FetchError("TOO_LARGE", `Response exceeds ${this.maxBytes} bytes (Content-Length ${contentLength})`);
      }
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await res.arrayBuffer());
      } catch {
        this.noteFailure(u.hostname);
        throw new FetchError("NETWORK_ERROR", "Failed reading response body", { retryable: true });
      }
      if (bytes.byteLength > this.maxBytes) {
        throw new FetchError("TOO_LARGE", `Response exceeds ${this.maxBytes} bytes (${bytes.byteLength} bytes)`);
      }
      // Normalise compressed bodies (some runtimes leave Content-Encoding bodies opaque) and
      // decode by charset (Content-Type, BOM, XML prolog or meta) instead of assuming UTF-8 (PRJ-5513).
      const body = await decodeResponseBytes(bytes, {
        encoding: res.headers.get("content-encoding") ?? undefined,
        contentType: res.headers.get("content-type") ?? undefined,
      });
      if (new TextEncoder().encode(body).byteLength > this.maxBytes * 4) {
        throw new FetchError("TOO_LARGE", `Decompressed response exceeds safety cap`);
      }
      this.noteSuccess(u.hostname);
      return {
        status: res.status,
        notModified: false,
        body,
        url: current,
        requestedUrl,
        finalUrl: current,
        redirectChain: [...redirectChain],
        etag: res.headers.get("etag") ?? null,
        lastModified: res.headers.get("last-modified") ?? null,
        contentType: ctBase || undefined,
      };
    }
    throw new FetchError("NETWORK_ERROR", "Fetch exhausted retries");
  }
}

export function contentFingerprint(body: string): string {
  return sha256Hex(body);
}

/** Detect character encoding from BOM, Content-Type charset, XML prolog or HTML meta (PRJ-5513). */
export function detectCharset(contentType: string | undefined, bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return "utf-8";
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  const ctMatch = contentType?.match(/charset\s*=\s*["']?\s*([a-z0-9._:-]+)/i);
  if (ctMatch) return ctMatch[1].toLowerCase();
  // Only sniff ASCII-compatible prologs when no explicit charset was given.
  const head = new TextDecoder("windows-1252").decode(bytes.slice(0, 1024));
  const xml = head.match(/<\?xml[^>]*\bencoding\s*=\s*["']([a-z0-9._:-]+)["']/i);
  if (xml) return xml[1].toLowerCase();
  const meta = head.match(/<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9._:-]+)/i);
  if (meta) return meta[1].toLowerCase();
  return null;
}

// WHATWG windows-1252 mapping for 0x80-0x9F (Node builds differ on TextDecoder windows-1252 handling).
const CP1252_C1: Record<number, number> = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021,
  0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018,
  0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc,
  0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
};

function decodeWindows1252(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    const chunk = bytes.subarray(i, i + 8192);
    let s = "";
    for (let j = 0; j < chunk.length; j++) {
      const b = chunk[j];
      s += String.fromCharCode(CP1252_C1[b] ?? b);
    }
    out += s;
  }
  return out;
}

/** Decode raw bytes to text using the detected charset; strips any UTF-8 BOM. */
export function decodeTextBytes(bytes: Uint8Array, contentType?: string): string {
  let label = detectCharset(contentType, bytes) ?? "utf-8";
  // WHATWG maps iso-8859-1/latin1 to windows-1252; decode with an explicit table for cross-runtime consistency.
  if (label === "latin1" || label === "iso-8859-1" || label === "iso8859-1" || label === "windows-1252" || label === "cp1252") {
    label = "windows-1252";
  }
  let text: string;
  if (label === "windows-1252") {
    text = decodeWindows1252(bytes);
  } else {
    try {
      text = new TextDecoder(label, { fatal: false }).decode(bytes);
    } catch {
      text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }
  }
  return text.replace(/^\uFEFF/, "");
}

async function maybeDecompress(bytes: Uint8Array, encoding: string | undefined): Promise<Uint8Array> {
  const enc = (encoding ?? "").trim().toLowerCase();
  if (!enc || enc === "identity") return bytes;
  const algo = enc === "x-gzip" ? "gzip" : enc === "gzip" || enc === "br" || enc === "deflate" ? enc : null;
  if (!algo || typeof DecompressionStream === "undefined") return bytes;
  try {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream(algo as CompressionFormat));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    // Body was already transparently decompressed by fetch, or is not valid compressed data.
    return bytes;
  }
}

/** Decompress (gzip/br/deflate when still compressed) then decode text with charset normalisation (PRJ-5513). */
export async function decodeResponseBytes(bytes: Uint8Array, opts: { encoding?: string; contentType?: string } = {}): Promise<string> {
  const data = await maybeDecompress(bytes, opts.encoding);
  return decodeTextBytes(data, opts.contentType);
}
