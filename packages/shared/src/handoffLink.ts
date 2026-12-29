/** Signed, short-lived, single-purpose deep-link tokens into the meme editor (PRJ-5880). */
export const HANDOFF_LINK_VERSION = "handoff-link-v1";
export const HANDOFF_LINK_PURPOSE = "meme-editor" as const;
export const DEFAULT_HANDOFF_LINK_TTL_MINUTES = 30;
export const MAX_HANDOFF_LINK_TTL_MINUTES = 240;
/** Development-only fallback so local/test links are deterministic; production must set HANDOFF_LINK_SECRET. */
export const DEV_HANDOFF_LINK_SECRET = "biaslens-dev-handoff-link-secret-not-for-production";

export interface HandoffLinkPolicy {
  secret: string;
  ttlMinutes: number;
  devFallback: boolean;
}

export function resolveHandoffLinkPolicy(env: Record<string, string | undefined> = {}): HandoffLinkPolicy {
  const raw = Number(env.HANDOFF_LINK_TTL_MINUTES ?? "");
  const ttlMinutes = Number.isFinite(raw) && raw >= 1 && raw <= MAX_HANDOFF_LINK_TTL_MINUTES ? Math.floor(raw) : DEFAULT_HANDOFF_LINK_TTL_MINUTES;
  const configured = typeof env.HANDOFF_LINK_SECRET === "string" ? env.HANDOFF_LINK_SECRET.trim() : "";
  return {
    secret: configured || DEV_HANDOFF_LINK_SECRET,
    ttlMinutes,
    devFallback: !configured,
  };
}

export interface HandoffLinkPayload {
  v: 1;
  purpose: string;
  handoffId: string;
  briefId: string;
  iat: number;
  exp: number;
}

export interface SignedHandoffLink {
  version: string;
  purpose: string;
  token: string;
  payload: HandoffLinkPayload;
  expiresAt: string;
  ttlMinutes: number;
}

export type HandoffLinkVerifyResult =
  | { ok: true; payload: HandoffLinkPayload }
  | { ok: false; reason: "malformed" | "bad_signature" | "wrong_purpose" | "expired" | "handoff_mismatch" };

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function hmacSha256(secret: string, data: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return new Uint8Array(sig);
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function signHandoffLink(input: {
  handoffId: string;
  briefId: string;
  secret: string;
  now?: Date;
  ttlMinutes?: number;
  /** Hard upper bound (e.g. handoff expiry); link never outlives the handoff. */
  notAfter?: string | Date | null;
  purpose?: string;
}): Promise<SignedHandoffLink> {
  const now = input.now ?? new Date();
  const ttlMinutes = Math.max(1, Math.min(MAX_HANDOFF_LINK_TTL_MINUTES, Math.floor(input.ttlMinutes ?? DEFAULT_HANDOFF_LINK_TTL_MINUTES)));
  const nowSec = Math.floor(now.getTime() / 1000);
  let exp = nowSec + ttlMinutes * 60;
  if (input.notAfter) {
    const notAfterMs = typeof input.notAfter === "string" ? Date.parse(input.notAfter) : input.notAfter.getTime();
    if (Number.isFinite(notAfterMs)) exp = Math.min(exp, Math.floor(notAfterMs / 1000));
  }
  const purpose = input.purpose ?? HANDOFF_LINK_PURPOSE;
  const payload: HandoffLinkPayload = {
    v: 1,
    purpose,
    handoffId: input.handoffId,
    briefId: input.briefId,
    iat: nowSec,
    exp,
  };
  const encoded = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmacSha256(input.secret, encoded);
  return {
    version: HANDOFF_LINK_VERSION,
    purpose,
    token: `${encoded}.${bytesToBase64Url(sig)}`,
    payload,
    expiresAt: new Date(exp * 1000).toISOString(),
    ttlMinutes,
  };
}

export async function verifyHandoffLinkToken(
  token: string,
  opts: { secret: string; expectedHandoffId?: string; expectedPurpose?: string; now?: Date },
): Promise<HandoffLinkVerifyResult> {
  if (typeof token !== "string" || !token.includes(".")) return { ok: false, reason: "malformed" };
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "malformed" };
  const [encoded, sigPart] = parts;
  if (!/^[A-Za-z0-9_-]+$/.test(encoded) || !/^[A-Za-z0-9_-]+$/.test(sigPart)) return { ok: false, reason: "malformed" };
  const providedSig = base64UrlToBytes(sigPart);
  if (!providedSig) return { ok: false, reason: "malformed" };
  const expectedSig = await hmacSha256(opts.secret, encoded);
  if (!constantTimeEqual(providedSig, expectedSig)) return { ok: false, reason: "bad_signature" };
  const payloadBytes = base64UrlToBytes(encoded);
  if (!payloadBytes) return { ok: false, reason: "malformed" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const p = parsed as Partial<HandoffLinkPayload> | null;
  if (!p || p.v !== 1 || typeof p.purpose !== "string" || typeof p.handoffId !== "string" || typeof p.briefId !== "string" || typeof p.iat !== "number" || typeof p.exp !== "number") {
    return { ok: false, reason: "malformed" };
  }
  const payload = p as HandoffLinkPayload;
  if (payload.purpose !== (opts.expectedPurpose ?? HANDOFF_LINK_PURPOSE)) return { ok: false, reason: "wrong_purpose" };
  if (opts.expectedHandoffId && payload.handoffId !== opts.expectedHandoffId) return { ok: false, reason: "handoff_mismatch" };
  const now = opts.now ?? new Date();
  if (payload.exp * 1000 <= now.getTime()) return { ok: false, reason: "expired" };
  return { ok: true, payload };
}

export function buildHandoffLinkUrl(base: string, handoffId: string, token: string): string {
  const cleanBase = String(base ?? "").trim().replace(/[?&]+$/, "");
  const sep = cleanBase.includes("?") ? "&" : "?";
  return `${cleanBase}${sep}handoff=${encodeURIComponent(handoffId)}&token=${encodeURIComponent(token)}`;
}
