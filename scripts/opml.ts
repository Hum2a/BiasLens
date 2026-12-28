/**
 * OPML source bundle helper (PRJ-5504).
 * Usage:
 *   npm run opml -- export [out.opml] [--all]
 *   npm run opml -- import <in.opml> [--write]
 * Imported feeds are added DISABLED with metadata-only defaults; enabling requires legal/robots review.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseOpml, outlinesToRegistryFeeds, registryToOpml } from "@biaslens/ingestion";
import type { SourceRegistry } from "@biaslens/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const registryPath = path.join(root, "data", "source-registry.seed.json");
const [cmd, arg, ...rest] = process.argv.slice(2);

if (cmd === "export") {
  const registry = JSON.parse(readFileSync(registryPath, "utf8")) as SourceRegistry;
  const includeDisabled = rest.includes("--all");
  const xml = registryToOpml(registry, { includeDisabled });
  if (arg && !arg.startsWith("--")) {
    writeFileSync(path.resolve(arg), xml, "utf8");
    console.log(`Wrote ${arg} (${includeDisabled ? "all" : "enabled"} feeds)`);
  } else {
    process.stdout.write(xml);
  }
} else if (cmd === "import") {
  if (!arg) {
    console.error("Usage: npm run opml -- import <in.opml> [--write]");
    process.exit(1);
  }
  const registry = JSON.parse(readFileSync(registryPath, "utf8")) as SourceRegistry;
  const parsed = parseOpml(readFileSync(path.resolve(arg), "utf8"));
  const result = outlinesToRegistryFeeds(parsed, registry);
  console.log(`OPML: ${parsed.outlines.length} outlines; new feeds: ${result.feeds.length}; known: ${result.known.length}; rejected: ${result.rejected.length}`);
  for (const k of result.known) console.log(`  known   ${k.feedId} <- ${k.xmlUrl}`);
  for (const r of result.rejected) console.log(`  rejected ${r.reason}: ${r.xmlUrl ?? r.text ?? ""}`);
  for (const f of result.feeds) console.log(`  new     ${f.id} [${f.kind}] disabled <- ${f.url}`);
  if (rest.includes("--write") && result.feeds.length > 0) {
    registry.publishers.push(...result.publishers);
    registry.feeds.push(...result.feeds);
    registry.updatedAt = new Date().toISOString();
    writeFileSync(registryPath, JSON.stringify(registry, null, 2) + "\n", "utf8");
    console.log(`Wrote ${result.feeds.length} disabled feed(s) and ${result.publishers.length} publisher draft(s) to data/source-registry.seed.json`);
  } else if (result.feeds.length > 0) {
    console.log("Dry run: pass --write to add these disabled feeds to the registry.");
  }
} else {
  console.error("Usage: npm run opml -- export [out.opml] [--all] | import <in.opml> [--write]");
  process.exit(1);
}
