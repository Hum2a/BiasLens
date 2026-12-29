/** Outlet correction & bias-label appeal process: verified contact routing, SLA and label history (PRJ-6192). */
export const OUTLET_APPEAL_VERSION = "outlet-appeals-v1";
export const DEFAULT_APPEAL_SLA_HOURS = 120; // 5 working days

export const OUTLET_APPEAL_TYPES = ["label", "ownership", "inclusion", "correction"] as const;
export type OutletAppealType = (typeof OUTLET_APPEAL_TYPES)[number];

export const OUTLET_APPEAL_ACTIONS = ["correct", "partially_correct", "reject"] as const;
export type OutletAppealAction = (typeof OUTLET_APPEAL_ACTIONS)[number];

export type OutletAppealStatus = "submitted" | "resolved" | "rejected";

export interface OutletAppealRecord {
  appealId: string;
  sourceId: string;
  contactEmail: string;
  type: OutletAppealType;
  clusterId: string | null;
  storyId: string | null;
  statement: string;
  evidenceUrls: string[];
  status: OutletAppealStatus;
  action: OutletAppealAction | null;
  resolution: string | null;
  reviewer: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  slaDueAt: string;
  slaHours: number;
}

export function appealSlaHours(env: Record<string, string | undefined> = {}): number {
  const n = Number(env.APPEAL_SLA_HOURS ?? DEFAULT_APPEAL_SLA_HOURS);
  return Number.isFinite(n) && n >= 1 && n <= 720 ? Math.floor(n) : DEFAULT_APPEAL_SLA_HOURS;
}

export function appealSlaDue(createdAt: string, hours: number): string {
  return new Date(Date.parse(createdAt) + hours * 3600_000).toISOString();
}

export function appealSlaState(appeal: Pick<OutletAppealRecord, "createdAt" | "resolvedAt" | "slaDueAt">, now: Date): { dueAt: string; met: boolean | null; overdue: boolean; hoursRemaining: number } {
  const due = Date.parse(appeal.slaDueAt);
  const end = appeal.resolvedAt ? Date.parse(appeal.resolvedAt) : now.getTime();
  const met = appeal.resolvedAt ? end <= due : null;
  const hoursRemaining = Math.round(((due - now.getTime()) / 3600_000) * 100) / 100;
  return { dueAt: appeal.slaDueAt, met, overdue: !appeal.resolvedAt && now.getTime() > due, hoursRemaining };
}

const FREE_MAIL_DOMAINS = new Set(["gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.uk", "outlook.com", "hotmail.com", "live.com", "proton.me", "protonmail.com", "icloud.com", "me.com", "aol.com"]);

export function domainOfEmail(email: string): string | null {
  const m = /^[^\s@]+@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(email.trim());
  return m ? m[1].toLowerCase().replace(/^www\./, "") : null;
}

export function domainOfHomepage(homepage: string): string | null {
  try {
    return new URL(homepage).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * Verify an outlet contact route: source must be a registry publisher, email must be syntactically valid and its
 * domain must match the publisher's registry homepage domain (or subdomain), and free-mail domains are rejected.
 * Optional env OUTLET_CONTACT_DOMAINS (JSON map sourceId -> extra allowed domain) supports publisher contact changes.
 */
export function verifyOutletContact(
  sourceId: string,
  email: string,
  publishers: { id: string; homepage: string }[],
  env: Record<string, string | undefined> = {},
): { verified: boolean; reason: string; emailDomain: string | null; publisherDomain: string | null } {
  const pub = publishers.find((p) => p.id === sourceId);
  if (!pub) return { verified: false, reason: `Unknown outlet source ${sourceId}; contact route must be a registry publisher.`, emailDomain: null, publisherDomain: null };
  const emailDomain = domainOfEmail(email);
  const publisherDomain = domainOfHomepage(pub.homepage);
  if (!emailDomain) return { verified: false, reason: "Contact email is not valid.", emailDomain: null, publisherDomain };
  if (FREE_MAIL_DOMAINS.has(emailDomain)) return { verified: false, reason: "Free-mail addresses are not accepted as verified outlet contacts; use an address on the publisher's own domain.", emailDomain, publisherDomain };
  let extra: string[] = [];
  try {
    const parsed = env.OUTLET_CONTACT_DOMAINS ? (JSON.parse(env.OUTLET_CONTACT_DOMAINS) as Record<string, unknown>) : null;
    if (parsed && Array.isArray(parsed[sourceId])) extra = (parsed[sourceId] as unknown[]).filter((x): x is string => typeof x === "string").map((x) => x.toLowerCase());
  } catch {
    extra = [];
  }
  const allowed = [publisherDomain, ...extra].filter((d): d is string => Boolean(d));
  const matches = allowed.some((d) => emailDomain === d || emailDomain.endsWith(`.${d}`));
  if (!matches) return { verified: false, reason: `Email domain ${emailDomain} does not match the registered publisher domain (${publisherDomain ?? "unknown"}).`, emailDomain, publisherDomain };
  return { verified: true, reason: `Verified against publisher domain ${publisherDomain}`, emailDomain, publisherDomain };
}

export const OUTLET_APPEAL_SLA_SUMMARY = {
  version: OUTLET_APPEAL_VERSION,
  defaultSlaHours: DEFAULT_APPEAL_SLA_HOURS,
  description: "Verified outlets may appeal a bias label, ownership record, inclusion decision or correction via POST /api/v1/outlet-appeals. We acknowledge receipt with status 'submitted' and aim to resolve within the published SLA (default 5 working days / 120 hours).",
  verificationRule: "sourceId must be a registry publisher; contact email must be on the publisher's registered homepage domain (or an admin-approved domain in OUTLET_CONTACT_DOMAINS); free-mail domains are rejected.",
  actions: OUTLET_APPEAL_ACTIONS,
  types: OUTLET_APPEAL_TYPES,
  tracking: "GET /api/v1/outlet-appeals/:id shows status and SLA clock; GET /api/v1/outlet-appeals/history/:sourceId shows appeals, corrections and label-change history.",
} as const;
