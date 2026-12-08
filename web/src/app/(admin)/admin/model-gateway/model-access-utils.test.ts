import assert from "node:assert/strict";
import test from "node:test";
import { assertAccessRecordUnchanged, channelKeyCounts, connectionIdentity, parseChannelKeyLines, repairAccessDefaults, validateChannelKeyPool } from "./model-access-utils";
import type { AccessChannel, AccessChannelKey, ModelAccessSettings } from "@/services/api/model-access";

test("停用一个渠道只清除对应默认值，保留模型和另一个同名上游", () => {
    const config = { channels: [{ id: "a", enabled: false }, { id: "b", enabled: true }], models: [{ id: "one", upstreamModel: "same", channelId: "a", kind: "image", enabled: true }, { id: "two", upstreamModel: "same", channelId: "b", kind: "text", enabled: true }], defaults: { image: "one", text: "two", audio: "", video: "" } } as ModelAccessSettings;
    const result = repairAccessDefaults(config);
    assert.deepEqual(result.defaults, { image: "", text: "two", audio: "", video: "" });
    assert.equal(result.models, config.models);
    assert.equal(config.defaults.image, "one");
});
test("配置冲突后允许无关记录更新，但拒绝覆盖同项重绑、调价和删除", () => {
    const original = { id: "model", channelId: "a", credits: 2 };
    assert.doesNotThrow(() => assertAccessRecordUnchanged(original, { ...original }));
    assert.throws(() => assertAccessRecordUnchanged(original, { ...original, channelId: "b" }), /其他页面/);
    assert.throws(() => assertAccessRecordUnchanged(original, { ...original, credits: 3 }), /其他页面/);
    assert.throws(() => assertAccessRecordUnchanged(original, undefined), /其他页面/);
});
test("密钥计数以启用的真实凭据为准，池优先于旧单密钥标志", () => {
    const channel = { hasApiKey: true, keys: [{ id: "a", enabled: false, hasApiKey: true }, { id: "b", enabled: true, hasApiKey: true }, { id: "c", enabled: true, hasApiKey: false }] } as AccessChannel;
    assert.deepEqual(channelKeyCounts(channel), { active: 1, total: 3 });
    assert.deepEqual(channelKeyCounts({ ...channel, keys: [] }), { active: 1, total: 1 });
    assert.deepEqual(channelKeyCounts({ ...channel, keys: [], hasApiKey: false }), { active: 0, total: 0 });
});
test("批量追加忽略空行，阻止重复、控制字符和超过100条，错误不泄露凭据", () => {
    const existing = [{ id: "a", name: "已追加", apiKey: "example-a", enabled: true }];
    assert.deepEqual(parseChannelKeyLines(" example-b\r\n\r\n example-c \n", existing), ["example-b", "example-c"]);
    for (const value of ["example-a", "example-b\nexample-b", "example-\tsecret"]) assert.throws(() => parseChannelKeyLines(value, existing), (error: unknown) => error instanceof Error && !error.message.includes("example-"));
    assert.throws(() => parseChannelKeyLines("example-b", Array.from({ length: 100 }, () => existing[0])), /100/);
    assert.throws(() => parseChannelKeyLines("x".repeat(8193)), /8192/);
    assert.equal(existing[0].apiKey, "example-a");
});
test("空密钥仅已有记录可保留，全部停用必须同时停用渠道", () => {
    const saved: AccessChannelKey = { id: "saved", name: "主密钥", enabled: true, hasApiKey: true, apiKey: "" };
    assert.doesNotThrow(() => validateChannelKeyPool([saved], true));
    assert.throws(() => validateChannelKeyPool([{ ...saved, id: "new", hasApiKey: false }], false), /请填写/);
    assert.throws(() => validateChannelKeyPool([{ ...saved, enabled: false }], true), /同时停用渠道/);
    assert.doesNotThrow(() => validateChannelKeyPool([{ ...saved, enabled: false }], false));
    assert.doesNotThrow(() => validateChannelKeyPool([], false));
    assert.throws(() => validateChannelKeyPool([], true), /至少/);
});
test("密钥名称按UTF8字节限制，单条密钥禁止多行和重复", () => {
    const key: AccessChannelKey = { id: "a", name: "主".repeat(40), enabled: true, apiKey: "example-a" };
    assert.doesNotThrow(() => validateChannelKeyPool([key], true));
    assert.throws(() => validateChannelKeyPool([{ ...key, name: "主".repeat(41) }], true), /120/);
    assert.throws(() => validateChannelKeyPool([{ ...key, apiKey: "example-a\nexample-b" }], true), /换行/);
    assert.throws(() => validateChannelKeyPool([key, { ...key, id: "b" }], true), /重复/);
});
test("接口路径变化保留凭据，协议、站点或HTTP变化要求重新填写", () => {
    const original = connectionIdentity("openai", "https://example.com/v1");
    assert.equal(connectionIdentity("openai", "https://example.com/other/"), original);
    assert.notEqual(connectionIdentity("new-api", "https://example.com/v1"), original);
    assert.notEqual(connectionIdentity("openai", "http://example.com/v1"), original);
    assert.notEqual(connectionIdentity("openai", "https://other.example.com/v1"), original);
});
