/** Publisher ownership graph used for independent corroboration counting (PRJ-5664). */
export const OWNERSHIP_GRAPH_VERSION = "ownership-graph-v1";

export interface OwnershipGroup {
  id: string;
  name: string;
  sourceIds: string[];
  aliases: string[];
}

export const OWNERSHIP_GROUPS: OwnershipGroup[] = [
  { id: "news-uk", name: "News UK", sourceIds: ["the-times", "the-sun", "talkradio", "times-radio"], aliases: ["news uk", "times newspapers"] },
  { id: "reach", name: "Reach plc", sourceIds: ["daily-mirror", "mirror", "daily-express", "express", "daily-star", "ok", "manchester-evening-news", "liverpool-echo"], aliases: ["reach plc", "reach"] },
  { id: "guardian-media-group", name: "Guardian Media Group", sourceIds: ["the-guardian", "guardian", "observer", "guardian-australia", "guardian-us"], aliases: ["guardian media group"] },
  { id: "telegraph-media-group", name: "Telegraph Media Group", sourceIds: ["the-telegraph", "telegraph"], aliases: ["telegraph media group"] },
  { id: "dmg-media", name: "DMG Media", sourceIds: ["daily-mail", "mail-online", "metro", "metro-uk"], aliases: ["dmg media", "associated newspapers"] },
  { id: "independent-digital", name: "Independent Digital News & Media", sourceIds: ["independent", "the-independent"], aliases: ["independent digital"] },
  { id: "evening-standard", name: "Evening Standard", sourceIds: ["standard", "evening-standard"], aliases: ["evening standard"] },
  { id: "bbc", name: "BBC", sourceIds: ["bbc-news", "bbc-world", "bbc-politics", "bbc-business", "bbc-sport"], aliases: ["bbc"] },
  { id: "reuters", name: "Reuters", sourceIds: ["reuters"], aliases: ["reuters", "thomson reuters"] },
  { id: "ap", name: "Associated Press", sourceIds: ["ap", "associated-press"], aliases: ["associated press"] },
  { id: "afp", name: "AFP", sourceIds: ["afp"], aliases: ["afp"] },
  { id: "al-jazeera", name: "Al Jazeera Media Network", sourceIds: ["al-jazeera", "aljazeera"], aliases: ["al jazeera"] },
  { id: "npr", name: "NPR", sourceIds: ["npr"], aliases: ["npr", "national public radio"] },
  { id: "sky-news", name: "Sky News (Comcast)", sourceIds: ["sky-news", "sky"], aliases: ["sky news", "comcast", "sky"] },
  { id: "itv", name: "ITV plc", sourceIds: ["itv-news", "itv"], aliases: ["itv"] },
  { id: "rnz", name: "Radio New Zealand", sourceIds: ["rnz"], aliases: ["radio new zealand"] },
  { id: "abc-au", name: "Australian Broadcasting Corporation", sourceIds: ["abc-au", "abc-australia"], aliases: ["abc"] },
];

export function inferOwnershipGroup(input: {
  sourceId?: string | null;
  sourceName?: string | null;
  publisherOwnership?: string | null;
}): { version: string; groupId: string; groupName: string; matched: string | null } {
  const sourceId = (input.sourceId ?? "").toLowerCase();
  const name = (input.sourceName ?? "").toLowerCase();
  const ownership = (input.publisherOwnership ?? "").toLowerCase();
  for (const g of OWNERSHIP_GROUPS) {
    if (g.sourceIds.some((id) => sourceId === id || sourceId.startsWith(`${id}-`))) {
      return { version: OWNERSHIP_GRAPH_VERSION, groupId: g.id, groupName: g.name, matched: `source:${sourceId}` };
    }
    if (g.aliases.some((a) => ownership === a || ownership.includes(a) || name === a)) {
      return { version: OWNERSHIP_GRAPH_VERSION, groupId: g.id, groupName: g.name, matched: `owner:${g.name}` };
    }
  }
  const fallbackId = sourceId || name || "unknown";
  return { version: OWNERSHIP_GRAPH_VERSION, groupId: `independent:${fallbackId}`, groupName: input.publisherOwnership || input.sourceName || input.sourceId || "Independent", matched: null };
}
