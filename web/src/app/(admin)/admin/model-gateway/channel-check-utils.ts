import type { AccessChannel } from "@/services/api/model-access";

export type ChannelCheckTarget = { channelId: string; keyId?: string; name: string };
export const channelCheckId = (channelId: string, keyId?: string) => JSON.stringify([channelId, keyId || ""]);
export function firstChannelCheckTarget(channel: AccessChannel): ChannelCheckTarget | undefined {
    if (channel.keys?.length) {
        const key = channel.keys.find((item) => item.enabled && item.hasApiKey);
        return key ? { channelId: channel.id, keyId: key.id, name: key.name } : undefined;
    }
    return channel.hasApiKey ? { channelId: channel.id, name: "单密钥" } : undefined;
}
export async function runChannelCheckQueue<T>(items: T[], cancelled: () => boolean, execute: (item: T) => Promise<void>) {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(3, items.length) }, async () => {
        while (!cancelled() && next < items.length) await execute(items[next++]);
    }));
}
