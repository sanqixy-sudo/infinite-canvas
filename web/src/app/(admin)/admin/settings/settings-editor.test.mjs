import assert from "node:assert/strict";
import test from "node:test";
import { settingsEditorValue, mergeSettingsEditorValue } from "./settings-editor.ts";

const settings = {
    public: { auth: { allowRegister: true }, storage: { mode: "s3" }, modelChannel: {
        availableModels: ["image-a"], availableWorkflows: ["workflow:system:w:image:1"], channels: [{ id: "a", models: ["image-a"] }],
        defaultImageModel: "image-a", defaultAudioModel: "audio-a", allowUserRemoteChannel: true,
        modelCosts: [{ model: "image-a", credits: 3, billingUnit: "token", tiers: [{ resolution: "1k" }] }, { model: "workflow:system:w:image:1", credits: 1 }],
        systemPrompt: "原提示词", systemPrompts: { text: "文字提示", image: "原提示词" },
    } },
    private: { channels: [{ id: "a", protocol: "openai", apiKey: "", hasApiKey: true, mediaBaseUrl: "https://media.example" }, { id: "w", protocol: "runninghub", workflows: [{ workflowId: "1" }] }],
        modelAccess: { revision: "r5", enabled: true, models: [{ id: "image-a" }] }, gateway: { enabled: false },
        promptSync: { enabled: true }, aiLog: { cleanup: { enabled: false } }, auth: { linuxDo: { clientId: "id" } }, storage: { mode: "s3", providers: [{ id: "bucket-a" }] },
    },
};

test("设置 JSON 编辑只呈现工作流、提示词和系统配置，不重复暴露模型管理字段", () => {
    const publicEditor = settingsEditorValue(settings, "public"), privateEditor = settingsEditorValue(settings, "private");
    assert.equal(publicEditor.modelChannel.availableModels, undefined);
    assert.equal(publicEditor.modelChannel.defaultImageModel, undefined);
    assert.deepEqual(publicEditor.modelChannel.modelCosts.map((item) => item.model), ["workflow:system:w:image:1"]);
    assert.deepEqual(privateEditor.channels.map((item) => item.id), ["w"]);
    assert.equal(privateEditor.modelAccess, undefined);
    assert.equal(privateEditor.gateway, undefined);
    assert.deepEqual(privateEditor.storage, settings.private.storage);
});

test("编辑工作流公开配置时保留普通模型身份、全部计价字段与四类默认值", () => {
    const result = mergeSettingsEditorValue(settings, "public", { auth: { allowRegister: false }, modelChannel: { availableModels: [], defaultImageModel: "bad", defaultAudioModel: "bad", allowUserRemoteChannel: false, modelCosts: [{ model: "image-a", credits: 999 }, { model: "workflow:system:w:image:1", credits: 5 }], systemPrompts: { text: "新的文字提示" } } });
    assert.equal(result.public.auth.allowRegister, false);
    assert.deepEqual(result.public.modelChannel.availableModels, ["image-a"]);
    assert.equal(result.public.modelChannel.defaultImageModel, "image-a");
    assert.equal(result.public.modelChannel.defaultAudioModel, "audio-a");
    assert.equal(result.public.modelChannel.allowUserRemoteChannel, true);
    assert.deepEqual(result.public.modelChannel.modelCosts[0], settings.public.modelChannel.modelCosts[0]);
    assert.equal(result.public.modelChannel.modelCosts[1].credits, 5);
    assert.equal(result.public.modelChannel.systemPrompts.text, "新的文字提示");
    assert.equal(result.public.modelChannel.systemPrompts.image, "原提示词");
});

test("工作流渠道保存和删除保留普通渠道与新模型配置，拒绝通过旧 JSON 注入普通渠道", () => {
    const result = mergeSettingsEditorValue(settings, "private", { channels: [{ id: "inject", protocol: "openai", apiKey: "bad" }, { id: "w2", protocol: "comfyui" }], modelAccess: { revision: "bad" }, gateway: { enabled: true }, storage: { mode: "local" } });
    assert.deepEqual(result.private.channels.map((item) => item.id), ["a", "w2"]);
    assert.deepEqual(result.private.channels[0], settings.private.channels[0]);
    assert.deepEqual(result.private.modelAccess, settings.private.modelAccess);
    assert.deepEqual(result.private.gateway, settings.private.gateway);
    assert.equal(result.private.storage.mode, "local");
    assert.deepEqual(mergeSettingsEditorValue(settings, "private", { channels: [] }).private.channels.map((item) => item.id), ["a"]);
    assert.throws(() => mergeSettingsEditorValue(settings, "private", { channels: "not-an-array" }), /必须为数组/);
    assert.throws(() => mergeSettingsEditorValue(settings, "public", []), /JSON 对象/);
});
