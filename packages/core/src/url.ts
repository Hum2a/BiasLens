const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "ref_src",
  "ref_url",
  "cmpid",
  "ito",
  "guccounter",
  "ocid",
  "smid",
  "spm",
  "sr_share",
  "at_medium",
  "at_campaign",
  "at_custom1",
  "at_custom2",
  "at_custom3",
  "at_custom4",
]);

/** Canonicalise a URL for article identity (PRJ-5616). Returns null for non-http(s) URLs. */
export function canonicalizeUrl(raw: string): string | null {
  let input = raw.trim();
  if (!input) return null;
  if (input.startsWith("//")) input = "https:" + input;
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;

  let host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("www.")) host = host.slice(4);
  // Strip common AMP subdomains / hosts.
  host = host.replace(/^amp\./, "");
  const port = u.port && !((u.protocol === "http:" && u.port === "80") || (u.protocol === "https:" && u.port === "443")) ? `:${u.port}` : "";

  let pathname = u.pathname || "/";
  pathname = pathname.replace(/\/{2,}/g, "/");
  // AMP / print suffixes on path
  pathname = pathname.replace(/\/amp\/?$/i, "/").replace(/\.amp$/i, "");
  pathname = pathname.replace(/\/print\/?$/i, "/").replace(/\.print$/i, "");
  // Trailing slash except root
  if (pathname.length > 1) pathname = pathname.replace(/\/+$/, "");
  if (!pathname.startsWith("/")) pathname = "/" + pathname;

  const params = new URLSearchParams(u.search);
  const kept: [string, string][] = [];
  for (const [k, v] of params.entries()) {
    const lk = k.toLowerCase();
    if (lk.startsWith("utm_") || TRACKING_PARAMS.has(lk)) continue;
    if (lk === "output" && v === "1") continue; // print/amp variant
    kept.push([k, v]);
  }
  kept.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const search = kept.length ? "?" + kept.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&") : "";

  return `${u.protocol}//${host}${port}${pathname}${search}`;
}

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password;
  } catch {
    return false;
  }
}
