// @vitest-environment happy-dom
/** Drives the review page as a reviewer would, against the real API on made-up data (PRJ-5719). */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSandbox } from "../../api/src/sandbox";
import { ReviewInbox } from "../src/review";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
type Sandbox = Awaited<ReturnType<typeof createSandbox>>;
let box: Sandbox;
let root: Root;
let host: HTMLElement;
/** Set to hold evidence back, or make it fail. */
let evidence: "normal" | "never" | "fails";

beforeEach(async () => {
  box = await createSandbox();
  evidence = "normal";
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    if (init?.method === "GET" && /\/inbox\/./.test(path)) {
      if (evidence === "never") return new Promise(() => {});
      if (evidence === "fails") return Promise.reject(new Error("Connection lost."));
    }
    return box.app.request(path, init);
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<ReviewInbox onBack={() => {}} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const until = async (check: () => unknown, what: string) => {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
  }
  throw new Error(`Timed out waiting for ${what}. Page: ${host.textContent?.slice(0, 600)}`);
};
const fill = (el: HTMLInputElement | HTMLSelectElement, value: string) =>
  act(async () => {
    const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
const list = () => host.querySelector<HTMLUListElement>(".review__list")!;
const key = (k: string) => act(async () => void list().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })));
/** The evidence is up and the page is ready for a decision. */
const shown = () => (host.querySelector<HTMLButtonElement>(".review__item .card__actions button")?.disabled === false ? host.querySelector("[data-testid=review-evidence]") : null);
const doneCount = () => Number(/(\d+) done/.exec(host.querySelector("[data-testid=review-count]")?.textContent ?? "")?.[1] ?? -1);
const audit = async (action: string) => (await box.store.listAuditEventsByActions([action], 100)).length;
const submit = () => act(async () => void host.querySelector(".review__form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));

async function openInbox(kind?: string) {
  await fill(host.querySelector<HTMLInputElement>("input[type=password]")!, box.keys.admin);
  await act(async () => void host.querySelector(".review__key")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await until(list, "the inbox");
  if (!kind) return;
  await fill(host.querySelector<HTMLSelectElement>(".review select")!, kind);
  await until(() => host.querySelector(".review__item.is-active .badge")?.textContent?.toLowerCase().includes(kind), `${kind} items`);
}

describe("review page (PRJ-5719)", () => {
  it.each([
    ["safety", "The words are used in another sense"],
    ["grouping", "Different event"],
    ["lean", "The wording is neutral"],
  ])("shows the evidence for a %s call, overturns it and undoes it", async (kind, reason) => {
    await openInbox(kind);
    await until(shown, "the evidence");
    expect(shown()!.textContent).toMatch(/Lean: .*sure/);
    expect(shown()!.textContent).toMatch(/Risk: \d+ of 100/);
    expect(shown()!.querySelectorAll("a[href^=http]").length).toBeGreaterThan(0);
    if (kind === "grouping") expect(shown()!.textContent).toContain("weakest match");
    await key("o");
    await fill(host.querySelector<HTMLInputElement>(".review__form input[type=text]")!, reason);
    await submit();
    await until(() => doneCount() === 1, "the decision");
    expect(await audit("review.decided")).toBe(1);
    expect((await box.store.listReviewDecisions())[0]).toMatchObject({ kind, decision: "overturn", reason });
    await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent!.startsWith("Undo last"))!.click());
    await until(() => doneCount() === 0, "the undo");
    expect(await audit("review.undone")).toBe(1);
    expect(await box.store.listReviewDecisions()).toEqual([]);
  });

  it("clears calls by keyboard and logs each one", async () => {
    await openInbox();
    for (let n = 1; n <= 5; n++) {
      await until(shown, "the evidence");
      await key("a");
      await until(() => doneCount() === n, `decision ${n}`);
    }
    expect(await audit("review.decided")).toBe(5);
  });

  it("decides nothing until the evidence is on screen", async () => {
    evidence = "never";
    await openInbox();
    for (const k of ["a", "c", "o"]) await key(k);
    expect(host.querySelector(".review__form")).toBeNull();
    expect([...host.querySelectorAll<HTMLButtonElement>(".review__item .card__actions button")].map((b) => b.disabled)).toEqual([true, true, true]);
    expect(await box.store.listReviewDecisions()).toEqual([]);
  });

  it("says when the evidence fails to load, and can try again", async () => {
    evidence = "fails";
    await openInbox();
    await until(() => host.querySelector(".review__item [role=alert]"), "the message");
    await key("a");
    expect(await box.store.listReviewDecisions()).toEqual([]);
    evidence = "normal";
    await act(async () => host.querySelector<HTMLButtonElement>(".review__item [role=alert] button")!.click());
    await until(shown, "the evidence");
  });
});
