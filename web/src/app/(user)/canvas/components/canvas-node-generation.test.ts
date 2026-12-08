import assert from "node:assert/strict";
import { test } from "node:test";
import { CanvasNodeType, type CanvasNodeData } from "../types";
import { buildNodeGenerationContext } from "./canvas-node-generation";

test("解除旧角色和元素分类后，已连接的素材恢复为普通参考且不改变原节点", () => {
    const node = (id: string, type: CanvasNodeType, content: string): CanvasNodeData => ({ id, type, title: id, position: { x: 0, y: 0 }, width: 100, height: 100, metadata: { content } });
    const image = node("image", CanvasNodeType.Image, "https://example.com/image.png");
    const video = node("video", CanvasNodeType.Video, "https://example.com/video.mp4");
    const text = node("text", CanvasNodeType.Text, "保留这一段镜头说明");
    const target = node("target", CanvasNodeType.Video, "");
    target.metadata = { firstFrameNodeId: image.id, klingElementList: [{ nodeIds: [video.id] }], klingMultiPrompt: [{ textNodeId: text.id, duration: "5" }], multiShot: "true" };
    const nodes = [image, video, text, target];
    const connections = [image, video, text].map((item) => ({ id: item.id, fromNodeId: item.id, toNodeId: target.id }));
    const original = structuredClone({ nodes, connections });
    const before = buildNodeGenerationContext(target.id, nodes, connections, "雨夜");
    assert.equal(before.firstFrame?.id, image.id);
    assert.equal(before.videoElementList[0].references[0].id, video.id);
    const cleared = { ...target, metadata: { ...target.metadata, firstFrameNodeId: undefined, lastFrameNodeId: undefined, klingImageNodeIds: [], klingElementList: [], klingMultiPrompt: [], multiShot: "false" } };
    const after = buildNodeGenerationContext(target.id, [...nodes.slice(0, -1), cleared], connections, "雨夜");
    assert.deepEqual(after.referenceImages.map((item) => item.id), [image.id]);
    assert.deepEqual(after.referenceVideos.map((item) => item.id), [video.id]);
    assert.equal(after.firstFrame, null);
    assert.equal(after.videoElementList.length, 0);
    assert.equal(after.videoMultiPrompt.length, 0);
    assert.match(after.prompt, /保留这一段镜头说明/);
    assert.deepEqual({ nodes, connections }, original);
});
