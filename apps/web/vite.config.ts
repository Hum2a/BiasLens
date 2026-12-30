import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8787",
      "/llms.txt": "http://localhost:8787",
      "/sources/": "http://localhost:8787",
      "/briefing/": "http://localhost:8787",
      "/story/": "http://localhost:8787",
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    target: "es2020",
  },
});
