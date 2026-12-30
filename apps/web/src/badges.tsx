import { ATTRIBUTION_BADGES, attributionMeta, type AttributionKind } from "./lib";
import { Tip } from "./ui";

/** Shape glyph: distinct silhouette + text label so badges survive greyscale/colour-blind (PRJ-6005). */
function BadgeShape({ shape }: { shape: string }) {
  return (
    <svg className="attr-badge__shape" viewBox="0 0 12 12" width="11" height="11" aria-hidden="true" focusable="false">
      {shape === "circle" && <circle cx="6" cy="6" r="4.5" fill="currentColor" />}
      {shape === "diamond" && <path d="M6 1 11 6 6 11 1 6Z" fill="currentColor" />}
      {shape === "square" && <rect x="1.5" y="1.5" width="9" height="9" rx="1" fill="currentColor" />}
      {shape === "shield" && <path d="M6 1 10.5 2.8V6c0 2.7-1.9 4.2-4.5 5-2.6-.8-4.5-2.3-4.5-5V2.8Z" fill="currentColor" />}
    </svg>
  );
}

export function AttributionBadge({ kind, label, detail }: { kind: AttributionKind; label?: string; detail?: boolean }) {
  const meta = attributionMeta(kind);
  return (
    <span className={`attr-badge attr-badge--${kind}`} data-kind={kind} data-shape={meta.shape} title={detail ? meta.description : undefined}>
      <BadgeShape shape={meta.shape} />
      <span className="attr-badge__label">{label ?? meta.label}</span>
    </span>
  );
}

/** Compact legend: shape + label + meaning for onboarding/footer (PRJ-6005). */
export function AttributionLegend({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`attr-legend ${compact ? "attr-legend--compact" : ""}`} role="group" aria-label="Attribution badge legend">
      <span className="attr-legend__title">Attribution badges:</span>
      {ATTRIBUTION_BADGES.map((b) => (
        <span key={b.kind} className="attr-legend__item">
          {compact ? (
            <Tip text={b.description}>
              <AttributionBadge kind={b.kind} />
            </Tip>
          ) : (
            <>
              <AttributionBadge kind={b.kind} />
              <span className="attr-legend__desc">{b.description}</span>
            </>
          )}
        </span>
      ))}
    </div>
  );
}
