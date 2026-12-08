import type { AiConfig } from "@/stores/use-config-store";
import type { ModelRequestOptions } from "@/services/api/model-access";

export function publicModelChannel(config: AiConfig, model = config.model) {
    const channels = config.publicChannels.filter((item) => item.enabled !== false && item.models?.includes(model));
    const selected = model === config.imageModel ? config.imageChannelId : model === config.videoModel ? config.videoChannelId : model === config.audioModel ? config.audioChannelId : model === config.textModel ? config.textChannelId : "";
    const channelId = config.activeChannelId || selected;
    return channelId ? channels.find((item) => item.id === channelId) : channels.length === 1 ? channels[0] : undefined;
}

export function modelNameForConfig(config: AiConfig, model = config.model) {
    return config.channelMode === "remote" ? publicModelChannel(config, model)?.modelUpstreamModels?.[model] || model : model;
}

export function assertModelSelection(config: AiConfig) {
    if (config.channelMode === "remote" && !publicModelChannel(config)) throw new Error("所选模型或渠道已不可用，请重新选择平台模型");
}

export function modelDisplayName(config: AiConfig, model: string, channelId?: string) {
    return publicModelChannel({ ...config, activeChannelId: channelId || "" }, model)?.modelNames?.[model] || model;
}

export function modelRequestOptions(config: AiConfig): ModelRequestOptions {
    return config.channelMode === "remote" ? publicModelChannel(config)?.modelRequestOptions?.[config.model] || {} : {};
}

export function modelAccessCapabilities(config: AiConfig) {
    return config.channelMode === "remote" ? publicModelChannel(config)?.modelAccessCapabilities?.[config.model] : undefined;
}

export function withModelRequestConfig<T extends AiConfig>(config: T): T {
    if (config.channelMode !== "remote") return config;
    const channel = publicModelChannel(config), options = modelRequestOptions(config);
    return { ...config,
        apiMode: channel?.modelApiModes?.[config.model] || config.apiMode,
        ...(options.quality ? { quality: options.quality } : {}),
        ...(options.size ? { size: options.size } : {}),
        ...(options.responseFormat ? { responseFormatB64Json: options.responseFormat === "b64_json" ? "1" : "" } : {}),
        ...(options.stream !== undefined ? { streamImages: options.stream ? "1" : "" } : {}),
    };
}

export function applyModelRequestOptions(body: Record<string, unknown>, config: AiConfig, kind: "image" | "text" = "image") {
    const options = modelRequestOptions(config);
    if (kind === "image") {
        if (options.sendQuality === false) delete body.quality;
        else if (options.quality) body.quality = options.quality;
        if (options.size) body.size = options.size;
        if (options.responseFormat) body.response_format = options.responseFormat;
    }
    if (options.stream !== undefined) {
        body.stream = options.stream;
        if (!options.stream) delete body.partial_images;
    }
    if (kind === "text" && options.maxTokens) body[config.apiMode === "responses" ? "max_output_tokens" : "max_tokens"] = options.maxTokens;
    return body;
}
