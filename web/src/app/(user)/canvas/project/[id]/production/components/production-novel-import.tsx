"use client";

import { useMemo, useRef, useState } from "react";
import { Alert, App, Button, Input, Modal, Select } from "antd";
import { Upload } from "lucide-react";
import type { ProductionDocument } from "../../../../lib/production-types";
import { decodeNovelFile, importNovelChapters, parseNovelChapters, type ImportedNovelChapter } from "../../../../utils/reveric-novel";

export default function ProductionNovelImport({ onEdit, onChapter }: { onEdit: (update: (doc: ProductionDocument) => ProductionDocument) => boolean; onChapter: (id: string) => void }) {
    const { message } = App.useApp(), file = useRef<HTMLInputElement>(null);
    const [source, setSource] = useState<{ title: string; bytes: ArrayBuffer } | null>(null), [encoding, setEncoding] = useState<"auto" | "utf-8" | "gb18030">("auto"), [mode, setMode] = useState("split"), [selected, setSelected] = useState(0);
    const preview = useMemo(() => {
        if (!source) return { chapters: [] as ImportedNovelChapter[], error: "" };
        try {
            const content = decodeNovelFile(source.bytes, encoding).replace(/^\uFEFF/, "").trim();
            if (!content) throw new Error("文件为空");
            const chapters = mode === "split" ? parseNovelChapters(content, source.title) : [{ title: source.title, volume: "", content }];
            if (chapters.length > 100 || chapters.some((chapter) => chapter.content.length > 100000)) throw new Error("最多导入 100 章，每章 100000 字，请按卷拆分文件");
            return { chapters, error: "" };
        } catch (failure) { return { chapters: [], error: failure instanceof Error ? failure.message : "文件解析失败，请调整编码" }; }
    }, [source, encoding, mode]);
    return <>
        <Button block icon={<Upload className="size-3.5" />} onClick={() => file.current?.click()}>导入整本小说</Button>
        <input ref={file} type="file" hidden accept=".txt,.md,text/plain,text/markdown" onChange={async (event) => {
            const selected = event.target.files?.[0]; event.target.value = "";
            if (!selected) return;
            try { if (selected.size > 4 * 1024 * 1024 || !/\.(txt|md)$/i.test(selected.name)) throw new Error("请选择不超过 4 MiB 的 TXT 或 Markdown 小说"); setSource({ title: selected.name.replace(/\.(txt|md)$/i, "").slice(0, 180), bytes: await selected.arrayBuffer() }); setSelected(0); setEncoding("auto"); setMode("split"); }
            catch (failure) { void message.error(failure instanceof Error ? failure.message : "读取失败"); }
        }} />
        <Modal open={Boolean(source)} title="导入小说 · 分卷与分章预览" width={1000} okText={`加入 ${preview.chapters.length} 章`} cancelText="取消" onCancel={() => setSource(null)} okButtonProps={{ disabled: !preview.chapters.length || !source?.title.trim() }} onOk={() => {
            let chapterId = "";
            if (onEdit((value) => { const result = importNovelChapters(value, preview.chapters); chapterId = result.chapterId; return result.document; })) { onChapter(chapterId); setSource(null); }
        }}>
            <div className="my-4 flex flex-wrap gap-3"><Input aria-label="导入小说名称" className="!w-60" maxLength={180} value={source?.title || ""} onChange={(event) => setSource((value) => value && { ...value, title: event.target.value })} /><Select aria-label="小说导入方式" value={mode} options={[{ value: "split", label: "识别分卷与章节" }, { value: "single", label: "整份作为一章" }]} onChange={(value) => { setMode(value); setSelected(0); }} /><Select aria-label="小说文件编码" value={encoding} options={[{ value: "auto", label: "自动识别编码" }, { value: "utf-8", label: "UTF-8" }, { value: "gb18030", label: "GB18030 / GBK" }]} onChange={(value) => { setEncoding(value); setSelected(0); }} /></div>
            <p className="mb-4 text-xs leading-6 text-muted-foreground">识别「第1卷」「第1章」「Chapter 1」等独立标题，预览确认后追加；保留已有章节。乱码时可切换编码。</p>
            {preview.error ? <Alert type="warning" title={preview.error} /> : <div className="grid gap-5 md:grid-cols-[240px_minmax(0,1fr)]"><nav className="max-h-[50vh] space-y-1 overflow-auto">{preview.chapters.map((chapter, index) => <button key={index} aria-current={selected === index ? "page" : undefined} className={`block w-full rounded-lg p-3 text-left text-sm ${selected === index ? "bg-muted" : "hover:bg-muted/40"}`} onClick={() => setSelected(index)}><span className="mb-1 block text-xs text-muted-foreground">{chapter.volume || "未分卷"} · {chapter.content.length} 字</span>{chapter.title}</button>)}</nav><pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap rounded-lg bg-muted/30 p-4 font-sans text-sm leading-8">{preview.chapters[selected]?.content}</pre></div>}
        </Modal>
    </>;
}
