/** The topic rules used before `topics-v3`. Kept so the two can be compared on live stories (PRJ-5715). */
import { TOPIC_SUBTOPICS, TOPIC_TAXONOMY, hasWholeTerm } from "@biaslens/shared";
import type { TopicLabelScore } from "./topics";

export const TOPIC_PREVIOUS_VERSION = "topics-v2";
/** Topics these rules did not know. */
const LATER = new Set(["crime", "emergencies"]);

/** Topics from the words of a lower-case headline. Tags and sections are added by classifyTopicsDetailed, as for the current rules. */
export function previousWordLabels(hay: string): TopicLabelScore[] {
  const labels: TopicLabelScore[] = [];
  for (const [topic, terms] of Object.entries(TOPIC_TAXONOMY)) {
    if (LATER.has(topic)) continue;
    const matchedTerms = terms.filter((t) => hasWholeTerm(hay, t));
    if (!matchedTerms.length) continue;
    let subHits = 0;
    const subtopics: string[] = [];
    for (const [sub, words] of Object.entries(TOPIC_SUBTOPICS[topic] ?? {})) {
      const n = words.filter((w) => hasWholeTerm(hay, w)).length;
      subHits += n;
      if (n) subtopics.push(sub);
    }
    const confidence = Math.round(Math.min(0.95, 0.4 + 0.15 * matchedTerms.length + 0.1 * subHits + (matchedTerms.length > 2 ? 0.05 : 0)) * 100) / 100;
    labels.push({ topic, score: matchedTerms.length + 0.5 * subHits, confidence, matchedTerms, subtopics });
  }
  return labels;
}
