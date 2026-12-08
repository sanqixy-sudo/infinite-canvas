import assert from "node:assert/strict";
import test from "node:test";
import { defaultConfig, channelIdForActiveModel, resolveEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { applyModelRequestOptions, modelNameForConfig, publicModelChannel, withModelRequestConfig } from "./model-access";

const config = (): AiConfig => ({ ...defaultConfig, model: "image-a", imageModel: "image-a", activeChannelId: "rose-a", imageChannelId: "rose-a", publicChannels: [
    { id: "rose-a", protocol: "openai", enabled: true, models: ["image-a"], modelCapabilities: { "image-a": "image" }, modelUpstreamModels: { "image-a": "grok-imagine-image-2.0" }, modelApiModes: { "image-a": "images" }, modelRequestOptions: { "image-a": { responseFormat: "url", sendQuality: false, size: "1024x1024", stream: false } } },
    { id: "rose-b", protocol: "openai", enabled: true, models: ["image-b"], modelCapabilities: { "image-b": "image" }, modelUpstreamModels: { "image-b": "grok-imagine-image-2.0" } },
] });

test("同名上游保留平台模型和渠道身份，停用后不能切换渠道", () => {
    const value = config();
    assert.equal(modelNameForConfig(value), "grok-imagine-image-2.0");
    assert.equal(publicModelChannel(value)?.id, "rose-a");
    assert.equal(channelIdForActiveModel(value), "rose-a");
    value.publicChannels[0].enabled = false;
    assert.equal(publicModelChannel(value), undefined);
    assert.equal(channelIdForActiveModel(value), "rose-a");
    assert.equal(publicModelChannel({ ...config(), activeChannelId: "missing" }), undefined);
});

test("没有指定渠道的重名条目必须显式选择，唯一平台ID可以解析", () => {
    const value = { ...config(), activeChannelId: "", imageChannelId: "" };
    assert.equal(publicModelChannel(value)?.id, "rose-a");
    value.publicChannels[1].models = ["image-a"];
    assert.equal(publicModelChannel(value), undefined);
});

test("365rose 请求配置覆盖用户旧设置但保留平台ID", () => {
    const value = withModelRequestConfig({ ...config(), apiMode: "responses", quality: "high", size: "2048x2048", streamImages: "1", responseFormatB64Json: "1" });
    assert.equal(value.model, "image-a");
    assert.equal(value.apiMode, "images");
    assert.equal(value.size, "1024x1024");
    assert.equal(value.streamImages, "");
    assert.equal(value.responseFormatB64Json, "");
    const body = applyModelRequestOptions({ model: value.model, prompt: "测试", quality: "high", partial_images: 1 }, value);
    assert.deepEqual(body, { model: "image-a", prompt: "测试", size: "1024x1024", response_format: "url", stream: false });
});

test("文字Responses输出上限不污染模型身份或发送图片返回参数", () => {
    const value = config();
    value.publicChannels[0].modelApiModes = { "image-a": "responses" };
    value.publicChannels[0].modelRequestOptions = { "image-a": { maxTokens: 4000, stream: true } };
    const request = withModelRequestConfig(value);
    assert.deepEqual(applyModelRequestOptions({ model: "image-a" }, request, "text"), { model: "image-a", max_output_tokens: 4000, stream: true });
});

test("平台默认音频模型优先于列表顺序", () => {
    const channel = { availableModels: ["audio-a", "audio-b"], channels: [{ id: "audio", enabled: true, models: ["audio-a", "audio-b"], modelCapabilities: { "audio-a": "audio", "audio-b": "audio" } }], defaultAudioModel: "audio-b" };
    const result = resolveEffectiveConfig(defaultConfig, channel as Parameters<typeof resolveEffectiveConfig>[1], true);
    assert.equal(result.audioModel, "audio-b");
});

test("画布生图实际提交平台ID、绑定渠道和365rose参数", async () => {
    const { createCanvasImageTask } = await import("@/services/api/image");
    const { useUserStore } = await import("@/stores/use-user-store");
    const state = useUserStore.getState(), originalFetch = globalThis.fetch;
    const calls: { url: string; body: Record<string, unknown>; headers: Headers }[] = [];
    useUserStore.setState({ token: "fixture-token" });
    globalThis.fetch = async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) });
        return new Response(JSON.stringify({ code: 1, msg: "fixture stop" }), { status: 400, headers: { "Content-Type": "application/json" } });
    };
    try {
        await assert.rejects(createCanvasImageTask(config(), "未来城市", [], { clientTaskId: "fixture-image" }), /fixture stop/);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, "/api/v1/canvas/image-tasks");
        assert.equal(calls[0].headers.get("X-Model-Channel-ID"), "rose-a");
        assert.deepEqual(calls[0].body.request, { model: "image-a", prompt: "未来城市", size: "1024x1024", response_format: "url", stream: false });
        const disabled = config(); disabled.publicChannels[0].enabled = false;
        await assert.rejects(createCanvasImageTask(disabled, "未来城市", []), /渠道已不可用/);
        assert.equal(calls.length, 1);
    } finally { globalThis.fetch = originalFetch; useUserStore.setState(state, true); }
});

test("文字请求使用发布的Responses方式，禁工具模型不发tools或schema", async () => {
    const { requestCanvasAgentTurn } = await import("@/services/api/canvas-agent");
    const { requestImageQuestion } = await import("@/services/api/image");
    const { useUserStore } = await import("@/stores/use-user-store");
    const state = useUserStore.getState(), originalFetch = globalThis.fetch, originalWindow = globalThis.window;
    globalThis.window = { setTimeout, clearTimeout } as unknown as Window & typeof globalThis;
    const value = { ...config(), textModel: "image-a", textChannelId: "rose-a" };
    value.publicChannels[0].modelApiModes = { "image-a": "responses" };
    value.publicChannels[0].modelAccessCapabilities = { "image-a": { tools: false, structuredOutput: false } };
    value.publicChannels[0].modelRequestOptions = { "image-a": { maxTokens: 500, stream: false } };
    let sent: Record<string, unknown> = {};
    useUserStore.setState({ token: "fixture-token", hydrateUser: async () => undefined });
    globalThis.fetch = async (url, init) => {
        assert.equal(String(url), "/api/v1/responses");
        sent = JSON.parse(String(init?.body));
        assert.equal(new Headers(init?.headers).get("X-Model-Channel-ID"), "rose-a");
        return Response.json({ output_text: "已完成", output: [] });
    };
    try {
        const result = await requestCanvasAgentTurn({ config: value, systemPrompt: "测试", messages: [{ role: "user", content: "你好" }], tools: [], toolMode: "native" });
        assert.equal(result.content, "已完成");
        assert.equal(result.toolMode, "prompt-json");
        assert.equal(sent.model, "image-a");
        assert.equal(sent.max_output_tokens, 500);
        assert.equal(sent.tools, undefined);
        assert.equal(sent.text, undefined);
        assert.equal(sent.response_format, undefined);
        let preview = "";
        const answer = await requestImageQuestion(value, [{ role: "user", content: "画布文字节点" }], (text) => { preview = text; });
        assert.equal(answer, "已完成");
        assert.equal(preview, answer);
    } finally { globalThis.fetch = originalFetch; globalThis.window = originalWindow; useUserStore.setState(state, true); }
});

test("音频根据上游型号选择参数，但提交保留平台ID", async () => {
    const { createCanvasAudioTask } = await import("@/services/api/audio");
    const { useUserStore } = await import("@/stores/use-user-store");
    const state = useUserStore.getState(), originalFetch = globalThis.fetch;
    const value = { ...config(), model: "voice-a", audioModel: "voice-a", audioChannelId: "rose-a", glmTtsVoice: "tongtong", glmTtsSpeed: "1", glmTtsFormat: "wav" };
    value.publicChannels[0].models = ["voice-a"];
    value.publicChannels[0].modelUpstreamModels = { "voice-a": "glm-tts" };
    value.publicChannels[0].modelApiModes = { "voice-a": "speech" };
    let sent: Record<string, unknown> = {};
    useUserStore.setState({ token: "fixture-token" });
    globalThis.fetch = async (_url, init) => {
        sent = JSON.parse(String(init?.body));
        assert.equal(new Headers(init?.headers).get("X-Model-Channel-ID"), "rose-a");
        return new Response(JSON.stringify({ code: 1, msg: "fixture stop" }), { status: 400 });
    };
    try {
        await assert.rejects(createCanvasAudioTask(value, "你好"), /fixture stop/);
        const request = sent.request as Record<string, unknown>;
        assert.equal(request.model, "voice-a");
        assert.equal(request.voice, "tongtong");
        assert.equal(request.response_format, "wav");
    } finally { globalThis.fetch = originalFetch; useUserStore.setState(state, true); }
});

test("Gemini原生音频任务保留平台ID并使用speech配置", async () => {
    const { createCanvasAudioTask } = await import("@/services/api/audio");
    const { useUserStore } = await import("@/stores/use-user-store");
    const state = useUserStore.getState(), originalFetch = globalThis.fetch;
    const value = { ...config(), model: "voice-a", audioModel: "voice-a", audioChannelId: "rose-a" };
    value.publicChannels[0] = { id: "rose-a", protocol: "gemini", enabled: true, models: ["voice-a"], modelUpstreamModels: { "voice-a": "gemini-2.5-flash-preview-tts" }, modelApiModes: { "voice-a": "speech" } };
    let sent: Record<string, unknown> = {};
    useUserStore.setState({ token: "fixture-token" });
    globalThis.fetch = async (_url, init) => {
        sent = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ code: 1, msg: "fixture stop" }), { status: 400 });
    };
    try {
        await assert.rejects(createCanvasAudioTask(value, "你好", { forceServerTask: true }), /fixture stop/);
        assert.equal(sent.endpoint, "/audio/speech");
        assert.deepEqual(sent.request, { model: "voice-a", contents: [{ role: "user", parts: [{ text: "你好" }] }], generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } } } });
    } finally { globalThis.fetch = originalFetch; useUserStore.setState(state, true); }
});
