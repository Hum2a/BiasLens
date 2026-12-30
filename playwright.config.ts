import { defineConfig, devices } from "@playwright/test";

/** Browser tests on the fixture data: no network, no keys. `npm run test:e2e` */
const ci = Boolean(process.env.CI);
export default defineConfig({
  testDir: "e2e",
  testMatch: /\.e2e\.ts$/,
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  reporter: ci ? [["list"], ["html", { open: "never" }]] : "list",
  updateSnapshots: process.env.UPDATE_PICTURES ? "all" : "none",
  snapshotPathTemplate: "{testDir}/snapshots/{arg}{ext}",
  use: { baseURL: process.env.E2E_URL ?? "http://localhost:5173", trace: "retain-on-failure", ...(ci ? {} : { channel: "msedge" }) },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], ...(ci ? {} : { channel: "msedge" }) }, testIgnore: /visual/ },
    { name: "mobile", use: { ...devices["Pixel 7"], ...(ci ? {} : { channel: "msedge" }) }, testIgnore: /visual/ },
    { name: "visual", use: { ...devices["Desktop Chrome"], ...(ci ? {} : { channel: "msedge" }) }, testMatch: /visual/ },
  ],
  webServer: [
    { command: "npx tsx apps/api/src/node.ts", url: "http://localhost:8787/api/v1/health", reuseExistingServer: !ci },
    { command: "npm --workspace @biaslens/web run dev -- --port 5173 --strictPort", url: "http://localhost:5173", reuseExistingServer: !ci },
  ],
});
