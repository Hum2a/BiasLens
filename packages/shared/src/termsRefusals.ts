/** Outlets whose own terms rule out reading them automatically or storing their headlines. Each page was read; see docs/legal/SOURCE_DECISIONS.md. */
export interface TermsRefusal {
  /** Website names without "www". */
  domains: string[];
  name: string;
  tosUrl: string;
  readAt: string;
}
const READ = "2026-12-30";
export const TERMS_REFUSALS: readonly TermsRefusal[] = [
  { name: "TechCrunch", domains: ["techcrunch.com"], tosUrl: "https://techcrunch.com/rss-terms-of-use/", readAt: READ },
  { name: "PC Gamer", domains: ["pcgamer.com"], tosUrl: "https://futureplc.com/terms-and-conditions-uk/", readAt: READ },
  { name: "Xbox Wire", domains: ["news.xbox.com"], tosUrl: "https://www.microsoft.com/en-us/legal/terms-of-use", readAt: READ },
  { name: "NBC News", domains: ["nbcnews.com"], tosUrl: "https://www.nbcuniversal.com/terms", readAt: READ },
  { name: "CBS News", domains: ["cbsnews.com"], tosUrl: "https://www.cbsnews.com/terms-of-use", readAt: READ },
  { name: "France 24", domains: ["france24.com"], tosUrl: "https://www.francemediasmonde.com/legal-notice", readAt: READ },
  { name: "Euronews", domains: ["euronews.com"], tosUrl: "https://www.euronews.com/terms-and-conditions", readAt: READ },
  { name: "The Irish Times", domains: ["irishtimes.com"], tosUrl: "https://www.irishtimes.com/policy-and-terms/terms-and-conditions/", readAt: READ },
  { name: "South China Morning Post", domains: ["scmp.com"], tosUrl: "https://www.scmp.com/terms-conditions", readAt: READ },
  { name: "MyAnimeList", domains: ["myanimelist.net"], tosUrl: "https://myanimelist.net/membership/terms_of_use", readAt: READ },
  { name: "PolitiFact", domains: ["politifact.com"], tosUrl: "https://www.politifact.com/copyright/", readAt: READ },
  { name: "Full Fact", domains: ["fullfact.org"], tosUrl: "https://fullfact.org/terms-and-conditions/", readAt: READ },
  { name: "EurekAlert!", domains: ["eurekalert.org"], tosUrl: "https://www.eurekalert.org/termsAndConditions", readAt: READ },
  { name: "The Intercept", domains: ["theintercept.com"], tosUrl: "https://theintercept.com/terms-use/", readAt: READ },
];

/** The refusal covering a website name, including its subdomains. */
export function termsRefusal(host: string): TermsRefusal | null {
  const h = host.toLowerCase().replace(/^www\./, "");
  return TERMS_REFUSALS.find((r) => r.domains.some((d) => h === d || h.endsWith(`.${d}`))) ?? null;
}
