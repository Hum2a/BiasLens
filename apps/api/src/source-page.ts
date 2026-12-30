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

export type SourceComparison = Awaited<ReturnType<BiasLensService["compareSources"]>>;

const STYLE = "<style>:root{color-scheme:light dark}body{font-family:system-ui,sans-serif;max-width:60rem;margin:2.5rem auto;padding:0 1rem;line-height:1.55;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{text-align:left;padding:.6rem .6rem .6rem 0;border-bottom:1px solid #8886;vertical-align:top}th small{display:block;font-weight:400}form{display:flex;flex-wrap:wrap;gap:.75rem;align-items:end}label{display:grid;gap:.25rem;min-width:0;max-width:100%}label select{width:100%}select,button{font:inherit;min-height:44px;padding:.25rem .5rem;max-width:100%}a:focus-visible,select:focus-visible,button:focus-visible{outline:3px solid;outline-offset:2px}.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr));gap:.25rem 1.5rem}.pair p{margin:.25rem 0}ol{padding-left:1.25rem}ol>li{margin:0 0 1.25rem}</style>";

function regionName(code: string): string {
  if (code === "GLOBAL") return "Worldwide";
  try {
    return new Intl.DisplayNames(["en-GB"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

/** Two outlets side by side (PRJ-5977). A plain form, so it works without scripts and the address can be shared. */
export function renderComparePage(names: { id: string; name: string }[], c: SourceComparison | null, chosen: { a?: string; b?: string }, problem?: string): string {
  const pick = (key: "a" | "b", label: string) => `<label>${label}<select name="${key}" required><option value="">Choose an outlet</option>${names.map((n) => `<option value="${escapeHtml(n.id)}"${n.id === chosen[key] ? " selected" : ""}>${escapeHtml(n.name)}</option>`).join("")}</select></label>`;
  const title = c ? `${c.a.name} and ${c.b.name} compared` : "Compare two outlets";
  const row = (label: string, note: string, of: (o: SourceComparison["a"]) => string) => `<tr><th scope="row">${escapeHtml(label)}${note ? `<small>${escapeHtml(note)}</small>` : ""}</th><td>${of(c!.a)}</td><td>${of(c!.b)}</td></tr>`;
  const fact = (label: string) => (o: SourceComparison["a"]) => escapeHtml(o.facts.find((f) => f.label === label)?.value ?? "Unknown");
  const body = c
    ? `<h2>Side by side</h2><p>${escapeHtml(c.note)}</p><table><thead><tr><th scope="col">Measure</th><th scope="col"><a href="${escapeHtml(c.a.page)}">${escapeHtml(c.a.name)}</a></th><th scope="col"><a href="${escapeHtml(c.b.page)}">${escapeHtml(c.b.name)}</a></th></tr></thead><tbody>${[
        row("Owner", "", fact("Owner")),
        row("Region", "", (o) => escapeHtml(regionName(o.facts.find((f) => f.label === "Region")?.value ?? "Unknown"))),
        row("Estimated lean", c.metrics.lean, (o) => (o.lean ? `${escapeHtml(signed(o.lean.score))} <small>(${escapeHtml(day(o.lean.reviewedAt))})</small>` : "Unknown")),
        row("Headline wording", c.metrics.headlineWording, (o) => (o.headlineWording === null ? "No scored headlines" : escapeHtml(signed(o.headlineWording)))),
        row("Top topics", c.metrics.topics, (o) => o.topics.map((t) => `${escapeHtml(t.topic)} ${pct(t.share)}`).join("<br>") || "No recent stories"),
        row("Headlines counted", c.metrics.headlines, (o) => String(o.style?.headlines ?? 0)),
        ...(["words", "questionRate", "quoteRate", "numberRate", "loadedRate", "outrageRate", "clickbaitRate"] as const).map((k) =>
          row(c.metrics.labels[k], c.metrics[k], (o) => (o.style ? (k === "words" ? o.style.words.toFixed(1) : pct(o.style[k])) : "No recent stories")),
        ),
        row("Corrections recorded", c.metrics.corrections, (o) => String(o.correctionCount)),
      ].join("")}</tbody></table><h2>The same event, two headlines</h2>${
        c.shared.length
          ? `<p>${c.sharedCount === 1 ? "1 event was" : `${c.sharedCount} events were`} covered by both. Those with the biggest difference in tone or wording come first${c.sharedCount > c.shared.length ? `, and ${c.shared.length} are shown` : ""}.</p><ol>${c.shared.map((s) => `<li><div class="pair"><p><strong>${escapeHtml(c.a.name)}</strong><br>${link(s.a.url, s.a.title)}</p><p><strong>${escapeHtml(c.b.name)}</strong><br>${link(s.b.url, s.b.title)}</p></div><a href="${escapeHtml(s.page)}">See everyone's coverage<span style="position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden"> of ${escapeHtml(s.a.title)}</span></a></li>`).join("")}</ol>`
          : "<p>BiasLens holds no event that both outlets covered.</p>"
      }`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} | BiasLens</title><meta name="description" content="Two news outlets side by side: owner, estimated lean, topics, headline style and how each covered the same events.">${c ? `<link rel="canonical" href="${escapeHtml(SITE_ORIGIN + c.page)}">` : '<meta name="robots" content="noindex">'}${STYLE}</head><body><nav><a href="/">BiasLens</a> · <a href="/#sources">All outlets</a></nav><main><h1>${escapeHtml(title)}</h1>${problem ? `<p role="alert"><strong>${escapeHtml(problem)}</strong></p>` : ""}<form action="/sources/compare">${pick("a", "First outlet")}${pick("b", "Second outlet")}<button>Compare</button></form>${body}</main></body></html>`;
}

export function renderSitemap(sourceIds: string[]): string {
  const urls = ["/", "/accessibility", "/sources/compare", ...sourceIds.map((id) => `/sources/${encodeURIComponent(id)}`)];
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${escapeHtml(SITE_ORIGIN + u)}</loc></url>`).join("")}</urlset>`;
}
