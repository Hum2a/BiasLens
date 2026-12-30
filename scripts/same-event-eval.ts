/**
 * Scores same-event grouping against hand-labelled headlines and times it (PRJ-6079, PRJ-5871).
 * Usage: tsx scripts/same-event-eval.ts [--write docs/ops/SAME_EVENT_REPORT.md]
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CLUSTERING_VERSION, evaluateSameEvent, SAME_EVENT_FLOOR, type SameEventGold } from "@biaslens/core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const gold = JSON.parse(readFileSync(path.join(root, "fixtures/evals/same-event-gold.json"), "utf8")) as SameEventGold;
const results = { tuning: evaluateSameEvent(gold.sets.tuning), check: evaluateSameEvent(gold.sets.check) };
const failures: string[] = [];
for (const [name, r] of Object.entries(results)) {
  const floor = SAME_EVENT_FLOOR[name as keyof typeof results];
  if (r.precision < floor.precision) failures.push(`${name}: precision ${r.precision} is below ${floor.precision}`);
  if (r.recall < floor.recall) failures.push(`${name}: recall ${r.recall} is below ${floor.recall}`);
  if (r.unrelated > floor.unrelated) failures.push(`${name}: ${r.unrelated} unrelated pairs, limit ${floor.unrelated}`);
  console.log(`${name}: ${r.stories} stories, precision ${r.precision}, recall ${r.recall}, ${r.wrong.length} wrong pairs (${r.unrelated} unrelated), ${r.msPerStory} ms a story`);
}
for (const f of failures) console.log(`FAIL ${f}`);
const at = process.argv.indexOf("--write");
if (at >= 0) {
  const pair = (p: [string, string]) => `| ${p.map((t) => t.replace(/\|/g, "\\|")).join(" | ")} |`;
  const row = (name: string, r: (typeof results)["check"]) => `| ${name} | ${r.stories} | ${r.found + r.missed.length} | ${r.precision} | ${r.recall} | ${r.wrong.length} | ${r.unrelated} | ${r.largestGroup} |`;
  const out = [
    "# Same-event grouping report",
    "",
    `Made by \`npm run eval:same-event\`. Rules: \`${CLUSTERING_VERSION}\`. Labels: \`${gold.version}\`, real headlines from 28 and 29 December 2026.`,
    "",
    "| Set | Stories | Same-event pairs | Precision | Recall | Wrong pairs | Of those, unrelated | Largest group |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    row("Tuning", results.tuning),
    row("Check", results.check),
    "",
    `Floors, enforced by \`same-event.test.ts\`: precision ${SAME_EVENT_FLOOR.check.precision} and recall ${SAME_EVENT_FLOOR.check.recall} on the check set, precision ${SAME_EVENT_FLOOR.tuning.precision} on the tuning set.`,
    "",
    "Precision is the share of grouped pairs that are the same event. Recall is the share of same-event pairs that were grouped. A wrong merge does more harm than a missed one, so the rules favour precision. Wrong pairs that are not unrelated join two events in one wider story, such as the US strikes on Cuba and the UK's response.",
    "",
    "## Limits",
    "",
    "- One labeller (Claude) labelled both sets, and saw results on the check set while comparing approaches. Treat its score as optimistic.",
    "- Pairs in one wider story with no single event, such as two opinion pieces on the same war, are not scored.",
    "- Almost all labels are in English and cover two days. One story, the US strikes on Cuba, makes up most of the tuning pairs.",
    "- `minBestRare` was lowered from 0.20 to 0.18 to keep a pair labelled in the older `golden-clusters.json`. On the full three-day pool that added one wrong pair.",
    "- Different wording for one event is often missed, so recall is low on big stories.",
    "",
    ...Object.entries(results).flatMap(([name, r]) => [`## Wrong pairs, ${name} set`, "", ...(r.wrong.length ? ["| Story | Grouped with |", "| --- | --- |", ...r.wrong.map(pair)] : ["None."]), ""]),
    "## Missed pairs, check set (first 15)",
    "",
    "| Story | Should be with |",
    "| --- | --- |",
    ...results.check.missed.slice(0, 15).map(pair),
    "",
  ].join("\n");
  writeFileSync(path.resolve(root, process.argv[at + 1]), out, "utf8");
}
if (failures.length) process.exit(1);
