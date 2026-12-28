#!/usr/bin/env node
/**
 * Core Web Vitals performance budget check for the reader bundle (PRJ-6229).
 * Budgets (gzip unless noted): JS <= 180 KB, CSS <= 30 KB, HTML <= 10 KB, total <= 220 KB.
 * Run after `npm run build` (CI does this after Build).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "apps", "web", "dist");
const BUDGETS = { js: 180 * 1024, css: 30 * 1024, html: 10 * 1024, total: 220 * 1024 };

if (!statSync(dist, { throwIfNoEntry: false })?.isDirectory()) {
  console.error("apps/web/dist not found — run `npm run build` first.");
  process.exit(1);
}

const files = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else files.push(p);
  }
}
walk(dist);

const sizes = { js: 0, css: 0, html: 0, image: 0, other: 0 };
for (const f of files) {
  const ext = path.extname(f).toLowerCase();
  const gz = gzipSync(readFileSync(f)).length;
  if (ext === ".js" || ext === ".mjs") sizes.js += gz;
  else if (ext === ".css") sizes.css += gz;
  else if (ext === ".html") sizes.html += gz;
  else if ([".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico"].includes(ext)) sizes.image += gz;
  else sizes.other += gz;
}
const total = sizes.js + sizes.css + sizes.html + sizes.other;
const kb = (n) => `${(n / 1024).toFixed(2)} KB`;

const checks = [
  ["js", sizes.js, BUDGETS.js],
  ["css", sizes.css, BUDGETS.css],
  ["html", sizes.html, BUDGETS.html],
  ["total (excluding images)", total, BUDGETS.total],
];
let failed = 0;
console.log(`Bundle budget check — files: ${files.length}`);
for (const [name, actual, budget] of checks) {
  const ok = actual <= budget;
  if (!ok) failed++;
  console.log(`${ok ? "OK  " : "OVER"} ${name.padEnd(24)} ${kb(actual).padStart(10)} / budget ${kb(budget)}`);
}
console.log(`Images (not counted in JS/CSS/total): ${kb(sizes.image)}`);
if (failed) {
  console.error(`Bundle budget exceeded in ${failed} category(ies).`);
  process.exit(1);
}
console.log("Bundle within performance budgets.");
