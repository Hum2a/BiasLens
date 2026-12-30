/**
 * Everything the site keeps in a reader's browser (PRJ-6057, docs/adr/0018-reader-data.md). We store none of it. Only saved story ids and search words are ever sent, to load the stories or run the search.
 * A test fails if the code uses a key that is not listed here or in the privacy notice.
 */
export const READER_KEY_PREFIX = "biaslens_";

export const READER_DATA: { what: string; keys: string[] }[] = [
  { what: "Stories you saved, with your order, notes, collections and meme board", keys: ["biaslens_saved", "biaslens_reading_order", "biaslens_collections", "biaslens_queue_board", "biaslens_queue_notes"] },
  { what: "Stories you marked as read", keys: ["biaslens_read_ids"] },
  { what: "Alerts you turned on for saved stories, and how those stories looked last time", keys: ["biaslens_saved_alert_opts", "biaslens_saved_alert_batched", "biaslens_saved_snapshots"] },
  { what: "Outlets you follow, hide or trust more, and names you follow", keys: ["biaslens_followed_sources", "biaslens_hidden_sources", "biaslens_source_trust", "biaslens_followed_names"] },
  { what: "Your last 8 searches, and searches you saved", keys: ["biaslens_search_history", "biaslens_saved_searches"] },
  { what: "Codes for problems you reported, outlets you suggested and tasks you gave to agents", keys: ["biaslens_reports", "biaslens_suggested_sources", "biaslens_given_tasks"] },
  { what: "How the page looks and sorts: theme, text size, spacing, order, grouping and shortcuts", keys: ["biaslens_theme", "biaslens_text_size", "biaslens_density", "biaslens_sort", "biaslens_group_by", "biaslens_chrono", "biaslens_legacy_profile", "biaslens_shortcuts", "biaslens_status_open"] },
  { what: "Which welcome messages you have closed", keys: ["biaslens_onboarding_seen", "biaslens_feed_setup", "biaslens_compare_tour", "biaslens_ranking_changelog_seen_v"] },
  { what: "A copy of the last headlines, shown when you are offline", keys: ["biaslens_feed_copy"] },
];

type Box = Pick<Storage, "length" | "key" | "getItem" | "removeItem">;

const ours = (box: Box) => Array.from({ length: box.length }, (_, i) => box.key(i)).filter((k): k is string => Boolean(k?.startsWith(READER_KEY_PREFIX)));

/** Every value we keep, as a file the reader can open. Text that is not JSON is kept as it is. */
export function exportReaderData(box: Box, now: Date): string {
  const data = Object.fromEntries(
    ours(box).sort().map((k) => {
      const raw = box.getItem(k) ?? "";
      try {
        return [k, JSON.parse(raw)];
      } catch {
        return [k, raw];
      }
    }),
  );
  return JSON.stringify({ exportedAt: now.toISOString(), site: "BiasLens", data }, null, 2);
}

/** Removes every key of ours, including old ones no longer in the list. Returns how many. */
export function deleteReaderData(box: Box): number {
  const keys = ours(box);
  for (const k of keys) box.removeItem(k);
  return keys.length;
}
