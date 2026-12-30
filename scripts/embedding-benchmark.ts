/**
 * Compares embedding models with word matching on the labelled same-event headlines (PRJ-5628).
 * Usage: tsx scripts/embedding-benchmark.ts <vectors.json>
 * The file maps "model|title" or "model|both" to { v: number[][] }, one vector per story, tuning set first and then check set.
 * "both" means the headline and excerpt. Vectors are not in the repo because they are made from publishers' text.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildEventFeatures, evaluateSameEvent, goldStories, plainSimilarity, rareWordSimilarity, type EventFeatures, type SameEventGold, type SameEventGoldItem } from "@biaslens/core";

const file = process.argv[2];
if (!file) throw new Error("Give the path of a vectors file");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const gold = JSON.parse(readFileSync(path.join(root, "fixtures/evals/same-event-gold.json"), "utf8")) as SameEventGold;
const vectors = JSON.parse(readFileSync(file, "utf8")) as Record<string, { v: number[][] }>;

const wider = (x: SameEventGoldItem) => x.story ?? x.event?.split("/")[0];
/** 1 for the same event, -1 for different events, 0 when either answer is fine. */
const want = (a: SameEventGoldItem, b: SameEventGoldItem) => {
  if (a.skip || b.skip) return 0;
  if (a.event && b.event) return a.event === b.event ? 1 : -1;
  return wider(a) && wider(a) === wider(b) ? 0 : -1;
};
interface Set_ { items: SameEventGoldItem[]; features: EventFeatures[]; offset: number }
const load = (items: SameEventGoldItem[], offset: number): Set_ => ({ items, offset, features: buildEventFeatures(goldStories(items), (i) => Date.parse(items[i].at)) });
const tuning = load(gold.sets.tuning, 0);
const check = load(gold.sets.check, gold.sets.tuning.length);

type Similarity = (set: Set_, i: number, j: number) => number;
/** Adds stories in time order to the best group that passes both limits, as the live grouping does. */
function score(set: Set_, table: number[][], minBest: number, minAverage: number) {
  const groups: number[][] = [];
  const groupOf: number[] = [];
  set.items.forEach((_, i) => {
    let into = -1;
    let bestAverage = 0;
    groups.forEach((members, g) => {
      const best = Math.max(...members.map((j) => table[i][j]));
      const average = members.reduce((sum, j) => sum + table[i][j], 0) / members.length;
      if (best >= minBest && average >= minAverage && average > bestAverage) [into, bestAverage] = [g, average];
    });
    if (into < 0) into = groups.push([]) - 1;
    groups[into].push(i);
    groupOf[i] = into;
  });
  let [right, wrong, missed, unrelated] = [0, 0, 0, 0];
  for (let i = 0; i < table.length; i++) {
    for (let j = i + 1; j < table.length; j++) {
      const answer = want(set.items[i], set.items[j]);
      const together = groupOf[i] === groupOf[j];
      if (answer > 0) together ? right++ : missed++;
      else if (answer < 0 && together) {
        wrong++;
        if (!wider(set.items[i]) || wider(set.items[i]) !== wider(set.items[j])) unrelated++;
      }
    }
  }
  return { f1: (2 * right) / (2 * right + wrong + missed || 1), precision: right / (right + wrong || 1), recall: right / (right + missed || 1), unrelated };
}

const show = (r: { f1: number; precision: number; recall: number; unrelated: number }) => `F1 ${r.f1.toFixed(3)}, precision ${r.precision.toFixed(2)}, recall ${r.recall.toFixed(2)}, unrelated ${r.unrelated}`;
function run(name: string, similarity: Similarity) {
  const table = (set: Set_) => set.items.map((_, i) => set.items.map((_, j) => (i === j ? 1 : similarity(set, i, j))));
  const [t, c] = [table(tuning), table(check)];
  let best = { value: -1, minBest: 0, minAverage: 0 };
  for (let minBest = 0.1; minBest < 0.98; minBest += 0.02) {
    for (let gap = 0; gap <= 0.3; gap += 0.03) {
      const r = score(tuning, t, minBest, minBest - gap);
      const value = r.f1 - 0.05 * r.unrelated;
      if (value > best.value) best = { value, minBest, minAverage: minBest - gap };
    }
  }
  console.log(`${name}\n  tuning ${show(score(tuning, t, best.minBest, best.minAverage))}\n  check  ${show(score(check, c, best.minBest, best.minAverage))}`);
}

const cosine = (a: number[], b: number[]) => {
  let [ab, aa, bb] = [0, 0, 0];
  for (let i = 0; i < a.length; i++) [ab, aa, bb] = [ab + a[i] * b[i], aa + a[i] ** 2, bb + b[i] ** 2];
  return ab / Math.sqrt(aa * bb);
};
const words: Similarity = (s, i, j) => (plainSimilarity(s.features[i], s.features[j]) + rareWordSimilarity(s.features[i], s.features[j])) / 2;

for (const [name, items] of Object.entries(gold.sets)) {
  const r = evaluateSameEvent(items);
  console.log(`Live grouping, ${name}: ${show(r)}`);
}
run("TF-IDF", (s, i, j) => rareWordSimilarity(s.features[i], s.features[j]));
for (const [name, { v }] of Object.entries(vectors)) {
  const meaning: Similarity = (s, i, j) => cosine(v[s.offset + i], v[s.offset + j]);
  run(name, meaning);
  if (!name.endsWith("|both")) continue;
  // Unrelated text still scores about this much, and it differs by model family.
  const floor = /bge-m3|qwen/.test(name) ? 0.4 : 0.6;
  run(`${name} with word matching`, (s, i, j) => 0.5 * Math.max(0, (meaning(s, i, j) - floor) / (1 - floor)) + 0.5 * words(s, i, j));
}
