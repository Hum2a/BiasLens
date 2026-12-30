import { useMemo, useRef, useState, type ReactNode } from "react";
import type { FeedItem } from "./lib";
import { Icon } from "./icons";
import { HeadlineContrasts } from "./headlineContrasts";
import {
  CHART_META,
  OPPORTUNITY_THRESHOLDS,
  VIZ_COLORS,
  iqrSummary,
  languageHeatmap,
  opportunityPoints,
  riverPulse,
  outletsWithoutLean,
  spectrumDots,
  topicScatter,
  vizCaption,
  type HeatCell,
} from "./viz";

const W = 720;
function exportSvgAsPng(svg: SVGSVGElement | null, filename: string, caption: string) {
  if (!svg) return;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const h = Number(clone.getAttribute("height")) || 300;
  const captionH = 46;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(W));
  clone.setAttribute("height", String(h + captionH));
  clone.setAttribute("viewBox", `0 0 ${W} ${h + captionH}`);
  const cs = getComputedStyle(document.documentElement);
  const cssVars = ["--paper", "--ink", "--ink-faint", "--line", "--spectrum-left", "--spectrum-mid", "--spectrum-right", "--accent", "--warn", "--accent-soft"];
  const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
  style.textContent = `svg{${cssVars.map((v) => `${v}:${cs.getPropertyValue(v)};`).join("")}font-family:system-ui,sans-serif;background:var(--paper)}`;
  clone.insertBefore(style, clone.firstChild);
  const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  bg.setAttribute("x", "0");
  bg.setAttribute("y", String(h));
  bg.setAttribute("width", String(W));
  bg.setAttribute("height", String(captionH));
  bg.setAttribute("fill", cs.getPropertyValue("--paper") || "#fff");
  clone.appendChild(bg);
  const captionText = document.createElementNS("http://www.w3.org/2000/svg", "text");
  captionText.setAttribute("x", "16");
  captionText.setAttribute("y", String(h + 20));
  captionText.setAttribute("font-size", "11");
  captionText.setAttribute("fill", cs.getPropertyValue("--ink-faint") || "#666");
  const lines: string[] = [];
  let rest = caption;
  while (rest.length > 0 && lines.length < 2) {
    lines.push(rest.slice(0, 110));
    rest = rest.slice(110);
  }
  lines.forEach((line, i) => {
    const t = captionText.cloneNode() as SVGTextElement;
    t.setAttribute("y", String(h + 18 + i * 14));
    t.textContent = line;
    clone.appendChild(t);
  });
  const xml = new XMLSerializer().serializeToString(clone);
  const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }));
  const img = new Image();
  img.onload = () => {
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = W * scale;
    canvas.height = (h + captionH) * scale;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, W, h + captionH);
      canvas.toBlob((blob) => {
        if (!blob) return;
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        URL.revokeObjectURL(a.href);
      }, "image/png");
    }
    URL.revokeObjectURL(url);
  };
  img.onerror = () => URL.revokeObjectURL(url);
  img.src = url;
}

const signed = (n: number) => (Math.round(n) > 0 ? `+${Math.round(n)}` : String(Math.round(n)));

function ChartCard({
  meta,
  caption,
  svgRef,
  filename,
  isEmpty,
  table,
  children,
}: {
  meta: { id: string; title: string; question: string; emptyMessage: string };
  caption: string;
  svgRef: React.RefObject<SVGSVGElement | null>;
  filename: string;
  isEmpty: boolean;
  /** The same data as text, for anyone who cannot see or use the picture (PRJ-6016). The first cell names its row. */
  table: { head: string[]; rows: ReactNode[][] };
  children: ReactNode;
}) {
  return (
    <section className="viz-card" id={`viz-${meta.id}`} aria-labelledby={`viz-title-${meta.id}`}>
      <div className="viz-card__head">
        <div>
          <h3 id={`viz-title-${meta.id}`}>{meta.title}</h3>
          <p className="viz-card__question">{meta.question}</p>
        </div>
        <button type="button" className="btn btn--ghost" onClick={() => exportSvgAsPng(svgRef.current, filename, caption)} disabled={isEmpty} aria-label={`Export PNG with caption: ${meta.title}`}>
          Export PNG
        </button>
      </div>
      {isEmpty ? (
        <p className="state state--empty viz-empty">{meta.emptyMessage}</p>
      ) : (
        <div className="viz-frame">{children}</div>
      )}
      <p className="viz-caption">{caption}</p>
      {!isEmpty && (
        <details className="viz-table">
          <summary>Show as a table</summary>
          <div className="viz-table__scroll" role="region" aria-label={`${meta.title} table`} tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {table.head.map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map(([name, ...cells], i) => (
                  <tr key={i}>
                    <th scope="row">{name}</th>
                    {cells.map((c, j) => (
                      <td key={j}>{c}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}

export function Insights({ items, generatedAt, onQueue, onBack }: { items: FeedItem[]; generatedAt?: string; onQueue?: (item: FeedItem) => void; onBack: () => void }) {
  const at = generatedAt ?? new Date().toISOString();
  const pulseRef = useRef<SVGSVGElement | null>(null);
  const spectrumRef = useRef<SVGSVGElement | null>(null);
  const scatterRef = useRef<SVGSVGElement | null>(null);
  const heatRef = useRef<SVGSVGElement | null>(null);
  const oppRef = useRef<SVGSVGElement | null>(null);
  const [selectedCluster, setSelectedCluster] = useState<string>("");
  const [activeDot, setActiveDot] = useState<number | null>(null);
  const [selectedCell, setSelectedCell] = useState<{ source: string; cell: HeatCell } | null>(null);

  const byId = useMemo(() => new Map(items.map((i) => [i.clusterId, i])), [items]);
  const clustersWithSpread = useMemo(() => items.filter((i) => ((i.otherHeadlines?.length ?? 0) > 0 || i.memberCount > 1) && spectrumDots(i).length > 0), [items]);
  const chosenClusterId = selectedCluster && byId.has(selectedCluster) ? selectedCluster : (clustersWithSpread[0]?.clusterId ?? items[0]?.clusterId ?? "");
  const chosen = byId.get(chosenClusterId);
  const dots = useMemo(() => (chosen ? spectrumDots(chosen) : []), [chosen]);
  const noLean = useMemo(() => (chosen ? outletsWithoutLean(chosen) : []), [chosen]);
  const iqr = useMemo(() => iqrSummary(dots.map((d) => d.bias)), [dots]);
  const pulse = useMemo(() => riverPulse(items, Date.parse(at) || Date.now()), [items, at]);
  const pulseHasData = pulse.some((b) => b.total > 0);
  const topics = useMemo(() => topicScatter(items), [items]);
  const heat = useMemo(() => languageHeatmap(items), [items]);
  const heatHasData = heat.rows.length > 0 && heat.topics.length > 0;
  const opps = useMemo(() => opportunityPoints(items), [items]);

  const pulseCaption = vizCaption("River pulse (24h, local timezone)", items.length, at);
  const spectrumCaption = vizCaption("Spectrum distribution", chosen ? Math.max(1, dots.length) : 0, at);
  const scatterCaption = vizCaption("Coverage vs spectrum by topic", items.length, at);
  const heatCaption = vizCaption("Loaded-language heatmap", items.length, at);
  const oppCaption = vizCaption("Memeability vs spectrum spread", opps.length, at);
  const meta = (id: string) => CHART_META.find((m) => m.id === id)!;

  const xBias = (b: number) => 40 + ((b + 100) / 200) * (W - 80);

  return (
    <div className="insights" role="group" aria-label="Insights and data visualisations">
      <div className="panel__head">
        <div>
          <p className="eyebrow">Insights · explainable data views · estimates, not verdicts</p>
          <h2>Data visualisations</h2>
          <p className="panel__meta">All charts use the current river feed ({items.length} stories). Direct labels preferred over legends; sparse cells are hatched; every export includes its caption.</p>
        </div>
        <div className="card__actions">
          <button type="button" className="btn btn--ghost" onClick={onBack}>
            Back to river
          </button>
        </div>
      </div>

      <HeadlineContrasts />

      <ChartCard meta={meta("pulse")} caption={pulseCaption} svgRef={pulseRef} filename="biaslens-river-pulse.png" isEmpty={!pulseHasData} table={{ head: ["Hour", "Stories", "Left", "Centre", "Right", "Breaking"], rows: pulse.map((b) => [b.hourLabel, b.total, b.left, b.centre, b.right, b.breaking]) }}>
        <svg ref={pulseRef} viewBox={`0 0 ${W} 280`} width="100%" height="280" role="img" aria-label="River pulse: story volume and left/centre/right balance by hour over the last 24 hours">
          <title>River pulse over the last 24 hours</title>
          {(() => {
            const top = 238;
            const base = 250;
            const max = Math.max(1, ...pulse.map((b) => b.total));
            const slot = (W - 90) / 24;
            const barW = slot - 5;
            const mean = pulse.reduce((s, b) => s + b.total, 0) / 24;
            const meanY = base - (mean / max) * top;
            return (
              <>
                {/* Stripes and dots, so the lean can be told without colour. */}
                <defs>
                  <pattern id="pulse-left" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <rect width="7" height="7" fill={VIZ_COLORS.left} />
                    <rect width="2.5" height="7" fill={VIZ_COLORS.paper} />
                  </pattern>
                  <pattern id="pulse-right" width="7" height="7" patternUnits="userSpaceOnUse">
                    <rect width="7" height="7" fill={VIZ_COLORS.right} />
                    <circle cx="3.5" cy="3.5" r="1.8" fill={VIZ_COLORS.ink} />
                  </pattern>
                </defs>
                <line x1="40" y1={base} x2={W - 20} y2={base} stroke={VIZ_COLORS.line} strokeWidth="1" />
                <line x1="40" y1={meanY} x2={W - 20} y2={meanY} stroke={VIZ_COLORS.faint} strokeWidth="1" strokeDasharray="4 4" />
                <text x={W - 20} y={meanY - 4} textAnchor="end" fontSize="10" fill={VIZ_COLORS.faint}>
                  mean {mean.toFixed(1)}/h
                </text>
                <text x="40" y="18" fontSize="11" fill={VIZ_COLORS.ink}>
                  Blue stripes = left, plain grey = centre or no lean found, amber dots = right. ▲ = breaking spike.
                </text>
                {pulse.map((b, i) => {
                  const x = 50 + i * slot;
                  const h = (b.total / max) * (top - 20);
                  const seg = (n: number) => (b.total > 0 ? (n / b.total) * h : 0);
                  const hc = seg(b.centre);
                  const hr = seg(b.right);
                  const hl = seg(b.left);
                  const yBase = base - h;
                  return (
                    <g key={b.startIso}>
                      <title>{`${b.hourLabel}: ${b.total} stories (left ${b.left}, centre ${b.centre}, right ${b.right}${b.breaking ? `, breaking ${b.breaking}` : ""})`}</title>
                      {hl > 0 && <rect x={x} y={yBase} width={barW} height={hl} fill="url(#pulse-left)" stroke={VIZ_COLORS.left} rx="1" />}
                      {hc > 0 && <rect x={x} y={yBase + hl} width={barW} height={hc} fill={VIZ_COLORS.mid} rx="1" />}
                      {hr > 0 && <rect x={x} y={yBase + hl + hc} width={barW} height={hr} fill="url(#pulse-right)" stroke={VIZ_COLORS.right} rx="1" />}
                      {b.spike && (
                        <text x={x + barW / 2} y={Math.max(30, yBase - 4)} textAnchor="middle" fontSize="10" fill={VIZ_COLORS.caution}>
                          ▲
                        </text>
                      )}
                      {i % 4 === 0 && (
                        <text x={x + barW / 2} y={264} textAnchor="middle" fontSize="9" fill={VIZ_COLORS.faint}>
                          {b.hourLabel}
                        </text>
                      )}
                    </g>
                  );
                })}
              </>
            );
          })()}
        </svg>
      </ChartCard>

      <ChartCard meta={meta("spectrum")} caption={spectrumCaption} svgRef={spectrumRef} filename="biaslens-spectrum-distribution.png" isEmpty={!chosen || dots.length === 0} table={{ head: ["Outlet", "Lean estimate"], rows: [...dots.map((d) => [d.sourceName, signed(d.bias)]), ...noLean.map((n) => [n, "None found"])] }}>
        <div className="viz-controls">
          <label className="field">
            <span>Cluster</span>
            <select value={chosenClusterId} onChange={(e) => { setSelectedCluster(e.target.value); setActiveDot(null); }}>
              {(clustersWithSpread.length ? clustersWithSpread : items).map((it) => (
                <option key={it.clusterId} value={it.clusterId}>
                  {it.headline.slice(0, 80)} ({it.otherHeadlines.length + 1} outlets)
                </option>
              ))}
            </select>
          </label>
        </div>
        {noLean.length > 0 && <p className="panel__meta">No lean found, so not shown: {noLean.join(", ")}.</p>}
        <svg ref={spectrumRef} viewBox={`0 0 ${W} 250`} width="100%" height="250" role="group" aria-label={`Spectrum distribution for ${chosen?.headline ?? "selected cluster"}: outlet dots, median, IQR and confidence shading`}>
          <title>Spectrum distribution per outlet</title>
          {(() => {
            const axisY = 180;
            const iqrW = iqr ? xBias(iqr.q3) - xBias(iqr.q1) : 0;
            const conf = chosen ? Math.max(0.2, Math.min(1, chosen.scores.biasConfidence)) : 0.5;
            const confW = 180 * conf;
            const mid = iqr?.median ?? 0;
            const medX = xBias(mid);
            return (
              <>
                <defs>
                  <pattern id="spectrum-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <line x1="0" y1="0" x2="0" y2="6" stroke={VIZ_COLORS.line} strokeWidth="1" />
                  </pattern>
                </defs>
                <text x="40" y="18" fontSize="11" fill={VIZ_COLORS.ink}>
                  Dots = outlets (focus or tap a dot to read its label; tap opens the story). Shaded band = IQR; outer band = confidence ({Math.round(conf * 100)}%).
                </text>
                {/* Confidence shading */}
                <rect x={medX - confW / 2} y={70} width={confW} height={110} fill={VIZ_COLORS.mid} opacity="0.1" rx="6" />
                {/* IQR box */}
                {iqr && iqrW > 0 && <rect x={xBias(iqr.q1)} y={86} width={iqrW} height={78} fill="url(#spectrum-hatch)" stroke={VIZ_COLORS.line} strokeDasharray="3 3" />}
                <line x1="40" y1={axisY} x2={W - 40} y2={axisY} stroke={VIZ_COLORS.line} strokeWidth="1" />
                {[-100, -50, 0, 50, 100].map((t) => (
                  <g key={t}>
                    <line x1={xBias(t)} y1={axisY - 4} x2={xBias(t)} y2={axisY + 4} stroke={VIZ_COLORS.faint} />
                    <text x={xBias(t)} y={axisY + 18} textAnchor="middle" fontSize="10" fill={VIZ_COLORS.faint}>
                      {t > 0 ? `+${t}` : t}
                    </text>
                  </g>
                ))}
                <text x={xBias(-50)} y={axisY + 34} textAnchor="middle" fontSize="10" fill={VIZ_COLORS.left}>
                  Left-leaning estimate
                </text>
                <text x={xBias(50)} y={axisY + 34} textAnchor="middle" fontSize="10" fill={VIZ_COLORS.right}>
                  Right-leaning estimate
                </text>
                {dots.length > 1 && (
                  <>
                    <line x1={medX} y1={64} x2={medX} y2={184} stroke={VIZ_COLORS.ink} strokeWidth="2" />
                    <text x={medX} y={56} textAnchor="middle" fontSize="10" fill={VIZ_COLORS.ink}>
                      median {signed(mid)}
                    </text>
                  </>
                )}
                {dots.map((d, i) => {
                  const cx = xBias(d.bias);
                  const cy = 125 + d.y * 70;
                  const isActive = activeDot === i;
                  return (
                    <g key={d.sourceName}>
                      <a
                        href={d.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={d.label}
                        onFocus={() => setActiveDot(i)}
                        onBlur={() => setActiveDot((cur) => (cur === i ? null : cur))}
                      >
                        <circle
                          cx={cx}
                          cy={cy}
                          r={isActive ? 9 : 7}
                          fill={d.bias <= -8 ? VIZ_COLORS.left : d.bias >= 8 ? VIZ_COLORS.right : VIZ_COLORS.mid}
                          stroke={VIZ_COLORS.ink}
                          strokeWidth={isActive ? 2 : 1}
                          onMouseEnter={() => setActiveDot(i)}
                          onMouseLeave={() => setActiveDot((cur) => (cur === i ? null : cur))}
                        >
                          <title>{d.label}</title>
                        </circle>
                      </a>
                      {(isActive || dots.length <= 4) && (
                        <text x={Math.min(W - 130, Math.max(50, cx))} y={cy - 12} textAnchor="middle" fontSize="10" fill={VIZ_COLORS.ink}>
                          {d.sourceName} {d.bias > 0 ? `+${d.bias}` : d.bias}
                        </text>
                      )}
                    </g>
                  );
                })}
              </>
            );
          })()}
        </svg>
      </ChartCard>

      <ChartCard meta={meta("scatter")} caption={scatterCaption} svgRef={scatterRef} filename="biaslens-topic-scatter.png" isEmpty={topics.length === 0} table={{ head: ["Topic", "Stories", "Lean estimate", "Meme potential"], rows: topics.map((t) => [t.topic, t.volume, signed(t.medianBias), Math.round(t.memeability)]) }}>
        <svg ref={scatterRef} viewBox={`0 0 ${W} 300`} width="100%" height="300" role="img" aria-label="Topic scatter: spectrum median on x axis, coverage volume on y axis, bubble size is memeability">
          <title>Coverage volume vs spectrum by topic</title>
          {(() => {
            const maxVol = Math.max(1, ...topics.map((t) => t.volume));
            const x = (b: number) => 60 + ((b + 100) / 200) * (W - 110);
            const y = (v: number) => 245 - (v / maxVol) * 180;
            const avgVol = items.length / Math.max(1, topics.length);
            return (
              <>
                <text x="60" y="18" fontSize="11" fill={VIZ_COLORS.ink}>
                  Quadrants: high-volume one-sided coverage sits top-left or top-right; balanced coverage stays near the centre line.
                </text>
                <rect x="60" y="30" width={x(0) - 60} height="220" fill={VIZ_COLORS.left} opacity="0.04" />
                <rect x={x(0)} y="30" width={W - 50 - x(0)} height="220" fill={VIZ_COLORS.right} opacity="0.04" />
                <line x1={x(0)} y1="30" x2={x(0)} y2="250" stroke={VIZ_COLORS.line} strokeDasharray="4 4" />
                <line x1="60" y1={y(avgVol)} x2={W - 50} y2={y(avgVol)} stroke={VIZ_COLORS.line} strokeDasharray="4 4" />
                <text x={W - 54} y={y(avgVol) - 4} textAnchor="end" fontSize="9" fill={VIZ_COLORS.faint}>
                  average volume ({avgVol.toFixed(1)})
                </text>
                <text x="62" y="42" fontSize="9" fill={VIZ_COLORS.left}>
                  Left-leaning
                </text>
                <text x={W - 54} y="42" textAnchor="end" fontSize="9" fill={VIZ_COLORS.right}>
                  Right-leaning
                </text>
                <line x1="60" y1="250" x2={W - 50} y2="250" stroke={VIZ_COLORS.line} />
                {[-100, -50, 0, 50, 100].map((t) => (
                  <text key={t} x={x(t)} y="266" textAnchor="middle" fontSize="9" fill={VIZ_COLORS.faint}>
                    {t > 0 ? `+${t}` : t}
                  </text>
                ))}
                {topics.map((t) => {
                  const r = 5 + Math.sqrt(t.memeability) * 1.1;
                  const cx = x(t.medianBias);
                  const cy = y(t.volume);
                  return (
                    <g key={t.topic}>
                      <title>{`${t.topic}: ${t.quadrant}; volume ${t.volume}, mean median lean ${t.medianBias > 0 ? "+" : ""}${t.medianBias}, memeability ${t.memeability}, spread ${t.spread}`}</title>
                      <circle cx={cx} cy={cy} r={r} fill={t.medianBias <= -8 ? VIZ_COLORS.left : t.medianBias >= 8 ? VIZ_COLORS.right : VIZ_COLORS.mid} opacity="0.75" stroke={VIZ_COLORS.ink} strokeWidth="1" />
                      <text x={cx} y={Math.max(52, cy - r - 4)} textAnchor="middle" fontSize="10" fill={VIZ_COLORS.ink}>
                        {t.topic} ({t.volume})
                      </text>
                    </g>
                  );
                })}
              </>
            );
          })()}
        </svg>
      </ChartCard>

      <ChartCard meta={meta("heatmap")} caption={heatCaption} svgRef={heatRef} filename="biaslens-loaded-language-heatmap.png" isEmpty={!heatHasData}
        table={{
          head: ["Outlet", ...heat.topics],
          rows: heat.rows.map((row) => [
            row.sourceName,
            ...row.cells.map((cell) =>
              cell.sample === 0 ? (
                "No stories"
              ) : (
                <button type="button" className="link-btn" onClick={() => setSelectedCell({ source: row.sourceName, cell })}>
                  {cell.loaded} of {cell.sample}
                  <span className="sr-only"> stories use loaded words. Show examples.</span>
                </button>
              ),
            ),
          ]),
        }}
      >
        {heatHasData && (
          <>
            <svg ref={heatRef} viewBox={`0 0 ${W} ${Math.max(150, 70 + heat.rows.length * 34)}`} width="100%" height={Math.max(150, 70 + heat.rows.length * 34)} role="img" aria-label="Heatmap of loaded-language rate by source and topic with sample sizes">
              <title>Loaded-language rate by source and topic</title>
              <defs>
                <pattern id="heat-sparse" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <line x1="0" y1="0" x2="0" y2="6" stroke={VIZ_COLORS.line} strokeWidth="1.5" />
                </pattern>
              </defs>
              <text x="12" y="16" fontSize="11" fill={VIZ_COLORS.ink}>
                Cell = loaded cues / stories (darker = higher rate). Hatched = sparse (n=1). Click a cell for example headlines.
              </text>
              {heat.topics.map((topic, ti) => (
                <text key={topic} x={190 + ti * 86 + 40} y="46" textAnchor="middle" fontSize="10" fill={VIZ_COLORS.ink}>
                  {topic}
                </text>
              ))}
              {heat.rows.map((row, ri) => (
                <g key={row.sourceName}>
                  <text x="184" y={74 + ri * 34} textAnchor="end" fontSize="10" fill={VIZ_COLORS.ink}>
                    {row.sourceName.slice(0, 22)} ({row.total})
                  </text>
                  {row.cells.map((cell, ci) => {
                    const x = 190 + ci * 86;
                    const y = 54 + ri * 34;
                    const fill = cell.rate === null ? VIZ_COLORS.line : cell.rate > 0 ? VIZ_COLORS.caution : VIZ_COLORS.mid;
                    const opacity = cell.rate === null ? 1 : 0.12 + Math.min(0.75, cell.rate * 0.75);
                    const isSparse = cell.sample > 0 && cell.sample < 2;
                    const selected = selectedCell?.source === row.sourceName && selectedCell.cell.topic === cell.topic;
                    return (
                      <g key={cell.topic} onClick={() => setSelectedCell({ source: row.sourceName, cell })} style={{ cursor: cell.sample > 0 ? "pointer" : "default" }}>
                        <title>{`${row.sourceName} × ${cell.topic}: ${cell.rate === null ? "no stories" : `${Math.round(cell.rate * 100)}% loaded (${cell.loaded}/${cell.sample})`}${cell.examples[0] ? ` — e.g. ${cell.examples[0].headline}` : ""}`}</title>
                        <rect x={x} y={y} width="80" height="26" rx="4" fill={isSparse ? "url(#heat-sparse)" : fill} opacity={isSparse ? 1 : opacity} stroke={selected ? VIZ_COLORS.accent : VIZ_COLORS.line} strokeWidth={selected ? 2 : 1} />
                        <text x={x + 40} y={y + 17} textAnchor="middle" fontSize="10" fill={VIZ_COLORS.ink}>
                          {cell.sample === 0 ? "—" : `${cell.loaded}/${cell.sample}`}
                        </text>
                      </g>
                    );
                  })}
                </g>
              ))}
            </svg>
            {selectedCell && (
              <div className="viz-drilldown" role="region" aria-label="Heatmap cell examples">
                <strong>
                  {selectedCell.source} × {selectedCell.cell.topic}:
                </strong>{" "}
                {selectedCell.cell.sample === 0 ? "No stories in this cell." : `${selectedCell.cell.loaded}/${selectedCell.cell.sample} stories with loaded language.`}
                {selectedCell.cell.examples.length > 0 && (
                  <ul>
                    {selectedCell.cell.examples.map((ex) => {
                      const item = byId.get(ex.clusterId);
                      return (
                        <li key={ex.storyId}>
                          {item ? (
                            <a href={item.url} target="_blank" rel="noopener noreferrer">
                              {ex.headline}
                            </a>
                          ) : (
                            ex.headline
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
      </ChartCard>

      <ChartCard meta={meta("opportunity")} caption={oppCaption} svgRef={oppRef} filename="biaslens-meme-opportunity.png" isEmpty={opps.length === 0} table={{ head: ["Story", "Spread", "Meme potential", "Risk", "Opportunity"], rows: opps.map((o) => [o.headline, Math.round(o.spread), Math.round(o.memeability), Math.round(o.risk), o.opportunity ? "Yes" : "No"]) }}>
        <svg ref={oppRef} viewBox={`0 0 ${W} 320`} width="100%" height="320" role="img" aria-label="Scatter of memeability against spectrum spread with the opportunity zone in the top right and risk-flagged points marked">
          <title>Memeability vs spectrum spread</title>
          {(() => {
            const x = (spread: number) => 55 + (Math.max(0, Math.min(100, spread)) / 100) * (W - 100);
            const y = (m: number) => 255 - (Math.max(0, Math.min(100, m)) / 100) * 205;
            const ox = x(OPPORTUNITY_THRESHOLDS.minSpread);
            const oy = y(OPPORTUNITY_THRESHOLDS.minMeme);
            return (
              <>
                <text x="55" y="16" fontSize="11" fill={VIZ_COLORS.ink}>
                  Top-right = opportunity zone (spread ≥ {OPPORTUNITY_THRESHOLDS.minSpread}, memeability ≥ {OPPORTUNITY_THRESHOLDS.minMeme}, risk &lt; 60). Amber ring = risk-flagged (not an opportunity).
                </text>
                <rect x={ox} y={30} width={W - 55 - ox} height={oy - 30} fill={VIZ_COLORS.accent} opacity="0.08" />
                <line x1={ox} y1="30" x2={ox} y2="255" stroke={VIZ_COLORS.accent} strokeDasharray="4 4" opacity="0.5" />
                <line x1="55" y1={oy} x2={W - 45} y2={oy} stroke={VIZ_COLORS.accent} strokeDasharray="4 4" opacity="0.5" />
                <text x={W - 50} y="46" textAnchor="end" fontSize="10" fill={VIZ_COLORS.accent}>
                  Opportunity zone
                </text>
                <line x1="55" y1="255" x2={W - 45} y2="255" stroke={VIZ_COLORS.line} />
                <line x1="55" y1="30" x2="55" y2="255" stroke={VIZ_COLORS.line} />
                <text x={W - 45} y="274" textAnchor="end" fontSize="10" fill={VIZ_COLORS.faint}>
                  Spectrum spread → (0–100)
                </text>
                <text x="48" y="38" textAnchor="end" fontSize="10" fill={VIZ_COLORS.faint} transform="rotate(-90 48 38)">
                  Memeability
                </text>
                {opps.map((p) => {
                  const cx = x(p.spread);
                  const cy = y(p.memeability);
                  const item = byId.get(p.clusterId);
                  return (
                    <g
                      key={p.clusterId}
                      onClick={() => {
                        if (item && onQueue) onQueue(item);
                      }}
                      style={{ cursor: item && onQueue ? "pointer" : "default" }}
                    >
                      <title>{`${p.headline} — ${p.sourceName}: spread ${p.spread}, memeability ${p.memeability}, risk ${p.risk}${p.opportunity ? " — OPPORTUNITY: click to send to meme queue" : p.flagged ? " — risk-flagged, review before use" : ""}`}</title>
                      {p.flagged ? (
                        <circle cx={cx} cy={cy} r={7} fill="none" stroke={VIZ_COLORS.caution} strokeWidth="2.5" />
                      ) : (
                        <circle cx={cx} cy={cy} r={p.opportunity ? 6.5 : 4.5} fill={p.opportunity ? VIZ_COLORS.accent : VIZ_COLORS.mid} opacity={p.opportunity ? 0.9 : 0.55} stroke={VIZ_COLORS.ink} strokeWidth="0.8" />
                      )}
                      {p.opportunity && (
                        <text x={Math.min(W - 110, cx + 9)} y={Math.max(42, cy - 7)} fontSize="9.5" fill={VIZ_COLORS.ink}>
                          {p.headline.slice(0, 34)}
                          {p.headline.length > 34 ? "…" : ""}
                        </text>
                      )}
                    </g>
                  );
                })}
              </>
            );
          })()}
        </svg>
        {onQueue && (
          <ul className="viz-opp-list" aria-label="Opportunity clusters">
            {opps.slice(0, 5).map((p) => {
              const item = byId.get(p.clusterId);
              return (
                <li key={p.clusterId}>
                  <span>
                    {p.opportunity ? (
                      <span className="viz-opp-tag viz-opp-tag--go">
                        <Icon name="sparkles" size={14} /> Opportunity
                      </span>
                    ) : p.flagged ? (
                      <span className="viz-opp-tag viz-opp-tag--risk">
                        <Icon name="alert" size={14} /> Risk-flagged
                      </span>
                    ) : (
                      <span className="viz-opp-tag">Candidate</span>
                    )}{" "}
                    <strong>{p.headline}</strong> — spread {p.spread}, meme {p.memeability}, risk {p.risk}
                  </span>
                  {item && (
                    <button type="button" className="btn btn--ghost" onClick={() => onQueue(item)}>
                      Send to meme queue
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </ChartCard>
    </div>
  );
}
