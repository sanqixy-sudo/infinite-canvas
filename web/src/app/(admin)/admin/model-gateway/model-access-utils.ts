import type { AccessChannel, AccessChannelKey, AccessModel, ModelAccessSettings, ModelKind } from "@/services/api/model-access";
import type { GatewayPolicy } from "@/services/api/model-gateway";

export const emptyPolicy = (model: string): GatewayPolicy => ({ model, enabled: false, mode: "multiplier", multiplier: 1, creditsPerYuan: 1, tiers: [], displayName: "", badge: "", remark: "" });
export const modelMode: Record<ModelKind, AccessModel["apiMode"]> = { text: "chat", image: "images", video: "video", audio: "speech" };
export function assertAccessRecordUnchanged<T>(original: T | null, latest: T | undefined) {
    if (original && JSON.stringify(original) !== JSON.stringify(latest)) throw new Error("此项已被其他页面修改。当前编辑仍保留，请取消并重新打开核对，避免覆盖新的配置。");
}
export function repairAccessDefaults(settings: ModelAccessSettings): ModelAccessSettings {
    const channels = new Set(settings.channels.filter((channel) => channel.enabled).map((channel) => channel.id));
    return { ...settings, defaults: Object.fromEntries(Object.entries(settings.defaults).map(([kind, id]) => [kind, settings.models.some((model) => model.id === id && model.kind === kind && model.enabled && channels.has(model.channelId)) ? id : ""])) as ModelAccessSettings["defaults"] };
}
export function connectionIdentity(protocol: string, baseUrl: string) {
    try { return `${protocol}:${new URL(baseUrl.trim()).origin}`; } catch { return ""; }
}
export function channelKeyCounts(channel: AccessChannel) {
    if (!channel.keys?.length) return { active: channel.hasApiKey ? 1 : 0, total: channel.hasApiKey ? 1 : 0 };
    return { active: channel.keys.filter((key) => key.enabled && (key.hasApiKey || key.apiKey?.trim())).length, total: channel.keys.length };
}
export function parseChannelKeyLines(value: string, existing: AccessChannelKey[] = []) {
    const lines = value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (existing.length + lines.length > 100) throw new Error("每个渠道最多保存 100 个密钥");
    const seen = new Set(existing.map((key) => key.apiKey?.trim()).filter(Boolean));
    for (const key of lines) {
        if (new TextEncoder().encode(key).length > 8192 || /[\x00-\x1f\x7f]/.test(key)) throw new Error("密钥不得超过 8192 字节或包含控制字符");
        if (seen.has(key)) throw new Error("输入中有重复密钥，请去重后追加");
        seen.add(key);
    }
    return lines;
}
export function validateChannelKeyPool(keys: AccessChannelKey[], enabled: boolean) {
    if (keys.length > 100) throw new Error("每个渠道最多保存 100 个密钥");
    const seen = new Set<string>();
    for (const key of keys) {
        if (!key.name.trim() || new TextEncoder().encode(key.name.trim()).length > 120) throw new Error("请填写密钥名称，最多 120 字节（约 40 个汉字）");
        const value = key.apiKey?.trim() || "";
        if (!value && !key.hasApiKey) throw new Error(`请填写“${key.name}”的密钥`);
        if (value) {
            parseChannelKeyLines(value);
            if (/[\r\n]/.test(value)) throw new Error("单个密钥不能包含换行，请使用批量追加");
            if (seen.has(value)) throw new Error("输入中有重复密钥，请去重后保存");
            seen.add(value);
        }
    }
    if (enabled && !keys.some((key) => key.enabled && (key.apiKey?.trim() || key.hasApiKey))) throw new Error("启用渠道至少需要一个启用的密钥；如需全部停用，请同时停用渠道");
}
export async function validateServiceAddress(_: unknown, value?: string) {
    if (!value?.trim()) return;
    try {
        const url = new URL(value.trim());
        if (["http:", "https:"].includes(url.protocol) && url.hostname && !url.username && !url.password && !url.search && !url.hash && !value.includes("\\")) return;
    } catch { /* The field shows the error. */ }
    throw new Error("请输入完整 HTTP(S) 接口地址，不包含账号、查询参数或片段");
}
