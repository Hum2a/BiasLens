/** Scheduled-post slot parsing/validation in Europe/London (PRJ-5887). */

export interface ParsedTargetSlot {
  /** Normalised UTC ISO timestamp. */
  iso: string;
  /** Human label in Europe/London time. */
  londonLabel: string;
}

export const SLOT_CONFLICT_COOLDOWN_MINUTES = 30;
export const SLOT_MIN_LEAD_MINUTES = 5;
export const SLOT_MAX_DAYS_AHEAD = 14;

function londonOffsetMs(utcMs: number): number {
  const dtf = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts: Record<string, string> = {};
  for (const p of dtf.formatToParts(new Date(utcMs))) parts[p.type] = p.value;
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return asUtc - utcMs;
}

export function formatLondonSlot(iso: string): string {
  try {
    const label = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZoneName: "short",
    }).format(new Date(iso));
    return `${label} (Europe/London)`;
  } catch {
    return iso;
  }
}

/**
 * Accepts an ISO-8601 timestamp with offset/Z, or a naive `YYYY-MM-DDTHH:mm[:ss]` interpreted as Europe/London.
 * Must be between ~now (5 min grace) and 14 days ahead; returns null when invalid/out of range.
 */
export function parseTargetSlot(input: string | null | undefined, now: Date = new Date()): ParsedTargetSlot | null {
  if (typeof input !== "string") return null;
  const raw = input.trim();
  if (!raw) return null;
  let utcMs: number;
  if (/([zZ]|[+-]\d{2}:?\d{2})$/.test(raw) && raw.includes("T")) {
    utcMs = Date.parse(raw);
  } else {
    const m = raw.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2})?$/);
    if (!m) return null;
    const localAsUtc = Date.parse(`${m[1]}T${m[2]}${m[3] ?? ":00"}Z`);
    if (!Number.isFinite(localAsUtc)) return null;
    // Two-pass offset fix handles DST transitions around the target slot.
    let guess = localAsUtc - londonOffsetMs(localAsUtc);
    guess = localAsUtc - londonOffsetMs(guess);
    utcMs = guess;
  }
  if (!Number.isFinite(utcMs)) return null;
  const nowMs = now.getTime();
  if (utcMs < nowMs - SLOT_MIN_LEAD_MINUTES * 60_000) return null;
  if (utcMs > nowMs + SLOT_MAX_DAYS_AHEAD * 86_400_000) return null;
  const iso = new Date(utcMs).toISOString();
  return { iso, londonLabel: formatLondonSlot(iso) };
}

export function slotsConflict(aIso: string, bIso: string, cooldownMinutes: number = SLOT_CONFLICT_COOLDOWN_MINUTES): boolean {
  const a = Date.parse(aIso);
  const b = Date.parse(bIso);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) < cooldownMinutes * 60_000;
}
