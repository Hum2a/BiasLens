import type { Feed, FeedKind, Publisher, SourceRegistry } from "@biaslens/shared";
import { FeedParseError, FeedSecurityError, decodeXmlEntities } from "./rss";
import { checkSafeUrl } from "./http";

export interface OpmlOutline {
  text: string;
  title?: string;
  type?: string;
  xmlUrl: string;
  htmlUrl?: string;
  category?: string;
}

export interface ParsedOpml {
  title: string;
  outlines: OpmlOutline[];
  /** Outlines without xmlUrl that were treated as grouping folders. */
  folders: string[];
}

function getAttr(tagText: string, attr: string): string | undefined {
  const rx = new RegExp(`\\b${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const m = tagText.match(rx);
  return m ? decodeXmlEntities(m[1] ?? m[2] ?? "").trim() : undefined;
}

function escapeXmlAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Parse OPML 1.0/2.0 subscription lists into outlines carrying an xmlUrl (PRJ-5504). */
export function parseOpml(xml: string): ParsedOpml {
  if (typeof xml !== "string" || !xml.trim()) throw new FeedParseError("Empty OPML");
  if (/<!DOCTYPE/i.test(xml) || /<!ENTITY/i.test(xml) || /<!ELEMENT/i.test(xml) || /<!ATTLIST/i.test(xml)) {
    throw new FeedSecurityError("XML DTD/ENTITY declarations are forbidden");
  }
  const cleaned = xml.replace(/<!--[\s\S]*?-->/g, "").replace(/<\?[\s\S]*?\?>/g, "");
  if (!/<opml[\s>]/i.test(cleaned)) throw new FeedParseError("Not an OPML document");
  const titleMatch = cleaned.match(/<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeXmlEntities(titleMatch[1]).trim().slice(0, 200) : "";
  const outlines: OpmlOutline[] = [];
  const folders: string[] = [];
  const stack: string[] = [];
  const tagRx = /<outline\b([^>]*?)(\/?)>|<\/outline>/gi;
  let m: RegExpExecArray | null;
  while ((m = tagRx.exec(cleaned))) {
    if (m[0].toLowerCase() === "</outline>") {
      stack.pop();
      continue;
    }
    const attrs = m[1] ?? "";
    const selfClosing = m[2] === "/";
    const text = getAttr(attrs, "text") ?? getAttr(attrs, "title") ?? "";
    const xmlUrl = getAttr(attrs, "xmlUrl") ?? getAttr(attrs, "xmlurl");
    if (xmlUrl) {
      let htmlUrl = getAttr(attrs, "htmlUrl") ?? getAttr(attrs, "htmlurl");
      if (htmlUrl && !/^https?:\/\//i.test(htmlUrl)) htmlUrl = undefined;
      outlines.push({
        text: text.slice(0, 200),
        title: getAttr(attrs, "title")?.slice(0, 200),
        type: getAttr(attrs, "type")?.toLowerCase(),
        xmlUrl,
        htmlUrl,
        category: getAttr(attrs, "category") ?? stack.filter(Boolean).join(" / ") ?? undefined,
      });
    } else if (text) {
      const label = text.slice(0, 120);
      if (!folders.includes(label)) folders.push(label);
      if (!selfClosing) stack.push(label);
    } else if (!selfClosing) {
      stack.push("");
    }
  }
  // De-duplicate by xmlUrl preserving order.
  const seen = new Set<string>();
  const deduped = outlines.filter((o) => {
    const k = o.xmlUrl.trim();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { title, outlines: deduped, folders };
}

export function buildOpml(title: string, outlines: OpmlOutline[]): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    "  <head>",
    `    <title>${escapeXmlAttr(title)}</title>`,
    "  </head>",
    "  <body>",
  ];
  for (const o of outlines) {
    const attrs = [`text="${escapeXmlAttr(o.text)}"`, `title="${escapeXmlAttr(o.title ?? o.text)}"`, `type="${escapeXmlAttr(o.type ?? "rss")}"`, `xmlUrl="${escapeXmlAttr(o.xmlUrl)}"`];
    if (o.htmlUrl) attrs.push(`htmlUrl="${escapeXmlAttr(o.htmlUrl)}"`);
    if (o.category) attrs.push(`category="${escapeXmlAttr(o.category)}"`);
    lines.push(`    <outline ${attrs.join(" ")} />`);
  }
  lines.push("  </body>", "</opml>", "");
  return lines.join("\n");
}

/** Export registry feeds as an OPML subscription bundle (enabled feeds by default) (PRJ-5504). */
export function registryToOpml(registry: SourceRegistry, opts: { includeDisabled?: boolean; title?: string } = {}): string {
  const pubById = new Map(registry.publishers.map((p) => [p.id, p]));
  const outlines: OpmlOutline[] = [];
  for (const f of registry.feeds) {
    if (!f.enabled && !opts.includeDisabled) continue;
    const pub = pubById.get(f.sourceId);
    const name = pub?.name ?? f.sourceId;
    const kind = f.kind === "gdelt" || f.kind === "guardian" ? "rss" : f.kind;
    const category = [pub?.region, pub?.ownershipType].filter(Boolean).join(" · ") || undefined;
    outlines.push({
      text: `${name} (${f.region})${f.enabled ? "" : " [disabled]"}`,
      title: `${name} — ${f.id}`,
      type: kind,
      xmlUrl: f.url,
      htmlUrl: pub?.homepage,
      category: category ? `${category} / ${pub?.verticals?.[0] ?? "general"}` : undefined,
    });
  }
  return buildOpml(opts.title ?? `BiasLens sources (${outlines.length} feeds)`, outlines);
}

export interface OpmlImportResult {
  feeds: Feed[];
  publishers: Publisher[];
  known: { xmlUrl: string; feedId: string }[];
  rejected: { xmlUrl?: string; text?: string; reason: string }[];
}

function hostSlug(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();
  } catch {
    return "unknown";
  }
}

function normalizeUrlKey(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}`.toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}

/**
 * Turn parsed OPML outlines into draft registry feeds (PRJ-5504).
 * New sources are imported DISABLED with metadata-only rights defaults; an operator must
 * still complete the legal/robots onboarding checklist before enabling them.
 */
export function outlinesToRegistryFeeds(parsed: ParsedOpml, registry: SourceRegistry): OpmlImportResult {
  const existingByUrl = new Map(registry.feeds.map((f) => [normalizeUrlKey(f.url), f.id]));
  const hostBySource = new Map(registry.publishers.map((p) => [p.id, p]));
  const feeds: Feed[] = [];
  const publishers: Publisher[] = [];
  const known: { xmlUrl: string; feedId: string }[] = [];
  const rejected: { xmlUrl?: string; text?: string; reason: string }[] = [];
  const usedSourceIds = new Set(registry.publishers.map((p) => p.id));
  const usedFeedIds = new Set(registry.feeds.map((f) => f.id));
  for (const o of parsed.outlines) {
    const xmlUrl = o.xmlUrl.trim();
    if (!/^https?:\/\//i.test(xmlUrl)) {
      rejected.push({ xmlUrl, text: o.text, reason: "non-http url" });
      continue;
    }
    const unsafe = checkSafeUrl(xmlUrl);
    if (unsafe) {
      rejected.push({ xmlUrl, text: o.text, reason: unsafe });
      continue;
    }
    const knownId = existingByUrl.get(normalizeUrlKey(xmlUrl));
    if (knownId) {
      known.push({ xmlUrl, feedId: knownId });
      continue;
    }
    const host = hostSlug(xmlUrl);
    let sourceId = host;
    let n = 2;
    while (usedSourceIds.has(sourceId) && !(feeds.length && feeds[feeds.length - 1].sourceId === sourceId)) {
      sourceId = `${host}-${n++}`;
    }
    // Reuse the publisher draft if this import already created it for the same host.
    let pub = publishers.find((p) => p.id === sourceId) ?? hostBySource.get(sourceId);
    if (!pub) {
      const name = (o.title || o.text || host).slice(0, 120);
      pub = {
        id: sourceId,
        name,
        homepage: o.htmlUrl ?? new URL(xmlUrl).origin,
        ownership: "Unknown (OPML import — verify before enabling)",
        ownershipType: "unknown",
        region: "GLOBAL",
        language: "en",
        verticals: ["general"],
        trustTier: 3,
        attributionText: name,
        notes: "Imported from OPML; disabled pending legal/robots review.",
      } as unknown as Publisher;
      publishers.push(pub);
      usedSourceIds.add(sourceId);
    }
    let feedId = `${sourceId}-opml`;
    let fn = 2;
    while (usedFeedIds.has(feedId)) feedId = `${sourceId}-opml-${fn++}`;
    usedFeedIds.add(feedId);
    const kind: FeedKind = o.type === "json" || o.type === "atom" || o.type === "sitemap" ? o.type : "rss";
    feeds.push({
      id: feedId,
      sourceId,
      kind,
      url: xmlUrl,
      enabled: false,
      requiresKey: false,
      cadenceMinutes: 30,
      priority: 4,
      licenceStatus: "metadata_only",
      paywall: false,
      excerptLimit: 160,
      imageRights: "none",
      attributionText: pub.attributionText ?? pub.name,
      robotsStatus: "unchecked",
      region: "GLOBAL",
      language: "en",
      notes: "Imported from OPML; disabled until legal/ToS/robots checked.",
    });
    existingByUrl.set(normalizeUrlKey(xmlUrl), feedId);
  }
  return { feeds, publishers, known, rejected };
}
