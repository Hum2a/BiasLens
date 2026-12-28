import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (p) => JSON.parse(readFileSync(path.join(root, p), "utf8"));

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
ajv.addSchema(load("schemas/score.schema.json"));
ajv.addSchema(load("schemas/story.schema.json"));
ajv.addSchema(load("schemas/story-cluster.schema.json"));
ajv.addSchema(load("schemas/meme-handoff.schema.json"));

const checks = [
  ["schemas/story.schema.json", "examples/story.example.json"],
  ["schemas/story-cluster.schema.json", "examples/cluster.example.json"],
  ["schemas/meme-handoff.schema.json", "examples/meme-handoff.example.json"],
];

let failed = 0;
for (const [schemaPath, examplePath] of checks) {
  const validate = ajv.getSchema(load(schemaPath).$id);
  const ok = validate(load(examplePath));
  if (!ok) {
    failed++;
    console.error(`FAIL ${examplePath} against ${schemaPath}`);
    console.error(validate.errors);
  } else {
    console.log(`OK   ${examplePath} against ${schemaPath}`);
  }
}

// Negative checks: excerpt cap and contract version must be enforced.
const story = load("examples/story.example.json");
const storySchema = ajv.getSchema(load("schemas/story.schema.json").$id);
const longExcerpt = { ...story, excerpt: "x".repeat(281) };
if (storySchema(longExcerpt)) {
  failed++;
  console.error("FAIL story excerpt > 280 chars should be rejected");
} else {
  console.log("OK   story excerpt cap enforced");
}
const handoffSchema = ajv.getSchema(load("schemas/meme-handoff.schema.json").$id);
const badHandoff = { ...load("examples/meme-handoff.example.json"), contractVersion: "2.0" };
if (handoffSchema(badHandoff)) {
  failed++;
  console.error("FAIL meme handoff contractVersion 2.0 should be rejected");
} else {
  console.log("OK   meme handoff contractVersion pinned");
}

if (failed) process.exit(1);
console.log("All schema checks passed.");
