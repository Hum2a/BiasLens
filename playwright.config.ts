import { defineConfig, devices } from "@playwright/test";

const ci = Boolean(process.env.CI);
/** `ALL_BROWSERS=1` runs only the device check, in Chromium, Firefox and WebKit (Safari's engine). */
const everyBrowser = Boolean(process.env.ALL_BROWSERS);
const local = ci ? {} : { channel: "msedge" };
/** Browser tests on the fixture data: no network, no keys. `npm run test:e2e` */
export default defineConfig({
  testDir: "e2e",
  testMatch: /\.e2e\.ts$/,
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  reporter: ci ? [["list"], ["html", { open: "never" }]] : "list",
  updateSnapshots: process.env.UPDATE_PICTURES ? "all" : "none",
  snapshotPathTemplate: "{testDir}/snapshots/{arg}{ext}",
  use: { baseURL: process.env.E2E_URL ?? "http://localhost:5173", trace: "retain-on-failure" },
  projects: everyBrowser ? [
    { name: "chromium", use: { browserName: "chromium", ...local }, testMatch: /devices/ },
    { name: "firefox", use: { browserName: "firefox" }, testMatch: /devices/ },
    { name: "webkit", use: { browserName: "webkit" }, testMatch: /devices/ },
  ] : [
    { name: "desktop", use: { ...devices["Desktop Chrome"], ...local }, testIgnore: /visual|devices/ },
    { name: "mobile", use: { ...devices["Pixel 7"], ...local }, testIgnore: /visual|devices/ },
    { name: "devices", use: { browserName: "chromium", ...local }, testMatch: /devices/ },
    { name: "visual", use: { ...devices["Desktop Chrome"], ...local }, testMatch: /visual/ },
  ],
  webServer: [
    { command: "npx tsx apps/api/src/node.ts", url: "http://localhost:8787/api/v1/health", reuseExistingServer: !ci },
    { command: "npm --workspace @biaslens/web run dev -- --port 5173 --strictPort", url: "http://localhost:5173", reuseExistingServer: !ci },
  ],
});
