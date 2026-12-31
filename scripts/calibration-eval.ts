/**
 * Checks rater agreement and the live scorer on the calibration headlines (PRJ-5812 to PRJ-5816).
 *   tsx scripts/calibration-eval.ts --write docs/ops/CALIBRATION_REPORT.md
 *   tsx scripts/calibration-eval.ts --sheet labels.csv     blank sheet for a new rater, without the existing labels
 *   tsx scripts/calibration-eval.ts --sample stories.json 2027-01-10 2027-01-12   picks 50 headlines for a new period
 *   tsx scripts/calibration-eval.ts --pick stories.json 72 round-2 outdir   picks the headlines most worth labelling next (docs/ops/ACTIVE_LEARNING.md)
 *   tsx scripts/calibration-eval.ts --compare labels.csv   that rater's agreement with the existing labels
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ACTIVE_LEARNING_VERSION, evaluateCalibration, evaluateDrift, pickForLabelling, SCALES, scaleAgreement, RELIABILITY_THRESHOLD, type CalibrationItem, type CalibrationLabels } from "@biaslens/core";
import { RISK_MODEL_VERSION } from "@biaslens/shared";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const gold = JSON.parse(readFileSync(path.join(root, "fixtures/evals/calibration-gold.json"), "utf8")) as { version: string; labelled: string; raters: { a: string; b: string }; rubric: string[]; items: CalibrationItem[] };
const arg = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);

const temporal = JSON.parse(readFileSync(path.join(root, "fixtures/evals/calibration-temporal.json"), "utf8")) as { version: string; periods: { id: string; from: string; to: string }[]; items: CalibrationItem[] };

const rounds = JSON.parse(readFileSync(path.join(root, "fixtures/evals/calibration-rounds.json"), "utf8")) as { version: string; "round-1": (CalibrationItem & { reason: string })[]; "trial-1": CalibrationItem[] };
// The wording tried in trial-1 was rejected, so those headlines count as seen but nothing learns from them.
const labelled = [...gold.items, ...temporal.items, ...rounds["round-1"]];
const sample = arg("--sample");
if (sample) {
  // stories.json is `wrangler d1 execute biaslens-db --remote --json --command "SELECT id, source_id, title, published_at, language, duplicate_of FROM articles"`.
  const [from, to] = process.argv.slice(process.argv.indexOf("--sample") + 2);
  const rows = JSON.parse(readFileSync(sample, "utf8"))[0].results as { id: string; source_id: string; title: string; published_at: string | null; language: string | null; duplicate_of: string | null }[];
  const seen = new Set([...labelled, ...rounds["trial-1"]].map((i) => i.title));
  const order = (id: string) => createHash("sha256").update(`temporal${id}`).digest("hex");
  const perSource = new Map<string, number>();
  const picked = rows
    .filter((r) => r.language === "en" && !r.duplicate_of && r.title.length > 20 && !seen.has(r.title) && (r.published_at ?? "").slice(0, 10) >= from! && (r.published_at ?? "").slice(0, 10) <= to!)
    .sort((a, b) => order(a.id).localeCompare(order(b.id)))
    .filter((r) => {
      const n = (perSource.get(r.source_id) ?? 0) + 1;
      perSource.set(r.source_id, n);
      return n <= 6;
    })
    .slice(0, 50);
  console.log(JSON.stringify(picked.map((r) => ({ date: r.published_at!.slice(0, 10), source: r.source_id, title: r.title })), null, 1));
  process.exit(0);
}

const cell = (s: string) => `"${s.replaceAll('"', '""')}"`;
const pick = arg("--pick");
if (pick) {
  // Same export as --sample.
  const [size, round, dir] = process.argv.slice(process.argv.indexOf("--pick") + 2);
  const rows = JSON.parse(readFileSync(pick, "utf8"))[0].results as { id: string; source_id: string; title: string; published_at: string | null; language: string | null; duplicate_of: string | null }[];
  const pool = rows.filter((r) => r.language === "en" && !r.duplicate_of && r.title.length > 20).map((r) => ({ id: r.id, title: r.title, source: r.source_id, date: (r.published_at ?? "").slice(0, 10) }));
  const picks = pickForLabelling(pool.filter((p) => !rounds["trial-1"].some((i) => i.title === p.title)), labelled, Number(size), round!);
  const dates = new Map(pool.map((p) => [p.id, p.date]));
  // The sheet leaves out why each one was picked. That is in the key, which raters must not open.
  writeFileSync(path.join(dir!, `${round}.csv`), ["id,lean,memeability,sensationalism,risk,title", ...picks.map((p, i) => `${i + 1},,,,,${cell(p.title)}`)].join("\n") + "\n");
  writeFileSync(path.join(dir!, `${round}.key.json`), JSON.stringify({ version: ACTIVE_LEARNING_VERSION, round, items: picks.map((p, i) => ({ id: i + 1, source: p.source, date: dates.get(p.id), reason: p.reason, title: p.title })) }, null, 1));
  console.log(`${picks.length} headlines picked from ${pool.length}`);
  process.exit(0);
}

const sheet = arg("--sheet");
if (sheet) {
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
const drift = evaluateDrift(temporal.items);
const overTime = evaluateCalibration(temporal.items).agreement;
for (const [name, items] of [["round 1, random", rounds["round-1"].filter((i) => i.reason === "random")], ["round 1, picked", rounds["round-1"].filter((i) => i.reason !== "random")], ["trial 1", rounds["trial-1"]]] as const) {
  const r = evaluateCalibration(items);
  console.log(name, items.length, SCALES.map((s) => `${s} ${r.agreement[s].kappa.toFixed(2)}`).join(", "), "never joke", `${r.scorer.neverJoke.right}/${r.scorer.neverJoke.total}`, "safe", `${r.scorer.safe.right}/${r.scorer.safe.total}`);
}
for (const d of drift) console.log(d.period, JSON.stringify(d.checks));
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
    "- **Fixed:** \"Three children die in house fire\" scored 0 for risk, so it could have been offered for a meme. `risk-v3` fixed it. On 2,107 real stories, 12 more now stay out of meme picks. One of them, about ants and a fungus, did not need to.",
    "- **Not fixed:** the word lists miss dry jokes, most loaded wording, and slanted wording they have not seen before. They rarely call a neutral headline slanted.",
    "",
    "## Does it hold as the news changes?",
    "",
    `${temporal.items.length} more real headlines (\`${temporal.version}\`), picked at random from ${temporal.periods.length} parts of one week and labelled the same way. A check has drifted when a period is 15 points or more below the others. With under 10 headlines it says "too few".`,
    "",
    "| Period | Headlines | Agreement: meme / risk | Same lean label | Never joke | Fine to joke about | No joke | Neutral lean |",
    "| --- | ---: | ---: | ---: | --- | --- | --- | --- |",
    ...drift.map((d) => {
      const p = temporal.periods.find((x) => x.id === d.period)!;
      const cell = (c: { right: number; total: number; status: string }) => `${c.right} of ${c.total}, ${c.status === "drifted" ? "**drifted**" : c.status}`;
      return `| ${d.period} (${p.from} to ${p.to}) | ${d.headlines} | ${d.agreement.memeability.kappa.toFixed(2)} / ${d.agreement.risk.kappa.toFixed(2)} | ${pct(d.agreement.lean.same)} | ${cell(d.checks.neverJoke)} | ${cell(d.checks.safe)} | ${cell(d.checks.notFunny)} | ${cell(d.checks.neutral)} |`;
    }),
    "",
    `- **Across all ${temporal.items.length}, agreement is on target:** ${overTime.memeability.kappa.toFixed(2)} for meme potential and ${overTime.risk.kappa.toFixed(2)} for risk. The rubric was not changed.`,
    `- **Periods below ${RELIABILITY_THRESHOLD} on their own:** ${drift.flatMap((d) => (["memeability", "risk"] as const).filter((s) => d.agreement[s].kappa < RELIABILITY_THRESHOLD).map((s) => `${d.period}, ${s} ${d.agreement[s].kappa.toFixed(3)}`)).join("; ") || "none"}. With about 40 headlines each, small differences between periods are chance.`,
    "- **Fixed:** a story about Jeffrey Epstein's network scored 0 for risk, and \"border security\" gave two plain Indian news stories a right lean. Before the fixes, never joke was 1 of 2 and neutral lean 44 of 46 in the last period.",
    "- **Lean agreement cannot be scored here.** Almost every random headline is neutral, so the table shows how often the raters gave the same label.",
    "- Sensationalism agreement is still below target.",
    "- One week is short. It cannot show slow drift until later periods are added.",
    "",
    "**To add a period** (monthly, or after a big story): run the script with `--sample`, label the headlines twice with the rubric below, add them to `calibration-temporal.json`, and run `npm run eval:calibration`. Give an AI rater 12 headlines at a time. With 40 at a time, one ignored the rubric for deaths, and those labels were thrown away.",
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
