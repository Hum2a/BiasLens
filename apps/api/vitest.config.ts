import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Subprocess-heavy CLI/drill tests run slower under v8 coverage instrumentation.
    testTimeout: 30000,
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "json-summary"],
      reportsDirectory: "coverage",
      allowExternal: true,
      include: [
        "src/service.ts",
        "../../packages/core/src/ranking.ts",
        "../../packages/core/src/controversy.ts",
        "../../packages/core/src/checkWorthiness.ts",
        "../../packages/shared/src/abuse.ts",
        "../../packages/shared/src/reputation.ts",
        "../../packages/shared/src/weeklyDigest.ts",
        "../../packages/shared/src/incidents.ts",
      ],
    },
  },
});
