/**
 * Issue an agent API key. Outputs a ready-to-store hashed record for API_KEYS_JSON and the plaintext key ONCE.
 * The plaintext key is only printed to this process's stdout; hand it to the agent over a secure channel.
 * Usage: npm run issue-key -- --agent meme-agent --scopes stories:read,stories:claim,feedback:write,handoff:write
 */
import { makeApiKeyRecord, ALL_SCOPES } from "../apps/api/src/auth";

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const agent = arg("agent");
if (!agent) {
  console.error("Usage: npm run issue-key -- --agent <agent-key> [--scopes a,b,c] [--days 90]");
  process.exit(1);
}
const scopes = (arg("scopes", "stories:read") ?? "stories:read").split(",").map((s) => s.trim()).filter(Boolean);
for (const s of scopes) {
  if (!(ALL_SCOPES as readonly string[]).includes(s)) {
    console.error(`Unknown scope: ${s}. Valid: ${ALL_SCOPES.join(", ")}`);
    process.exit(1);
  }
}
const days = Number(arg("days", "0") ?? "0");
const expiresAt = Number.isFinite(days) && days > 0 ? new Date(Date.now() + days * 86400_000).toISOString() : null;
const { record, plaintext } = await makeApiKeyRecord({ agent, scopes, expiresAt });
console.log(
  JSON.stringify(
    {
      warning: "Store plaintext in a secret manager / vault only. Do not commit or paste in chat. API_KEYS_JSON accepts {id,agent,hash,scopes,expiresAt} (plaintext not required at rest).",
      plaintextKeyOnce: plaintext,
      apiKeysJsonRecord: { id: record.id, agent: record.agent, hash: record.hash, scopes: record.scopes, expiresAt: record.expiresAt },
      prefix: record.prefix,
    },
    null,
    2,
  ),
);
