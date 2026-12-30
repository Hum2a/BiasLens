/** Multi-label topic classification with calibrated confidence + subtopics (PRJ-5687). */
import { hasWholeTerm } from "@biaslens/shared";
import {
  TOPIC_LABEL_THRESHOLDS,
  TOPIC_MIN_HITS,
  TOPIC_SUBTOPICS,
  TOPIC_TAXONOMY,
  TOPIC_TAXONOMY_VERSION,
} from "@biaslens/shared";

export const TOPIC_CLASSIFIER_VERSION = "topics-v2";

/** Adverts the Guardian adds to summaries. "Free app" is not a story about technology. */
const ADVERT = /\b(?:get our [^.]*?\b(?:email|podcast|app)s?\b(?:\s*,?\s*(?:free app|or|daily news podcast)\b)*|sign up (?:here|for [^.]*?newsletter)|download the [^.]*?\bapp\b)/gi;

export interface TopicLabelScore {
  topic: string;
  score: number;
  confidence: number;
  matchedTerms: string[];
  subtopics: string[];
}

export interface TopicClassification {
  version: string;
  taxonomyVersion: string;
  labels: TopicLabelScore[];
  multiLabel: boolean;
}

function matchesTerm(lowerHaystack: string, term: string): boolean {
  return hasWholeTerm(lowerHaystack, term);
}

/** Feed category/tag aliases mapped to BiasLens topic verticals (PRJ-5595). */
export const CATEGORY_TOPIC_ALIASES: Record<string, string[]> = {
  politics: ["politics", "uk politics", "westminster", "government", "parliament", "election", "elections", "policy", "campaign"],
  world: ["world", "international", "foreign", "global", "europe", "asia", "africa", "americas", "middle east"],
  business: ["business", "economy", "economics", "markets", "finance", "money", "companies", "company", "city", "personal finance", "money markets"],
  tech: ["tech", "technology", "software", "gadgets", "computing", "ai", "artificial intelligence", "startups"],
  science: ["science", "research", "space", "environment", "climate", "nature", "discovery"],
  health: ["health", "wellbeing", "medicine", "medical", "nhs", "vaccines", "mental health"],
  sport: ["sport", "sports", "football", "cricket", "rugby", "tennis", "olympics", "formula 1", "f1", "athletics", "golf"],
  culture: ["culture", "arts", "entertainment", "music", "film", "movies", "tv", "television", "books", "celebrity", "media", "lifestyle"],
  weird: ["weird", "offbeat", "odd", "quirky", "viral", "fun", "funny", "pets", "animals"],
  general: ["general", "news", "local", "world news", "top stories"],
};

export interface CategoryTopicMapping {
  raw: string;
  topic: string;
  matchedAlias: string;
  method: "alias" | "taxonomy";
}

/** Map arbitrary feed categories/tags to canonical BiasLens topics with traceable alias (PRJ-5595). */
export function mapCategoriesToTopics(categories: string[]): CategoryTopicMapping[] {
  const out: CategoryTopicMapping[] = [];
  for (const raw of categories ?? []) {
    const clean = String(raw ?? "").trim();
    if (!clean) continue;
    const low = clean.toLowerCase().replace(/[_/]+/g, " ").replace(/\s+/g, " ");
    let mapped: CategoryTopicMapping | null = null;
    for (const [topic, aliases] of Object.entries(CATEGORY_TOPIC_ALIASES)) {
      // Token/phrase match on word boundaries so short aliases (e.g. "ai") cannot match inside unrelated words.
      const hit = aliases.find((a) => a === low || matchesTerm(low, a));
      if (hit) {
        mapped = { raw: clean, topic, matchedAlias: hit, method: "alias" };
        break;
      }
    }
    if (!mapped) {
      for (const [topic, terms] of Object.entries(TOPIC_TAXONOMY)) {
        const hit = terms.find((t) => t.toLowerCase() === low || matchesTerm(low, t));
        if (hit) {
          mapped = { raw: clean, topic, matchedAlias: hit, method: "taxonomy" };
          break;
        }
      }
    }
    if (mapped && !out.some((x) => x.raw === mapped!.raw)) out.push(mapped);
  }
  return out;
}

export function classifyTopicsDetailed(
  text: string,
  opts: { max?: number; minConfidence?: number; categories?: string[]; section?: { section: string; topic: string } | null } = {},
): TopicClassification {
  const max = opts.max ?? 3;
  const minConfidence = opts.minConfidence ?? 0.35;
  const hay = (text ?? "").replace(ADVERT, " ").toLowerCase();
  const labels: TopicLabelScore[] = [];
  for (const [topic, terms] of Object.entries(TOPIC_TAXONOMY)) {
    const matchedTerms: string[] = [];
    for (const term of terms) {
      if (matchesTerm(hay, term)) matchedTerms.push(term);
    }
    const subDefs = TOPIC_SUBTOPICS[topic] ?? {};
    const subtopics: string[] = [];
    let subHits = 0;
    for (const [sub, subTerms] of Object.entries(subDefs)) {
      let hit = false;
      for (const term of subTerms) {
        if (matchesTerm(hay, term)) {
          subHits += 1;
          hit = true;
        }
      }
      if (hit) subtopics.push(sub);
    }
    const topHits = matchedTerms.length;
    const minHits = TOPIC_MIN_HITS[topic] ?? 1;
    if (topHits < minHits) continue;
    const score = Math.round((topHits + 0.5 * subHits) * 100) / 100;
    if (score < (TOPIC_LABEL_THRESHOLDS[topic] ?? 1)) continue;
    const confidence = Math.round(Math.min(0.95, 0.4 + 0.15 * topHits + 0.1 * subHits + (matchedTerms.length > 2 ? 0.05 : 0)) * 100) / 100;
    if (confidence < minConfidence) continue;
    labels.push({ topic, score, confidence, matchedTerms, subtopics });
  }
  // Feed category/tag mapping (PRJ-5595): mapped aliases contribute canonical topic labels even when copy has no cues.
  const tags = mapCategoriesToTopics(opts.categories ?? []);
  // "US news" says nothing once another tag has named a topic.
  const mapped = tags.some((m) => m.topic !== "general") || opts.section || labels.length ? tags.filter((m) => m.topic !== "general") : tags;
  for (const m of mapped) {
    const existing = labels.find((l) => l.topic === m.topic);
    if (existing) {
      if (!existing.matchedTerms.includes(m.raw)) existing.matchedTerms.push(m.raw);
      existing.score = Math.round((existing.score + 0.5) * 100) / 100;
      existing.confidence = Math.min(0.95, Math.round((existing.confidence + 0.05) * 100) / 100);
    } else {
      labels.push({ topic: m.topic, score: 1.5, confidence: 0.6, matchedTerms: [m.raw], subtopics: [] });
    }
  }
  // An editor filed it here, which beats a word that happens to match (PRJ-5520).
  if (opts.section) {
    const { section, topic } = opts.section;
    const known = labels.find((l) => l.topic === topic) ?? { topic, score: 0, confidence: 0, matchedTerms: [], subtopics: [] };
    if (!labels.includes(known)) labels.push(known);
    known.score = Math.max(...labels.map((l) => l.score)) + 1;
    known.confidence = Math.max(known.confidence, 0.85);
    known.matchedTerms.unshift(`section:${section}`);
  }
  labels.sort((a, b) => b.score - a.score || b.confidence - a.confidence || a.topic.localeCompare(b.topic));
  const selected = labels.slice(0, max);
  if (selected.length === 0) {
    selected.push({ topic: "general", score: 0, confidence: 0.3, matchedTerms: [], subtopics: [] });
  }
  return {
    version: TOPIC_CLASSIFIER_VERSION,
    taxonomyVersion: TOPIC_TAXONOMY_VERSION,
    labels: selected,
    multiLabel: selected.filter((l) => l.topic !== "general").length >= 2,
  };
}

/** Backwards-compatible top-N topic list used by pipeline/scoring (PRJ-5687 wrapper). */
export function classifyTopics(text: string, max = 2): string[] {
  const res = classifyTopicsDetailed(text, { max });
  return res.labels.length ? res.labels.map((l) => l.topic) : ["general"];
}
