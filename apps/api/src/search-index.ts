import { queryTerms } from "@biaslens/core";
import { hashText64 } from "@biaslens/shared";
import type { D1Like } from "./d1";

/**
 * Full-text index of every kept story, for searches that go back further than the live window (ADR 0011, PRJ-6091).
 * It has its own database because D1 cannot export one that contains a full-text table, and backups use that export.
 * Everything in it is copied from `articles`, so it can be deleted and rebuilt at any time.
 */
export const SEARCH_INDEX_VERSION = 1;
const DOCS = `docs_v${SEARCH_INDEX_VERSION}`;
const TEXT = `text_v${SEARCH_INDEX_VERSION}`;

/** Stories added or updated in one update. Each costs about 3 row writes; removing one costs about 2. */
export const MAX_INDEXED_PER_RUN = 1500;
/** Story matches read for one search, newest first. This bounds what a search for "the" costs. */
export const MAX_MATCHES = 300;
const BATCH = 100;

export interface SearchIndexSync {
  version: number;
  /** Stories that should be in the index. */
  stories: number;
  /** Stories in it after this run. Equal to `stories` unless some are left for the next run. */
  indexed: number;
  added: number;
  removed: number;
  remaining: number;
}

/** Makes the index match the stored stories. An empty index is built from scratch the same way. */
export async function syncSearchIndex(opts: { main: D1Like; index: D1Like; sourceName: (id: string) => string; maxAdded?: number }): Promise<SearchIndexSync> {
  const { main, index } = opts;
  const run = async (statements: string[], ...values: unknown[]) => {
    const list = statements.map((sql) => index.prepare(sql).bind(...values));
    if (index.batch) await index.batch(list);
    else for (const s of list) await s.run();
  };
  await run([
    `CREATE TABLE IF NOT EXISTS ${DOCS} (rowid INTEGER PRIMARY KEY, story_id TEXT NOT NULL UNIQUE, cluster_id TEXT NOT NULL, hash TEXT NOT NULL)`,
    `CREATE VIRTUAL TABLE IF NOT EXISTS ${TEXT} USING fts5(headline, excerpt, source, topics, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2', prefix='3')`,
  ]);

  const { results: stories } = await main
    .prepare(`SELECT id, title, excerpt, source_id, topics_json, cluster_id FROM articles WHERE lifecycle IN ('active','ingested') AND cluster_id IS NOT NULL ORDER BY published_at`)
    .all<{ id: string; title: string; excerpt: string | null; source_id: string; topics_json: string; cluster_id: string }>();
  const { results: existing } = await index.prepare(`SELECT rowid, story_id, hash FROM ${DOCS}`).all<{ rowid: number; story_id: string; hash: string }>();
  const have = new Map(existing.map((r) => [r.story_id, r]));

  const docs = stories.map((s) => {
    const doc = { id: s.id, c: s.cluster_id, h: s.title, e: s.excerpt ?? "", s: `${s.source_id} ${opts.sourceName(s.source_id)}`, t: (JSON.parse(s.topics_json || "[]") as string[]).join(" ") };
    return { ...doc, hash: hashText64(JSON.stringify(doc)) };
  });
  const wanted = new Set(docs.map((d) => d.id));
  const changed = docs.filter((d) => have.get(d.id)?.hash !== d.hash);
  const next = changed.slice(0, opts.maxAdded ?? MAX_INDEXED_PER_RUN);
  // A changed story is removed and added again. One left for the next run keeps its old entry until then.
  const gone = [...existing.filter((r) => !wanted.has(r.story_id)).map((r) => r.rowid), ...next.flatMap((d) => have.get(d.id)?.rowid ?? [])];

  for (let i = 0; i < gone.length; i += BATCH) {
    await run([`DELETE FROM ${TEXT} WHERE rowid IN (SELECT value FROM json_each(?1))`, `DELETE FROM ${DOCS} WHERE rowid IN (SELECT value FROM json_each(?1))`], JSON.stringify(gone.slice(i, i + BATCH)));
  }
  for (let i = 0; i < next.length; i += BATCH) {
    await run([
      `INSERT INTO ${DOCS} (story_id, cluster_id, hash) SELECT value->>'id', value->>'c', value->>'hash' FROM json_each(?1)`,
      `INSERT INTO ${TEXT} (rowid, headline, excerpt, source, topics) SELECT d.rowid, j.value->>'h', j.value->>'e', j.value->>'s', j.value->>'t' FROM json_each(?1) j CROSS JOIN ${DOCS} d ON d.story_id = j.value->>'id'`,
    ], JSON.stringify(next.slice(i, i + BATCH)));
  }

  const fresh = next.filter((d) => !have.has(d.id)).length;
  return { version: SEARCH_INDEX_VERSION, stories: docs.length, indexed: [...have.keys()].filter((id) => wanted.has(id)).length + fresh, added: next.length, removed: gone.length, remaining: changed.length - next.length };
}

/** Quoted, so nothing in a search is read as full-text syntax. */
const matchWord = (w: string) => (w.length < 3 ? `"${w}"` : `"${w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w}"*`);

/**
 * Story groups whose text matches, newest first. "all" needs every word and is for searches; "any" is for finding
 * possibly related stories. The caller scores them: this only finds candidates. Null when the index cannot be used.
 */
export async function searchIndex(index: D1Like, text: string, mode: "all" | "any" = "all"): Promise<string[] | null> {
  const terms = queryTerms(text);
  if (terms.length === 0) return [];
  try {
    const { results } = await index
      .prepare(`SELECT d.cluster_id AS id FROM ${TEXT} CROSS JOIN ${DOCS} d ON d.rowid = ${TEXT}.rowid WHERE ${TEXT} MATCH ?1 ORDER BY ${TEXT}.rowid DESC LIMIT ${MAX_MATCHES}`)
      .bind(terms.map(matchWord).join(mode === "all" ? " AND " : " OR "))
      .all<{ id: string }>();
    return [...new Set(results.map((r) => r.id))];
  } catch (err) {
    // Search still covers the live window without it.
    console.error(JSON.stringify({ event: "search_index_error", errorMessage: String((err as Error)?.message ?? err).slice(0, 300) }));
    return null;
  }
}
