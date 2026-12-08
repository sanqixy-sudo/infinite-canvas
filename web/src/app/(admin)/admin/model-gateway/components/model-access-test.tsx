"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Input, Modal, Space, Spin, Typography } from "antd";
import Link from "next/link";
import { nanoid } from "nanoid";
import { requestCreditCost } from "@/constant/credits";
import { withModelRequestConfig } from "@/lib/model-access";
import { notifyAccountWalletRefresh } from "@/lib/account-wallet-events";
import { formatCredits } from "@/lib/wallet-display";
import { createCanvasAudioTask, pollCanvasAudioTaskStatus, type CanvasAudioTask } from "@/services/api/audio";
import { requestCanvasAgentTurn } from "@/services/api/canvas-agent";
import { createCanvasImageTask, pollCanvasImageTaskStatus, type CanvasImageTask } from "@/services/api/image";
import type { AccessModel } from "@/services/api/model-access";
import { createVideoGenerationTask, pollVideoGenerationTaskStatus, VideoRequestError, type VideoResponse } from "@/services/api/video";
import { defaultConfig, useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { completedVideoTestTask, modelTestConfig, modelTestTaskPending } from "./model-access-test-config";

type TestTask = { kind: "image"; value: CanvasImageTask } | { kind: "audio"; value: CanvasAudioTask } | { kind: "video"; value: VideoResponse };
const taskLabels: Record<string, string> = { queued: "排队中", pending: "排队中", submitting: "提交中", processing: "生成中", running: "生成中", in_progress: "生成中", completed: "已完成", succeeded: "已完成", failed: "失败", cancelled: "已停止", unknown: "结果待核对" };
const prompts = { text: "请用一句话介绍你能帮助完成什么。", image: "一座漂浮在云海上的未来城市，清晨柔光，电影感", video: "清晨的云海，镜头缓慢向前推进。", audio: "你好，这是一段语音生成测试。" };

export function ModelAccessTest({ model, onClose }: { model: AccessModel | null; onClose: () => void }) {
    const effective = useEffectiveConfig(), token = useUserStore((state) => state.token), version = useUserStore((state) => state.sessionVersion);
    const prices = useConfigStore((state) => state.publicSettings?.modelChannel.modelCosts);
    const [prompt, setPrompt] = useState(""), [voice, setVoice] = useState(""), [text, setText] = useState(""), [task, setTask] = useState<TestTask | null>(null);
    const [error, setError] = useState(""), [notice, setNotice] = useState(""), [waiting, setWaiting] = useState(false), [submitted, setSubmitted] = useState(false);
    const generation = useRef(0), request = useRef<AbortController | null>(null), taskConfig = useRef<AiConfig | null>(null);
    useEffect(() => {
        generation.current++; request.current?.abort(); request.current = null; taskConfig.current = null;
        setPrompt(model ? prompts[model.kind] : ""); setVoice(""); setText(""); setTask(null); setError(""); setNotice(""); setWaiting(false); setSubmitted(false);
        return () => { generation.current++; request.current?.abort(); };
    }, [model?.id, token, version]);
    const selection = useMemo(() => {
        if (!model) return { config: null, error: "" };
        try {
            const base = { ...defaultConfig, channelMode: "remote" as const, publicChannels: effective.publicChannels, models: effective.models,
                textModels: effective.textModels, imageModels: effective.imageModels, videoModels: effective.videoModels, audioModels: effective.audioModels,
                systemPrompts: effective.systemPrompts, systemPrompt: effective.systemPrompt };
            return { config: withModelRequestConfig(modelTestConfig(base, model, voice)), error: "" };
        } catch (cause) { return { config: null, error: cause instanceof Error ? cause.message : "模型配置不可用" }; }
    }, [effective, model, voice]);
    const config = selection.config;
    const cost = config && model ? requestCreditCost({ channelMode: "remote", modelCosts: prices, model: model.id, count: 1,
        ...(model.kind === "video" ? { seconds: config.videoSeconds, resolution: config.vquality, ratio: config.size, referenceMode: "text", hasReferenceVideo: false, generateAudio: config.videoGenerateAudio === "true" } : {}) }) : null;
    const current = (run: number) => generation.current === run && useUserStore.getState().token === token && useUserStore.getState().sessionVersion === version;
    const describe = (value: TestTask) => {
        if (value.value.error?.message) setError(value.value.error.message);
        if (value.value.accountSaveError) setNotice(`生成结果保存需要检查：${value.value.accountSaveError}`);
        if (!modelTestTaskPending(value.value)) { setWaiting(false); notifyAccountWalletRefresh(); }
    };
    useEffect(() => {
        if (!waiting || !task || !modelTestTaskPending(task.value) || !taskConfig.current) return;
        const run = generation.current, controller = new AbortController(), savedConfig = taskConfig.current;
        const timer = window.setTimeout(async () => {
            try {
                const next: TestTask = task.kind === "image" ? { kind: "image", value: await pollCanvasImageTaskStatus(task.value.id, controller.signal) }
                    : task.kind === "audio" ? { kind: "audio", value: await pollCanvasAudioTaskStatus(task.value.id, controller.signal) }
                    : { kind: "video", value: await pollVideoGenerationTaskStatus(savedConfig, task.value, controller.signal) };
                if (!current(run) || controller.signal.aborted) return;
                setTask(next); describe(next);
            } catch (cause) {
                if (!current(run) || controller.signal.aborted) return;
                notifyAccountWalletRefresh();
                const completed = task.kind === "video" && cause instanceof VideoRequestError ? completedVideoTestTask(cause.task, task.value.id, savedConfig.model) : null;
                if (completed) {
                    setTask({ kind: "video", value: completed }); setWaiting(false);
                    setError(`生成已完成，但无法加载预览：${cause instanceof Error ? cause.message : "媒体读取失败"}。没有重新提交生成，可在任务中心查看。`);
                    return;
                }
                setWaiting(false); setError(`${cause instanceof Error ? cause.message : "任务查询失败"}。已暂停查询，没有重新提交生成。`);
            }
        }, 3000);
        return () => { window.clearTimeout(timer); controller.abort(); };
    }, [task, waiting, token, version]);
    const run = async () => {
        if (!model || !config || request.current || submitted || !prompt.trim() || cost === null) return;
        const runId = generation.current, controller = new AbortController(); request.current = controller; taskConfig.current = config;
        const id = `admin_model_test_${nanoid()}`;
        setSubmitted(true); setWaiting(true); setError(""); setNotice(""); setTask(null); setText("");
        try {
            if (model.kind === "text") {
                const result = await requestCanvasAgentTurn({ config, systemPrompt: "请直接回答用户的测试内容。", messages: [{ role: "user", content: prompt.trim() }], tools: [], toolMode: "prompt-json", signal: controller.signal });
                if (!current(runId) || controller.signal.aborted) return;
                if (!result.content.trim()) throw new Error("接口没有返回文字内容");
                setText(result.content); setWaiting(false); return;
            }
            const next: TestTask = model.kind === "image" ? { kind: "image", value: await createCanvasImageTask(config, prompt.trim(), [], { clientTaskId: id, source: "image-workbench", sourceId: "admin-model-test", signal: controller.signal }) }
                : model.kind === "audio" ? { kind: "audio", value: await createCanvasAudioTask(config, prompt.trim(), { clientTaskId: id, sourceId: "admin-model-test", signal: controller.signal, forceServerTask: true, maxCredits: cost }) }
                : { kind: "video", value: (await createVideoGenerationTask(config, prompt.trim(), [], undefined, { clientTaskId: id, source: "video-workbench", sourceId: "admin-model-test", signal: controller.signal })).task };
            if (!current(runId) || controller.signal.aborted) return;
            setTask(next); describe(next);
        } catch (cause) {
            if (!current(runId) || controller.signal.aborted) return;
            const completed = model.kind === "video" && cause instanceof VideoRequestError ? completedVideoTestTask(cause.task, cause.task?.id || "", model.id) : null;
            if (completed) {
                setTask({ kind: "video", value: completed }); setWaiting(false);
                setError(`生成已完成，但无法加载预览：${cause instanceof Error ? cause.message : "媒体读取失败"}。没有重新提交生成，可在任务中心查看。`);
                return;
            }
            setWaiting(false); setError(`${cause instanceof Error ? cause.message : "测试失败"}。没有自动重试；已发出的请求可能计费，请核对任务与 AI 日志。`);
        } finally { if (current(runId) && request.current === controller) { request.current = null; notifyAccountWalletRefresh(); } }
    };
    const stopWaiting = () => { request.current?.abort(); setWaiting(false); setNotice("已停止页面等待。已提交的任务可能继续生成和计费，可在任务中心查看。" ); };
    const imageUrl = task?.kind === "image" ? task.value.image_url || task.value.url : "";
    const audioUrl = task?.kind === "audio" ? task.value.audio_url || task.value.url : "";
    const videoUrl = task?.kind === "video" ? task.value.video_url || task.value.url : "";
    const paused = task && !waiting && modelTestTaskPending(task.value);
    const completed = !waiting && (Boolean(text) || Boolean(task && ["completed", "succeeded", "failed", "cancelled"].includes(task.value.status || "") && !(task.kind === "video" && task.value.billingStatus === "submission_unknown")));
    return <Modal title={`测试模型 · ${model?.name || ""}`} open={Boolean(model)} onCancel={() => { stopWaiting(); onClose(); }} width={700} destroyOnHidden
        styles={{ body: { maxHeight: "72dvh", overflowY: "auto" } }} footer={<Space wrap>
            <Button onClick={() => { stopWaiting(); onClose(); }}>关闭</Button>
            {waiting ? <Button onClick={stopWaiting}>停止等待</Button> : paused ? <Button onClick={() => { setError(""); setNotice(""); setWaiting(true); }}>继续查询结果</Button> : null}
            {completed && submitted && <Button onClick={() => { setSubmitted(false); setTask(null); setText(""); setError(""); setNotice(""); }}>准备另一次测试</Button>}
            <Button type="primary" loading={waiting && !task} disabled={submitted || !config || cost === null || !prompt.trim()} onClick={() => void run()}>开始测试（会消耗算力）</Button>
        </Space>}>
        <div className="space-y-4">
            <Typography.Paragraph type="secondary" className="!mb-0">使用当前账号进行一次真实调用。这里测试纯文字输入；带参考素材、工具调用等完整能力请在画布验证。</Typography.Paragraph>
            {selection.error && <Alert type="warning" showIcon title={selection.error} />}
            <label className="block"><span className="mb-2 block">{model?.kind === "audio" ? "朗读文本" : "测试提示词"}</span><Input.TextArea aria-label="测试提示词" value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={3} maxLength={2000} disabled={submitted} /></label>
            {model?.kind === "audio" && <label className="block"><span className="mb-2 block">音色 ID（可选）</span><Input value={voice} onChange={(event) => setVoice(event.target.value)} placeholder="留空使用协议默认音色" disabled={submitted} maxLength={100} /></label>}
            <Typography.Paragraph className="!mb-0">{cost === null ? "无法取得本次价格，请刷新配置后测试。" : `${model?.kind === "video" ? "预计预扣" : "本次费用"}：${formatCredits(cost)} 算力`}{model?.kind === "video" && config ? ` · ${config.vquality}p · ${config.size} · ${config.videoSeconds} 秒` : ""}</Typography.Paragraph>
            {waiting && <div role="status" className="flex items-center gap-3"><Spin size="small" /><span>{task ? taskLabels[task.value.status || ""] || "等待任务结果" : "正在提交测试，请勿重复操作…"}</span></div>}
            {error && <Alert type="error" showIcon title={error} />}
            {notice && <Alert type="info" showIcon title={notice} />}
            {text && <div className="whitespace-pre-wrap break-words rounded-lg border border-border p-4" aria-label="模型回复">{text}</div>}
            {task && <div className="space-y-2"><Typography.Text strong>{taskLabels[task.value.status || ""] || "等待核对"}</Typography.Text><Typography.Paragraph type="secondary" className="!mb-0 break-all">任务编号：{task.value.id}</Typography.Paragraph></div>}
            {task?.kind === "video" && task.value.billingStatus && <Typography.Paragraph type="secondary" className="!mb-0">{task.value.billingStatus === "settled" ? `已结算 ${formatCredits(task.value.settledCredits || 0)} 算力` : task.value.billingStatus === "pending_usage" ? "成品已返回，等待用量后结算。" : task.value.billingStatus === "submission_unknown" ? "提交结果待核对，预扣保留。" : "费用以任务中心的最终结算为准。"}</Typography.Paragraph>}
            {imageUrl && <img src={imageUrl} alt="模型测试生成结果" className="mx-auto max-h-96 max-w-full rounded-lg object-contain" />}
            {audioUrl && <audio controls src={audioUrl} className="w-full" />}
            {videoUrl && <video controls playsInline src={videoUrl} className="max-h-96 w-full rounded-lg" />}
            {submitted && <div className="flex flex-wrap gap-4"><Link href="/tasks" target="_blank" rel="noreferrer" className="underline underline-offset-4">打开任务中心</Link><Link href="/admin/ai-logs" target="_blank" rel="noreferrer" className="underline underline-offset-4">查看 AI 日志</Link></div>}
        </div>
    </Modal>;
}
