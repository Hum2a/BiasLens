/**
 * CycloneDX 1.5 SBOM generator for BiasLens (PRJ-6204).
 * Deterministic output (no timestamps) from package-lock.json and lockfile licence metadata.
 * Usage: node scripts/generate-sbom.mjs [--out sbom.cdx.json] [--check] [--json]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const SBOM_VERSION = "sbom-v1";

function normalizeLicence(raw) {
  if (!raw) return "";
  if (typeof raw === "string") return raw.trim();
  if (Array.isArray(raw)) return raw.map((x) => (typeof x === "string" ? x : x?.type ?? "")).filter(Boolean).join(" OR ").trim();
  if (typeof raw === "object" && typeof raw.type === "string") return raw.type.trim();
  return "";
}

function repoUrl(repo) {
  if (!repo) return "";
  const url = typeof repo === "string" ? repo : repo.url ?? "";
  return String(url).replace(/^git\+/, "").replace(/\.git$/, "").replace(/^git:\/\//, "https://");
}

/** Deterministic lockfile component scan (mirrors scripts/check-licences.mjs resolution rules). */
export function scanLockfileComponents(rootDir) {
  const lock = JSON.parse(readFileSync(path.join(rootDir, "package-lock.json"), "utf8"));
  const entries = [];
  for (const [key, meta] of Object.entries(lock.packages ?? {})) {
    if (!key.includes("node_modules/") || meta.link) continue; // includes packages npm keeps inside a workspace
    const name = key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
    const pkgPath = path.join(rootDir, key, "package.json");
    const installed = existsSync(pkgPath);
    let pkg = null;
    if (installed) {
      try {
        pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      } catch {
        pkg = null;
      }
    }
    const platformSpecific = Boolean(meta.os || meta.cpu);
    const lockedLicence = normalizeLicence(meta.license);
    const licence = lockedLicence || (!platformSpecific ? normalizeLicence(pkg?.license) : "");
    if (!licence && (meta.optional || platformSpecific)) continue;
    entries.push({
      name,
      version: meta.version ?? pkg?.version ?? "",
      licence: licence || "UNKNOWN",
      dev: Boolean(meta.dev),
      optional: Boolean(meta.optional),
      repo: repoUrl(meta.repository) || (platformSpecific ? "" : repoUrl(pkg?.repository)),
    });
  }
  const seen = new Set();
  return entries
    .filter((e) => {
      const k = `${e.name}@${e.version}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

function purlFor(name, version) {
  const encoded = name.startsWith("@") ? `%40${name.slice(1).split("/").map(encodeURIComponent).join("/")}` : encodeURIComponent(name);
  return `pkg:npm/${encoded}@${version}`;
}

/** Deterministic RFC 4122-shaped UUID from a string (FNV-1a based, for stable serialNumber only). */
function deterministicUuid(input) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    h1 = Math.imul(h1 ^ input.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ input.charCodeAt(input.length - 1 - i), 0x01000193) >>> 0;
  }
  const hex = (n) => (n >>> 0).toString(16).padStart(8, "0");
  const raw = `${hex(h1)}${hex(h2)}${hex((h1 ^ h2) >>> 0)}${hex((h1 + h2) >>> 0)}`.padEnd(32, "0").slice(0, 32);
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-4${raw.slice(13, 16)}-8${raw.slice(17, 20)}-${raw.slice(20, 32)}`;
}

/** Build a deterministic CycloneDX 1.5 SBOM object from the repository lockfile. */
export function buildSbom(rootDir) {
  const pkg = JSON.parse(readFileSync(path.join(rootDir, "package.json"), "utf8"));
  const lock = JSON.parse(readFileSync(path.join(rootDir, "package-lock.json"), "utf8"));
  const entries = scanLockfileComponents(rootDir);
  const components = entries.map((e) => ({
    type: "library",
    "bom-ref": `${e.name}@${e.version}`,
    name: e.name,
    version: e.version,
    scope: e.dev ? "optional" : "required",
    licenses: e.licence && e.licence !== "UNKNOWN" ? [{ license: { name: e.licence } }] : [],
    purl: purlFor(e.name, e.version),
    ...(e.repo ? { externalReferences: [{ type: "vcs", url: e.repo }] } : {}),
    properties: [
      { name: "biaslens:dev", value: String(Boolean(e.dev)) },
      ...(e.optional ? [{ name: "biaslens:optional", value: "true" }] : []),
    ],
  }));
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    serialNumber: `urn:uuid:${deterministicUuid(`biaslens-sbom:${pkg.name}:${pkg.version}:${lock.lockfileVersion}`)}`,
    version: 1,
    metadata: {
      tools: {
        components: [{ type: "application", name: "biaslens-sbom-generator", version: SBOM_VERSION }],
      },
      component: {
        type: "application",
        name: pkg.name,
        version: pkg.version,
        licenses: pkg.license ? [{ license: { name: pkg.license } }] : [],
      },
      properties: [{ name: "biaslens:lockfileVersion", value: String(lock.lockfileVersion ?? "") }],
    },
    components,
    dependencies: [
      {
        ref: `${pkg.name}@${pkg.version}`,
        dependsOn: components.filter((c) => c.scope === "required").map((c) => c["bom-ref"]),
      },
      ...components.map((c) => ({ ref: c["bom-ref"], dependsOn: [] })),
    ],
  };
}

export function serializeSbom(sbom) {
  return `${JSON.stringify(sbom, null, 2)}\n`;
}

function main(argv) {
  const args = argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: node scripts/generate-sbom.mjs [--out sbom.cdx.json] [--check] [--json]");
    return 0;
  }
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const outIdx = args.indexOf("--out");
  const outPath = path.resolve(rootDir, outIdx >= 0 ? args[outIdx + 1] ?? "sbom.cdx.json" : "sbom.cdx.json");
  const sbom = buildSbom(rootDir);
  const text = serializeSbom(sbom);
  const summary = {
    version: SBOM_VERSION,
    specVersion: sbom.specVersion,
    components: sbom.components.length,
    production: sbom.components.filter((c) => c.scope === "required").length,
    dev: sbom.components.filter((c) => c.scope === "optional").length,
    out: path.relative(rootDir, outPath).replace(/\\/g, "/"),
  };
  if (args.includes("--check")) {
    const current = existsSync(outPath) ? readFileSync(outPath, "utf8") : "";
    // Normalise CRLF checkouts so the check is identical on Windows and Linux.
    const ok = current.replace(/\r\n/g, "\n") === text;
    if (args.includes("--json")) console.log(JSON.stringify({ ...summary, upToDate: ok }, null, 2));
    else console.log(`${ok ? "OK" : "ERROR"} SBOM ${summary.out}: ${summary.components} components (${summary.production} production, ${summary.dev} dev); ${ok ? "up to date" : "out of date — run npm run sbom:write"}`);
    return ok ? 0 : 1;
  }
  writeFileSync(outPath, text, "utf8");
  if (args.includes("--json")) console.log(JSON.stringify(summary, null, 2));
  else console.log(`wrote ${summary.out}: ${summary.components} components (${summary.production} production, ${summary.dev} dev)`);
  return 0;
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) process.exitCode = main(process.argv);
