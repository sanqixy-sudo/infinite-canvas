"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Button, Input, Modal, Spin } from "antd";
import { Sparkles, Square } from "lucide-react";
import localforage from "localforage";
import { modelDisplayName } from "@/lib/model-access";
import { ModelPicker } from "@/components/model-picker";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { productionBreakdownPrice } from "@/services/api/production-breakdown";
import { requestProductionWriting } from "@/services/api/production-writing";
import type { ProductionDocument } from "../../../../lib/production-types";
import { validateProductionWritingDraft, productionWritingSource, writingActions, type ProductionWritingDraft, type WritingAction } from "../../../../utils/production-story";

type SavedWriting = { draft: ProductionWritingDraft; model: string; channelId: string };
type Props = { document: ProductionDocument; chapterId: string; action: WritingAction; disabled: boolean; onApply: (draft: ProductionWritingDraft) => Promise<boolean | undefined>; onApplied: (draft: ProductionWritingDraft) => void; onClose: () => void };

export default function ProductionWritingDialog({ document, chapterId, action, disabled, onApply, onApplied, onClose }: Props) {
    const config = useEffectiveConfig(), settings = useConfigStore((state) => state.publicSettings);
    const token = useUserStore((state) => state.token), userId = useUserStore((state) => state.user?.id || ""), version = useUserStore((state) => state.sessionVersion);
    const [channelId, setChannelId] = useState(config.textChannelId);
    const [model, setModel] = useState(config.textModel), [instructions, setInstructions] = useState("");
    const [saved, setSaved] = useState<SavedWriting | null>(null), [loading, setLoading] = useState(true), [running, setRunning] = useState(false), [applying, setApplying] = useState(false), [error, setError] = useState("");
    const request = useRef<AbortController | null>(null), mounted = useRef(false), operation = useRef(false), writes = useRef<Promise<unknown>>(Promise.resolve());
    const key = `production-writing:${userId}:${document.workspaceId}:${chapterId}:${action}`, scope = `${key}:${version}`;
    const activeScope = useRef(scope); activeScope.current = scope;
    const current = () => { const user = useUserStore.getState(); return mounted.current && activeScope.current === scope && user.token === token && user.user?.id === userId && user.sessionVersion === version && user.isReady && !user.authError && user.user?.role !== "guest"; };
    const persist = (value: SavedWriting | null) => {
        const write = writes.current.catch(() => undefined).then(() => value ? localforage.setItem(key, value) : localforage.removeItem(key));
        writes.current = write; return write;
    };
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current?.abort(); }; }, []);
    useEffect(() => { if (!useConfigStore.getState().publicSettings) void useConfigStore.getState().loadPublicSettings(); }, []);
    useEffect(() => { if (!model && config.textModel) { setModel(config.textModel); setChannelId(config.textChannelId); } }, [config.textModel, config.textChannelId, model]);
    useEffect(() => {
        let active = true;
        request.current?.abort(); operation.current = false; setRunning(false); setApplying(false); setSaved(null); setLoading(true); setError("");
        void localforage.getItem<SavedWriting>(key).then((value) => {
            if (!active || !current() || !value) return;
            const draft = value.draft;
            if (!draft || draft.action !== action || draft.chapterId !== chapterId || !/^[A-Za-z0-9_-]{1,128}$/.test(draft.id) || typeof draft.sourceSnapshot !== "string" || draft.sourceSnapshot.length > 140000 || typeof draft.text !== "string" || draft.text.length > 20000 || typeof value.model !== "string") throw new Error("本机创作草稿格式异常，请重新生成");
            setSaved(value); setModel(value.model); setChannelId(value.channelId || "");
        }).catch((failure) => { if (active && current()) setError(failure instanceof Error ? failure.message : "读取创作草稿失败"); }).finally(() => { if (active && current()) setLoading(false); });
        return () => { active = false; request.current?.abort(); };
        // Cache scope is one account session, project, chapter and writing action.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, version, token]);

    const selectedConfig = { ...config, model, textModel: model, activeChannelId: channelId, textChannelId: channelId };
    let price: number | null = null, priceError = "", applyError = "";
    try { price = productionBreakdownPrice(selectedConfig, settings?.modelChannel.modelCosts || []); } catch (failure) { priceError = failure instanceof Error ? failure.message : "模型价格不可用"; }
    if (saved) { try { validateProductionWritingDraft(document, saved.draft); } catch (failure) { applyError = failure instanceof Error ? failure.message : "请检查草稿"; } }
    const busy = disabled || running || loading || applying;
    const chapter = document.story?.chapters.find((item) => item.id === chapterId);
    const previous = action === "outline" ? document.story?.outline : chapter?.content;
    const applyLabels: Record<WritingAction, string> = { outline: "采用为故事大纲", continue: "追加到本章", rewrite: "采用润色稿", adapt: "新增一集剧本", review: "保存为检查笔记" };
    const consequences: Record<WritingAction, string> = { outline: "采用后替换当前大纲，可先对照原稿。", continue: "采用后追加到本章末尾，并保留修改前的章节版本。", rewrite: "采用后更新本章正文，并保留修改前的章节版本。", adapt: "采用后新增一集剧本并关联本章，原文和已有分集保留。", review: "采用后加入故事设定，作为待处理的检查笔记。" };
    const generate = async () => {
        if (operation.current || busy || !current()) return;
        operation.current = true; setRunning(true); setError("");
        const controller = new AbortController(); request.current = controller;
        const timer = window.setTimeout(() => controller.abort(), 180000);
        try {
            const draft = await requestProductionWriting({ document, chapterId, action, instructions, config: selectedConfig, prices: settings?.modelChannel.modelCosts || [], signal: controller.signal });
            if (!current()) return;
            const value = { draft, model, channelId }; setSaved(value); await persist(value);
        } catch (failure) { if (current()) setError(controller.signal.aborted ? "已停止等待。请求可能已执行或计费，请查看调用记录后再决定是否重试。已有草稿保留。" : `${failure instanceof Error ? failure.message : "创作失败"}。请求到达模型后可能已计费，不会自动重试。`); }
        finally { window.clearTimeout(timer); if (request.current === controller) request.current = null; if (current()) { operation.current = false; setRunning(false); } }
    };
    const close = async () => {
        if (running || applying) return;
        try { if (saved) await persist(saved); else await writes.current; if (current()) onClose(); }
        catch { if (current()) setError("草稿保存失败，请先复制需要的内容，或重试关闭以保存草稿。"); }
    };
    const apply = async () => {
        if (!saved || operation.current || busy || !current()) return;
        operation.current = true; setApplying(true); setError("");
        let applied = false;
        try {
            if (productionWritingSource(document, chapterId) !== saved.draft.sourceSnapshot) throw new Error("原文或设定已变化，请重新生成");
            if (!await onApply(saved.draft)) { if (current()) setError("采用未完成，草稿已保留。请查看制作页面提示并重试。"); return; }
            if (!current()) return;
            applied = true; setSaved(null); await persist(null);
            if (current()) onApplied(saved.draft);
        } catch (failure) { if (current()) setError(applied ? "内容已采用，但清理旧草稿失败。请关闭后保存计划，避免再次采用。" : failure instanceof Error ? failure.message : "采用失败，草稿已保留"); }
        finally { if (current()) { operation.current = false; setApplying(false); } }
    };
    return <Modal open title={`${writingActions[action]}${chapter ? ` · ${chapter.title}` : ""}`} width={1120} onCancel={() => void close()} closable={!running && !applying} keyboard={!running && !applying} mask={{ closable: false }} styles={{ body: { maxHeight: "74vh", overflowY: "auto" } }} footer={<div className="flex flex-wrap items-center justify-between gap-3"><span className="text-xs text-muted-foreground">采用后保存在本机草稿；保存计划后同步到账号。</span><div className="flex gap-2"><Button disabled={running || applying} onClick={() => void close()}>保留草稿并关闭</Button><Button type="primary" disabled={busy || !saved || Boolean(applyError)} loading={applying} onClick={() => void apply()}>{applyLabels[action]}</Button></div></div>}>
        <div className="space-y-4 py-3">{error && <Alert type="error" showIcon title={error} />}{loading ? <div className="flex items-center justify-center gap-3 py-20"><Spin /><span>读取创作草稿…</span></div> : <div className="grid items-start gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
            <aside className="space-y-5"><div><label className="mb-2 block text-sm font-medium" htmlFor="writing-model">平台文字模型</label><ModelPicker id="writing-model" config={config} value={model} channelId={channelId} capability="text" fullWidth disabled={busy} onChange={(value, selectedChannel) => { setModel(value); setChannelId(selectedChannel || ""); }} /></div><label className="block text-sm font-medium">创作要求<Input.TextArea className="mt-2" rows={6} maxLength={2000} value={instructions} disabled={busy} placeholder="例如：保留人物动机，减少旁白，让冲突通过行动展开。" onChange={(event) => setInstructions(event.target.value)} /></label><details className="text-xs leading-6 text-muted-foreground"><summary className="cursor-pointer">本次读取的内容</summary><p className="mt-2">作品梗概、文风、大纲、世界观、角色资产、设定关系、所有章节梗概、本章完整原文及关联剧本。其他章节正文、历史版本和媒体不会发送。</p></details><div className="space-y-3 border-t border-border pt-4"><p className="text-sm font-medium">{price === null ? priceError : `${price} 算力点 / 次`}</p><p className="text-xs leading-6 text-muted-foreground">每次生成调用一次文字模型，按平台价格计费。未采用或停止等待不等同于退款。</p>{running ? <Button block icon={<Square className="size-3.5" />} onClick={() => request.current?.abort()}>停止等待</Button> : <Button block icon={<Sparkles className="size-4" />} disabled={busy || price === null} onClick={() => void generate()}>{saved ? "重新生成并替换草稿" : "生成创作草稿"}</Button>}</div></aside>
            <section className="min-w-0"><div className="mb-4"><h3 className="text-sm font-semibold">{saved ? `审阅草稿 · ${modelDisplayName(config, saved.model, saved.channelId)}` : "先生成，再决定采用"}</h3><p className="mt-2 text-xs leading-6 text-muted-foreground">{consequences[action]}</p></div>{running && <p role="status" className="mb-4 text-sm text-muted-foreground">正在创作，请稍候…</p>}{applyError && <Alert className="mb-4" type="warning" showIcon title={applyError} />}{previous && <details className="mb-4"><summary className="cursor-pointer text-xs text-muted-foreground">对照当前原稿（{previous.length.toLocaleString()} 字）</summary><pre className="mt-3 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-muted/40 p-4 font-sans text-sm leading-7">{previous}</pre></details>}{saved ? <Input.TextArea aria-label="AI 创作草稿" className="!p-4 !leading-8" autoSize={{ minRows: 17, maxRows: 28 }} value={saved.draft.text} maxLength={20000} disabled={busy} onChange={(event) => { const value = { ...saved, draft: { ...saved.draft, text: event.target.value } }; setSaved(value); void persist(value).catch(() => { if (current()) setError("本机草稿保存失败，请保留窗口并重试"); }); }} /> : <div className="flex min-h-80 flex-col items-center justify-center rounded-xl bg-muted/30 p-8 text-center"><Sparkles className="mb-4 size-7 text-muted-foreground" /><p className="text-sm text-muted-foreground">创作结果会在这里预览，可以继续编辑后采用。</p></div>}</section>
        </div>}</div>
    </Modal>;
}
