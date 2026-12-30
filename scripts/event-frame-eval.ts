/**
 * Scores the who, what and where read from headlines against hand labels (PRJ-5633).
 * Usage: tsx scripts/event-frame-eval.ts [--write docs/ops/EVENT_FRAMES.md]
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EVENT_FRAME_FLOOR, EVENT_FRAME_VERSION, EVENT_TYPES, evaluateEventFrames, type EventFrameGold } from "@biaslens/core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const gold = JSON.parse(readFileSync(path.join(root, "fixtures/evals/event-frames.json"), "utf8")) as EventFrameGold;
const r = evaluateEventFrames(gold.items);
console.log(`type ${r.type.share}, who F1 ${r.who.f1}, where F1 ${r.where.f1} on ${r.items} headlines`);
const at = process.argv.indexOf("--write");
if (at >= 0) {
  const row = (name: string, s: typeof r.who) => `| ${name} | ${s.precision} | ${s.recall} | ${s.f1} |`;
  const out = [
    "# Event frames",
    "",
    `Made by \`npm run eval:event-frames\`. Rules: \`${EVENT_FRAME_VERSION}\`. Labels: \`${gold.version}\`.`,
    "",
    "A frame says what happened, who was involved, where and when, read from the headline by rules. No AI model is used. Each field has its own confidence. It is worked out when asked for, so nothing is stored and a new version applies to every story at once.",
    "",
    `Types: ${EVENT_TYPES.join(", ")}, or none.`,
    "",
    "## Accuracy",
    "",
    `Type is right for ${r.type.right} of ${r.items} headlines (${r.type.share}).`,
    "",
    "| Field | Precision | Recall | F1 |",
    "| --- | ---: | ---: | ---: |",
    row("Who", r.who),
    row("Where", r.where),
    "",
    "On the first run, before any of these headlines had been looked at against the rules, type was 0.87, who had F1 0.70 and where had F1 0.91. Three faults in reading names were then fixed after seeing the misses, so the who score above is slightly flattering.",
    "",
    `Floors, enforced by \`event-frame.test.ts\`: type ${EVENT_FRAME_FLOOR.type}, who ${EVENT_FRAME_FLOOR.who}, where ${EVENT_FRAME_FLOOR.where}.`,
    "",
    "## Use in grouping",
    "",
    "Only strikes use the frame for grouping. Headlines that report a strike and nothing else join each other within 12 hours. A country's reaction groups with other reports of the same reaction, not with the strike. Results are in `SAME_EVENT_REPORT.md`.",
    "",
    "| Set | Embeddings only, best of four models (F1) | Words only (F1) | Words and frames (F1) |",
    "| --- | ---: | ---: | ---: |",
    "| Tuning | 0.762 | 0.273 | 0.775 |",
    "| Check | 0.962 | 0.854 | 0.854 |",
    "",
    "Frames beat embeddings on the tuning set, which the rule was written from, and not on the check set.",
    "",
    "## Limits",
    "",
    "- One labeller (Claude). The 60 headlines are every fifth one from a single night.",
    "- Dates are read against the day of publication. Few headlines give one, so dates are covered by unit tests and have no score here.",
    "- Names are the weakest field. Laws, events and phrases in capitals are sometimes read as names, and the only word that opens a headline is missed unless the excerpt repeats it.",
    "- The list of places covers countries, large cities, UK nations, and Indian, Australian and some US states. Smaller places are missed or read as names.",
    "- A few leaders stand for their country in strike headlines (`SPEAKS_FOR`). The list must be updated when they leave office.",
    "- The strike rule was written from one story, the US strikes on Cuba. Other strikes are covered by made-up tests only.",
    "",
    "## Wrong types",
    "",
    "| Headline | Read as | Label |",
    "| --- | --- | --- |",
    ...r.wrongTypes.map((w) => `| ${w.title.replace(/\|/g, "\\|")} | ${w.read} | ${w.labelled} |`),
    "",
  ].join("\n");
  writeFileSync(path.resolve(root, process.argv[at + 1]!), out, "utf8");
}
if (r.type.share < EVENT_FRAME_FLOOR.type || r.who.f1 < EVENT_FRAME_FLOOR.who || r.where.f1 < EVENT_FRAME_FLOOR.where) {
  console.log("FAIL below the floor");
  process.exit(1);
}
