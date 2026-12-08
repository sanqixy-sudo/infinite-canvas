import type { AccessModel } from "@/services/api/model-access";
import type { AiConfig } from "@/stores/use-config-store";
import type { VideoResponse } from "@/services/api/video";

export function modelTestConfig(base: AiConfig, model: AccessModel, voice = ""): AiConfig {
    const channel = base.publicChannels.find((item) => item.id === model.channelId && item.enabled !== false && item.models?.includes(model.id));
    if (!model.enabled || !channel) throw new Error("模型尚未发布或渠道已停用，请保存并发布后再测试");
    const config: AiConfig = { ...base, model: model.id, activeChannelId: model.channelId,
        imageModel: model.id, textModel: model.id, videoModel: model.id, audioModel: model.id,
        imageChannelId: model.channelId, textChannelId: model.channelId, videoChannelId: model.channelId, audioChannelId: model.channelId,
        apiMode: model.apiMode, count: "1", canvasImageCount: "1", imageWorkflowRef: undefined, videoWorkflowRef: undefined, audioWorkflowRef: undefined,
        videoElementList: [], videoMultiPrompt: [], videoMultiShot: "false", videoWatermark: "false", videoNegativePrompt: "",
        ...(voice.trim() ? { audioVoice: voice.trim(), grokTtsVoice: voice.trim(), glmTtsVoice: voice.trim(), mimoTtsVoice: voice.trim(), geminiTtsVoice: voice.trim() } : {}),
    };
    if (model.kind !== "video") return config;
    const published = channel.gatewayModels?.find((item) => item.id === model.id);
    if (!published) throw new Error("视频能力或价格尚未发布，请刷新模型配置后重试");
    const variant = published.variants?.find((item) => !item.referenceModes?.length || item.referenceModes.includes("text"));
    if (published.variants?.length && !variant) throw new Error("此模型需要参考素材，请前往画布连接素材后测试");
    const caps = variant?.capabilities || published.capabilities;
    if (!caps.resolutions.length || !caps.ratios.length || !Number.isInteger(caps.minDuration) || caps.minDuration < 1) throw new Error("视频参数不完整，请先检查模型能力");
    return { ...config, vquality: caps.resolutions[0].replace(/p$/i, ""), size: caps.ratios[0], videoSeconds: String(caps.minDuration), videoGenerateAudio: String(variant?.generateAudio === true) };
}

export function modelTestTaskPending(task: { status?: string; pollingPaused?: boolean; billingStatus?: string }) {
    return !task.pollingPaused && task.billingStatus !== "submission_unknown" && ["queued", "pending", "submitting", "processing", "running", "in_progress"].includes(task.status || "");
}

export function completedVideoTestTask(task: VideoResponse | undefined, expectedId: string, expectedModel: string): VideoResponse | null {
    if (!task?.id || task.id !== expectedId || task.model && task.model !== expectedModel || !["completed", "succeeded"].includes(task.status || "") || task.error?.message || task.billingStatus === "submission_unknown") return null;
    if (task.billingStatus === "settled" && (typeof task.settledCredits !== "number" || !Number.isFinite(task.settledCredits) || task.settledCredits < 0)) return null;
    return { ...task, video_url: undefined, url: undefined };
}
