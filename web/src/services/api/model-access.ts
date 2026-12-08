import type { AdminModelChannel } from "./admin";
import type { GatewayModelDefinition } from "@/lib/model-gateway";
import type { GatewayPolicy } from "./model-gateway";
import { apiGet, apiPost, apiPut } from "./request";

export type ModelKind = "text" | "image" | "video" | "audio";
export type ModelRequestOptions = { responseFormat?: "url" | "b64_json"; sendQuality?: boolean; quality?: string; size?: string; stream?: boolean; maxTokens?: number };
export type ModelCapabilities = { imageEdit?: boolean; maxImages?: number; vision?: boolean; tools?: boolean; structuredOutput?: boolean };
export type AccessChannelKey = { id: string; name: string; apiKey?: string; enabled: boolean; hasApiKey?: boolean };
export type AccessChannel = Omit<AdminModelChannel, "protocol"> & { protocol: AdminModelChannel["protocol"] | "new-api"; hasApiKey?: boolean; mediaBaseUrl?: string; group?: string; keys?: AccessChannelKey[]; keyStrategy?: "round-robin" | "random" };
export type AccessModel = {
    id: string; name: string; kind: ModelKind; channelId: string; upstreamModel: string; enabled: boolean;
    apiMode: "chat" | "responses" | "images" | "speech" | "video"; credits: number;
    requestOptions: ModelRequestOptions; capabilities?: ModelCapabilities;
    video?: { definition: GatewayModelDefinition; policy: GatewayPolicy };
};
export type ModelAccessSettings = { revision: string; enabled: boolean; channels: AccessChannel[]; models: AccessModel[]; defaults: Record<ModelKind, string> };
export const modelKindLabels: Record<ModelKind, string> = { text: "文字", image: "图片", video: "视频", audio: "音频" };
export const fetchModelAccess = (token: string) => apiGet<ModelAccessSettings>("/api/admin/model-access", undefined, token);
export const saveModelAccess = (token: string, settings: ModelAccessSettings) => apiPut<ModelAccessSettings>("/api/admin/model-access", settings, token);
export const fetchAccessChannelCatalog = (token: string, channelId: string) => apiPost<GatewayModelDefinition[]>("/api/admin/model-access/channel-catalog", { channelId }, token);
export type ChannelCheckStatus = "ok" | "unauthorized" | "forbidden" | "rate_limited" | "unsupported" | "timeout" | "dns_error" | "tls_error" | "network_error" | "upstream_error" | "invalid_response";
export type ChannelCheckResult = { channelId: string; keyId: string; checkedAt: string; elapsedMs: number; status: ChannelCheckStatus; httpStatus?: number; modelCount?: number; hasMore?: boolean; requestSent: boolean; message: string };
export const checkAccessChannel = (token: string, payload: { revision: string; channelId: string; keyId?: string }) => apiPost<ChannelCheckResult>("/api/admin/model-access/channel-test", payload, token);
