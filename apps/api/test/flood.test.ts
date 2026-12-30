import { describe, expect, it } from "vitest";
import { createSandbox } from "../src/sandbox";

describe("one caller flooding (PRJ-5835)", () => {
  it("is stopped, while another caller carries on", async () => {
    const { req, keys } = await createSandbox({ env: { RATE_LIMIT_DISABLED: "0" } });
    const seen: number[] = [];
    for (let i = 0; i < 130; i++) seen.push((await req("POST", "/api/v1/rank", { key: keys.agent, body: {} })).status);
    expect(seen[0]).toBe(200);
    expect(seen.at(-1)).toBe(429);
    expect((await req("POST", "/api/v1/rank", { key: keys.other, body: {} })).status).toBe(200);
    expect((await req("GET", "/api/v1/stories?limit=1")).status).toBe(200);
  });
});
