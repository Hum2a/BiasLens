/** Public, indexable outlet profile page rendered by the Worker (PRJ-5975). */
import type { BiasLensService } from "./service";

export type SourceProfile = Awaited<ReturnType<BiasLensService["sourceProfile"]>>;

export const SITE_ORIGIN = "https://biaslens.humza.website";

export const escapeHtml = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] as string);

/** Only http(s) links leave the page; anything else is shown as plain text. */
function link(url: string, text: string): string {
  return /^https?:\/\//i.test(url) ? `<a href="${escapeHtml(url)}" rel="noopener">${escapeHtml(text)}</a>` : escapeHtml(text);
}

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : "date unknown");
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

export function renderSourcePage(p: SourceProfile): string {
  const url = `${SITE_ORIGIN}/sources/${encodeURIComponent(p.id)}`;
  const description = `Who owns ${p.name}, how BiasLens estimates its lean, its recorded corrections and its recent headlines.`;
  // "<" is escaped so no outlet text can close the script element.
  const jsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    url,
    name: `${p.name} on BiasLens`,
    dateModified: p.registryUpdatedAt,
    mainEntity: { "@type": "NewsMediaOrganization", name: p.name, url: p.homepage },
  }).replace(/</g, "\\u003c");
  const facts = p.facts
    .map((f) => `<tr><th scope="row">${escapeHtml(f.label)}</th><td>${f.value === null ? "Unknown" : escapeHtml(f.value)}</td><td>${f.value === null ? "Not recorded" : `${escapeHtml(f.source)}, ${escapeHtml(day(f.asOf))}`}</td></tr>`)
    .join("");
  const ownership = p.ownershipHistory.length
    ? `<h3>Ownership history</h3><ul>${p.ownershipHistory.map((o) => `<li>${escapeHtml(o.owner)}: ${escapeHtml(o.from ?? "start date unknown")} to ${escapeHtml(o.to ?? "now")} <small>(${escapeHtml(o.source)})</small></li>`).join("")}</ul>`
    : "";
  const lean = p.leanHistory.length
    ? `<ul>${p.leanHistory.map((l) => `<li>${escapeHtml(day(l.reviewedAt))}: ${escapeHtml(signed(l.score))} <small>(${escapeHtml(l.rater)})</small></li>`).join("")}</ul>`
    : "<p>Unknown. BiasLens has no recorded estimate for this outlet.</p>";
  const corrections = p.corrections.length
    ? `<ul>${p.corrections.map((c) => `<li>${escapeHtml(day(c.publishedAt))}: ${escapeHtml(c.type)}, ${escapeHtml(c.severity)}. ${escapeHtml(c.summary)}</li>`).join("")}</ul>`
    : "<p>None recorded by BiasLens. That does not mean the outlet has published none.</p>";
  const topics = p.topics.length ? `<ul>${p.topics.map((t) => `<li>${escapeHtml(t.topic)} (${t.count})</li>`).join("")}</ul>` : "<p>Unknown. No recent stories to count.</p>";
  const headlines = p.recentHeadlines.length
    ? `<ul>${p.recentHeadlines.map((h) => `<li>${link(h.url, h.title)} <small>${escapeHtml(day(h.publishedAt))}</small></li>`).join("")}</ul>`
    : "<p>No recent headlines.</p>";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(p.name)}: ownership, lean and corrections | BiasLens</title><meta name="description" content="${escapeHtml(description)}"><link rel="canonical" href="${escapeHtml(url)}"><script type="application/ld+json">${jsonLd}</script><style>:root{color-scheme:light dark}body{font-family:system-ui,sans-serif;max-width:48rem;margin:2.5rem auto;padding:0 1rem;line-height:1.55;overflow-wrap:break-word}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:.5rem .5rem .5rem 0;border-bottom:1px solid #8886;vertical-align:top}a:focus-visible{outline:3px solid;outline-offset:2px}li{margin:.35rem 0}</style></head><body><nav><a href="/">BiasLens</a></nav><main><h1>${escapeHtml(p.name)}</h1><p>${link(p.homepage, p.homepage)}</p>${p.underReview ? "<p><strong>Stories from this outlet are hidden while we review a feed issue.</strong></p>" : ""}<h2>Identity and ownership</h2><table><thead><tr><th scope="col">Detail</th><th scope="col">Value</th><th scope="col">Source and date</th></tr></thead><tbody>${facts}</tbody></table>${ownership}<h2>Estimated lean over time</h2><p>From -100 (left) to +100 (right). ${escapeHtml(p.leanNote)}</p>${lean}<h2>Corrections and retractions</h2>${corrections}<h2>Top topics</h2><p>Counted from ${p.storyCount} ${p.storyCount === 1 ? "story" : "stories"} BiasLens currently holds.</p>${topics}<h2>Recent headlines</h2>${headlines}<h2>How this is worked out</h2><p><a href="/api/v1/lean/rubric">Lean method</a> · <a href="/api/v1/sources/${encodeURIComponent(p.id)}/reliability">Reliability criteria</a> · <a href="/api/v1/sources/${encodeURIComponent(p.id)}/profile">This page as JSON</a></p></main></body></html>`;
}

export function renderSitemap(sourceIds: string[]): string {
  const urls = ["/", "/accessibility", ...sourceIds.map((id) => `/sources/${encodeURIComponent(id)}`)];
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${escapeHtml(SITE_ORIGIN + u)}</loc></url>`).join("")}</urlset>`;
}
