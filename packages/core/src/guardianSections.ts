/** Which of our topics a Guardian section belongs to (PRJ-5520). The section is the first part of the link. */
export const GUARDIAN_SECTIONS_VERSION = "guardian-sections-v1";

/** null: the section says who or where, not what about, so the headline and tags decide. */
export const GUARDIAN_SECTIONS: Record<string, string | null> = {
  world: "world", "us-news": "world", "australia-news": "world", "global-development": "world", inequality: "world", cities: "world",
  politics: "politics", law: "politics",
  business: "business", money: "business", "business-to-business": "business",
  technology: "tech",
  science: "science", environment: "science",
  sport: "sport", football: "sport",
  culture: "culture", film: "culture", music: "culture", books: "culture", stage: "culture", artanddesign: "culture", games: "culture", "tv-and-radio": "culture",
  media: "culture", lifeandstyle: "culture", fashion: "culture", food: "culture", travel: "culture",
  "uk-news": null, uk: null, society: null, education: null, commentisfree: null, news: null,
};

const HOST = /^(?:www\.|amp\.)?theguardian\.com$/;

/** The topic for a Guardian link, or null for other sites and for sections that do not say. */
export function guardianSectionTopic(url: string): { section: string; topic: string } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!HOST.test(u.hostname.toLowerCase())) return null;
  const section = u.pathname.split("/")[1] ?? "";
  const topic = Object.hasOwn(GUARDIAN_SECTIONS, section) ? GUARDIAN_SECTIONS[section] : null;
  return topic ? { section, topic } : null;
}
