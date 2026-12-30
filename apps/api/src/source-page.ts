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

function leanWords(w: SourceProfile["headlineWording"]["leanWords"]): string {
  const n = w.left + w.right;
  return `Words our method links to the left or right were found in ${n} of ${w.headlines} headlines${n ? ` (${w.left} left, ${w.right} right)` : ""}${n < 30 ? ". That is too few to say how its wording leans" : ""}.`;
}

/** Loaded words over time: a chart, then the same numbers as a table (PRJ-5976). */
export function renderWordingChart(w: SourceProfile["headlineWording"]): string {
  const { points, events, period } = w;
  if (!points.length) return "<p>No headlines to count yet.</p>";
  const W = 640, H = 250, L = 46, R = 14, T = 26, B = 30;
  const time = (iso: string) => Date.parse(iso.slice(0, 10));
  const first = time(points[0]!.from);
  const last = Math.max(time(points.at(-1)!.from), first + 86_400_000);
  const x = (iso: string) => L + ((time(iso) - first) / (last - first)) * (W - L - R);
  // Days with few headlines have a huge range. They must not flatten the rest, so the chart is fitted to the fuller days.
  const full = points.filter((p) => p.headlines >= 20);
  const top = [10, 25, 50].find((n) => (full.length ? full : points).every((p) => p.high <= n)) ?? 100;
  const y = (n: number) => T + ((top - Math.min(n, top)) / top) * (H - T - B);
  const at = (iso: string, n: number) => `${x(iso).toFixed(1)},${y(n).toFixed(1)}`;
  // Events before the first headline are listed under the chart but have no place on it.
  const shown = events.map((e, i) => ({ ...e, n: i + 1 })).filter((e) => time(e.date) >= first && time(e.date) <= last);
  const step = Math.ceil(points.length / 6);
  const range = (p: (typeof points)[number]) => `${p.low}% to ${p.high}%`;
  const chart = `<svg class="drift" viewBox="0 0 ${W} ${H}" role="img" aria-label="Share of headlines with loaded words by ${period}, ${points[0]!.from} to ${points.at(-1)!.to}. The numbers are in the table below.">${[top, top / 2, 0]
    .map((n) => `<line x1="${L}" x2="${W - R}" y1="${y(n)}" y2="${y(n)}" stroke="currentColor" stroke-opacity="${n ? 0.2 : 0.5}"/><text x="${L - 6}" y="${y(n) + 4}" text-anchor="end">${n}%</text>`)
    .join("")}${points.length > 1 ? `<polygon class="band" points="${[...points.map((p) => at(p.from, p.high)), ...[...points].reverse().map((p) => at(p.from, p.low))].join(" ")}"/><polyline class="mean" points="${points.map((p) => at(p.from, p.share)).join(" ")}"/>` : ""}${points
    .map((p, i) => `<line class="range" x1="${x(p.from)}" x2="${x(p.from)}" y1="${y(p.high)}" y2="${y(p.low)}"/><circle cx="${x(p.from)}" cy="${y(p.share)}" r="4"/>${i % step === 0 ? `<text x="${x(p.from)}" y="${H - 8}" text-anchor="${i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}">${p.from.slice(5)}</text>` : ""}`)
    .join("")}${shown.map((e) => `<line class="event" x1="${x(e.date)}" x2="${x(e.date)}" y1="${T}" y2="${H - B}"/><text x="${x(e.date)}" y="${T - 8}" text-anchor="middle">${e.n}</text>`).join("")}</svg>`;
  const list = events.length
    ? `<h3>What happened when</h3><ol>${events.map((e) => `<li>${escapeHtml(day(e.date))}: ${escapeHtml(e.text)} <small>(${e.sourceUrl ? link(e.sourceUrl, e.source) : escapeHtml(e.source)})</small></li>`).join("")}</ol>${shown.length < events.length ? "<p>Numbers without a mark on the chart fall outside its dates.</p>" : ""}`
    : "<p>No ownership change, major correction or rating is recorded for these dates.</p>";
  return `${chart}<p>The shaded band is the likely range for the share. It is wider when there are fewer headlines${points.some((p) => p.high > top) ? ", and is cut off at the top of the chart" : ""}.</p>${list}<details><summary>Table of these numbers</summary><table><thead><tr><th scope="col">${period === "week" ? "Week from" : "Day"}</th><th scope="col">With loaded words</th><th scope="col">Likely range</th><th scope="col">Headlines</th></tr></thead><tbody>${points.map((p) => `<tr><th scope="row">${p.from}</th><td>${p.loaded} (${p.share}%)</td><td>${range(p)}</td><td>${p.headlines}</td></tr>`).join("")}</tbody></table></details>`;
}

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
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(p.name)}: ownership, lean and corrections | BiasLens</title><meta name="description" content="${escapeHtml(description)}"><link rel="canonical" href="${escapeHtml(url)}"><script type="application/ld+json">${jsonLd}</script><style>:root{color-scheme:light dark}body{font-family:system-ui,sans-serif;max-width:48rem;margin:2.5rem auto;padding:0 1rem;line-height:1.55;overflow-wrap:break-word}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:.5rem .5rem .5rem 0;border-bottom:1px solid #8886;vertical-align:top}a:focus-visible{outline:3px solid;outline-offset:2px}li{margin:.35rem 0}.drift{width:100%;height:auto;font-size:12px}.drift text{fill:currentColor}.drift .band{fill:#0f766e;fill-opacity:.22}.drift .mean{fill:none;stroke:#0d9488;stroke-width:2.5}.drift .range{stroke:#0d9488;stroke-opacity:.55;stroke-width:2}.drift circle{fill:#0d9488}.drift .event{stroke:currentColor;stroke-dasharray:3 3}summary{min-height:24px;cursor:pointer}@media(max-width:30rem){.drift{font-size:18px}}</style></head><body><nav><a href="/">BiasLens</a></nav><main><h1>${escapeHtml(p.name)}</h1><p>${link(p.homepage, p.homepage)}</p>${p.underReview ? "<p><strong>Stories from this outlet are hidden while we review a feed issue.</strong></p>" : ""}<h2>Identity and ownership</h2><table><thead><tr><th scope="col">Detail</th><th scope="col">Value</th><th scope="col">Source and date</th></tr></thead><tbody>${facts}</tbody></table>${ownership}<h2>Estimated lean over time</h2><p>From -100 (left) to +100 (right). ${escapeHtml(p.leanNote)}</p>${lean}<h2>Loaded words over time</h2><p>The share of this outlet's headlines with words that judge, such as “slams” or “shocking”, outside quotation marks. Fixed rules find them and miss many. It moves with the news as well as with the outlet. We do not record changes of editor.</p><p>${leanWords(p.headlineWording.leanWords)}</p>${renderWordingChart(p.headlineWording)}<h2>Corrections and retractions</h2>${corrections}<h2>Top topics</h2><p>Counted from ${p.storyCount} ${p.storyCount === 1 ? "story" : "stories"} BiasLens currently holds.</p>${topics}<h2>Recent headlines</h2>${headlines}<h2>How this is worked out</h2><p><a href="/api/v1/lean/rubric">Lean method</a> · <a href="/api/v1/sources/${encodeURIComponent(p.id)}/reliability">Reliability criteria</a> · <a href="/api/v1/sources/${encodeURIComponent(p.id)}/profile">This page as JSON</a></p></main></body></html>`;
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
        row("Headline wording", c.metrics.headlineWording, (o) => (o.headlineWording === null ? "No left or right wording found" : `${escapeHtml(signed(o.headlineWording.average))} <small>(only ${o.headlineWording.headlines} ${o.headlineWording.headlines === 1 ? "headline" : "headlines"} had any)</small>`)),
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

/** The app's page with a title and description about one story, for link previews (PRJ-5954). */
export function storyPage(index: string, b: Pick<Briefing, "clusterId" | "headline" | "outletCount" | "wording" | "rows">): string {
  const url = `${SITE_ORIGIN}/story/${encodeURIComponent(b.clusterId)}`;
  const scores = b.rows.map((r) => r.wording).filter((n): n is number => n !== null);
  const wording = scores.length > 1 ? ` Headline wording runs from ${signed(Math.min(...scores))} to ${signed(Math.max(...scores))} on a scale from -100 (left) to +100 (right).` : "";
  const about = `${b.outletCount} ${b.outletCount === 1 ? "outlet" : "outlets"} side by side.${wording && `${wording} An estimate, not a verdict.`}`;
  const set: Record<string, string> = { "og:title": b.headline, "twitter:title": b.headline, "og:description": about, "twitter:description": about, description: about, "og:url": url, "og:type": "article", robots: "noindex,follow" };
  return index
    .replace(/<meta (property|name)="([^"]+)" content="[^"]*" \/>/g, (tag, kind, name) => (Object.hasOwn(set, name) ? `<meta ${kind}="${name}" content="${escapeHtml(set[name])}" />` : tag))
    .replace(/<link rel="canonical" href="[^"]*" \/>/, () => `<link rel="canonical" href="${escapeHtml(url)}" />`)
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(b.headline)} | BiasLens</title>`);
}

export type Briefing = Awaited<ReturnType<BiasLensService["clusterBriefing"]>>;

const utc = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;
const METHOD = "Wording is an automatic estimate of how a headline leans, from -100 (left) to +100 (right). \"None found\" means no words pointed either way, which is not the same as centre. It is not a verdict on the outlet or the facts. BiasLens keeps headlines, links and short summaries, not full articles.";

/** A plain page made for paper or "Save as PDF" (PRJ-5957). */
export function renderBriefing(b: Briefing): string {
  const rows = b.rows.map((r) => `<tr><td>${escapeHtml(r.outlet)}</td><td>${escapeHtml(r.headline)}<br><a href="${escapeHtml(r.url)}">${escapeHtml(r.url)}</a></td><td>${r.publishedAt ? escapeHtml(utc(r.publishedAt)) : `Not given. Seen ${escapeHtml(utc(r.seenAt))}`}</td><td>${r.wording === null ? "None found" : escapeHtml(signed(r.wording))}</td></tr>`).join("");
  const changes = b.changes.map((c) => `<li>${escapeHtml(utc(c.at))}, ${escapeHtml(c.sourceName)}: ${c.was ? `"${escapeHtml(c.was)}" became "${escapeHtml(c.headline)}"` : escapeHtml(c.headline)}${c.reasons.length ? `. ${escapeHtml(c.reasons.join(". "))}` : ""}</li>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Briefing: ${escapeHtml(b.headline)} | BiasLens</title><style>body{font-family:system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;line-height:1.5;color:#111;background:#fff;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{text-align:left;vertical-align:top;padding:.5rem .5rem .5rem 0;border-bottom:1px solid #999}th:nth-child(1){width:18%}th:nth-child(3){width:19%}th:nth-child(4){width:12%}td a{font-size:.85em}a{color:#0b4f8a}thead{display:table-header-group}tr,li{break-inside:avoid}@page{margin:16mm}@media screen and (max-width:600px){thead{position:absolute;clip-path:inset(50%)}table,tbody,tr,td{display:block}tr{border-bottom:1px solid #999;padding:.5rem 0}td{border:0;padding:.1rem 0}td:nth-child(4)::before{content:"Wording: "}}@media print{body{margin:0;padding:0;max-width:none;font-size:10pt}nav{display:none}}</style></head><body><nav><a href="/?cluster=${encodeURIComponent(b.clusterId)}">Back to the story</a> · <a href="/api/v1/clusters/${encodeURIComponent(b.clusterId)}/briefing.md" download>Download as Markdown</a> · To save a PDF, print this page and choose "Save as PDF".</nav><main><h1>${escapeHtml(b.headline)}</h1><p>${b.rows.length} ${b.rows.length === 1 ? "report" : "reports"} from ${b.outletCount} ${b.outletCount === 1 ? "outlet" : "outlets"}, oldest first.${b.wording.middle === null ? "" : ` Middle wording estimate ${escapeHtml(signed(b.wording.middle))}, spread ${b.wording.spread}.`} Made ${escapeHtml(utc(b.generatedAt))}.</p><table><thead><tr><th scope="col">Outlet</th><th scope="col">Headline and link</th><th scope="col">Published</th><th scope="col">Wording</th></tr></thead><tbody>${rows}</tbody></table><h2>Headline changes and corrections</h2>${changes ? `<ul>${changes}</ul>` : "<p>None recorded.</p>"}<h2>How to read this</h2><p>${METHOD} Method: ${SITE_ORIGIN}/#methodology</p><p>Source: BiasLens, ${SITE_ORIGIN}/?cluster=${escapeHtml(b.clusterId)}</p></main></body></html>`;
}

/** Headlines are other people's text, so anything Markdown or HTML would act on is escaped. */
const md = (t: string) => t.replace(/\s+/g, " ").replace(/[\\`*_{}[\]<>|#]/g, "\\$&");

export function briefingMarkdown(b: Briefing): string {
  const lines = [
    `# ${md(b.headline)}`,
    "",
    `${b.rows.length} ${b.rows.length === 1 ? "report" : "reports"} from ${b.outletCount} ${b.outletCount === 1 ? "outlet" : "outlets"}, oldest first.${b.wording.middle === null ? "" : ` Middle wording estimate ${signed(b.wording.middle)}, spread ${b.wording.spread}.`} Made ${utc(b.generatedAt)}.`,
    "",
    "## Coverage",
    "",
    "| Outlet | Headline | Published | Wording |",
    "| --- | --- | --- | --- |",
    ...b.rows.map((r) => `| ${md(r.outlet)} | [${md(r.headline)}](<${encodeURI(decodeURI(r.url)).replace(/[<>|]/g, "")}>) | ${r.publishedAt ? utc(r.publishedAt) : `Not given. Seen ${utc(r.seenAt)}`} | ${r.wording === null ? "None found" : signed(r.wording)} |`),
    "",
    "## Headline changes and corrections",
    "",
    ...(b.changes.length ? b.changes.map((c) => `- ${utc(c.at)}, ${md(c.sourceName)}: ${c.was ? `"${md(c.was)}" became "${md(c.headline)}"` : md(c.headline)}`) : ["None recorded."]),
    "",
    "## How to read this",
    "",
    METHOD,
    "",
    `Method: <${SITE_ORIGIN}/#methodology>`,
    "",
    `Source: BiasLens, <${SITE_ORIGIN}/?cluster=${b.clusterId}>`,
  ];
  return `${lines.join("\n")}\n`;
}

export function renderSitemap(sourceIds: string[]): string {
  const urls = ["/", "/accessibility", "/sources/compare", ...sourceIds.map((id) => `/sources/${encodeURIComponent(id)}`)];
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${escapeHtml(SITE_ORIGIN + u)}</loc></url>`).join("")}</urlset>`;
}
