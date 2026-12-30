/**
 * Copies kept in Cloudflare's per-data-centre cache, so traffic spikes and new Worker instances do not reach D1 (PRJ-6142).
 *
 * 1. `answerFromEdge` reuses anonymous public responses for as long as their own Cache-Control allows: up to a minute as
 *    they are, then up to another minute while a new one is fetched in the background.
 *    If the Worker then fails, it serves the last good copy, up to a day old.
 * 2. `sharedRows` lets every Worker instance in a data centre share the rows held by ReadCache.
 */

export interface EdgeStore {
  match(key: string): Promise<Response | undefined>;
  put(key: string, res: Response): Promise<void>;
}

export interface SharedRows {
  get(key: string): Promise<{ version: string; at: number; rows: readonly unknown[] } | undefined>;
  set(key: string, value: { version: string; at: number; rows: readonly unknown[] }): Promise<void>;
}

const DAY_S = 86_400;
const MAX_FRESH_MS = 60_000;
/** Not a host we serve, so nobody can request these entries from outside. */
const INTERNAL = "https://edge-cache.biaslens.invalid";
const STORED_AT = "x-biaslens-stored-at";
const FRESH_MS = "x-biaslens-fresh-ms";
const STALE_MS = "x-biaslens-stale-ms";
const STATE = "X-BiasLens-Cache";
/** Copies this Worker instance is already refreshing, so a burst does not start one refresh per reader. */
const refreshing = new Set<string>();

/** The Workers cache, or undefined where there is none (Node, tests). */
export function edgeStore(): EdgeStore | undefined {
  return (globalThis as unknown as { caches?: { default?: EdgeStore } }).caches?.default;
}

export function sharedRows(store: EdgeStore): SharedRows {
  const url = (key: string) => `${INTERNAL}/rows/${encodeURIComponent(key)}`;
  return {
    async get(key) {
      const res = await store.match(url(key));
      return res ? ((await res.json()) as { version: string; at: number; rows: readonly unknown[] }) : undefined;
    },
    async set(key, value) {
      await store.put(url(key), new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${DAY_S}` } }));
    },
  };
}

/** How long a response may be reused as it is, and then while a new one is fetched. Undefined if it must not be stored. */
function lifetimes(res: Response): { fresh: number; stale: number } | undefined {
  if (res.status !== 200 || res.headers.has("set-cookie")) return undefined;
  const cc = res.headers.get("cache-control") ?? "";
  if (!/\bpublic\b/i.test(cc) || /\b(private|no-store)\b/i.test(cc)) return undefined;
  const ms = (name: string) => Math.min(Number(cc.match(new RegExp(`\\b${name}=(\\d+)`, "i"))?.[1] ?? 0) * 1000, MAX_FRESH_MS);
  const fresh = ms("max-age");
  return fresh > 0 ? { fresh, stale: ms("stale-while-revalidate") } : undefined;
}

function fromCopy(request: Request, copy: Response, state: "hit" | "last-edition"): Response {
  const headers = new Headers(copy.headers);
  headers.delete(STORED_AT);
  headers.delete(FRESH_MS);
  headers.delete(STALE_MS);
  headers.set(STATE, state);
  headers.set("X-Request-Id", `req_${crypto.randomUUID()}`);
  // An old copy must not be kept by browsers once the site has recovered.
  headers.set("Cache-Control", state === "hit" ? (copy.headers.get("x-biaslens-cache-control") ?? "no-store") : "no-store");
  headers.delete("x-biaslens-cache-control");
  const etag = headers.get("etag");
  const wanted = (request.headers.get("if-none-match") ?? "").split(",").map((s) => s.trim().replace(/^W\//, ""));
  if (state === "hit" && etag && wanted.includes(etag.replace(/^W\//, ""))) return new Response(null, { status: 304, headers });
  return new Response(copy.body, { status: 200, headers });
}

/**
 * Answers anonymous GETs from the edge where allowed. Cache problems never break a request: it just goes to the Worker.
 * `later` keeps the Worker alive while the copy is written, so readers do not wait for it.
 */
export async function answerFromEdge(
  request: Request,
  store: EdgeStore | undefined,
  handle: () => Promise<Response>,
  later: (work: Promise<unknown>) => void,
  now: () => number = Date.now,
): Promise<Response> {
  if (!store || request.method !== "GET" || request.headers.has("authorization") || request.headers.has("cookie")) return handle();
  // CORS headers depend on the caller's origin, so each origin has its own copy.
  const key = `${INTERNAL}/responses/${encodeURIComponent(request.headers.get("origin") ?? "-")}?u=${encodeURIComponent(request.url)}`;
  const copy = await store.match(key).catch(() => undefined);
  const save = async (res: Response) => {
    const life = lifetimes(res);
    if (!life) return;
    const headers = new Headers(res.headers);
    headers.set(STORED_AT, String(now()));
    headers.set(FRESH_MS, String(life.fresh));
    headers.set(STALE_MS, String(life.stale));
    headers.set("x-biaslens-cache-control", res.headers.get("cache-control") ?? "");
    headers.set("Cache-Control", `public, max-age=${DAY_S}`);
    await store.put(key, new Response(res.body, { status: 200, headers }));
  };
  if (copy) {
    const age = now() - Number(copy.headers.get(STORED_AT));
    const fresh = Number(copy.headers.get(FRESH_MS));
    if (age < fresh) return fromCopy(request, copy, "hit");
    if (age < fresh + Number(copy.headers.get(STALE_MS))) {
      if (!refreshing.has(key)) {
        refreshing.add(key);
        later(handle().then(save).catch(() => undefined).finally(() => refreshing.delete(key)));
      }
      return fromCopy(request, copy, "hit");
    }
  }
  let res: Response;
  try {
    res = await handle();
  } catch (err) {
    if (!copy) throw err;
    console.error(JSON.stringify({ event: "served_last_edition", errorMessage: String((err as Error)?.message ?? err).slice(0, 300) }));
    return fromCopy(request, copy, "last-edition");
  }
  if (res.status >= 500 && copy) {
    console.error(JSON.stringify({ event: "served_last_edition", status: res.status }));
    return fromCopy(request, copy, "last-edition");
  }
  if (!lifetimes(res)) return res;
  later(save(res.clone()).catch(() => undefined));
  const headers = new Headers(res.headers);
  headers.set(STATE, "miss");
  return new Response(res.body, { status: res.status, headers });
}
