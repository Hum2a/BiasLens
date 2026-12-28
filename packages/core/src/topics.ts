/** Multi-label topic classification with calibrated confidence + subtopics (PRJ-5687). */
import {
  TOPIC_LABEL_THRESHOLDS,
  TOPIC_MIN_HITS,
  TOPIC_SUBTOPICS,
  TOPIC_TAXONOMY,
  TOPIC_TAXONOMY_VERSION,
} from "@biaslens/shared";

export const TOPIC_CLASSIFIER_VERSION = "topics-v1";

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

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesTerm(lowerHaystack: string, term: string): boolean {
  const t = term.toLowerCase();
  const rx = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(t)}(?:$|[^a-z0-9])`, "i");
  return rx.test(lowerHaystack);
}

export function classifyTopicsDetailed(
  text: string,
  opts: { max?: number; minConfidence?: number } = {},
): TopicClassification {
  const max = opts.max ?? 3;
  const minConfidence = opts.minConfidence ?? 0.35;
  const hay = (text ?? "").toLowerCase();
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
