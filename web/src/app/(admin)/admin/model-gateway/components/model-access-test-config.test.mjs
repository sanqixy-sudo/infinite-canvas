import assert from "node:assert/strict";
import test from "node:test";
import { completedVideoTestTask, modelTestConfig, modelTestTaskPending } from "./model-access-test-config.ts";

const model = { id: "image-b", name: "Grok · B", kind: "image", channelId: "channel-b", upstreamModel: "same-upstream", enabled: true, apiMode: "images", credits: 2, requestOptions: {} };
const base = { publicChannels: [{ id: "channel-a", enabled: true, models: ["image-a"], modelUpstreamModels: { "image-a": "same-upstream" } }, { id: "channel-b", enabled: true, models: ["image-b"], modelUpstreamModels: { "image-b": "same-upstream" } }], model: "image-a", activeChannelId: "channel-a", imageWorkflowRef: { scope: "system", channelId: "workflow", kind: "image", workflowId: "old" }, videoElementList: [{ name: "old-reference" }], videoMultiShot: "true" };

test("测试指定渠道同名模型，保留平台 ID 并清除其他创作的附加输入", () => {
    const config = modelTestConfig(base, model);
    assert.equal(config.model, "image-b");
    assert.equal(config.activeChannelId, "channel-b");
    assert.equal(config.imageChannelId, "channel-b");
    assert.equal(config.count, "1");
    assert.equal(config.imageWorkflowRef, undefined);
    assert.equal(config.videoMultiShot, "false");
    assert.deepEqual(config.videoElementList, []);
    assert.equal(base.activeChannelId, "channel-a");
});

test("已停用、未发布或渠道绑定失效的模型不能借其他同名渠道测试", () => {
    assert.throws(() => modelTestConfig(base, { ...model, channelId: "missing" }), /尚未发布或渠道已停用/);
    assert.throws(() => modelTestConfig(base, { ...model, enabled: false }), /尚未发布或渠道已停用/);
    assert.throws(() => modelTestConfig({ ...base, publicChannels: base.publicChannels.map((channel) => ({ ...channel, enabled: false })) }, model), /尚未发布或渠道已停用/);
});

test("视频测试只选纯文本适用规格及其最短合法时长", () => {
    const caps = { resolutions: ["1080p"], ratios: ["16:9"], minDuration: 5, maxDuration: 10, maxImages: 0, maxVideos: 0, maxAudios: 0, maxTotal: 0, firstFrame: false, lastFrame: false, audioOnly: false };
    const video = { id: "video-b", capabilities: { ...caps, minDuration: 2 }, variants: [{ id: "reference", referenceModes: ["image"], capabilities: caps }, { id: "text", referenceModes: ["text"], capabilities: caps, generateAudio: true }] };
    const config = { ...base, publicChannels: [{ id: "channel-b", enabled: true, models: ["video-b"], gatewayModels: [video] }] };
    const selected = { ...model, id: "video-b", kind: "video", apiMode: "video" };
    const result = modelTestConfig(config, selected);
    assert.equal(result.vquality, "1080");
    assert.equal(result.size, "16:9");
    assert.equal(result.videoSeconds, "5");
    assert.equal(result.videoGenerateAudio, "true");
    assert.throws(() => modelTestConfig({ ...config, publicChannels: [{ ...config.publicChannels[0], gatewayModels: [{ ...video, variants: video.variants.slice(0, 1) }] }] }, selected), /需要参考素材/);
});

test("待核对、暂停和已完成任务停止自动查询，不把未知结果作为新生成重试", () => {
    for (const status of ["queued", "processing", "in_progress"]) assert.equal(modelTestTaskPending({ status }), true);
    for (const status of ["unknown", "failed", "completed", "cancelled", "submission_unknown", ""]) assert.equal(modelTestTaskPending({ status }), false);
    assert.equal(modelTestTaskPending({ status: "processing", pollingPaused: true }), false);
    assert.equal(modelTestTaskPending({ status: "processing", billingStatus: "submission_unknown" }), false);
});

test("视频预览失败保留同一已完成任务及结算，隐藏失败链接而不再查询或提交", () => {
    const task = { id: "gateway-test", model: "video-b", status: "completed", billingStatus: "settled", settledCredits: 4.8, video_url: "https://unavailable.invalid/video.mp4" };
    const result = completedVideoTestTask(task, "gateway-test", "video-b");
    assert.equal(result.status, "completed");
    assert.equal(result.settledCredits, 4.8);
    assert.equal(result.video_url, undefined);
    assert.equal(modelTestTaskPending(result), false);
    for (const invalid of [undefined, { ...task, id: "" }, { ...task, id: "other" }, { ...task, model: "other" }, { ...task, status: "failed" }, { ...task, status: "processing" }, { ...task, billingStatus: "submission_unknown" }, { ...task, error: { message: "生成失败" } }, { ...task, settledCredits: undefined }]) assert.equal(completedVideoTestTask(invalid, "gateway-test", "video-b"), null);
});
