import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import type { AccessChannel } from "@/services/api/model-access";
import { channelCheckId, firstChannelCheckTarget, runChannelCheckQueue } from "./channel-check-utils";

test("渠道检测只选首个启用且已保存Key，不把池统计当单密钥回退", () => {
    const channel = { id: "a", hasApiKey: true, keys: [{ id: "off", name: "停用", enabled: false, hasApiKey: true }, { id: "empty", name: "未保存", enabled: true, hasApiKey: false }, { id: "one", name: "主密钥", enabled: true, hasApiKey: true }, { id: "two", name: "备用", enabled: true, hasApiKey: true }] } as AccessChannel;
    assert.deepEqual(firstChannelCheckTarget(channel), { channelId: "a", keyId: "one", name: "主密钥" });
    assert.equal(firstChannelCheckTarget({ ...channel, keys: channel.keys!.slice(0, 2) }), undefined);
    assert.deepEqual(firstChannelCheckTarget({ ...channel, keys: [] }), { channelId: "a", name: "单密钥" });
    assert.notEqual(channelCheckId("a", "b/c"), channelCheckId("a/b", "c"));
});
test("批量检测最多3个并发，每项只发一次，空队列不发请求", async () => {
    const started: number[] = [], releases: (() => void)[] = [];
    let inFlight = 0, max = 0;
    const done = runChannelCheckQueue([1, 2, 3, 4, 5, 6, 7], () => false, async (item) => {
        started.push(item); inFlight++; max = Math.max(max, inFlight);
        await new Promise<void>((resolve) => releases.push(resolve)); inFlight--;
    });
    assert.deepEqual(started, [1, 2, 3]);
    releases.shift()!(); await setImmediate();
    assert.deepEqual(started, [1, 2, 3, 4]);
    while (inFlight) { releases.splice(0).forEach((release) => release()); await setImmediate(); }
    await done;
    assert.equal(max, 3); assert.deepEqual(started, [1, 2, 3, 4, 5, 6, 7]);
    await runChannelCheckQueue([], () => false, async () => assert.fail("空队列不应发请求"));
});
test("取消仅停止未发项，已发3项完成且不会补发或重试", async () => {
    const started: number[] = [], finished: number[] = [], releases: (() => void)[] = [];
    let cancelled = false;
    const done = runChannelCheckQueue([1, 2, 3, 4, 5], () => cancelled, async (item) => {
        started.push(item); await new Promise<void>((resolve) => releases.push(resolve)); finished.push(item);
    });
    cancelled = true; releases.forEach((release) => release()); await done;
    assert.deepEqual(started, [1, 2, 3]); assert.deepEqual(finished, [1, 2, 3]);
    await runChannelCheckQueue([1], () => true, async () => assert.fail("已取消队列不应发请求"));
});
