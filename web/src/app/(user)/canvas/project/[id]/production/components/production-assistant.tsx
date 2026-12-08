"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Button, Input, Modal, Select } from "antd";
import { Sparkles, Square } from "lucide-react";
import localforage from "localforage";
import { ModelPicker } from "@/components/model-picker";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { productionBreakdownPrice } from "@/services/api/production-breakdown";
import { requestProductionAssistant, type StoryAssistantResult } from "@/services/api/production-assistant";
import type { ProductionDocument } from "../../../../lib/production-types";
import { applyStoryProposal, storyResources } from "../../../../utils/reveric-agent";

type Conversation = { model?: string; channelId?: string; history: { role: "user" | "assistant"; content: string }[]; result?: StoryAssistantResult; adopted?: boolean };
export default function ProductionAssistant({ document: doc, onEdit, onClose }: { document: ProductionDocument; onEdit: (update: (value: ProductionDocument) => ProductionDocument) => boolean; onClose: () => void }) {
    const config = useEffectiveConfig(), settings = useConfigStore((state) => state.publicSettings), userId = useUserStore((state) => state.user?.id || ""), token = useUserStore((state) => state.token), session = useUserStore((state) => state.sessionVersion);
    const [channelId, setChannelId] = useState(config.textChannelId);
    const [model, setModel] = useState(config.textModel), [maxCalls, setMaxCalls] = useState(3), [input, setInput] = useState(""), [saved, setSaved] = useState<Conversation>({ history: [] }), [error, setError] = useState(""), [step, setStep] = useState(""), [running, setRunning] = useState(false), [loading, setLoading] = useState(true);
    const mounted = useRef(false), request = useRef<AbortController | null>(null), writes = useRef<Promise<unknown>>(Promise.resolve());
    const key = `production-assistant:${userId}:${doc.workspaceId}`, scope = `${key}:${token}:${session}`, active = useRef(scope); active.current = scope;
    const current = () => { const state = useUserStore.getState(); return mounted.current && active.current === scope && state.token === token && state.user?.id === userId && state.sessionVersion === session && state.isReady && !state.authError && state.user?.role !== "guest"; };
    const persist = (value: Conversation) => { value = { ...value, model, channelId }; setSaved(value); const write = writes.current.catch(() => undefined).then(() => localforage.setItem(key, value)); writes.current = write; return write; };
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current?.abort(); }; }, []);
    useEffect(() => { if (!settings) void useConfigStore.getState().loadPublicSettings(); }, [settings]);
    useEffect(() => { if (!model && config.textModel) { setModel(config.textModel); setChannelId(config.textChannelId); } }, [model, config.textModel, config.textChannelId]);
    useEffect(() => {
        let live = true; request.current?.abort(); request.current = null; setRunning(false); setLoading(true); setSaved({ history: [] }); setError("");
        void localforage.getItem<Conversation>(key).then((value) => { if (live && current() && value) { if (!Array.isArray(value.history) || value.history.length > 12 || value.history.some((item) => !["user", "assistant"].includes(item.role) || typeof item.content !== "string" || item.content.length > 20000)) throw new Error("本机助手记录格式无效"); setSaved(value); if (value.model) { setModel(value.model); setChannelId(value.channelId || ""); } } }).catch((cause) => { if (live && current()) setError(cause instanceof Error ? cause.message : "助手记录读取失败"); }).finally(() => { if (live && current()) setLoading(false); });
        return () => { live = false; request.current?.abort(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [scope]);
    const selectedConfig = { ...config, model, textModel: model, activeChannelId: channelId, textChannelId: channelId };
    let price: number | null = null, priceError = "";
    try { price = productionBreakdownPrice(selectedConfig, settings?.modelChannel.modelCosts || []); } catch (cause) { priceError = cause instanceof Error ? cause.message : "模型价格不可用"; }
    const proposal = saved.adopted ? undefined : saved.result?.proposal, stale = proposal && proposal.sourceSnapshot !== JSON.stringify(doc);
    const ask = async () => {
        if (request.current || !current() || loading || !input.trim()) return;
        const controller = new AbortController(); request.current = controller; setRunning(true); setError("");
        const timer = window.setTimeout(() => controller.abort(), 360000), question = input;
        try {
            const result = await requestProductionAssistant({ document: structuredClone(doc), instructions: question, history: saved.history, config: selectedConfig, prices: settings?.modelChannel.modelCosts || [], maxCalls, signal: controller.signal, onStep: (text) => { if (current()) setStep(text); } });
            if (!current()) return;
            await persist({ history: [...saved.history, { role: "user" as const, content: question }, { role: "assistant" as const, content: `${result.proposal ? "待采用建议：" : ""}${result.text}`.slice(0, 20000) }].slice(-12), result });
            if (current()) setInput("");
        } catch (cause) { if (current()) setError(controller.signal.aborted ? "已停止等待。已发出的模型请求可能计费，作品尚未改动。" : `${cause instanceof Error ? cause.message : "助手处理失败"}；已完成的模型调用可能计费，不会自动重试。`); }
        finally { window.clearTimeout(timer); if (request.current === controller) request.current = null; if (current()) { setRunning(false); setStep(""); } }
    };
    const close = async () => { if (running) return; try { await persist(saved); if (current()) onClose(); } catch { setError("助手记录保存失败，请复制需要的内容后重试"); } };
    return <Modal open title="整部作品助手" width={1120} onCancel={() => void close()} closable={!running} keyboard={!running} mask={{ closable: false }} styles={{ body: { maxHeight: "75vh", overflowY: "auto" } }} footer={<div className="flex flex-wrap justify-between gap-3"><span className="text-xs text-muted-foreground">采用后写入本机草稿，保存计划后同步账号。</span><div className="flex gap-2"><Button disabled={running} onClick={() => void close()}>保留记录并关闭</Button><Button type="primary" disabled={running || loading || !proposal || Boolean(stale)} onClick={() => {
            if (!proposal || !current()) return;
            if (onEdit((value) => applyStoryProposal(value, proposal))) void persist({ ...saved, adopted: true, history: [...saved.history, { role: "assistant" as const, content: `用户已采用这批 ${proposal.changes.length} 项修改。` }].slice(-12) }).catch(() => setError("修改已采用，但助手记录保存失败，请先保存作品"));
        }}>采用全部 {proposal?.changes.length || 0} 项修改</Button></div></div>}>
        <div className="grid items-start gap-6 py-3 lg:grid-cols-[280px_minmax(0,1fr)]"><aside className="space-y-4"><ModelPicker config={config} value={model} channelId={channelId} capability="text" fullWidth disabled={running || loading} onChange={(value, selectedChannel) => { setModel(value); setChannelId(selectedChannel || ""); }} /><Input.TextArea aria-label="作品助手要求" rows={7} maxLength={4000} value={input} disabled={running || loading} placeholder="例如：查阅前两章和人物设定，修正主角动机的矛盾，并为下一章提出草稿。" onChange={(event) => setInput(event.target.value)} /><div className="flex flex-wrap gap-2">{["检查人物与伏笔是否前后一致", "阅读现有章节，为下一章写草稿", "把第一章改编成剧本并列出场次"].map((text) => <Button key={text} size="small" type="text" disabled={running} onClick={() => setInput(text)}>{text}</Button>)}</div><label className="block text-sm">本次最多调用<Select aria-label="助手调用上限" className="mt-2 w-full" disabled={running} value={maxCalls} options={[1, 3, 6].map((value) => ({ value, label: `${value} 次文字模型` }))} onChange={setMaxCalls} /></label><p className="text-xs leading-6 text-muted-foreground">{price === null ? priceError : `${price} 点 / 次，本次最多 ${Number((price * maxCalls).toFixed(4))} 点。读取与检索会占用模型轮次，按实际调用计费。`} 停止等待或未采用不等同于退款。</p>{running ? <Button block icon={<Square className="size-4" />} onClick={() => request.current?.abort()}>停止等待</Button> : <Button block type="primary" icon={<Sparkles className="size-4" />} disabled={loading || price === null || !input.trim()} onClick={() => void ask()}>{proposal ? "重新提问并替换建议" : "开始处理"}</Button>}<p className="text-xs leading-6 text-muted-foreground">可阅读并修改小说、剧本、角色、世界观、伏笔与镜头说明。新增镜头后可从镜头清单放入画布。</p></aside>
            <section className="min-w-0 space-y-4">{error && <Alert type="error" title={error} />}{stale && <Alert type="warning" title="作品已变化，这批建议不能直接采用，请重新生成。" />}{loading && <p role="status">正在读取助手记录…</p>}{running && <p role="status" className="text-sm text-muted-foreground">{step}</p>}{saved.history.map((item, index) => <article key={index} className={`rounded-xl p-4 ${item.role === "user" ? "bg-muted/60" : "bg-muted/20"}`}><span className="text-xs text-muted-foreground">{item.role === "user" ? "你的要求" : "作品助手"}</span><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-7">{item.content}</p></article>)}{!saved.history.length && !loading && <p className="py-20 text-center text-sm text-muted-foreground">助手会先按需读原文，再列出可审阅的修改。</p>}{saved.result && <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">本次调用 {saved.result.calls} 次 · 实际读取 {saved.result.reads.length} 段</summary><ul className="mt-2 space-y-2">{saved.result.reads.map((read, index) => <li key={index} className="break-all">{storyResources(doc).find((item) => item.path === read.path)?.title || "已移除内容"}：{read.offset}–{read.end} / {read.total} 字</li>)}</ul></details>}{proposal?.changes.map((change, index) => <details key={index} open className="rounded-xl border border-border p-4"><summary className="cursor-pointer text-sm font-medium">{index + 1}. {change.title}</summary><div className="mt-3 grid gap-3 md:grid-cols-2">{[["原文", change.before || "（新增）"], ["建议", change.after || "（移除此片段）"]].map(([label, text]) => <section key={label}><h4 className="mb-2 text-xs text-muted-foreground">{label}</h4><pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words bg-muted/30 p-3 font-sans text-sm leading-7">{text}</pre></section>)}</div></details>)}{saved.adopted && <Alert type="success" title="这批修改已采用到作品草稿。" />}</section>
        </div>
    </Modal>;
}
