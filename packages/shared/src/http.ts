/** Security headers and CORS helpers shared by the Worker (PRJ-6113). */

export interface SecurityHeaderOptions {
  allowedOrigins?: string;
  reportOnly?: boolean;
}

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'";

export function securityHeaders(opts: SecurityHeaderOptions = {}): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  };
  headers[opts.reportOnly ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy"] = CSP;
  return headers;
}

/** Returns CORS headers for an allowed origin; never reflects unknown origins. */
export function corsHeaders(origin: string | null, allowedOriginsCsv: string | undefined): Record<string, string> {
  const defaults = ["http://localhost:5173", "http://127.0.0.1:5173"];
  const allowed = new Set(
    (allowedOriginsCsv ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .concat(defaults),
  );
  if (!origin || !allowed.has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Idempotency-Key, X-Request-Id, X-BiasLens-Session",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}
