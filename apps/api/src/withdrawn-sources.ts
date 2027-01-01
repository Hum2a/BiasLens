import type { SourceRegistry } from "@biaslens/shared";
import type { Store } from "./store";

/**
 * Outlets whose own terms rule out showing their stories (PRJ-6161). One permitted feed is enough to keep an outlet
 * visible, because stories from it may still be shown.
 */
export function withdrawnSourceIds(registry: Pick<SourceRegistry, "feeds">): Set<string> {
  const forbidden = new Set(registry.feeds.filter((f) => f.licenceStatus === "terms_forbid").map((f) => f.sourceId));
  for (const f of registry.feeds) if (f.licenceStatus !== "terms_forbid") forbidden.delete(f.sourceId);
  return forbidden;
}

/**
 * The store as readers may see it: stories from withdrawn outlets are left out of every lookup, so no endpoint can
 * show one by mistake. Every store method that returns stories must be listed here. Ingestion and backups use the full store.
 */
export function withoutWithdrawnSources<T extends Store>(store: T, withdrawn: () => Set<string>): T {
  const visible = (sourceIds: string[]) => {
    const w = withdrawn();
    return w.size === 0 || sourceIds.some((id) => !w.has(id));
  };
  const reads: Partial<Store> = {
    getStory: async (id) => {
      const s = await store.getStory(id);
      return s && visible([s.sourceId]) ? s : undefined;
    },
    listStories: async (filter) => {
      const all = await store.listStories(filter);
      return withdrawn().size === 0 ? all : all.filter((s) => visible([s.sourceId]));
    },
    getCluster: async (id) => {
      const c = await store.getCluster(id);
      return c && visible(c.sourceIds) ? c : undefined;
    },
    listClusters: async (filter) => {
      const all = await store.listClusters(filter);
      return withdrawn().size === 0 ? all : all.filter((c) => visible(c.sourceIds));
    },
    findClusterForStory: async (id) => {
      const c = await store.findClusterForStory(id);
      return c && visible(c.sourceIds) ? c : undefined;
    },
    ...(store.searchText && {
      searchText: async () => {
        const all = await store.searchText!();
        return withdrawn().size === 0 ? all : all.filter((t) => visible(t.group.sourceIds)).map((t) => ({ ...t, members: t.members.filter((m) => visible([m.sourceId])) }));
      },
    }),
    ...(store.listLiveGroups && {
      listLiveGroups: async (ids) => {
        const all = await store.listLiveGroups!(ids);
        return { clusters: all.clusters.filter((c) => visible(c.sourceIds)), stories: all.stories.filter((s) => visible([s.sourceId])) };
      },
    }),
  };
  return new Proxy(store, {
    get(target, key) {
      if (key in reads) return reads[key as keyof Store];
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
