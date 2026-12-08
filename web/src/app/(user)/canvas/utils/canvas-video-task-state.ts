import type { VideoResponse } from "@/services/api/video";
import type { CanvasNodeMetadata } from "../types";

export function canvasVideoTaskNeedsReview(metadata?: Pick<CanvasNodeMetadata, "status" | "billingStatus">) {
    return metadata?.status === "loading" && metadata.billingStatus === "submission_unknown";
}

export function canvasVideoTaskShouldPoll(metadata: Pick<CanvasNodeMetadata, "status" | "billingStatus" | "videoTaskPollingPaused"> | undefined, pausedTaskChecked: boolean) {
    return !(canvasVideoTaskNeedsReview(metadata) && metadata?.videoTaskPollingPaused === true && pausedTaskChecked);
}

export function canvasVideoReviewNotice(task: Pick<VideoResponse, "notice" | "error_detail" | "error">) {
    return task.notice?.trim() || task.error_detail?.trim() || task.error?.message?.trim() || "任务结果待确认，已保留预扣。请联系管理员在 New 核对原任务，不要重复生成。";
}
