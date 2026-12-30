/** Lists the terms page of every feed and whether it still opens (PRJ-6161). Usage: npm run sources:terms */
import { SOURCE_REGISTRY_SEED } from "../packages/shared/src/index";

const pages = new Map<string, string[]>();
for (const f of SOURCE_REGISTRY_SEED.feeds) if (f.tosUrl) pages.set(f.tosUrl, [...(pages.get(f.tosUrl) ?? []), `${f.id}${f.enabled ? "" : " (disabled)"}`]);

let missing = 0;
for (const [url, feeds] of pages) {
  let result: string;
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20_000), headers: { "user-agent": "BiasLensBot/1.0 (+https://biaslens.humza.website/bot)" } });
    await res.body?.cancel();
    result = res.ok ? "opens" : res.status === 404 || res.status === 410 ? "MISSING" : `not readable by a script (${res.status})`;
  } catch (err) {
    result = `not reachable (${(err as Error).name})`;
  }
  if (result === "MISSING") missing++;
  console.log(`${result.padEnd(36)} ${url}  <- ${feeds.join(", ")}`);
}
const without = SOURCE_REGISTRY_SEED.feeds.filter((f) => !f.tosUrl).map((f) => f.id);
if (without.length) console.log(`No terms page recorded: ${without.join(", ")}`);
if (missing) {
  console.error(`${missing} recorded terms page(s) no longer exist. Find the current page, read it, then update tosUrl and tosCheckedAt.`);
  process.exit(1);
}
