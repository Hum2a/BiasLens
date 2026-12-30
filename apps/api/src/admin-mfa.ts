/**
 * A second step for keys that can change what others see (PRJ-6201): a six-digit code from an authenticator app
 * (TOTP, RFC 6238), swapped for a session that lasts an hour.
 */
export const ADMIN_MFA_VERSION = "admin-mfa-v1";
export const ADMIN_SESSION_MINUTES = 60;
/** Scopes that need the second step. */
export const PRIVILEGED_SCOPES: readonly string[] = ["admin", "moderate"];

const STEP_SECONDS = 30;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export interface AdminMfaRecord {
  keyId: string;
  /** Base32, as authenticator apps expect. */
  secret: string;
  createdAt: string;
  /** Null until the first code has been checked. */
  confirmedAt: string | null;
  /** The last 30-second step used, so a code works once. */
  lastStep: number;
}

export function newMfaSecret(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((b) => BASE32[b & 31]).join("");
}

function base32Bytes(s: string): Uint8Array<ArrayBuffer> {
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of s) {
    value = ((value << 5) | BASE32.indexOf(ch)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >> bits) & 255);
    }
  }
  return new Uint8Array(out);
}

async function hmac(hash: "SHA-1" | "SHA-256", key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

/** The code an authenticator app shows for this 30-second step. */
export async function totpCode(secret: string, step: number): Promise<string> {
  const msg = new Uint8Array(8);
  new DataView(msg.buffer).setBigUint64(0, BigInt(step));
  const h = await hmac("SHA-1", base32Bytes(secret), msg);
  const o = h[h.length - 1]! & 15;
  const n = ((h[o]! & 127) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, "0");
}

export const totpStep = (now: Date) => Math.floor(now.getTime() / 1000 / STEP_SECONDS);

/** The step the code belongs to, or null. Allows a clock that is up to 30 seconds out, and never a code already used. */
export async function matchTotp(secret: string, code: string, now: Date, lastStep: number): Promise<number | null> {
  const wanted = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(wanted)) return null;
  for (const step of [totpStep(now), totpStep(now) - 1, totpStep(now) + 1]) {
    if (step > lastStep && sameText(await totpCode(secret, step), wanted)) return step;
  }
  return null;
}

/** Takes the same time wherever the first difference is. */
function sameText(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return diff === 0;
}

async function sign(mfa: AdminMfaRecord, expires: number): Promise<string> {
  const enc = new TextEncoder();
  const mac = await hmac("SHA-256", enc.encode(`${ADMIN_MFA_VERSION}:${mfa.secret}`), enc.encode(`${mfa.keyId}:${expires}`));
  return [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Works only together with the key it was made for, and stops working if that key's second step is reset. */
export async function makeAdminSession(mfa: AdminMfaRecord, now: Date): Promise<{ session: string; expiresAt: string }> {
  const expires = now.getTime() + ADMIN_SESSION_MINUTES * 60_000;
  return { session: `${expires}.${await sign(mfa, expires)}`, expiresAt: new Date(expires).toISOString() };
}

export async function validAdminSession(mfa: AdminMfaRecord, session: string, now: Date): Promise<boolean> {
  const [expires, mac] = session.split(".");
  if (!mac || !/^\d+$/.test(expires ?? "") || Number(expires) <= now.getTime()) return false;
  return sameText(await sign(mfa, Number(expires)), mac);
}

/** The address an authenticator app reads from a QR code, or opens on a phone. */
export const otpauthUri = (secret: string, agent: string) => `otpauth://totp/BiasLens:${encodeURIComponent(agent)}?secret=${secret}&issuer=BiasLens`;
