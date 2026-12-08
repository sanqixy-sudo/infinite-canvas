"use client";

import { Button, Space, Tag, Typography } from "antd";
import type { ChannelChecks, ChannelCheckState } from "../use-channel-checks";

export function ChannelCheckResult({ state }: { state?: ChannelCheckState }) {
    if (!state) return null;
    if (state.phase !== "done") return <Tag color={state.phase === "running" ? "processing" : undefined}>{state.phase === "running" ? "正在读取目录" : state.phase === "queued" ? "等待检测" : "已取消 · 未发送"}</Tag>;
    if (state.error) return <Typography.Text type="danger" role="status">{state.error}</Typography.Text>;
    const result = state.result;
    if (!result) return null;
    const ok = result.status === "ok", unsupported = result.status === "unsupported";
    return <div className="space-y-1" role="status">
        <Tag color={ok ? "success" : unsupported ? "default" : "error"}>{ok ? "目录请求通过" : unsupported ? "不支持目录检测" : "检测异常"}</Tag>
        <div className="break-words text-xs">{result.message}</div>
        <div className="text-xs text-muted-foreground">{[result.httpStatus ? `HTTP ${result.httpStatus}` : undefined, result.requestSent ? `${result.elapsedMs} ms` : "未向上游发送请求", result.modelCount !== undefined ? `${result.modelCount}${result.hasMore ? "+" : ""} 个型号` : undefined].filter(Boolean).join(" · ")}</div>
        <div className="text-xs text-muted-foreground">{new Date(result.checkedAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}</div>
    </div>;
}

export function ChannelCheckProgress({ checks }: { checks: ChannelChecks }) {
    const progress = checks.progress;
    if (!progress) return null;
    const pending = progress.total - progress.started;
    return <Space wrap><Typography.Text type="secondary">本次已完成 {progress.completed} / {progress.total}{progress.running ? ` · 正在检测 ${progress.started - progress.completed}` : ""}{pending ? ` · ${progress.stopping ? "已取消" : "待发送"} ${pending}` : ""}</Typography.Text>{progress.running ? <Button size="small" disabled={progress.stopping || !pending} onClick={checks.cancel}>取消待发送检测</Button> : null}</Space>;
}
