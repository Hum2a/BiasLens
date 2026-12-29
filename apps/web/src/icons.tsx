import type { SVGProps } from "react";

/**
 * Stroke-consistent icon set (PRJ-6011): Lucide-style 24px grid, 1.75 stroke, round caps/joins,
 * currentColor. Custom glyphs: spectrum, cluster, memeability. Text labels accompany ambiguous actions.
 */
export type IconName =
  | "search"
  | "bookmark"
  | "bookmarkFilled"
  | "share"
  | "compare"
  | "sparkles"
  | "external"
  | "refresh"
  | "arrowUp"
  | "arrowDown"
  | "arrowLeft"
  | "arrowRight"
  | "check"
  | "close"
  | "alert"
  | "plus"
  | "trash"
  | "eyeOff"
  | "sliders"
  | "pulse"
  | "grid"
  | "flame"
  | "spectrum"
  | "cluster"
  | "meme"
  | "info"
  | "keyboard"
  | "touch"
  | "chevronDown";

export const ICON_PATHS: Record<IconName, string[]> = {
  search: ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z", "m21 21-4.3-4.3"],
  bookmark: ["M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2Z"],
  bookmarkFilled: ["M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2Z"],
  share: ["M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7", "M16 6l-4-4-4 4", "M12 2v14"],
  compare: ["M4 4h7v16H4Z", "M13 4h7v16h-7Z", "M7.5 8v6", "M16.5 8v6"],
  sparkles: ["m12 3 1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9Z", "m19 15 .9 2.1 2.1.9-2.1.9L19 21l-.9-2.1-2.1-.9 2.1-.9Z", "m5 14 .7 1.8L7.5 16.5l-1.8.7L5 19l-.7-1.8L2.5 16.5l1.8-.7Z"],
  external: ["M15 3h6v6", "M10 14 21 3", "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"],
  refresh: ["M21 12a9 9 0 1 1-2.6-6.4L21 8", "M21 3v5h-5"],
  arrowUp: ["M12 19V5", "m5 12 7-7 7 7"],
  arrowDown: ["M12 5v14", "m19 12-7 7-7-7"],
  arrowLeft: ["M19 12H5", "m12 19-7-7 7-7"],
  arrowRight: ["M5 12h14", "m12 5 7 7-7 7"],
  check: ["M20 6 9 17l-5-5"],
  close: ["M18 6 6 18", "m6 6 12 12"],
  alert: ["m10.3 3.9-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3.1l-8-14a2 2 0 0 0-3.4 0Z", "M12 9v4", "M12 17h.01"],
  plus: ["M12 5v14", "M5 12h14"],
  trash: ["M3 6h18", "M8 6V4h8v2", "M19 6l-1 14H6L5 6", "M10 11v6", "M14 11v6"],
  eyeOff: ["M3 3l18 18", "M10.6 10.6a2 2 0 0 0 2.8 2.8", "M9.9 4.2A10.7 10.7 0 0 1 12 4c7 0 10 8 10 8a17 17 0 0 1-2.2 3.2", "M6.6 6.6C3.7 8.3 2 12 2 12s3 8 10 8a10.6 10.6 0 0 0 5.4-1.5"],
  sliders: ["M4 21v-7", "M4 10V3", "M12 21v-9", "M12 8V3", "M20 21v-5", "M20 12V3", "M2 14h4", "M10 8h4", "M18 16h4"],
  pulse: ["M3 12h4l3-8 4 16 3-8h4"],
  grid: ["M3 3h7v7H3Z", "M14 3h7v7h-7Z", "M3 14h7v7H3Z", "M14 14h7v7h-7Z"],
  flame: ["M12 22c4 0 7-2.7 7-7 0-3-2-5-3.5-6.5C14 7 13 4 13 2c0 0-1.5 2-2 5-.5 2.5-1 4-2.5 5C8 12.8 5 13 5 16c0 3.3 3 6 7 6Z"],
  spectrum: ["M3 12h18", "M8 8v8", "M12 5v14", "M16 8v8"],
  cluster: ["M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z", "M5 5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z", "M19 5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z", "M12 15v2a3 3 0 0 0 3 3h2", "M12 15v2a3 3 0 0 1-3 3H7"],
  meme: ["M4 5h16v11H9l-5 4Z", "M8 9h8", "M8 12h5"],
  info: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z", "M12 16v-4", "M12 8h.01"],
  keyboard: ["M3 6h18v12H3Z", "M7 10h.01", "M11 10h.01", "M15 10h.01", "M7 14h10"],
  touch: ["M9 11V6a2 2 0 1 1 4 0v5", "M13 11V9.5a2 2 0 1 1 4 0V13", "M17 12.5a2 2 0 0 1 3 1.7V16a6 6 0 0 1-6 6h-2a6 6 0 0 1-4.5-2L5 16.5a1.8 1.8 0 0 1 2.6-2.5L9 15"],
  chevronDown: ["m6 9 6 6 6-6"],
};

export const ICON_GALLERY: { name: IconName; label: string; group: string }[] = [
  { name: "search", label: "Search", group: "Actions" },
  { name: "bookmark", label: "Save", group: "Actions" },
  { name: "share", label: "Share", group: "Actions" },
  { name: "compare", label: "Compare", group: "Actions" },
  { name: "external", label: "Open source", group: "Actions" },
  { name: "refresh", label: "Refresh", group: "Actions" },
  { name: "arrowUp", label: "Move up", group: "Actions" },
  { name: "arrowDown", label: "Move down", group: "Actions" },
  { name: "check", label: "Confirm", group: "Actions" },
  { name: "close", label: "Close", group: "Actions" },
  { name: "alert", label: "Risk / alert", group: "Status" },
  { name: "spectrum", label: "Spectrum (custom)", group: "Custom BiasLens" },
  { name: "cluster", label: "Cluster (custom)", group: "Custom BiasLens" },
  { name: "meme", label: "Memeability (custom)", group: "Custom BiasLens" },
  { name: "flame", label: "Breaking / buzz", group: "Status" },
  { name: "pulse", label: "River pulse", group: "Insights" },
  { name: "grid", label: "Board / grid", group: "Insights" },
  { name: "touch", label: "Touch / mobile", group: "Accessibility" },
  { name: "keyboard", label: "Keyboard", group: "Accessibility" },
];

export function Icon({
  name,
  size = 16,
  label,
  className,
  ...rest
}: { name: IconName; size?: number; label?: string; className?: string } & Omit<SVGProps<SVGSVGElement>, "name" | "width" | "height">) {
  const filled = name === "bookmarkFilled";
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`icon ${className ?? ""}`.trim()}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      data-icon={name}
      {...rest}
    >
      {ICON_PATHS[name].map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}

/** Gallery used on the Methodology page to enforce consistent stroke/size/labels (PRJ-6011). */
export function IconGallery() {
  const groups = [...new Set(ICON_GALLERY.map((i) => i.group))];
  return (
    <div className="icon-gallery" role="group" aria-label="Icon set">
      {groups.map((group) => (
        <div key={group} className="icon-gallery__group">
          <h4>{group}</h4>
          <ul>
            {ICON_GALLERY.filter((i) => i.group === group).map((i) => (
              <li key={i.name}>
                <span className="icon-gallery__tile">
                  <Icon name={i.name} size={20} />
                </span>
                <span>{i.label}</span>
                <code>{i.name}</code>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="panel__note">Stroke 1.75, 24px grid, round caps/joins, currentColor. Ambiguous actions always pair the icon with a text label; no emoji used as UI icons.</p>
    </div>
  );
}
