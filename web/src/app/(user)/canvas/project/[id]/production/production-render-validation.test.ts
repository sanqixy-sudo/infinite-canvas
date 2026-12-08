import assert from "node:assert/strict";
import test from "node:test";
import axios from "axios";
import { ApiError, apiPost } from "@/services/api/request";
import type { ProductionDocument, ProductionShot } from "../../../lib/production-types";
import { isProductionRenderRejected, productionRenderSourceIssues } from "./production-render-validation";

const shot = (key: string): ProductionShot => ({ id: "shot", episodeId: "episode", sceneId: "", order: 0, title: "雨夜", description: "", dialogue: "", camera: "", seconds: 5, assetIds: [], canvasId: "canvas", textNodeId: "", imageNodeId: "image", videoNodeId: "", status: "ready", candidates: [{ id: "image", kind: "image", title: "分镜图", canvasId: "canvas", nodeId: "image", storageKey: key, content: "" }], selectedImageCandidateId: "image", selectedVideoCandidateId: "" });
const plan = (shots: ProductionShot[]): ProductionDocument => ({ id: "plan", workspaceId: "canvas", title: "计划", synopsis: "", styleGuide: "", revision: 1, createdAt: "", updatedAt: "", episodes: [], scenes: [], assets: [], shots });

test("成片提交前逐镜提示本地、外链与未登记 WebDAV 采用项", () => {
    for (const key of ["local-image", "blob:media", "", "server:webdav:object", "server:", "server:path/file", "server:bad\nkey"]) {
        assert.deepEqual(productionRenderSourceIssues(plan([shot(key)]), "episode"), ["雨夜：采用的图片尚未转入账号"]);
    }
    assert.deepEqual(productionRenderSourceIssues(plan([shot("server:storage-file")]), "episode"), []);
    assert.deepEqual(productionRenderSourceIssues(plan([shot("local-image")]), "another-episode"), []);
});

test("只校验实际优先采用项，有账号视频时不被未使用的本地图片阻断", () => {
    const value = shot("local-image");
    value.candidates.push({ id: "video", kind: "video", title: "视频", canvasId: "canvas", nodeId: "video", storageKey: "server:video-file", content: "" });
    value.selectedVideoCandidateId = "video";
    assert.deepEqual(productionRenderSourceIssues(plan([value]), "episode"), []);
    value.candidates[1].storageKey = "local-video";
    assert.deepEqual(productionRenderSourceIssues(plan([value]), "episode"), ["雨夜：采用的视频尚未转入账号"]);
    value.candidates = [];
    assert.deepEqual(productionRenderSourceIssues(plan([value]), "episode"), ["雨夜：尚未采用有效图片或视频"]);
});

test("只有明确的应用拒绝可清除待确认请求，网络与未知服务错误保留", () => {
    assert.equal(isProductionRenderRejected(new ApiError("校验拒绝", 200, 1)), true);
    assert.equal(isProductionRenderRejected(new ApiError("无权限", 403, 1)), true);
    for (const error of [new Error("连接失败"), new ApiError("响应不完整", 200), new ApiError("代理错误", 502, 1), new ApiError("请求超时", 408, 1), new ApiError("异常成功体", 400, 0)]) {
        assert.equal(isProductionRenderRejected(error), false);
    }
});

test("请求层保留业务拒绝标识，不把格式异常或网络失败冒充拒绝", async () => {
    const adapter = axios.defaults.adapter;
    try {
        for (const [payload, expected] of [[{ code: 1, data: null, msg: "请先保存计划" }, true], [{ code: 1, msg: "不完整响应" }, false], [{ message: "unknown" }, false]] as const) {
            axios.defaults.adapter = async (config) => ({ config, data: payload, status: 200, statusText: "OK", headers: {} });
            await assert.rejects(() => apiPost("/isolated-render-test"), (error) => isProductionRenderRejected(error) === expected);
        }
        axios.defaults.adapter = async () => { throw new Error("disconnected"); };
        await assert.rejects(() => apiPost("/isolated-render-test"), (error) => !isProductionRenderRejected(error));
    } finally { axios.defaults.adapter = adapter; }
});
