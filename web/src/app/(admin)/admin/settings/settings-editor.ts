import type { AdminModelChannel, AdminSettings } from "@/services/api/admin";

type Tab = "public" | "private";
const workflowChannel = (channel: AdminModelChannel) => channel.protocol === "runninghub" || channel.protocol === "comfyui";
const workflowCost = (entry: { model: string }) => entry.model.startsWith("workflow:");

export function settingsEditorValue(settings: AdminSettings, tab: Tab) {
    if (tab === "public") {
        const { modelChannel, ...publicSettings } = settings.public;
        return { ...publicSettings, modelChannel: { availableWorkflows: modelChannel.availableWorkflows, modelCosts: modelChannel.modelCosts.filter(workflowCost), systemPrompt: modelChannel.systemPrompt, systemPrompts: modelChannel.systemPrompts } };
    }
    const { promptSync, aiLog, auth, storage, channels } = settings.private;
    return { promptSync, aiLog, auth, storage, channels: channels.filter(workflowChannel) };
}

export function mergeSettingsEditorValue(current: AdminSettings, tab: Tab, value: unknown): AdminSettings {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("配置必须为 JSON 对象");
    if (tab === "public") {
        const input = value as Partial<AdminSettings["public"]>, edited = input.modelChannel;
        if (edited?.modelCosts && !Array.isArray(edited.modelCosts)) throw new Error("工作流价格必须为数组");
        if (edited?.availableWorkflows && !Array.isArray(edited.availableWorkflows)) throw new Error("工作流列表必须为数组");
        return { ...current, public: { ...current.public, ...(input.auth ? { auth: input.auth } : {}), ...(input.storage ? { storage: input.storage } : {}), modelChannel: {
            ...current.public.modelChannel,
            ...(edited?.availableWorkflows ? { availableWorkflows: edited.availableWorkflows } : {}),
            ...(edited?.systemPrompt !== undefined ? { systemPrompt: edited.systemPrompt } : {}),
            ...(edited?.systemPrompts ? { systemPrompts: { ...current.public.modelChannel.systemPrompts, ...edited.systemPrompts } } : {}),
            ...(edited?.modelCosts ? { modelCosts: [...current.public.modelChannel.modelCosts.filter((entry) => !workflowCost(entry)), ...edited.modelCosts.filter((entry) => typeof entry?.model === "string" && workflowCost(entry))] } : {}),
        } } };
    }
    const input = value as Partial<AdminSettings["private"]>;
    if (input.channels && !Array.isArray(input.channels)) throw new Error("工作流渠道必须为数组");
    return { ...current, private: { ...current.private,
        ...(input.promptSync ? { promptSync: input.promptSync } : {}), ...(input.aiLog ? { aiLog: input.aiLog } : {}),
        ...(input.auth ? { auth: input.auth } : {}), ...(input.storage ? { storage: input.storage } : {}),
        ...(input.channels ? { channels: [...current.private.channels.filter((channel) => !workflowChannel(channel)), ...input.channels.filter((channel) => channel && workflowChannel(channel))] } : {}),
    } };
}
