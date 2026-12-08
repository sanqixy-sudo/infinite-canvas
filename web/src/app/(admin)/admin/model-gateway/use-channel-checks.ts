"use client";

import { useEffect, useRef, useState } from "react";
import { useUserStore } from "@/stores/use-user-store";
import { checkAccessChannel, type ChannelCheckResult } from "@/services/api/model-access";
import { channelCheckId, runChannelCheckQueue, type ChannelCheckTarget } from "./channel-check-utils";

export type ChannelCheckState = { phase: "queued" | "running" | "done" | "cancelled"; result?: ChannelCheckResult; error?: string };
type Progress = { total: number; started: number; completed: number; stopping: boolean; running: boolean };
type Run = { revision: string; token: string; session: number; cancelled: boolean };
export function useChannelChecks(revision = "") {
    const token = useUserStore((state) => state.token), session = useUserStore((state) => state.sessionVersion);
    const [results, setResults] = useState<Record<string, ChannelCheckState>>({}), [progress, setProgress] = useState<Progress | null>(null);
    const active = useRef<Run | null>(null), scope = useRef({ revision, token, session });
    scope.current = { revision, token, session };
    useEffect(() => {
        if (active.current) active.current.cancelled = true;
        active.current = null; setResults({}); setProgress(null);
        return () => { if (active.current) active.current.cancelled = true; active.current = null; };
    }, [revision, token, session]);
    const current = (run: Run) => active.current === run && scope.current.revision === run.revision && scope.current.token === run.token && scope.current.session === run.session && useUserStore.getState().token === run.token && useUserStore.getState().sessionVersion === run.session;
    const cancel = () => {
        if (!active.current) return;
        active.current.cancelled = true;
        setProgress((value) => value ? { ...value, stopping: true } : value);
        setResults((value) => Object.fromEntries(Object.entries(value).map(([id, state]) => [id, state.phase === "queued" ? { phase: "cancelled" as const } : state])));
    };
    const start = async (targets: ChannelCheckTarget[]) => {
        if (active.current || !revision || !token || !targets.length) return;
        const run: Run = { revision, token, session, cancelled: false };
        active.current = run;
        setProgress({ total: targets.length, started: 0, completed: 0, stopping: false, running: true });
        setResults((value) => ({ ...value, ...Object.fromEntries(targets.map((target) => [channelCheckId(target.channelId, target.keyId), { phase: "queued" as const }])) }));
        await runChannelCheckQueue(targets, () => run.cancelled || !current(run), async (target) => {
            const id = channelCheckId(target.channelId, target.keyId);
            setResults((value) => ({ ...value, [id]: { phase: "running" } }));
            setProgress((value) => value ? { ...value, started: value.started + 1 } : value);
            try {
                const result = await checkAccessChannel(token, { revision, channelId: target.channelId, keyId: target.keyId });
                if (current(run)) setResults((value) => ({ ...value, [id]: { phase: "done", result } }));
            } catch (cause) {
                if (current(run)) {
                    const conflict = cause instanceof Error && cause.message.includes("模型配置已更新");
                    if (conflict) cancel();
                    setResults((value) => ({ ...value, [id]: { phase: "done", error: conflict ? "配置已变化，请刷新配置并重新打开后检测" : "检测请求未完成，请核对登录状态或稍后重新检测" } }));
                }
            } finally { if (current(run)) setProgress((value) => value ? { ...value, completed: value.completed + 1 } : value); }
        });
        if (current(run)) { setProgress((value) => value ? { ...value, running: false } : value); active.current = null; }
    };
    return { revision, results, progress, running: Boolean(progress?.running), start, cancel, get: (channelId: string, keyId?: string) => results[channelCheckId(channelId, keyId)] };
}
export type ChannelChecks = ReturnType<typeof useChannelChecks>;
