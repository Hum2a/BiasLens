/**
 * Sends made-up stories through every pipeline stage and checks that a failure stays contained (PRJ-6068).
 * Used by scripts/pipeline-drill.ts against staging, and by the tests against a local database.
 */
import { SOURCE_REGISTRY_SEED, type SourceRegistry } from "@biaslens/shared";
import { SafeFetcher } from "@biaslens/ingestion";
import type { Scorer } from "@biaslens/core";
import { D1Store, type D1Like } from "./d1";
import { runBudgetedIngestion } from "./ingestion-runner";
import { BiasLensService } from "./service";

export interface DrillCheck { stage: string; ok: boolean; detail: string }
export type DrillCall = (method: "GET" | "POST", path: string, body?: unknown) => Promise<{ status: number; json: any }>;

const OUTLETS = ["pipeline-drill-a", "pipeline-drill-b", "pipeline-drill-down", "pipeline-drill-broken"];

function drillRegistry(): SourceRegistry {
  const publisher = SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === "bbc-news")!;
  const feed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-world-rss")!;
  return {
    ...SOURCE_REGISTRY_SEED,
    publishers: [...SOURCE_REGISTRY_SEED.publishers, ...OUTLETS.map((id) => ({ ...publisher, id, name: `Pipeline drill (${id.split("-").pop()})`, homepage: `https://${id}.example/` }))],
    feeds: OUTLETS.map((id) => ({ ...feed, id: `${id}-rss`, sourceId: id, url: `https://${id}.example/rss.xml` })),
  };
}

const rss = (items: { title: string; link: string; at: Date }[]) =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>Drill</title>${items.map((i) => `<item><title>${i.title}</title><link>${i.link}</link><description>Made-up story for a pipeline drill.</description><pubDate>${i.at.toUTCString()}</pubDate></item>`).join("")}</channel></rss>`;

/** Breaks one of the last writes of a publish, so the database has to undo the ones before it. */
function failWhilePublishing(db: D1Like): D1Like {
  return {
    prepare: (sql: string) => db.prepare(/INTO cluster_articles/i.test(sql) ? sql.replace(/cluster_articles/i, "drill_missing_table") : sql),
    batch: (s) => db.batch!(s),
  };
}

export async function runPipelineDrill(opts: { db: D1Like; call: DrillCall; now?: () => Date; tag: string }): Promise<DrillCheck[]> {
  const { call, tag } = opts;
  const now = opts.now ?? (() => new Date());
  const registry = drillRegistry();
  const checks: DrillCheck[] = [];
  const check = (stage: string, ok: boolean, detail: string) => { checks.push({ stage, ok, detail }); };
  // Feeds honour ETags, as real ones do, so the last step shows that stories from a failed update are fetched again.
  let round = 1;
  const titles: Record<number, [string, string]> = {
    1: [`Zeppelin museum in Quorrington reopens after ${tag} badger flood`, `Quorrington zeppelin museum reopens following ${tag} badger flood`],
    2: [`Marmalade festival in Brindlewick halted by ${tag} accordion shortage`, `Brindlewick marmalade festival halted over ${tag} accordion shortage`],
    3: [`Lighthouse in Pemberwick painted with ${tag} custard by mistake`, `Pemberwick lighthouse painted with ${tag} custard in mistake`],
    4: [`Snail race in Thistleham abandoned after ${tag} photo finish`, `Thistleham snail race abandoned over ${tag} photo finish`],
  };
  const words: Record<number, string> = { 1: "badger", 2: "accordion", 3: "custard", 4: "snail" };
  const fetcher = new SafeFetcher({
    perHostMinIntervalMs: 0,
    retries: 0,
    fetchImpl: async (url, init) => {
      const u = new URL(url);
      if (u.pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /\n", { headers: { "content-type": "text/plain" } });
      if (u.hostname.includes("-down.")) return new Response("down", { status: 503 });
      if (u.hostname.includes("-broken.")) return new Response('<!DOCTYPE rss [<!ENTITY a "b">]><rss version="2.0"><channel><title>&a;</title></channel></rss>', { headers: { "content-type": "application/rss+xml" } });
      const etag = `"${tag}-${round}"`;
      if (new Headers(init?.headers).get("if-none-match") === etag) return new Response(null, { status: 304, headers: { etag } });
      const title = titles[round][u.hostname.includes("-a.") ? 0 : 1];
      const link = `https://${u.hostname}/${tag}/${round}`;
      const at = new Date(now().getTime() - 20 * 60_000);
      // The same story twice, once with a tracking link.
      return new Response(rss([{ title, link, at }, { title, link: `${link}?utm_source=rss`, at }]), { headers: { "content-type": "application/rss+xml", etag } });
    },
  });
  const run = (db: D1Like, scorer?: Scorer) =>
    runBudgetedIngestion({
      scorer,
      env: { DB: db, INGESTION_ENABLED: "true" },
      trigger: "admin",
      registry,
      fetcher,
      forceAll: true,
      now,
      resolveHost: async () => ["93.184.216.34"],
      publishRankings: (metered) => new BiasLensService({ store: new D1Store(metered, SOURCE_REGISTRY_SEED), registry: SOURCE_REGISTRY_SEED, registryResolved: true, now }).publishRankings(),
    });
  let lookups = 0;
  const find = async (r: number) => {
    // The number makes each address new, because pages are cached for 2 minutes.
    const { json } = await call("GET", `/api/v1/stories?q=${encodeURIComponent(`${tag} ${words[r]}`)}&drill=${tag}${lookups++}`);
    return (json.items ?? []) as any[];
  };
  const ranking = async () => (await call("POST", "/api/v1/rank", { preset: "balanced", limit: 50 })).json;

  const same = (r: any) => JSON.stringify([...(r.items ?? [])].map((i: any) => `${i.clusterId} ${i.headline}`).sort());
  const before = await ranking();
  const first = await run(opts.db);
  const s = first.summary;
  check("fetch", s?.feedsOk === 2 && s.feedsError === 2, `${s?.feedsOk} feeds read, ${s?.feedsError} failed (one down, one sending XML that is not allowed)`);
  check("parse", s?.rawItems === 4, `${s?.rawItems} items`);
  check("normalise and dedupe", s?.stories === 2, `${s?.stories} stories left after removing tracking-link repeats`);
  check("publish", first.status === "ok" && first.stories?.writtenToD1 === 2, `run ${first.status}, ${first.stories?.writtenToD1} stories written`);
  const found = await find(1);
  const clusterId = found[0]?.cluster?.id;
  const outlets = found[0]?.cluster?.sourceIds ?? [];
  check("cluster", found.length === 1 && outlets.length === 2, `${found.length} group covering ${outlets.length} outlets`);
  const scores = found[0]?.story?.scores ?? {};
  check("score", ["bias", "virality", "memeability", "freshness", "risk"].every((k) => typeof scores[k] === "number"), JSON.stringify(scores));
  const after = await ranking();
  check("rank", after.items?.some((i: any) => i.clusterId === clusterId) && after.snapshot?.id !== before.snapshot?.id, `new ranking ${after.snapshot?.id}, drill story at rank ${after.items?.find((i: any) => i.clusterId === clusterId)?.rank ?? "none"}`);

  round = 2;
  const failed = await run(failWhilePublishing(opts.db));
  const during = await ranking();
  check("failed publish changes nothing", failed.status === "error" && (await find(2)).length === 0 && same(during) === same(after), `run ${failed.status}: ${failed.error?.slice(0, 80)}; ranking ${during.snapshot?.id}`);
  const retried = await run(opts.db);
  check("next run recovers the stories", retried.status === "ok" && (await find(2)).length === 1, `${retried.stories?.writtenToD1 ?? 0} stories written`);

  round = 3;
  const outage = await run(opts.db, () => { throw new Error("scorer down"); });
  const entry = async () => {
    const id = (await find(3))[0]?.cluster?.id;
    const list = await ranking();
    return { item: list.items?.find((i: any) => i.clusterId === id), others: (list.items ?? []).filter((i: any) => i.clusterId !== id) };
  };
  const flagged = await entry();
  check("scoring outage: still ranked, and flagged", outage.status === "ok" && flagged.item?.staleScores?.reason === "scorer_failed" && flagged.others.length > 0 && flagged.others.every((i: any) => !i.staleScores), `run ${outage.status}, ${outage.summary?.scoresStale} stories not scored; ranked ${flagged.item?.rank ?? "nowhere"}; ${flagged.others.length} others ranked with current scores`);
  round = 4;
  const healed = await run(opts.db);
  const clean = await entry();
  check("next run scores them", healed.status === "ok" && Boolean(clean.item) && !clean.item.staleScores, `${healed.summary?.scoresStale} stories not scored; flag ${clean.item?.staleScores ? "still there" : "gone"}`);
  return checks;
}

/** Removes everything the drill added. */
export async function cleanUpDrill(db: D1Like): Promise<void> {
  const mine = `SELECT id FROM articles WHERE source_id LIKE 'pipeline-drill-%'`;
  const run = (sql: string) => db.prepare(sql).run();
  await run(`CREATE TABLE IF NOT EXISTS _drill_clusters AS SELECT DISTINCT cluster_id AS id FROM cluster_articles WHERE article_id IN (${mine})`);
  await run(`DELETE FROM cluster_articles WHERE article_id IN (${mine})`);
  await run(`DELETE FROM story_clusters WHERE id IN (SELECT id FROM _drill_clusters) AND id NOT IN (SELECT cluster_id FROM cluster_articles)`);
  await run(`DROP TABLE _drill_clusters`);
  await run(`DELETE FROM articles WHERE source_id LIKE 'pipeline-drill-%'`);
  await run(`DELETE FROM ingest_dlq WHERE source_id LIKE 'pipeline-drill-%'`);
  await run(`DELETE FROM fetch_attempts WHERE feed_id LIKE 'pipeline-drill-%'`);
  await run(`DELETE FROM feeds WHERE source_id LIKE 'pipeline-drill-%'`);
  await run(`DELETE FROM publishers WHERE id LIKE 'pipeline-drill-%'`);
  await run(`UPDATE runtime_settings SET value_json = '"' || lower(hex(randomblob(16))) || '"' WHERE key = 'read_version'`);
}
