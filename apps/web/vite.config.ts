import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const proxy = {
  "/api": "http://localhost:8787",
  "/llms.txt": "http://localhost:8787",
  "/sources/": "http://localhost:8787",
  "/briefing/": "http://localhost:8787",
  "/story/": "http://localhost:8787",
  "/bot": "http://localhost:8787",
  "/status": "http://localhost:8787",
};

// The built site with the headers it has in production: `npm run build`, then `npx vite preview`.
const headers = Object.fromEntries(readFileSync(new URL("./public/_headers", import.meta.url), "utf8").split(/\r?\n/).filter((l) => l.startsWith("  ")).map((l) => [l.trim().split(": ")[0]!, l.trim().slice(l.trim().indexOf(": ") + 2)]));

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy,
  },
  preview: { port: 5174, proxy, headers },
  build: {
    outDir: "dist",
    sourcemap: false,
    target: "es2020",
  },
});
