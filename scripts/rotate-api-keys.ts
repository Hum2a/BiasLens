/**
 * Rotate BiasLens agent API keys and update Cloudflare Worker secret API_KEYS_JSON.
 * Never prints plaintext keys to stdout; writes each rotated plaintext key to a chmod-600
 * file in --out-dir (for immediate secure handoff into a vault) and pushes ONLY hashed
 * records to Cloudflare via `wrangler secret put API_KEYS_JSON`.
 *
 * Usage:
 *   npm run rotate:api-keys -- --days 90 --out-dir /tmp/biaslens-keys
 *   npm run rotate:api-keys -- --days 90 --dry-run
 */
import { mkdirSync, writeFileSync, rmSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { makeApiKeyRecord, ALL_SCOPES } from "../apps/api/src/auth";

interface AgentSpec {
  agent: string;
  vaultName: string;
  scopes: string[];
}

const DEFAULT_AGENTS: AgentSpec[] = [
  {
    agent: "meme-agent",
    vaultName: "BIASLENS_MEME_AGENT_KEY",
    scopes: ["stories:read", "stories:claim", "feedback:write", "handoff:write"],
  },
  {
    agent: "research-agent",
    vaultName: "BIASLENS_RESEARCH_AGENT_KEY",
    scopes: ["stories:read"],
  },
  {
    agent: "opencode",
    vaultName: "BIASLENS_ADMIN_KEY",
    scopes: ["admin", "stories:read"],
  },
];

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

async function main() {
  const days = Number(arg("days", "90") ?? "90");
  const dryRun = hasFlag("dry-run");
  const outDir = arg("out-dir");
  const onlyAgent = arg("agent");

  if (!dryRun && !outDir) {
    console.error("Refusing to rotate without --out-dir: plaintext keys must be written to chmod-600 files for vault handoff, never printed.");
    process.exit(1);
  }

  const specs = onlyAgent
    ? DEFAULT_AGENTS.filter((a) => a.agent === onlyAgent)
    : DEFAULT_AGENTS;
  if (specs.length === 0) {
    console.error(`Unknown --agent "${onlyAgent}". Known: ${DEFAULT_AGENTS.map((a) => a.agent).join(", ")}`);
    process.exit(1);
  }

  for (const spec of specs) {
    for (const s of spec.scopes) {
      if (!(ALL_SCOPES as readonly string[]).includes(s)) {
        console.error(`Unknown scope: ${s}`);
        process.exit(1);
      }
    }
  }

  const expiresAt = Number.isFinite(days) && days > 0
    ? new Date(Date.now() + days * 86400_000).toISOString()
    : null;

  const records: Array<{
    id: string;
    agent: string;
    hash: string;
    scopes: string[];
    expiresAt: string | null;
  }> = [];

  if (!dryRun && outDir) {
    mkdirSync(outDir, { recursive: true, mode: 0o700 });
  }

  for (const spec of specs) {
    const { record, plaintext } = await makeApiKeyRecord({
      agent: spec.agent,
      scopes: spec.scopes,
      expiresAt,
    });
    records.push({
      id: record.id,
      agent: record.agent,
      hash: record.hash,
      scopes: record.scopes,
      expiresAt: record.expiresAt,
    });
    if (!dryRun && outDir) {
      const target = join(outDir, spec.vaultName);
      writeFileSync(target, plaintext, { mode: 0o600 });
      chmodSync(target, 0o600);
    }
  }

  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          count: records.length,
          agents: records.map((r) => ({ id: r.id, agent: r.agent, scopes: r.scopes, expiresAt: r.expiresAt })),
        },
        null,
        2,
      ),
    );
    return;
  }

  const tmpPath = join(outDir ?? "/tmp", `.api-keys-json-${process.pid}.json`);
  try {
    writeFileSync(tmpPath, JSON.stringify(records), { mode: 0o600 });
    chmodSync(tmpPath, 0o600);
    const put = spawnSync(
      "npx",
      ["wrangler", "secret", "put", "API_KEYS_JSON", "--config", "apps/api/wrangler.toml"],
      {
        input: JSON.stringify(records),
        stdio: ["pipe", "inherit", "inherit"],
        env: process.env,
      },
    );
    if (put.status !== 0) {
      console.error(`wrangler secret put API_KEYS_JSON failed with status ${put.status}`);
      process.exit(put.status ?? 1);
    }
  } finally {
    rmSync(tmpPath, { force: true });
  }

  console.log(
    JSON.stringify(
      {
        rotated: true,
        count: records.length,
        agents: records.map((r) => ({ id: r.id, agent: r.agent, scopes: r.scopes, expiresAt: r.expiresAt })),
        outDir: outDir ?? null,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
