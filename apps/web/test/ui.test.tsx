// @vitest-environment happy-dom
/** Tabs, tooltip and the component gallery (PRJ-6007). */
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Gallery } from "../src/gallery";
import { Tabs, Tip } from "../src/ui";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const press = (key: string) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));

describe("Shared controls (PRJ-6007)", () => {
  it("moves between tabs with the keyboard and keeps one in the tab order", async () => {
    function Example() {
      const [active, setActive] = useState("a");
      return <Tabs label="Example" panelId="p" active={active} onChange={setActive} tabs={[{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }]} />;
    }
    await act(async () => root.render(<Example />));
    const chosen = () => host.querySelector('[aria-selected="true"]');
    (chosen() as HTMLElement).focus();
    for (const [key, label] of [["ArrowRight", "B"], ["End", "C"], ["ArrowRight", "A"], ["ArrowLeft", "C"], ["Home", "A"]]) {
      await press(key);
      expect(chosen()?.textContent, key).toBe(label);
      expect(document.activeElement).toBe(chosen());
      expect(host.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    }
  });

  it("shows a tooltip on focus, links it to its trigger and hides it on Escape", async () => {
    await act(async () => root.render(<Tip text="More detail">Term</Tip>));
    const [trigger, tip] = [host.querySelector("button")!, host.querySelector<HTMLElement>('[role="tooltip"]')!];
    expect(trigger.getAttribute("aria-describedby")).toBe(tip.id);
    expect(tip.hidden).toBe(true);
    await act(async () => trigger.focus());
    expect(tip.hidden).toBe(false);
    await press("Escape");
    expect(tip.hidden).toBe(true);
  });

  it("shows every component in the gallery", async () => {
    await act(async () => root.render(<Gallery onBack={() => {}} />));
    const headings = [...host.querySelectorAll("h3")].map((h) => h.textContent);
    expect(headings).toEqual(["Button", "Badge and chip", "Card", "Slider", "Tabs", "Tooltip", "Dialog and notice", "Motion", "Search list"]);
    for (const part of [".btn--primary:disabled", '.btn[aria-pressed="true"]', ".card--focused", 'input[type="range"]:disabled', "dialog", '[role="tab"]']) expect(host.querySelector(part), part).toBeTruthy();
  });

  it("uses one focus ring and no blurred shadows", () => {
    const css = readFileSync(path.resolve(__dirname, "../src/styles.css"), "utf8");
    expect(css.match(/outline\s*:/g)).toHaveLength(1);
    expect(css).not.toMatch(/outline\s*:\s*(none|0)/);
    for (const [, token, value] of css.matchAll(/(--shadow[\w-]*):\s*([^;]+);/g)) expect(value, token).toMatch(/^\dpx \dpx 0 var\(--/);
  });
});
