import { FetchError, type SafeFetcher } from "./http";

export interface RobotsGroup {
  userAgents: string[];
  allow: string[];
  disallow: string[];
  crawlDelay?: number;
}

export interface ParsedRobots {
  groups: RobotsGroup[];
  sitemaps: string[];
  raw: string;
}

export function parseRobotsTxt(txt: string): ParsedRobots {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;
  for (const rawLine of txt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === "sitemap") {
      sitemaps.push(value);
      continue;
    }
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { userAgents: [], allow: [], disallow: [] };
        groups.push(current);
      }
      current.userAgents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    if (!current) continue;
    lastWasAgent = false;
    if (key === "allow") current.allow.push(value);
    else if (key === "disallow") current.disallow.push(value);
    else if (key === "crawl-delay") {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) current.crawlDelay = n;
    }
  }
  return { groups, sitemaps, raw: txt };
}

function patternToRegex(pat: string): RegExp {
  const anchoredEnd = pat.endsWith("$");
  const core = anchoredEnd ? pat.slice(0, -1) : pat;
  const esc = core
    .split("*")
    .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp("^" + esc + (anchoredEnd ? "$" : ""));
}

function ruleMatches(pathAndQuery: string, pattern: string): boolean {
  if (!pattern) return false;
  return patternToRegex(pattern).test(pathAndQuery);
}

/** True if the crawler identified by uaToken (e.g. "biaslensbot") may fetch path. */
export function isAllowed(robots: ParsedRobots, uaToken: string, pathAndQuery: string): boolean {
  const token = uaToken.toLowerCase();
  const specific = robots.groups.filter((g) => g.userAgents.some((ua) => ua !== "*" && token.includes(ua)));
  const selected = specific.length > 0 ? specific : robots.groups.filter((g) => g.userAgents.includes("*"));
  if (selected.length === 0) return true;
  let bestLen = -1;
  let allowed = true;
  for (const g of selected) {
    for (const rule of g.allow) {
      if (ruleMatches(pathAndQuery, rule) && rule.length > bestLen) {
        bestLen = rule.length;
        allowed = true;
      }
    }
    for (const rule of g.disallow) {
      if (ruleMatches(pathAndQuery, rule) && rule.length > bestLen) {
        bestLen = rule.length;
        allowed = false;
      }
    }
  }
  return allowed;
}

export function crawlDelayFor(robots: ParsedRobots, uaToken: string): number | undefined {
  const token = uaToken.toLowerCase();
  const specific = robots.groups.filter((g) => g.userAgents.some((ua) => ua !== "*" && token.includes(ua)));
  const selected = specific.length > 0 ? specific : robots.groups.filter((g) => g.userAgents.includes("*"));
  const delays = selected.map((g) => g.crawlDelay).filter((d): d is number => typeof d === "number");
  return delays.length ? Math.max(...delays) : undefined;
}

export interface RobotsFetchResult {
  allowed: boolean;
  crawlDelay?: number;
  reason?: string;
  /** The robots file could not be read, so nothing is known about what it allows. */
  unavailable?: boolean;
}

export class RobotsManager {
  private cache = new Map<string, { robots: ParsedRobots | null; fetchedAt: number }>();
  private uaToken: string;
  private ttlMs: number;
  private now: () => number;

  constructor(private fetcher: SafeFetcher, opts: { uaToken?: string; ttlMs?: number; now?: () => number } = {}) {
    this.uaToken = (opts.uaToken ?? "biaslensbot").toLowerCase();
    this.ttlMs = opts.ttlMs ?? 24 * 3600_000;
    this.now = opts.now ?? (() => Date.now());
  }

  private async load(origin: string): Promise<ParsedRobots | null> {
    const cached = this.cache.get(origin);
    if (cached && this.now() - cached.fetchedAt < this.ttlMs) return cached.robots;
    try {
      const res = await this.fetcher.fetchText(`${origin}/robots.txt`, {
        accept: "text/plain, */*;q=0.1",
        allowedContentTypes: ["text/plain", "text/html", "application/octet-stream"],
        allowReservedContentType: true,
      });
      const parsed = res.status === 200 ? parseRobotsTxt(res.body) : null;
      this.cache.set(origin, { robots: parsed, fetchedAt: this.now() });
      return parsed;
    } catch (err) {
      // 404/410 = allow all; other errors = conservative disallow and short cache.
      if (err instanceof FetchError && err.status && (err.status === 404 || err.status === 410)) {
        this.cache.set(origin, { robots: null, fetchedAt: this.now() });
        return null;
      }
      this.cache.set(origin, { robots: null, fetchedAt: this.now() });
      throw err;
    }
  }

  async check(rawUrl: string): Promise<RobotsFetchResult> {
    const u = new URL(rawUrl);
    if (u.pathname === "/robots.txt") return { allowed: true };
    const origin = u.origin;
    try {
      const robots = await this.load(origin);
      if (!robots) return { allowed: true };
      const pathAndQuery = u.pathname + u.search;
      return {
        allowed: isAllowed(robots, this.uaToken, pathAndQuery),
        crawlDelay: crawlDelayFor(robots, this.uaToken),
        reason: isAllowed(robots, this.uaToken, pathAndQuery) ? undefined : "disallowed_by_robots",
      };
    } catch (err) {
      return { allowed: false, unavailable: true, reason: `robots_unavailable:${(err as Error).message}` };
    }
  }
}
