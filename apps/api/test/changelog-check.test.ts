import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const script = path.join(root, "scripts/check-changelog.mjs");

function run(files: string) {
  const res = spawnSync(process.execPath, [script, "--files", files], { cwd: root, encoding: "utf8" });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

describe("changelog and migration notes enforcement (PRJ-5935)", () => {
  it("passes for docs/tests-only changes", () => {
    const r = run("docs/api/AGENT_GUIDE.md,apps/web/src/App.tsx");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("check:changelog OK");
  });

  it("fails when a schema, brief, API or MCP surface changes without CHANGELOG.md", () => {
    for (const file of [
      "packages/shared/src/schemas.ts",
      "schemas/story.schema.json",
      "packages/core/src/brief.ts",
      "apps/api/src/app.ts",
      "apps/api/src/mcp.ts",
    ]) {
      const r = run(file);
      expect(r.status, file).toBe(1);
      expect(r.stderr).toContain("CHANGELOG.md");
      expect(r.stderr).toContain(file);
    }
  });

  it("passes when the schema change ships with a CHANGELOG.md entry", () => {
    const r = run("packages/shared/src/schemas.ts,CHANGELOG.md");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("CHANGELOG.md present");
  });

  it("requires both CHANGELOG.md and migration notes in VERSIONING.md for migrations", () => {
    const missingBoth = run("migrations/0010_example.sql");
    expect(missingBoth.status).toBe(1);
    expect(missingBoth.stderr).toContain("CHANGELOG.md");
    expect(missingBoth.stderr).toContain("docs/api/VERSIONING.md");
    const missingNotes = run("migrations/0010_example.sql,CHANGELOG.md");
    expect(missingNotes.status).toBe(1);
    expect(missingNotes.stderr).toContain("docs/api/VERSIONING.md");
    const complete = run("migrations/0010_example.sql,CHANGELOG.md,docs/api/VERSIONING.md");
    expect(complete.status).toBe(0);
    expect(complete.stdout).toContain("migration notes present");
  });

  it("wires the check into CI, the PR template and documents every existing migration", () => {
    const ci = readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
    expect(ci).toContain("fetch-depth: 0");
    expect(ci).toContain("npm run check:changelog");
    const template = readFileSync(path.join(root, ".github/PULL_REQUEST_TEMPLATE.md"), "utf8");
    expect(template).toContain("check:changelog");
    expect(template).toContain("docs/api/VERSIONING.md");
    const versioning = readFileSync(path.join(root, "docs/api/VERSIONING.md"), "utf8");
    expect(versioning).toContain("## Migration notes");
    expect(versioning).toContain("Release notes checklist");
    for (const f of readdirSync(path.join(root, "migrations")).filter((x) => x.endsWith(".sql"))) {
      expect(versioning, f).toContain(f.replace(/\.sql$/, ""));
    }
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["check:changelog"]).toBe("node scripts/check-changelog.mjs");
  });
});
