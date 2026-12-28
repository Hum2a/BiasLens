import { describe, expect, it } from "vitest";
import { checkNeutralVoice, sanitizeText, sanitizeUrl, validateCaption } from "../src/index";

describe("caption guardrails", () => {
  it("accepts a clean neutral caption", () => {
    const r = validateCaption("The news cycle has outdone itself again today. #news");
    expect(r.ok).toBe(true);
  });

  it("blocks personal names in automated captions", () => {
    const r = validateCaption("Donald Trump announced a new policy today.");
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "PERSONAL_NAME")).toBe(true);
  });

  it("blocks personal mentions but allows the brand handle", () => {
    expect(validateCaption("Thanks @someone for the tip!").ok).toBe(false);
    const brand = validateCaption("Dropping this one for @unsolicited.lore.drops");
    expect(brand.violations.some((v) => v.code === "PERSONAL_MENTION")).toBe(false);
  });

  it("blocks external URLs unless they are the source credit", () => {
    const r = validateCaption("Read more at https://evil.example/x");
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "URL_NOT_ALLOWED")).toBe(true);
    const ok = validateCaption("Source: BBC News — https://www.bbc.co.uk/news/world-cat-mayor", {
      sourceUrl: "https://www.bbc.co.uk/news/world-cat-mayor",
      allowSourceUrl: true,
    });
    expect(ok.violations.some((v) => v.code === "URL_NOT_ALLOWED")).toBe(false);
  });

  it("blocks defamation, hate, self-harm and loaded language", () => {
    expect(validateCaption("The minister is a fraud and a liar.").violations.map((v) => v.code)).toContain("DEFAMATION_RISK");
    expect(validateCaption("The minister slams the opposition").violations.map((v) => v.code)).toContain("LOADED_LANGUAGE");
    expect(validateCaption("These people are vermin and should be deported").violations.map((v) => v.code)).toContain("HATE_HARASSMENT");
    expect(validateCaption("You should kill yourself").violations.map((v) => v.code)).toContain("SELF_HARM");
    expect(validateCaption("The minister slams the opposition").violations.map((v) => v.code)).toContain("LOADED_LANGUAGE");
  });

  it("enforces length and hashtag limits", () => {
    expect(validateCaption("x".repeat(2300)).violations.map((v) => v.code)).toContain("TOO_LONG");
    expect(validateCaption("one two three four five six seven eight nine ten eleven #a #b #c #d #e #f #g #h #i #j #k").violations.map((v) => v.code)).toContain("TOO_MANY_HASHTAGS");
  });
});

describe("neutral voice and sanitisation", () => {
  it("flags loaded terms in house voice", () => {
    const r = checkNeutralVoice("The minister slams the rival in a bombshell row");
    expect(r.ok).toBe(false);
    expect(r.violations.length).toBeGreaterThan(0);
    expect(checkNeutralVoice("The minister criticised the rival in a speech").ok).toBe(true);
  });

  it("strips scripts, tags, control chars and truncates", () => {
    const s = sanitizeText("Hello <script>alert(1)</script><b>world</b> &amp; friends\u0000", 20);
    expect(s).not.toMatch(/script|<|>/);
    expect(s).toContain("Hello");
    expect(sanitizeText("<img src=x onerror=alert(1)>Title", 100)).not.toContain("<");
    expect(sanitizeUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeUrl("https://example.com/a")).toBe("https://example.com/a");
  });

  it("decodes named and numeric entities and handles double-encoded markup (PRJ-5591)", () => {
    expect(sanitizeText("Budget &amp; council &ndash; &pound;5 &rsquo;now&rsquo; &hellip; &#8211; &#x2014;")).toBe("Budget & council – £5 ’now’ … – —");
    expect(sanitizeText("&lt;b&gt;bold&lt;/b&gt; &amp;amp; &quot;quoted&quot;")).toBe("bold & \"quoted\"");
    expect(sanitizeText("x &amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;")).not.toMatch(/</);
    expect(sanitizeText("Caf&eacute; &#233; &frac12;")).toBe("Café é ½");
    expect(sanitizeText("unknown &doesnotexist; stays")).toBe("unknown &doesnotexist; stays");
  });
});
