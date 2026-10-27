import assert from "node:assert/strict";
import test from "node:test";
import { loadWorkflowCatalogue, workflowListCacheKey, workflowSeriesCacheKey } from "./workflow-cache";

const memoryStore = () => {
    const values = new Map<string, unknown>(), reads: string[] = [], writes: string[] = [];
    return { values, reads, writes,
        async getItem<T>(key: string): Promise<T | null> { reads.push(key); return (values.get(key) as T) ?? null; },
        async setItem<T>(key: string, value: T): Promise<T> { writes.push(key); values.set(key, value); return value; },
    };
};
const deferred = <T,>() => {
    let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
    const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
    return { promise, resolve, reject };
};

test("列表接口失败只恢复当前账号缓存，不读取旧全局或另一账号私有模板", async () => {
    const store = memoryStore(), privateTemplate = [{ id: "private", prompt: "OWNER_PRIVATE_WORKFLOW" }];
    store.values.set("infinite-canvas:creative-workflows", privateTemplate);
    store.values.set(workflowListCacheKey("owner"), privateTemplate);
    const offline = async (): Promise<typeof privateTemplate> => { throw new Error("500"); };
    const other = await loadWorkflowCatalogue(store, "other", offline, () => true);
    assert.deepEqual(other?.items, []);
    assert.deepEqual(store.reads, [workflowListCacheKey("other")]);
    assert.deepEqual(store.writes, []);
    const owner = await loadWorkflowCatalogue(store, "owner", offline, () => true);
    assert.deepEqual(owner?.items, privateTemplate);
});

test("正常空列表保持为空，不恢复已删除模板，也不自动上传种子", async () => {
    const store = memoryStore();
    store.values.set(workflowListCacheKey("owner"), [{ id: "deleted" }]);
    const result = await loadWorkflowCatalogue(store, "owner", async () => [], () => true);
    assert.deepEqual(result?.items, []);
    assert.deepEqual(store.reads, []);
    assert.deepEqual(store.values.get(workflowListCacheKey("owner")), []);
});

test("服务端明确公开的其他账号模板仍展示并保存到当前账号缓存", async () => {
    const store = memoryStore(), remote = [{ id: "public", ownerUserId: "owner", scope: "public" }];
    const result = await loadWorkflowCatalogue(store, "other", async () => remote, () => true);
    assert.deepEqual(result?.items, remote);
    assert.deepEqual(store.writes, [workflowListCacheKey("other")]);
});

test("切号后迟到的远程成功或失败结果都不回写也不进入本地回退", async () => {
    for (const fail of [false, true]) {
        const store = memoryStore(), remote = deferred<string[]>();
        let active = true;
        const result = loadWorkflowCatalogue(store, "owner", () => remote.promise, () => active);
        active = false;
        if (fail) remote.reject(new Error("500")); else remote.resolve(["OWNER_PRIVATE_WORKFLOW"]);
        assert.equal(await result, undefined);
        assert.deepEqual(store.reads, []); assert.deepEqual(store.writes, []);
    }
});

test("缓存读取期间切换账号后不显示旧账号列表", async () => {
    const store = memoryStore(), cached = deferred<string[] | null>();
    let active = true;
    const reading = deferred<void>();
    const result = loadWorkflowCatalogue({ ...store, getItem: async <T,>() => { reading.resolve(); return await cached.promise as T | null; } }, "owner", async (): Promise<string[]> => { throw new Error("offline"); }, () => active);
    await reading.promise;
    active = false; cached.resolve(["OWNER_PRIVATE_WORKFLOW"]);
    assert.equal(await result, undefined);
});

test("同一个公开多图模板的系列草稿在账号之间隔离", async () => {
    const store = memoryStore();
    await store.setItem(workflowSeriesCacheKey("owner", "public-series"), [{ prompt: "OWNER_PRIVATE_DRAFT" }]);
    assert.equal(await store.getItem(workflowSeriesCacheKey("other", "public-series")), null);
    await store.setItem(workflowSeriesCacheKey("other", "public-series"), [{ prompt: "OTHER_PRIVATE_DRAFT" }]);
    assert.deepEqual(await store.getItem(workflowSeriesCacheKey("owner", "public-series")), [{ prompt: "OWNER_PRIVATE_DRAFT" }]);
});

test("本机缓存失败不丢弃已读取的远程列表", async () => {
    const store = memoryStore();
    const result = await loadWorkflowCatalogue({ ...store, setItem: async () => { throw new Error("quota"); } }, "owner", async () => ["remote"], () => true);
    assert.deepEqual(result, { items: ["remote"], cached: false, cacheFailed: true });
});
