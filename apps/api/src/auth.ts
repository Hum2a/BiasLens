import type { Context } from "hono";
import type { AgentProfile } from "@biaslens/shared";
import { ApiError } from "./errors";

export const ALL_SCOPES = ["stories:read", "stories:claim", "feedback:write", "handoff:write", "subscriptions:write", "moderate", "admin"] as const;

export interface ApiKeyRecord {
  id: string;
  agent: string;
  /** SHA-256 hex of the plaintext key. Never store/expose plaintext. */
  hash: string;
  /** Public prefix for lookup (first 12 chars of the key). */
  prefix: string;
  scopes: string[];
  createdAt?: string;
  expiresAt?: string | null;
  revokedAt?: string | null;
  /** Optional identity profile (name/owner/purpose/contact), PRJ-5867. */
  profile?: AgentProfile | null;
  /** Admin-assigned human-readable label (never secret), PRJ-5864. */
  label?: string | null;
}

export interface AuthContext {
  agent: string;
  /** What this request may do. Without the second step it lacks the scopes that need it (PRJ-6201). */
  scopes: string[];
  /** Set when those scopes were held back, saying what to do about it. */
  secondStep?: "enrol" | "code";
  keyId: string;
  profile?: AgentProfile | null;
  /** Set while the agent is paused or suspended for breaking the rules (PRJ-6184). It can read, and appeal. */
  blocked?: { step: "paused" | "suspended"; until: string | null };
}

export interface ApiKeyLookup {
  findApiKeyByPrefix(prefix: string): Promise<ApiKeyRecord | undefined> | ApiKeyRecord | undefined;
  /** Fallback for hashed-only API_KEYS_JSON records, whose stored prefix is not the plaintext key prefix. */
  findApiKeyByHash?(hash: string): Promise<ApiKeyRecord | undefined> | ApiKeyRecord | undefined;
  getApiKey?(id: string): Promise<ApiKeyRecord | undefined> | ApiKeyRecord | undefined;
  saveApiKey?(rec: ApiKeyRecord): Promise<void> | void;
}

const KEY_PREFIX_LEN = 12;

export async function sha256HexAsync(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Synchronous SHA-256 is available from core in Node/Workers via @noble/hashes; avoid importing here to keep auth standalone. */
export function keyPrefix(key: string): string {
  return key.slice(0, KEY_PREFIX_LEN);
}

export function generatePlaintextKey(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let out = "bl_live_";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

export async function makeApiKeyRecord(opts: { id?: string; agent: string; scopes: string[]; key?: string; hash?: string; expiresAt?: string | null; profile?: AgentProfile | null }): Promise<{ record: ApiKeyRecord; plaintext?: string }> {
  let plaintext: string | undefined;
  let hash = opts.hash;
  let prefix: string;
  if (opts.key) {
    plaintext = opts.key;
    hash = await sha256HexAsync(opts.key);
    prefix = keyPrefix(opts.key);
  } else if (hash) {
    prefix = `hash_${hash.slice(0, 7)}`;
  } else {
    plaintext = generatePlaintextKey();
    hash = await sha256HexAsync(plaintext);
    prefix = keyPrefix(plaintext);
  }
  const id = opts.id ?? `key_${hash.slice(0, 12)}`;
  return {
    record: {
      id,
      agent: opts.agent,
      hash,
      prefix,
      scopes: opts.scopes,
      createdAt: new Date().toISOString(),
      expiresAt: opts.expiresAt ?? null,
      revokedAt: null,
      profile: opts.profile ? { ...opts.profile } : null,
    },
    plaintext,
  };
}

/** Parse API_KEYS_JSON env (accepts {key} plaintext once at load or pre-hashed {hash}); never logs values. */
export async function loadApiKeysFromEnv(env: Record<string, string | undefined>): Promise<ApiKeyRecord[]> {
  const raw = env.API_KEYS_JSON;
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("API_KEYS_JSON is not valid JSON");
  }
  if (!Array.isArray(parsed)) throw new Error("API_KEYS_JSON must be an array");
  const out: ApiKeyRecord[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const it = item as Record<string, unknown>;
    const agent = typeof it.agent === "string" ? it.agent : undefined;
    if (!agent) continue;
    const scopes = Array.isArray(it.scopes) ? it.scopes.filter((s): s is string => typeof s === "string") : ["stories:read"];
    const key = typeof it.key === "string" ? it.key : undefined;
    const hash = typeof it.hash === "string" ? it.hash : undefined;
    if (!key && !hash) continue;
    const rawProfile = (it.profile && typeof it.profile === "object" ? it.profile : null) as Record<string, unknown> | null;
    const profileName = rawProfile && typeof rawProfile.name === "string" ? rawProfile.name : typeof it.name === "string" ? it.name : undefined;
    const profile: AgentProfile | null = profileName
      ? {
          name: profileName,
          ...(typeof rawProfile?.owner === "string" || typeof it.owner === "string" ? { owner: String(rawProfile?.owner ?? it.owner) } : {}),
          ...(typeof rawProfile?.purpose === "string" || typeof it.purpose === "string" ? { purpose: String(rawProfile?.purpose ?? it.purpose) } : {}),
          ...(typeof rawProfile?.contact === "string" || typeof it.contact === "string" ? { contact: String(rawProfile?.contact ?? it.contact) } : {}),
        }
      : null;
    const { record } = await makeApiKeyRecord({
      id: typeof it.id === "string" ? it.id : undefined,
      agent,
      scopes,
      key,
      hash,
      expiresAt: typeof it.expiresAt === "string" ? it.expiresAt : null,
      profile,
    });
    // Honour an explicit public prefix when present; hashed-only records are matched by hash at auth time.
    if (!key && typeof it.prefix === "string" && it.prefix.length > 0) record.prefix = it.prefix;
    if (typeof it.revokedAt === "string") record.revokedAt = it.revokedAt;
    out.push(record);
  }
  return out;
}

export async function authenticateRequest(c: Context, keys: ApiKeyLookup, now: Date = new Date()): Promise<AuthContext | null> {
  const header = c.req.header("authorization") ?? c.req.header("Authorization");
  if (!header) return null;
  const m = header.match(/^Bearer\s+(.+)$/i);
  if (!m) throw new ApiError(401, "UNAUTHORIZED", "Authorization header must be a Bearer API key");
  const token = m[1].trim();
  if (!token || token.length < 8 || token.length > 512) throw new ApiError(401, "UNAUTHORIZED", "Invalid API key");
  const prefix = keyPrefix(token);
  let rec = await keys.findApiKeyByPrefix(prefix);
  const hash = await sha256HexAsync(token);
  if ((!rec || rec.hash !== hash) && keys.findApiKeyByHash) {
    const byHash = await keys.findApiKeyByHash(hash);
    if (byHash) rec = byHash;
  }
  if (!rec || rec.revokedAt || rec.hash !== hash) throw new ApiError(401, "UNAUTHORIZED", "Invalid API key");
  if (rec.expiresAt && Date.parse(rec.expiresAt) <= now.getTime()) throw new ApiError(401, "UNAUTHORIZED", "API key expired");
  return { agent: rec.agent, scopes: rec.scopes, keyId: rec.id, profile: rec.profile ?? null };
}

export function requireAuth(auth: AuthContext | null): AuthContext {
  if (!auth) throw new ApiError(401, "UNAUTHORIZED", "This operation requires an API key", { hint: "Send Authorization: Bearer <agent key>." });
  return auth;
}

function needSecondStep(a: AuthContext): void {
  if (!a.secondStep) return;
  throw new ApiError(401, "SECOND_STEP_REQUIRED", a.secondStep === "code" ? "This key needs a code from your authenticator app" : "This key must be set up with an authenticator app first", {
    hint: a.secondStep === "code" ? "POST the code to /api/v1/admin/session, then send the session as X-BiasLens-Session." : "POST to /api/v1/admin/mfa/enrol.",
  });
}

function refuseBlocked(a: AuthContext): void {
  if (!a.blocked) return;
  throw new ApiError(403, a.blocked.step === "paused" ? "AGENT_PAUSED" : "AGENT_SUSPENDED", `This agent is ${a.blocked.step} for breaking the rules${a.blocked.until ? ` until ${a.blocked.until}` : ""}`, {
    hint: "You can still read. GET /api/v1/me/strikes says why. Appeal with POST /api/v1/me/strikes/:id/appeal.",
  });
}

/** Any key, unless its agent is paused or suspended. For calls that change something. */
export function requireWriter(auth: AuthContext | null): AuthContext {
  const a = requireAuth(auth);
  refuseBlocked(a);
  return a;
}

/** Admin only: keys, sources, switches, privacy requests. */
export function requireAdminScope(auth: AuthContext | null): AuthContext {
  const a = requireAuth(auth);
  if (!a.scopes.includes("admin")) {
    needSecondStep(a);
    throw new ApiError(403, "FORBIDDEN_SCOPE", "admin scope required");
  }
  return a;
}

export function requireScope(auth: AuthContext | null, scope: string): AuthContext {
  const a = scope === "stories:read" ? requireAuth(auth) : requireWriter(auth);
  if (!a.scopes.includes("admin") && !a.scopes.includes(scope)) {
    needSecondStep(a);
    throw new ApiError(403, "FORBIDDEN_SCOPE", `API key lacks required scope: ${scope}`, { hint: `Request a key with scope ${scope}.` });
  }
  return a;
}
