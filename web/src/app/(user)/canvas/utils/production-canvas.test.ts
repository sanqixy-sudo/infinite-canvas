import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";
import type { PublishedGatewayModel } from "@/lib/model-gateway";
import type { CanvasProject } from "../stores/use-canvas-store";
import type { ProductionDocument, ProductionShot } from "../lib/production-types";
import { CanvasNodeType, type CanvasNodeData } from "../types";
import { assertProductionCanvasSaved, buildProductionShotCanvas } from "./production-canvas";

const shot: ProductionShot = { id: "shot", episodeId: "episode", sceneId: "", order: 0, title: "雨夜", description: "人物走入街道", dialogue: "", camera: "推进", seconds: 5, assetIds: ["asset"], canvasId: "", textNodeId: "", imageNodeId: "", videoNodeId: "", status: "ready", candidates: [], selectedImageCandidateId: "", selectedVideoCandidateId: "" };
function canvas(id: string, nodes: CanvasNodeData[] = []): CanvasProject {
    return { id, workspaceId: id === "root" ? undefined : "root", title: id, createdAt: "now", updatedAt: "now", nodes, connections: [], chatSessions: [], activeChatId: null, agentConfig: null, autoTitlePending: false, backgroundMode: "lines", showImageInfo: false, viewport: { x: 0, y: 0, k: 1 }, sidePanel: { open: true, width: 280 }, agentPanel: { open: false, width: 464 } };
}
function node(id: string, type: CanvasNodeType): CanvasNodeData {
    return { id, type, title: id, width: 100, height: 160, position: { x: 0, y: 0 }, metadata: { content: `https://example.com/${id}`, storageKey: `media/${id}`, status: "loading", videoTaskId: "original-task", settledCredits: 80 } };
}
function document(references: { canvasId: string; nodeId: string }[]): ProductionDocument {
    return { id: "production", workspaceId: "root", title: "计划", synopsis: "", styleGuide: "", revision: 1, createdAt: "now", updatedAt: "now", episodes: [], scenes: [], shots: [shot], assets: [{ id: "asset", kind: "character", title: "主角", description: "", variantOf: "", references }] };
}

test("same-canvas asset references are reused and de-duplicated; media type selects target", () => {
    const image = node("image", CanvasNodeType.Image), audio = node("audio", CanvasNodeType.Audio);
    const root = canvas("root", [image, audio]);
    const plan = document([{ canvasId: "root", nodeId: "image" }, { canvasId: "root", nodeId: "image" }, { canvasId: "root", nodeId: "audio" }]);
    const result = buildProductionShotCanvas(plan, shot, root, [root], defaultConfig);
    assert.equal(result.nodes.length, 5);
    assert.deepEqual(result.connections.filter((edge) => edge.fromNodeId === "image").map((edge) => edge.toNodeId).sort(), [result.shot.imageNodeId, result.shot.videoNodeId].sort());
    assert.deepEqual(result.connections.filter((edge) => edge.fromNodeId === "audio").map((edge) => edge.toNodeId), [result.shot.videoNodeId]);
    assert.ok(result.nodes.find((item) => item.id === result.shot.imageNodeId)?.metadata?.prompt);
    assert.ok(result.nodes.find((item) => item.id === result.shot.videoNodeId)?.metadata?.prompt);
});

test("cross-canvas reference clones retain the same file, not the original task or billing", () => {
    const source = node("reference", CanvasNodeType.Image);
    const root = canvas("root"), other = canvas("other", [source]);
    const result = buildProductionShotCanvas(document([{ canvasId: "other", nodeId: source.id }]), shot, root, [root, other], defaultConfig);
    const copied = result.nodes.find((item) => item.metadata?.storageKey === source.metadata?.storageKey)!;
    assert.notEqual(copied.id, source.id);
    assert.equal(copied.metadata?.content, source.metadata?.content);
    assert.equal(copied.metadata?.videoTaskId, undefined);
    assert.equal(copied.metadata?.settledCredits, undefined);
    assert.equal(copied.metadata?.status, "success");
    assert.equal(source.metadata?.videoTaskId, "original-task");
    assert.equal(root.nodes.length, 0);
});

test("empty or foreign references block placement instead of silently disappearing", () => {
    const empty = node("empty", CanvasNodeType.Image); empty.metadata!.content = ""; delete empty.metadata!.storageKey;
    const root = canvas("root", [empty]);
    assert.throws(() => buildProductionShotCanvas(document([{ canvasId: "root", nodeId: "empty" }]), shot, root, [root], defaultConfig), /还没有内容/);
    const foreign = { ...canvas("foreign", [node("source", CanvasNodeType.Video)]), workspaceId: "other-workspace" };
    assert.throws(() => buildProductionShotCanvas(document([{ canvasId: "foreign", nodeId: "source" }]), shot, root, [root, foreign], defaultConfig), /已失效/);
});

test("media references with storage identity can be restored when entering the canvas", () => {
    const storedVideo = node("stored-video", CanvasNodeType.Video); storedVideo.metadata!.content = "";
    const root = canvas("root", [storedVideo]);
    const result = buildProductionShotCanvas(document([{ canvasId: "root", nodeId: storedVideo.id }]), shot, root, [root], defaultConfig);
    assert.ok(result.connections.some((edge) => edge.fromNodeId === storedVideo.id && edge.toNodeId === result.shot.videoNodeId));
});

function gatewayConfig(limits: Partial<PublishedGatewayModel["capabilities"]> = {}): AiConfig {
    const model: PublishedGatewayModel = {
        id: "portrait", name: "竖屏模型", revision: "r1", displayName: "", badge: "", remark: "",
        capabilities: { maxImages: 9, maxVideos: 3, maxAudios: 3, maxTotal: 0, resolutions: ["720p"], ratios: ["9:16"], minDuration: 4, maxDuration: 15, firstFrame: false, lastFrame: false, audioOnly: false, ...limits },
        pricing: { unit: "token", currency: "CNY", per: 1000000, tokenMode: "total_tokens", withoutVideoCents: 100, withVideoCents: 100, reserveTokens: 500000, reserveInputTokens: 0, reserveOutputTokens: 0, tiers: [] },
        sale: { unit: "token", tokenMode: "total_tokens", withoutVideoCreditsPerMillion: 10, withVideoCreditsPerMillion: 10, reserveTokens: 500000, reserveInputTokens: 0, reserveOutputTokens: 0, tiers: [] },
    };
    return { ...defaultConfig, models: ["portrait", "storyboard"], videoModel: "portrait", videoChannelId: "fixed", publicChannels: [
        { id: "fixed", protocol: "gateway", enabled: true, models: ["portrait"], modelCapabilities: { portrait: "video" }, gatewayModels: [model] },
        { id: "images", protocol: "openai", enabled: true, models: ["storyboard"], modelCapabilities: { storyboard: "image" } },
    ] };
}

test("新镜头继承项目默认模型和精确渠道，不改变原节点与参考", () => {
    const root = canvas("root"), child = canvas("child", [node("existing", CanvasNodeType.Video)]);
    root.workspaceSettings = { defaultModels: { image: { model: "storyboard", channelId: "images" }, video: { model: "portrait", channelId: "fixed" } } };
    const plan = document([]), before = structuredClone({ root, child, plan });
    const config = { ...gatewayConfig(), videoModel: "other", videoChannelId: "other-channel" };
    const result = buildProductionShotCanvas(plan, shot, child, [root, child], config);
    assert.equal(result.nodes.find((item) => item.id === result.shot.imageNodeId)?.metadata?.model, "storyboard");
    assert.equal(result.nodes.find((item) => item.id === result.shot.videoNodeId)?.metadata?.model, "portrait");
    assert.equal(result.nodes.find((item) => item.id === result.shot.videoNodeId)?.metadata?.channelId, "fixed");
    assert.deepEqual({ root, child, plan }, before);
    const disabled = { ...config, publicChannels: config.publicChannels.map((channel) => ({ ...channel, enabled: false })) };
    const fallback = buildProductionShotCanvas(plan, shot, child, [root, child], disabled);
    assert.equal(fallback.nodes.find((item) => item.id === fallback.shot.videoNodeId)?.metadata?.model, undefined);
});

test("放入镜头先预留分镜图名额，超限不留下节点、连线或绑定", () => {
    const root = canvas("root"), other = canvas("other", [node("reference", CanvasNodeType.Panorama)]);
    const plan = document([{ canvasId: "other", nodeId: "reference" }, { canvasId: "other", nodeId: "reference" }]);
    const before = structuredClone({ root, other, plan });
    assert.throws(() => buildProductionShotCanvas(plan, shot, root, [root, other], gatewayConfig({ maxImages: 1 })), /最多支持 1 张图片.*含新建分镜图 1 张/);
    assert.deepEqual({ root, other, plan }, before);
    assert.doesNotThrow(() => buildProductionShotCanvas(plan, shot, root, [root, other], gatewayConfig({ maxImages: 2 })), "重复引用只计一个名额");
});

test("只有存储标识的视频音频也计入模型数量与总上限", () => {
    for (const type of [CanvasNodeType.Video, CanvasNodeType.Audio]) {
        const references = [node("one", type), node("two", type)];
        for (const item of references) item.metadata!.content = "";
        const root = canvas("root", references), plan = document(references.map((item) => ({ canvasId: "root", nodeId: item.id })));
        const limits = type === CanvasNodeType.Video ? { maxVideos: 1 } : { maxAudios: 1 };
        assert.throws(() => buildProductionShotCanvas(plan, shot, root, [root], gatewayConfig(limits)), /最多支持 1 段/);
        assert.throws(() => buildProductionShotCanvas(plan, shot, root, [root], gatewayConfig({ maxTotal: 2 })), /最多支持 2 个参考素材/);
    }
});

test("canvas save acknowledgement must match the sent snapshot", () => {
    const sent = canvas("root");
    assert.doesNotThrow(() => assertProductionCanvasSaved(sent, JSON.parse(JSON.stringify(sent))));
    const reordered = Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(sent))).reverse()) as CanvasProject;
    assert.doesNotThrow(() => assertProductionCanvasSaved(sent, reordered));
    assert.throws(() => assertProductionCanvasSaved(sent, { ...sent, updatedAt: "newer", nodes: [node("new", CanvasNodeType.Text)] }), /已有更新/);
});

test("镜头计划按原始时长校验，不静默缩短或延长后放入画布", () => {
    const root = canvas("root"), plan = document([]);
    const before = structuredClone({ root, plan });
    for (const seconds of [3, 16, 20, 4.5]) {
        assert.throws(() => buildProductionShotCanvas(plan, { ...shot, seconds }, root, [root], gatewayConfig()), /4～15 秒的整数时长/);
    }
    assert.deepEqual({ root, plan }, before);
    for (const seconds of [4, 15, 60]) {
        const result = buildProductionShotCanvas(plan, { ...shot, seconds }, root, [root], gatewayConfig({ maxDuration: 60 }));
        assert.equal(result.shot.seconds, seconds);
        assert.equal(result.nodes.find((item) => item.id === result.shot.videoNodeId)?.metadata?.seconds, String(seconds));
    }
});
