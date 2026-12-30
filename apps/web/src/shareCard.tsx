/** A picture of a story's range of headlines, drawn in the browser, with a link and alt text (PRJ-5954). */
import { useEffect, useRef, useState } from "react";
import type { FeedItem } from "./lib";
import { utcLabel } from "./storyHistory";

export interface ShareFacts {
  headline: string;
  outlets: number;
  wording: { low: number; middle: number; high: number } | null;
  madeAt: string;
}

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

export function shareFacts(item: Pick<FeedItem, "headline" | "sourceName" | "scores" | "otherHeadlines" | "storyScores">, madeAt: string): ShareFacts {
  // Only headlines whose own words point left or right. Older saved copies do not say, and keep their numbers.
  const own = [{ bias: item.storyScores?.bias ?? item.scores.bias, leanBasis: item.storyScores?.leanBasis }, ...item.otherHeadlines];
  const scores = own.flatMap((h) => (typeof h.bias === "number" && (h.leanBasis === undefined || h.leanBasis === "words") ? [h.bias] : [])).sort((x, y) => x - y);
  const mid = Math.floor(scores.length / 2);
  return {
    headline: item.headline,
    outlets: new Set([item.sourceName, ...item.otherHeadlines.map((h) => h.sourceName)]).size,
    wording: scores.length ? { low: scores[0]!, middle: Math.round(scores.length % 2 ? scores[mid]! : (scores[mid - 1]! + scores[mid]!) / 2), high: scores.at(-1)! } : null,
    madeAt,
  };
}

const outletLine = (f: ShareFacts) => `${f.outlets} ${f.outlets === 1 ? "outlet" : "outlets"}`;

export function wordingLine(f: ShareFacts): string {
  if (!f.wording) return "No left or right wording found";
  const { low, middle, high } = f.wording;
  return low === high ? `Headline wording ${signed(middle)}` : `Headline wording from ${signed(low)} to ${signed(high)}, middle ${signed(middle)}`;
}

export const shareAltText = (f: ShareFacts) => `BiasLens card for the headline "${f.headline}". ${outletLine(f)}. ${wordingLine(f)}${f.wording ? ", where -100 is left and +100 is right. An estimate, made" : ". Made"} ${utcLabel(f.madeAt)}.`;

/** Breaks text into lines that fit. The last line ends in … when there is more. */
export function wrapText(text: string, fits: (line: string) => boolean, maxLines: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (fits(next) || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  const cut = lines.length > maxLines;
  const out = lines.slice(0, maxLines);
  const last = out.length - 1;
  if (last >= 0 && (cut || !fits(out[last]))) {
    let end = out[last];
    while (end && !fits(`${end}…`)) end = end.slice(0, -1);
    out[last] = `${end.trimEnd()}…`;
  }
  return out;
}

const W = 1200;
const H = 630;

function draw(canvas: HTMLCanvasElement, f: ShareFacts) {
  const g = canvas.getContext("2d");
  if (!g) return;
  const serif = "Georgia, 'Times New Roman', serif";
  const sans = "system-ui, 'Segoe UI', Arial, sans-serif";
  g.fillStyle = "#fbf8f2";
  g.fillRect(0, 0, W, H);
  g.strokeStyle = "#17181c";
  g.lineWidth = 12;
  g.strokeRect(6, 6, W - 12, H - 12);
  g.fillStyle = "#17181c";
  g.font = `700 68px ${serif}`;
  wrapText(f.headline, (l) => g.measureText(l).width <= W - 140, 3).forEach((l, i) => g.fillText(l, 70, 122 + i * 80));

  const x = (n: number) => 70 + ((n + 100) / 200) * (W - 140);
  const spectrum = g.createLinearGradient(70, 0, W - 70, 0);
  spectrum.addColorStop(0, "#2563eb");
  spectrum.addColorStop(0.5, "#6b7280");
  spectrum.addColorStop(1, "#d97706");
  g.fillStyle = spectrum;
  g.fillRect(70, 388, W - 140, 26);
  if (f.wording) {
    g.strokeStyle = "#17181c";
    g.lineWidth = 8;
    g.strokeRect(Math.max(70, x(f.wording.low) - 6), 374, Math.max(12, x(f.wording.high) - x(f.wording.low) + 12), 54);
    g.beginPath();
    g.arc(x(f.wording.middle), 401, 24, 0, Math.PI * 2);
    g.fillStyle = "#ffffff";
    g.fill();
    g.stroke();
  }
  g.fillStyle = "#17181c";
  g.font = `600 28px ${sans}`;
  g.fillText("Left", 70, 466);
  g.textAlign = "right";
  g.fillText("Right", W - 70, 466);
  g.textAlign = "left";
  g.font = `700 42px ${sans}`;
  g.fillText(outletLine(f), 70, 530);
  g.font = `400 28px ${sans}`;
  g.fillText(`${wordingLine(f)}. An estimate.`, 70, 576);
  g.textAlign = "right";
  g.font = `700 42px ${serif}`;
  g.fillText("BiasLens", W - 70, 530);
  g.font = `400 26px ${sans}`;
  g.fillText(utcLabel(f.madeAt), W - 70, 576);
  g.textAlign = "left";
}

export const storyUrl = (clusterId: string) => `${window.location.origin}/story/${encodeURIComponent(clusterId)}`;

export function ShareCard({ item }: { item: FeedItem }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [open, setOpen] = useState(false);
  const [madeAt] = useState(() => new Date().toISOString());
  const [status, setStatus] = useState("");
  const facts = shareFacts(item, madeAt);
  const alt = shareAltText(facts);
  useEffect(() => {
    if (open && canvas.current) draw(canvas.current, facts);
  });
  const copy = (what: string, text: string) => navigator.clipboard.writeText(text).then(() => setStatus(`${what} copied.`), () => setStatus(`Could not copy. ${text}`));
  const download = () =>
    canvas.current?.toBlob((blob) => {
      if (!blob) return setStatus("The picture could not be made.");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `biaslens-${item.clusterId}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      setStatus("Picture saved to your downloads.");
    }, "image/png");
  return (
    <details className="share-card" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Share this story</summary>
      <canvas ref={canvas} width={W} height={H} role="img" aria-label={alt} />
      <p className="panel__meta">Text for people who cannot see the picture: {alt}</p>
      <div className="card__actions">
        <button type="button" className="btn btn--primary" onClick={() => void copy("Link", storyUrl(item.clusterId))}>
          Copy link
        </button>
        <button type="button" className="btn btn--ghost" onClick={download}>
          Download picture
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => void copy("Text", alt)}>
          Copy picture text
        </button>
      </div>
      <p role="status">{status}</p>
    </details>
  );
}
