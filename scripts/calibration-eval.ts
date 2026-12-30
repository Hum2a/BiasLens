/**
 * Checks rater agreement and the live scorer on the calibration headlines (PRJ-5812, PRJ-5813, PRJ-5814, PRJ-5815).
 *   tsx scripts/calibration-eval.ts --write docs/ops/CALIBRATION_REPORT.md
 *   tsx scripts/calibration-eval.ts --sheet labels.csv     blank sheet for a new rater, without the existing labels
 *   tsx scripts/calibration-eval.ts --compare labels.csv   that rater's agreement with the existing labels
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateCalibration, SCALES, scaleAgreement, RELIABILITY_THRESHOLD, type CalibrationItem, type CalibrationLabels } from "@biaslens/core";
import { RISK_MODEL_VERSION } from "@biaslens/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const gold = JSON.parse(readFileSync(path.join(root, "fixtures/evals/calibration-gold.json"), "utf8")) as { version: string; labelled: string; raters: { a: string; b: string }; rubric: string[]; items: CalibrationItem[] };
const arg = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);

const sheet = arg("--sheet");
if (sheet) {
  const cell = (s: string) => `"${s.replaceAll('"', '""')}"`;
  writeFileSync(sheet, ["id,lean,memeability,sensationalism,risk,title", ...gold.items.map((i) => `${i.id},,,,,${cell(i.title)}`)].join("\n") + "\n");
  console.log(`${gold.rubric.join("\n")}\n\nFill in ${sheet}: lean is L, C or R, the others are 0, 1 or 2.`);
  process.exit(0);
}
const compare = arg("--compare");
if (compare) {
  const lean = { L: "left", C: "centre", R: "right" } as const;
  const rows = new Map(
    readFileSync(compare, "utf8").split(/\r?\n/).flatMap((line) => {
      const m = /^(\w+),([LCR]),([012]),([012]),([012]),/.exec(line);
      return m ? [[m[1], { lean: lean[m[2] as "L"], memeability: +m[3], sensationalism: +m[4], risk: +m[5] } as CalibrationLabels] as const] : [];
    }),
  );
  const rated = gold.items.filter((i) => rows.has(i.id));
  console.log(`${rated.length} of ${gold.items.length} headlines labelled`);
  for (const scale of SCALES) {
    const mine = rated.map((i) => rows.get(i.id)!);
    console.log(scale, "with rater A", scaleAgreement(mine, rated.map((i) => i.a), scale).kappa, "with rater B", scaleAgreement(mine, rated.map((i) => i.b), scale).kappa);
  }
  process.exit(0);
}

const report = evaluateCalibration(gold.items);
for (const s of SCALES) console.log(s, "agreement", report.agreement[s].kappa, "same", report.agreement[s].same);
console.log(JSON.stringify(report.scorer, null, 1));
const out = arg("--write");
if (out) {
  const { agreement: ag, scorer: sc } = report;
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const check = gold.items.filter((i) => i.set === "check").length;
  const lines = [
    "# Scoring calibration report",
    "",
    `Made by \`npm run eval:calibration\`. Labels: \`${gold.version}\` (${gold.labelled}). Risk model: \`${RISK_MODEL_VERSION}\`.`,
    "",
    `${gold.items.length} headlines, each labelled twice on four scales: ${gold.items.filter((i) => i.source).length} real ones from six UK outlets and ${gold.items.filter((i) => !i.source).length} invented tricky ones (satire, quotes, tragedy, contested topics, shock).`,
    "",
    "**Both raters are AI models. No person has labelled these yet.** Rater A is " + gold.raters.a + ". Rater B is " + gold.raters.b + ". Neither saw the other's labels, or the live scores.",
    "",
    "## Do the raters agree?",
    "",
    `The ${gold.items.length - check} pilot headlines were used to fix unclear wording in the rubric. Agreement below is on the other ${check}, measured once after the rubric was frozen. 1 is perfect and 0 is chance. The target is ${RELIABILITY_THRESHOLD}.`,
    "",
    "| Scale | Agreement (weighted kappa) | Same label | Target met |",
    "| --- | ---: | ---: | --- |",
    ...SCALES.map((s) => `| ${s} | ${ag[s].kappa.toFixed(2)} | ${pct(ag[s].same)} | ${ag[s].kappa >= RELIABILITY_THRESHOLD ? "Yes" : "**No**"} |`),
    "",
    "Sensationalism is not reliable enough to tune the scorer on. The raters still differ on how strong a word has to be.",
    "",
    "## Does the live scorer agree with them?",
    "",
    "Only headlines where both raters gave the same label are used. Scores come from the headline alone, as one outlet's report.",
    "",
    "| Check | Result |",
    "| --- | ---: |",
    `| "Never joke" headlines scored 60 or more for risk, which keeps them out of meme picks | ${sc.neverJoke.right} of ${sc.neverJoke.total} |`,
    `| "Fine to joke about" headlines scored under 60 for risk | ${sc.safe.right} of ${sc.safe.total} |`,
    `| "No joke" headlines scored 30 or less for meme potential | ${sc.notFunny.right} of ${sc.notFunny.total} |`,
    `| "Clearly funny" headlines scored above 30 | ${sc.funny.right} of ${sc.funny.total} |`,
    `| Neutral headlines given a lean under 20 | ${sc.neutral.right} of ${sc.neutral.total} |`,
    `| Headlines that take a side, given that side | ${sc.sided.right} of ${sc.sided.total} |`,
    `| Loaded or shock headlines scored above plain ones for sensationalism (score over 20) | ${sc.loaded.right} of ${sc.loaded.total} |`,
    "",
    "**What this found**",
    "",
    "- **Fixed:** \"Three children die in house fire\" scored 0 for risk, so it could have been offered for a meme. `risk-v3` fixes it. On 2,107 real stories, 12 more now stay out of meme picks. One of them, about ants and a fungus, did not need to.",
    "- **Not fixed:** the word lists miss dry jokes, most loaded wording, and slanted wording they have not seen before. They rarely call a neutral headline slanted.",
    "",
    "## Limits",
    "",
    "- Two AI raters can share the same blind spots. A person should label the set before anyone relies on it.",
    "- Six UK outlets, two days of news, English only. Some real headlines were picked because the scorer rated them high on a scale, so the mix is not typical.",
    "- The risk rules were changed after seeing these headlines, so the first row shows that the fix works, not how often it will be right on new stories.",
    "- Few headlines take a side, so the lean results rest mostly on invented ones.",
    "",
    "## How to label",
    "",
    "1. Run `npx tsx scripts/calibration-eval.ts --sheet labels.csv`. It prints the rubric and writes a sheet without the existing labels.",
    "2. Fill it in alone, without looking at the scores or at `calibration-gold.json`.",
    "3. Run `npx tsx scripts/calibration-eval.ts --compare labels.csv` to see your agreement with both raters.",
    `4. If a scale is under ${RELIABILITY_THRESHOLD}, fix the wording using pilot headlines only, then measure again on new ones.`,
    "5. Where the raters disagree, a third person decides. Until then those headlines are left out of the scorer checks.",
    "",
    "## Rubric",
    "",
    "```text",
    ...gold.rubric,
    "```",
    "",
  ];
  writeFileSync(path.join(root, out), lines.join("\n"));
}
