/**
 * Looks up the Wikidata ID of every name in data/entities.seed.txt and writes packages/shared/src/entityTable.ts (PRJ-5689).
 * Usage: tsx scripts/entities-build.ts [--check]   (--check only validates the files, without the network)
 * An ID is taken only when Wikidata's description contains one of the expected words. A name with no such match stops the build.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const list = (s: string | undefined) => (s ?? "").split(";").map((x) => x.trim()).filter(Boolean);
const seeds = readFileSync(path.join(root, "data/entities.seed.txt"), "utf8")
  .split(/\r?\n/)
  .filter((l) => l.trim() && !l.startsWith("#"))
  .map((l) => {
    const [name, type, expect, also, shared, context, country] = l.split("|").map((x) => x.trim());
    if (!name || !["person", "place", "org", "event"].includes(type!) || !expect) throw new Error(`Bad line: ${l}`);
    if (list(shared).length && !list(context).length) throw new Error(`${name}: a shared name needs words to look for`);
    return { name, type: type!, expect: expect.toLowerCase().split("/"), also: list(also), shared: list(shared), context: list(context), country: country || null };
  });
const names = new Set(seeds.map((s) => s.name));
if (names.size !== seeds.length) throw new Error("A name is listed twice");

if (process.argv.includes("--check")) {
  console.log(`entities: ${seeds.length} names, file format fine`);
  process.exit(0);
}

type Hit = { id: string; description: string; links: number };
/** Items with exactly this label or alias, in English or in the form Wikidata keeps for all languages, for many names at once. */
async function lookUp(names: string[], property: string): Promise<Map<string, Hit[]>> {
  const query = `SELECT ?label ?item ?description ?links WHERE {
    VALUES ?label { ${names.flatMap((n) => [`${JSON.stringify(n)}@en`, `${JSON.stringify(n)}@mul`]).join(" ")} }
    ?item ${property} ?label; schema:description ?description; wikibase:sitelinks ?links.
    FILTER(LANG(?description) = "en") FILTER(?links > 3)
  }`;
  for (let tries = 0; ; tries++) {
    const r = await fetch("https://query.wikidata.org/sparql", {
      method: "POST",
      headers: { "User-Agent": "news-entity-table/1.0", Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ query }),
    });
    if (r.ok) {
      const out = new Map<string, Hit[]>();
      for (const b of ((await r.json()) as { results: { bindings: Record<string, { value: string }>[] } }).results.bindings) {
        const hit = { id: b.item!.value.split("/").pop()!, description: b.description!.value, links: Number(b.links!.value) };
        out.set(b.label!.value, [...(out.get(b.label!.value) ?? []), hit]);
      }
      return out;
    }
    if (tries === 4) throw new Error(`Wikidata answered ${r.status}`);
    await new Promise((done) => setTimeout(done, Math.max(Number(r.headers.get("retry-after")) || 0, 15 * (tries + 1)) * 1000));
  }
}

const found = new Map<string, Hit[]>();
for (const property of ["rdfs:label", "skos:altLabel"]) {
  const all = [...new Set(seeds.flatMap((s) => [s.name, ...s.also, ...s.shared]))];
  for (let i = 0; i < all.length; i += 60) {
    for (const [name, hits] of await lookUp(all.slice(i, i + 60), property)) found.set(name, [...(found.get(name) ?? []), ...hits]);
  }
}
const rows: string[] = [];
const missing: string[] = [];
for (const s of seeds) {
  // The best known item whose description fits.
  const fits = (q: string) => (found.get(q) ?? []).filter((h) => s.expect.some((e) => h.description.toLowerCase().includes(e))).sort((a, b) => b.links - a.links)[0];
  const hit = [s.name, ...s.also, ...s.shared].map(fits).find(Boolean);
  if (!hit) {
    missing.push(`${s.name} (${(found.get(s.name) ?? []).sort((a, b) => b.links - a.links).slice(0, 3).map((h) => `${h.id} ${h.description}`).join(" / ") || "no item"})`);
    continue;
  }
  console.log(`${s.name} -> ${hit.id} (${hit.links}): ${hit.description}`);
  rows.push(`  ${JSON.stringify([hit.id, s.name, s.type, hit.description, s.also, s.shared, s.context, s.country])},`);
}
if (missing.length) {
  console.error(`No match for: ${missing.join("\n  ")}`);
  process.exit(1);
}
const ids = rows.map((r) => JSON.parse(r.trim().slice(0, -1))[0]);
const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
if (twice.length) throw new Error(`Two names have the ID ${twice.join(", ")}`);
writeFileSync(
  path.join(root, "packages/shared/src/entityTable.ts"),
  `/** Made by \`npm run entities:build\` from data/entities.seed.txt. Do not edit. IDs and descriptions are from Wikidata (CC0). */
export type EntityRow = [id: string, name: string, type: "person" | "place" | "org" | "event", description: string, also: string[], shared: string[], context: string[], country: string | null];

export const ENTITY_TABLE_MADE = "${new Date().toISOString().slice(0, 10)}";
export const ENTITY_TABLE: EntityRow[] = [
${rows.join("\n")}
];
`,
);
console.log(`Wrote ${rows.length} names`);
