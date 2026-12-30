import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EFFECTS, effectsOff, type Effect } from "./effects";

const src = new URL("./", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, src), "utf8");
const files = readdirSync(src, { recursive: true }).map(String).filter((f) => !f.includes(".test."));

interface Rule {
  context: string[];
  selector: string;
  body: string;
}

/** Enough CSS parsing for our own stylesheets: every rule with the @-rules around it. */
function parseCss(css: string): Rule[] {
  const rules: Rule[] = [];
  const stack: string[] = [];
  let buf = "";
  for (const ch of css.replace(/\/\*[\s\S]*?\*\//g, "")) {
    if (ch === "{") {
      stack.push(buf.trim());
      buf = "";
    } else if (ch === "}") {
      const selector = stack.pop() ?? "";
      if (buf.trim()) rules.push({ context: [...stack], selector, body: buf.trim() });
      buf = "";
    } else buf += ch;
  }
  return rules;
}

const EFFECT_PROPERTY = /(?:^|[;\s])(?:-webkit-)?(animation(?:-name)?|transition(?:-property)?|backdrop-filter|will-change)\s*:\s*([^;]+)/g;

/** Problems with how a stylesheet uses effects. Rules that turn effects off are fine. */
function checkCss(css: string, effects: readonly Effect[] = EFFECTS): string[] {
  const problems: string[] = [];
  const bytes = new Map<string, number>();
  for (const rule of parseCss(css)) {
    const size = rule.selector.length + rule.body.length;
    const keyframes = [...rule.context, rule.selector].find((c) => c.startsWith("@keyframes"))?.split(/\s+/)[1];
    if (keyframes) {
      if (effects.some((e) => e.id === keyframes)) bytes.set(keyframes, (bytes.get(keyframes) ?? 0) + size);
      else problems.push(`@keyframes ${keyframes} is not registered`);
      continue;
    }
    const uses = [...rule.body.matchAll(EFFECT_PROPERTY)].filter((m) => m[2].trim() !== "none");
    if (uses.length === 0) continue;
    const ids = effects.filter((e) => rule.selector.includes(`:not([data-effects-off~="${e.id}"])`));
    if (ids.length !== 1) {
      problems.push(`${rule.selector} uses ${uses[0][1]} without a registered effect switch`);
      continue;
    }
    bytes.set(ids[0].id, (bytes.get(ids[0].id) ?? 0) + size);
    if (ids[0].moves && !rule.context.some((c) => c.includes("prefers-reduced-motion: no-preference"))) problems.push(`${ids[0].id} still moves with reduced motion`);
  }
  for (const e of effects) {
    const used = bytes.get(e.id) ?? 0;
    if (used === 0) problems.push(`${e.id} is registered but not used`);
    if (used > e.maxCssBytes) problems.push(`${e.id} uses ${used} bytes, over its ${e.maxCssBytes} budget`);
  }
  return problems;
}

describe("effects registry (PRJ-6008)", () => {
  it("covers every effect in the shipped styles", () => {
    const css = files.filter((f) => f.endsWith(".css")).map(read).join("\n");
    expect(checkCss(css)).toEqual([]);
  });

  it("catches unregistered, unswitchable, always-moving and oversized effects", () => {
    const only = (id: string) => EFFECTS.filter((e) => e.id === id);
    expect(checkCss(".card { transition: transform 1s; }", [])).toHaveLength(1);
    expect(checkCss("@keyframes spin { to { rotate: 1turn; } }", [])).toEqual(["@keyframes spin is not registered"]);
    expect(checkCss("@media print { .x { animation: spin 1s; } }", [])).toHaveLength(1);
    const gate = ':where(:root:not([data-effects-off~="shimmer"])) .x';
    expect(checkCss(`${gate} { animation: shimmer 1s; }`, only("shimmer"))).toEqual(["shimmer still moves with reduced motion"]);
    expect(checkCss(`@media (prefers-reduced-motion: no-preference) { ${gate} { animation: shimmer 1s; } }`, only("shimmer"))).toEqual([]);
    expect(checkCss(`@media (prefers-reduced-motion: no-preference) { ${gate} { animation: shimmer 1s; } }`, [{ ...only("shimmer")[0], maxCssBytes: 5 }])[0]).toContain("over its 5 budget");
  });

  it("allows no effects in code and no unlisted packages", () => {
    const code = files.filter((f) => /\.tsx?$/.test(f) && f !== "effects.ts");
    for (const f of code) expect(read(f), f).not.toMatch(/\.animate\(|requestAnimationFrame|startViewTransition|\b(animation|transition|backdropFilter)\s*:\s*["'`]|<marquee/);
    const pkg = JSON.parse(readFileSync(new URL("../package.json", src), "utf8"));
    const allowed = ["@biaslens/shared", "react", "react-dom", ...EFFECTS.map((e) => e.package).filter(Boolean)];
    expect(Object.keys(pkg.dependencies).filter((d) => !allowed.includes(d))).toEqual([]);
  });

  it("records a source, licence and fallback for each effect", () => {
    expect(new Set(EFFECTS.map((e) => e.id)).size).toBe(EFFECTS.length);
    for (const e of EFFECTS) for (const v of [e.what, e.source, e.licence, e.fallback]) expect(v.length).toBeGreaterThan(5);
  });

  it("switches effects off by name, all at once, or by view", () => {
    expect(effectsOff("river")).toBe("");
    expect(effectsOff("river", ["shimmer", "unknown"])).toBe("shimmer");
    expect(effectsOff("river", ["all"])).toBe("shimmer header-blur insert reorder expand");
    const limited = [{ ...EFFECTS[0], views: ["river"] }];
    expect(effectsOff("river", [], limited)).toBe("");
    expect(effectsOff("saved", [], limited)).toBe("shimmer");
  });
});
