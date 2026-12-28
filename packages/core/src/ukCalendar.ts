/** UK calendar hooks: bank holidays, exams, football, weather and transport (PRJ-5796). */
import { UK_CALENDAR_HOOKS, UK_CALENDAR_VERSION } from "@biaslens/shared";

export interface CalendarHook {
  category: string;
  term: string;
  label: string;
  weight: number;
  dateHint: string | null;
}

export interface UkCalendarHookResult {
  version: string;
  score: number;
  categories: string[];
  hooks: CalendarHook[];
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasTerm(hayLower: string, term: string): boolean {
  return new RegExp(`(?:^|[^a-z0-9])${escapeRegex(term.toLowerCase())}(?:$|[^a-z0-9])`, "i").test(hayLower);
}

export function identifyUkCalendarHooks(title: string, excerpt?: string | null): UkCalendarHookResult {
  const hay = `${title ?? ""} ${excerpt ?? ""}`.toLowerCase();
  const hooks: CalendarHook[] = [];
  const seen = new Set<string>();
  let score = 0;
  for (const cat of UK_CALENDAR_HOOKS) {
    for (const t of cat.terms) {
      const key = `${cat.id}:${t.term}`;
      if (seen.has(key)) continue;
      if (hasTerm(hay, t.term)) {
        seen.add(key);
        const weight = t.weight ?? cat.weight;
        hooks.push({ category: cat.id, term: t.term, label: cat.label, weight, dateHint: t.hint ?? null });
        score += weight;
      }
    }
  }
  const categories = [...new Set(hooks.map((h) => h.category))];
  return {
    version: UK_CALENDAR_VERSION,
    score: Math.min(100, Math.round(score)),
    categories,
    hooks: hooks.slice(0, 12),
  };
}
