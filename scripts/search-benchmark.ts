/**
 * Times the older-story index on made-up headlines (PRJ-6046): npm run bench:search -- [stories]
 * Runs on local SQLite, so it measures the queries, not Cloudflare's network.
 */
import { createRequire } from "node:module";
import { searchIndex, syncSearchIndex } from "../apps/api/src/search-index";
import type { D1Like } from "../apps/api/src/d1";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const count = Number(process.argv[2] ?? 100_000);

let seed = 7;
const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
// 5,000 words, where the first few are far more common than the rest, as in real text.
const letters = "etaoinshrdlucmfwypvbgkjqxz";
const words = ["the", "storm", "minister", "council", "energy", "prices", "hospital", "championship", ...Array.from({ length: 5000 }, () => Array.from({ length: 4 + Math.floor(random() * 6) }, () => letters[Math.floor(random() * 26)]).join(""))];
const text = (n: number) => Array.from({ length: n }, () => words[Math.floor(words.length * random() ** 4)]).join(" ");

const db = new DatabaseSync(":memory:");
const index = {
  prepare(sql: string) {
    const q = db.prepare(sql);
    let params: never[] = [];
    const stmt = {
      bind: (...a: never[]) => ((params = a), stmt),
      all: async () => ({ results: q.all(...params) }),
      run: async () => (q.setReadBigInts(true), q.run(...params)),
    };
    return stmt;
  },
} as unknown as D1Like;
const rows = Array.from({ length: count }, (_, i) => ({ id: `st_${i}`, title: text(11), excerpt: text(30), source_id: "outlet", topics_json: '["politics"]', cluster_id: `cl_${i}` }));
const main = { prepare: () => ({ all: async () => ({ results: rows }) }) } as unknown as D1Like;

const started = performance.now();
db.exec("BEGIN");
const built = await syncSearchIndex({ main, index, sourceName: () => "Example Outlet", maxAdded: count });
db.exec("COMMIT");
const buildMs = performance.now() - started;
const size = db.prepare("SELECT page_count * page_size AS bytes FROM pragma_page_count, pragma_page_size").get() as { bytes: number };

const queries = ["the", "storm", "storm council", "energy prices", "champ", "hospital minister", words[2000], words[4000], "politics", "example storm", "notaword", `${words[300]} ${words[900]}`];
const times: number[] = [];
for (let round = 0; round < 25; round++) {
  for (const q of queries) {
    const t = performance.now();
    await searchIndex(index, q);
    times.push(performance.now() - t);
  }
}
times.sort((a, b) => a - b);
const at = (p: number) => `${times[Math.floor((times.length - 1) * p)].toFixed(1)} ms`;
console.log(`${built.indexed.toLocaleString("en-GB")} stories indexed in ${(buildMs / 1000).toFixed(1)} s, ${(size.bytes / 1e6).toFixed(0)} MB`);
console.log(`${times.length} searches: half within ${at(0.5)}, 95% within ${at(0.95)}, slowest ${at(1)}`);
