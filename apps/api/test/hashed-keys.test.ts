import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { MemoryStore } from "../src/store";
import { makeApiKeyRecord } from "../src/auth";

describe("hashed-only API_KEYS_JSON", () => {
  it("authenticates a bearer key when the stored record has no plaintext prefix", async () => {
    const plaintext = "bl_live_hashed_only_secret_key_99";
    const { record } = await makeApiKeyRecord({
      agent: "opencode",
      scopes: ["admin", "stories:read"],
      key: plaintext,
    });
    const hashedOnly = {
      id: record.id,
      agent: record.agent,
      hash: record.hash,
      scopes: record.scopes,
      expiresAt: record.expiresAt ?? null,
    };
    const app = createApp({
      store: new MemoryStore({}),
      env: { API_KEYS_JSON: JSON.stringify([hashedOnly]), RATE_LIMIT_DISABLED: "1" },
    });
    const denied = await app.request("/api/v1/claims/mine");
    expect(denied.status).toBe(401);
    const ok = await app.request("/api/v1/claims/mine", {
      headers: { Authorization: `Bearer ${plaintext}` },
    });
    expect(ok.status).toBe(200);
  });
});
