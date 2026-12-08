import assert from "node:assert/strict";
import { test } from "node:test";
import { canvasVideoReviewNotice, canvasVideoTaskNeedsReview, canvasVideoTaskShouldPoll } from "./canvas-video-task-state";

test("待核对任务恢复后保持提交锁定，其余生成和完成任务不显示核对状态", () => {
    const restored = JSON.parse(JSON.stringify({ status: "loading", billingStatus: "submission_unknown", videoTaskPollingPaused: true, clientTaskId: "request-1", videoTaskId: "gateway-1", reservedCredits: 2.3 }));
    assert.equal(canvasVideoTaskNeedsReview(restored), true);
    assert.equal(restored.videoTaskPollingPaused, true);
    assert.equal(restored.videoTaskId, "gateway-1");
    assert.equal(restored.reservedCredits, 2.3);
    assert.equal(canvasVideoTaskShouldPoll(restored, false), true);
    assert.equal(canvasVideoTaskShouldPoll(restored, true), false);
    assert.equal(canvasVideoTaskShouldPoll({ status: "loading", billingStatus: "submission_unknown", videoTaskPollingPaused: false }, true), true);
    assert.equal(canvasVideoTaskShouldPoll({ status: "loading", billingStatus: "reserved", videoTaskPollingPaused: true }, true), true);
    for (const metadata of [undefined, { status: "loading" as const, billingStatus: "reserved" }, { status: "success" as const, billingStatus: "pending_usage" }, { status: "error" as const, billingStatus: "released" }]) assert.equal(canvasVideoTaskNeedsReview(metadata), false);
});

test("待核对提示优先展示后端安全说明，并保留错误详情或明确默认说明", () => {
    assert.equal(canvasVideoReviewNotice({ notice: " 原任务需要人工核对 ", error_detail: "图片读取失败", error: { message: "其他说明" } }), "原任务需要人工核对");
    assert.equal(canvasVideoReviewNotice({ notice: " ", error_detail: "图片读取失败" }), "图片读取失败");
    assert.equal(canvasVideoReviewNotice({ error: { message: "上游拒绝参数" } }), "上游拒绝参数");
    assert.match(canvasVideoReviewNotice({}), /保留预扣.*不要重复生成/);
});
