/** Which of our topics an outlet's own section belongs to, read from the link (PRJ-5520, PRJ-6061). */
import { GUARDIAN_SECTIONS } from "./guardianSections";

export const OUTLET_SECTIONS_VERSION = "outlet-sections-v1";

/**
 * Longest match on the start of the path wins. Only sections that say what a story is about are listed: "UK news",
 * "India", "London" and "Videos" say where or how, so the headline decides.
 */
export const OUTLET_SECTIONS: Record<string, Record<string, string>> = {
  "bbc.co.uk": { sport: "sport", weather: "emergencies" },
  "bbc.com": { sport: "sport", weather: "emergencies" },
  "standard.co.uk": {
    sport: "sport", showbiz: "culture", culture: "culture", lifestyle: "culture", shopping: "culture", "going-out": "culture", business: "business",
    "news/politics": "politics", "news/crime": "crime", "news/health": "health", "news/tech": "tech", "news/science": "science", "news/environment": "science", "news/world": "world",
  },
  "independent.co.uk": {
    sport: "sport", "arts-entertainment": "culture", tv: "culture", travel: "culture", "life-style": "culture", "extras/indybest": "culture", games: "culture", space: "science", "climate-change": "science", tech: "tech", money: "business",
    "bulletin/culture": "culture", "bulletin/sport": "sport", "bulletin/lifestyle": "culture", "news/science": "science", "news/health": "health", "news/business": "business", "news/uk/politics": "politics", "news/uk/crime": "crime", "news/world": "world", "news/world/americas/crime": "crime", "news/world/americas/us-politics": "politics", asia: "world",
  },
  "aljazeera.com": { sports: "sport", economy: "business" },
  "rnz.co.nz": { "news/sport": "sport", "news/political": "politics", "news/business": "business", "news/world": "world", "news/crime-and-justice": "crime", "news/emergencies_local": "emergencies", "news/environment": "science", "news/health": "health", "life-and-society/health": "health" },
  "thehindu.com": { sport: "sport", business: "business", entertainment: "culture", "sci-tech/science": "science", "sci-tech/technology": "tech", "sci-tech/health": "health", "news/international": "world" },
  "indianexpress.com": { "article/sports": "sport", "article/business": "business", "article/entertainment": "culture", "article/technology": "tech", "article/world": "world", "article/political-pulse": "politics", "article/lifestyle": "culture" },
  "theguardian.com": Object.fromEntries(Object.entries(GUARDIAN_SECTIONS).filter((e): e is [string, string] => e[1] !== null)),
};

export function sectionTopic(url: string): { section: string; topic: string } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^(?:www|amp)\./, "");
  const sections = Object.hasOwn(OUTLET_SECTIONS, host) ? OUTLET_SECTIONS[host] : null;
  if (!sections) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  for (let n = Math.min(4, parts.length); n > 0; n--) {
    const section = parts.slice(0, n).join("/");
    if (Object.hasOwn(sections, section)) return { section, topic: sections[section] };
  }
  return null;
}
