import type localforage from "localforage";

export const workflowListCacheKey = (userId: string) => `infinite-canvas:creative-workflows:${userId}`;
export const workflowSeriesCacheKey = (userId: string, workflowId: string) => `infinite-canvas:series-drafts:${userId}:${workflowId}`;

/** A failed catalogue request can only recover this account's cache, never import it upstream. */
export async function loadWorkflowCatalogue<T>(store: Pick<typeof localforage, "getItem" | "setItem">, userId: string, readRemote: () => Promise<T[]>, current: () => boolean) {
    if (!userId || !current()) return;
    const key = workflowListCacheKey(userId);
    let items: T[];
    try { items = await readRemote(); }
    catch {
        if (!current()) return;
        items = await store.getItem<T[]>(key) || [];
        return current() ? { items, cached: true, cacheFailed: false } : undefined;
    }
    if (!current()) return;
    let cacheFailed = false;
    try { await store.setItem(key, items); } catch { cacheFailed = true; }
    return current() ? { items, cached: false, cacheFailed } : undefined;
}
