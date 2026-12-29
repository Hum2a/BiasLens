import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SourceControls, SourcePrefsContext, readSourcePrefs, setTrust, toggleFollowed, toggleMuted, writeSourcePrefs, type SourcePrefs } from "./sourcePrefs";

const empty: SourcePrefs = { muted: [], followed: [], trust: {} };

describe("source controls (PRJ-5979)", () => {
  it("never leaves an outlet both followed and muted", () => {
    const followed = toggleFollowed(empty, "Metro");
    const muted = toggleMuted(followed, "Metro");
    expect(muted).toMatchObject({ muted: ["Metro"], followed: [] });
    expect(toggleFollowed(muted, "Metro")).toMatchObject({ muted: [], followed: ["Metro"] });
    expect(toggleMuted(muted, "Metro").muted).toEqual([]);
  });

  it("saves and reloads, keeps sources hidden before this change, and ignores bad data", () => {
    const disk = new Map<string, string>([["biaslens_hidden_sources", '["The Sun"]']]);
    const read = (k: string) => disk.get(k) ?? null;
    expect(readSourcePrefs(read).muted).toEqual(["The Sun"]);
    const prefs = setTrust(toggleFollowed(readSourcePrefs(read), "BBC News"), "BBC News", "more");
    writeSourcePrefs(prefs, (k, v) => disk.set(k, v));
    expect(readSourcePrefs(read)).toEqual(prefs);
    expect(setTrust(prefs, "BBC News", null).trust).toEqual({});
    expect(readSourcePrefs(() => "{oops")).toEqual(empty);
    expect(readSourcePrefs(() => '{"a":"max","b":3}')).toEqual(empty);
  });

  it("shows the current state, and nothing outside the app", () => {
    const api = { idByName: { Metro: "metro-uk" }, prefs: { muted: ["Metro"], followed: [], trust: { Metro: "less" as const } }, onMute: () => {}, onFollow: () => {}, onTrust: () => {} };
    const html = renderToStaticMarkup(createElement(SourcePrefsContext.Provider, { value: api }, createElement(SourceControls, { name: "Metro" })));
    expect(html).toContain('aria-pressed="true" aria-label="Muted Metro">Muted');
    expect(html).toContain('<option value="less" selected="">');
    expect(html).toContain('href="/sources/metro-uk"');
    expect(renderToStaticMarkup(createElement(SourceControls, { name: "Metro" }))).toBe("");
  });
});
