import { describe, expect, it } from "vitest";
import { AiSpendCircuitBreaker, AI_FEATURES_ENABLED_V1, resolveAiSpendPolicy } from "../src/index";

describe("AI spend policy and circuit breaker (PRJ-6100)", () => {
  it("defaults to $0 and blocks any paid AI call", () => {
    const policy = resolveAiSpendPolicy({});
    expect(policy.paidAiAllowed).toBe(false);
    expect(policy.capUsdPerDay).toBe(0);
    const breaker = new AiSpendCircuitBreaker(policy);
    expect(breaker.check(0.0001).allowed).toBe(false);
    expect(breaker.check(0.0001).reason).toContain("$0");
    expect(breaker.record(0).tripped).toBe(true);
    expect(AI_FEATURES_ENABLED_V1).toBe(false);
  });

  it("only allows paid AI with explicit approval flag and positive cap", () => {
    expect(resolveAiSpendPolicy({ AI_SPEND_CAP_USD: "5" }).paidAiAllowed).toBe(false);
    expect(resolveAiSpendPolicy({ AI_SPEND_APPROVED: "true", AI_SPEND_CAP_USD: "0" }).paidAiAllowed).toBe(false);
    const policy = resolveAiSpendPolicy({ AI_SPEND_APPROVED: "true", AI_SPEND_CAP_USD: "1", AI_SPEND_MAX_PER_TASK_USD: "0.2" });
    expect(policy.paidAiAllowed).toBe(true);
    let day = "2026-12-28";
    const breaker = new AiSpendCircuitBreaker(policy, () => new Date(`${day}T12:00:00Z`));
    expect(breaker.check(0.5).allowed).toBe(false); // per-task cap
    expect(breaker.check(0.15).allowed).toBe(true);
    breaker.record(0.9);
    expect(breaker.check(0.15).allowed).toBe(false); // daily cap nearly reached
    expect(breaker.state().tripped).toBe(false);
    breaker.record(0.2);
    expect(breaker.state().tripped).toBe(true); // cap reached
    day = "2026-12-29";
    expect(breaker.check(0.15).allowed).toBe(true); // resets next day
    expect(breaker.state().spentUsd).toBe(0);
    expect(breaker.state().tripped).toBe(false);
  });
});
