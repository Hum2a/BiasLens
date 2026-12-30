/**
 * Compares headline tone scorers on hand-labelled headlines (PRJ-5679).
 * Usage: tsx scripts/sentiment-eval.ts [--write docs/ops/SENTIMENT_BENCHMARK.md]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DISTILBERT_CUTS, evaluateTone, scoreSentiment, SENTIMENT_VERSION, TONE_MARGIN_OVER_VADER, TONE_WORDS_VERSION, type Tone, type ToneCase } from "@biaslens/core";

const { SentimentIntensityAnalyzer: vader } = createRequire(import.meta.url)("vader-sentiment") as { SentimentIntensityAnalyzer: { polarity_scores(text: string): { compound: number } } };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const gold = JSON.parse(readFileSync(path.join(root, "fixtures/evals/sentiment-headlines.json"), "utf8")) as { version: string; sets: { tuning: ToneCase[]; check: ToneCase[] } };
const { tuning, check } = gold.sets;

const vaderTone = (title: string): Tone => {
  const c = vader.polarity_scores(title).compound;
  return c >= 0.05 ? "positive" : c <= -0.05 ? "negative" : "neutral";
};
const scorers: [string, (c: ToneCase) => Tone][] = [
  [`**BiasLens word list (\`${SENTIMENT_VERSION}\`, in use)**`, (c) => scoreSentiment(c.title).label],
  ["VADER", (c) => vaderTone(c.title)],
  ["DistilBERT SST-2", (c) => (c.models.distilbert >= DISTILBERT_CUTS.positive ? "positive" : c.models.distilbert <= DISTILBERT_CUTS.negative ? "negative" : "neutral")],
  ["Granite 4.0 H Micro", (c) => c.models.granite],
  ["Mistral Small 3.1 24B", (c) => c.models.mistral],
];
const rows = scorers.map(([name, tone]) => ({ name, tuning: evaluateTone(tuning, tuning.map(tone)), check: evaluateTone(check, check.map(tone)) }));
const margin = rows[0].check.macroF1 - rows[1].check.macroF1;

// Resamples the check headlines to show how much of the lead could be luck.
let seed = 1;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const leads = Array.from({ length: 2000 }, () => {
  const sample = check.map(() => check[Math.floor(random() * check.length)]);
  return evaluateTone(sample, sample.map(scorers[0][1])).macroF1 - evaluateTone(sample, sample.map(scorers[1][1])).macroF1;
}).sort((a, b) => a - b);
const [low, high] = [leads[50], leads[1949]].map((n) => n.toFixed(2));

for (const r of rows) console.log(`${r.name}: tuning ${r.tuning.macroF1}, check ${r.check.macroF1}`);
console.log(`lead over VADER ${margin.toFixed(3)} (95% range ${low} to ${high})`);
if (margin < TONE_MARGIN_OVER_VADER) {
  console.log(`FAIL lead over VADER is below ${TONE_MARGIN_OVER_VADER}`);
  process.exitCode = 1;
}
const at = process.argv.indexOf("--write");
if (at >= 0) {
  const count = (set: ToneCase[], tone: Tone) => set.filter((c) => c.label === tone).length;
  const out = [
    "# Headline sentiment benchmark",
    "",
    `Made by \`npm run eval:sentiment\`. Word list: \`${TONE_WORDS_VERSION}\`. Labels: \`${gold.version}\`, 300 random headlines from six UK outlets, December 2026.`,
    "",
    "The score is macro-F1, the average of how well each scorer finds bad, neutral and good news. 1 is perfect.",
    "",
    "| Scorer | Tuning | Check | Check: bad | Check: neutral | Check: good |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
    ...rows.map((r) => `| ${r.name} | ${r.tuning.macroF1} | ${r.check.macroF1} | ${r.check.f1.negative} | ${r.check.f1.neutral} | ${r.check.f1.positive} |`),
    "",
    `The word list leads VADER by ${margin.toFixed(2)} on the check headlines. The target was ${TONE_MARGIN_OVER_VADER}. With only ${check.length} headlines, the real lead could be anywhere from ${low} to ${high} (95% range).`,
    "",
    "## Choice",
    "",
    "The word list is in use. Mistral Small is clearly better, but it would send every headline to a hosted model, answers would change if the model changed, and going over Cloudflare's free daily allowance costs money. That needs Humza's approval.",
    "",
    "| Scorer | Where it runs | Time per headline | Cost |",
    "| --- | --- | ---: | --- |",
    "| Word list, VADER | In the Worker | Under 1 ms | None |",
    "| DistilBERT | Workers AI | About 210 ms | About 0.04 neurons a headline |",
    "| Granite Micro | Workers AI, 20 at a time | About 110 ms | Not measured for the full set |",
    "| Mistral Small | Workers AI, 20 at a time | About 85 ms | About 1 neuron a headline |",
    "",
    "Cloudflare gives 10,000 neurons a day free, shared by the whole account. Times are from one run on 30 December 2026, made from a laptop.",
    "",
    "## If a model is unavailable",
    "",
    "Nothing changes. The scorer in use calls no model, so there is nothing to fall back from, and a test runs it with the network blocked. VADER is a development dependency, used only for this comparison.",
    "",
    "## How it was made",
    "",
    `- One labeller (Claude) marked all 300 headlines before seeing any scorer's answer. No second person has checked them. Tuning has ${count(tuning, "negative")} bad, ${count(tuning, "neutral")} neutral and ${count(tuning, "positive")} good; check has ${count(check, "negative")}, ${count(check, "neutral")} and ${count(check, "positive")}, so the score for good news is the least certain.`,
    "- Rules and cut-offs were chosen on the tuning headlines. The check headlines were scored once with the final rules.",
    "- Mistral Small rated the single words in the list, once. It is also one of the scorers compared here.",
    "- The model answers are stored with the labels, so this report needs no model to run again.",
    "",
  ];
  writeFileSync(path.join(root, process.argv[at + 1]), out.join("\n"));
}
