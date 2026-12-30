/**
 * The archived 2025 scorer in TypeScript, for comparing it with today's scores (PRJ-6132, PRJ-6136).
 * It keeps the old bugs on purpose. Never import this from an app or package.
 */
import { createRequire } from "node:module";
import seeds from "../../data/outlet-bias-seeds.json";

const { SentimentIntensityAnalyzer: vader } = createRequire(import.meta.url)("vader-sentiment") as { SentimentIntensityAnalyzer: { polarity_scores(text: string): { compound: number } } };

const LEFT = ["progressive", "liberal", "democrat", "socialism", "social justice", "equality", "diversity", "inclusion", "climate change", "renewable energy", "gun control", "abortion rights", "pro-choice", "lgbtq+ rights", "universal healthcare", "tax the rich", "wealth tax", "welfare", "regulation", "union", "labor rights", "immigration reform", "racial justice", "defund police", "income inequality", "green new deal", "student loan forgiveness", "living wage"];
const RIGHT = ["conservative", "republican", "free market", "capitalism", "traditional values", "tax cuts", "deregulation", "second amendment", "pro-life", "religious freedom", "border security", "national security", "military spending", "law and order", "small government", "family values", "patriotism", "american exceptionalism", "tough on crime", "deficit reduction", "individual liberty", "personal responsibility", "school choice", "free speech", "constitutional originalism"];
const OUTLETS = new Map(seeds.outlets.map((o) => [o.name, Math.sign(o.score)]));

export type LegacyBias = "Left" | "Center" | "Right";
export type LegacyTone = "Positive" | "Neutral" | "Negative";
export interface LegacyArticle {
  source: string;
  title: string;
  description: string;
}

export function legacyContentBias(text: string): number {
  const t = text.toLowerCase();
  const count = (words: string[]) => words.filter((w) => t.includes(w)).length;
  const [left, right] = [count(LEFT), count(RIGHT)];
  return left + right === 0 ? 0 : (right - left) / (left + right);
}

export function legacyBias(a: LegacyArticle): LegacyBias {
  const outlet = OUTLETS.get(a.source.trim());
  const weight = outlet === undefined ? 0 : 0.6;
  const score = (outlet ?? 0) * weight + legacyContentBias(`${a.title} ${a.description}`) * (1 - weight);
  return score < -0.2 ? "Left" : score > 0.2 ? "Right" : "Center";
}

export function legacyTone(text: string): { compound: number; tone: LegacyTone } {
  const compound = text ? vader.polarity_scores(text).compound : 0;
  return { compound, tone: compound >= 0.05 ? "Positive" : compound <= -0.05 ? "Negative" : "Neutral" };
}
