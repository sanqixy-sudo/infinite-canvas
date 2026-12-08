"use client";

import { useState } from "react";
import { App, Button, Dropdown, Input, Modal } from "antd";
import { ArrowDown, ArrowUp, BookOpen, FileText, History, Plus, Search, Sparkles, Trash2 } from "lucide-react";
import { nanoid } from "nanoid";
import type { ProductionChapter, ProductionDocument } from "../../../../lib/production-types";
import { changeProductionChapter, emptyProductionStory, removeProductionChapter, restoreProductionChapter, snapshotChapter, writingActions, type WritingAction } from "../../../../utils/production-story";

import ProductionNovelImport from "./production-novel-import";
import { formatNovelText } from "../../../../utils/reveric-novel";

type Props = { document: ProductionDocument; chapterId: string; onChapter: (id: string) => void; onEdit: (update: (doc: ProductionDocument) => ProductionDocument) => boolean; onWrite: (action: WritingAction, chapterId: string) => void; onEpisode: (id: string) => void };

export default function ProductionNovel({ document: doc, chapterId, onChapter, onEdit, onWrite, onEpisode }: Props) {
    const { modal, message } = App.useApp();
    const [query, setQuery] = useState(""), [history, setHistory] = useState(false), [versionId, setVersionId] = useState("");
    const chapters = [...(doc.story?.chapters || [])].sort((a, b) => a.order - b.order);
    const chapter = chapters.find((item) => item.id === chapterId) || chapters[0];
    const version = chapter?.versions.find((item) => item.id === versionId) || chapter?.versions.at(-1);
    const adapted = doc.episodes.filter((item) => item.sourceChapterIds?.includes(chapter?.id || ""));
    const update = (patch: Partial<ProductionChapter>) => chapter && onEdit((value) => changeProductionChapter(value, chapter.id, (item) => ({ ...item, ...patch })));
    const add = (source?: { title: string; content: string }) => {
        const id = nanoid();
        if (onEdit((value) => {
            const story = value.story || emptyProductionStory();
            if (story.chapters.length >= 100) throw new Error("每部作品最多 100 章");
            return { ...value, story: { ...story, chapters: [...story.chapters, { id, title: source?.title || `第 ${story.chapters.length + 1} 章`, summary: "", content: source?.content || "", order: Math.max(-1, ...story.chapters.map((item) => item.order)) + 1, versions: [] }] } };
        })) { onChapter(id); setQuery(""); }
    };
    const move = (direction: number) => {
        if (!chapter) return;
        const index = chapters.findIndex((item) => item.id === chapter.id), next = index + direction;
        if (next < 0 || next >= chapters.length) return;
        const ordered = [...chapters]; [ordered[index], ordered[next]] = [ordered[next], ordered[index]];
        onEdit((value) => ({ ...value, story: { ...value.story!, chapters: ordered.map((item, order) => ({ ...item, order })) } }));
    };
    const beginScript = () => {
        if (!chapter) return;
        const id = nanoid();
        if (onEdit((value) => ({ ...value, episodes: [...value.episodes, { id, title: chapter.title, script: "", order: Math.max(-1, ...value.episodes.map((item) => item.order)) + 1, sourceChapterIds: [chapter.id] }] }))) onEpisode(id);
    };

    return <div className="grid items-start gap-7 lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="min-w-0 space-y-4">
            <div className="flex items-center justify-between"><h2 className="text-sm font-semibold">小说章节 <span className="font-normal text-muted-foreground">{chapters.length}</span></h2><Button type="text" aria-label="新增小说章节" icon={<Plus className="size-4" />} disabled={chapters.length >= 100} onClick={() => add()} /></div>
            <Input aria-label="搜索小说章节" prefix={<Search className="size-3.5" />} value={query} allowClear placeholder="搜索标题或梗概" onChange={(event) => setQuery(event.target.value)} />
            <nav aria-label="小说章节" className="max-h-72 space-y-1 overflow-y-auto lg:max-h-[58vh]">{chapters.filter((item) => `${item.volume || ""} ${item.title} ${item.summary}`.includes(query.trim())).map((item, index) => <button key={item.id} aria-current={chapter?.id === item.id ? "page" : undefined} className={`block w-full rounded-lg px-3 py-3 text-left transition-colors ${chapter?.id === item.id ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/50"}`} onClick={() => { onChapter(item.id); setHistory(false); }}><span className="mr-2 font-mono text-xs opacity-60">{String(index + 1).padStart(2, "0")}</span><span className="text-sm">{item.title || "未命名章节"}</span><span className="mt-1 block pl-6 text-xs opacity-70">{item.volume ? `${item.volume} · ` : ""}{item.content.length.toLocaleString()} 字 · {item.versions.length} 个版本</span></button>)}</nav>
            <ProductionNovelImport onEdit={onEdit} onChapter={onChapter} />
            <p className="text-xs leading-6 text-muted-foreground">编辑自动写入本机草稿。点击顶部「保存计划」同步到账号；可从「导出与备份」下载小说全文。</p>
        </aside>
        <section className="min-w-0">{chapter ? <>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><span className="flex items-center gap-2 text-xs text-muted-foreground"><BookOpen className="size-4" />小说正文</span><div className="flex items-center gap-1"><Button type="text" aria-label="章节前移" disabled={chapters[0]?.id === chapter.id} icon={<ArrowUp className="size-3.5" />} onClick={() => move(-1)} /><Button type="text" aria-label="章节后移" disabled={chapters.at(-1)?.id === chapter.id} icon={<ArrowDown className="size-3.5" />} onClick={() => move(1)} /><Button type="text" icon={<History className="size-4" />} onClick={() => { setVersionId(""); setHistory(true); }}>历史版本</Button><Button type="text" danger aria-label="删除小说章节" icon={<Trash2 className="size-4" />} onClick={() => modal.confirm({ title: `删除「${chapter.title}」？`, content: `将删除正文及本章历史版本，解除 ${adapted.length} 集剧本的原文关联；已改编的剧本文字、镜头和画布会保留。建议先导出备份。`, okText: "删除章节", cancelText: "保留", okButtonProps: { danger: true }, onOk: () => { if (onEdit((value) => removeProductionChapter(value, chapter.id))) onChapter(""); } })} /></div></div>
            <Input aria-label="小说章节标题" variant="borderless" className="!mb-4 !px-0 !text-2xl !font-semibold" maxLength={180} value={chapter.title} onChange={(event) => update({ title: event.target.value })} placeholder="章节标题" />
            <Input aria-label="所属卷" className="!mb-4" maxLength={180} value={chapter.volume || ""} placeholder="所属卷（可选，例如：第一卷 初入江湖）" onChange={(event) => update({ volume: event.target.value })} />
            <Input.TextArea aria-label="章节梗概" className="!mb-5" autoSize={{ minRows: 2, maxRows: 5 }} maxLength={4000} value={chapter.summary} placeholder="本章要发生什么？这段梗概也会为其他章节的 AI 创作提供上下文。" onChange={(event) => update({ summary: event.target.value })} />
            <Input.TextArea aria-label="小说章节正文" className="!p-5 !text-base !leading-9 sm:!p-7" autoSize={{ minRows: 17, maxRows: 35 }} maxLength={100000} value={chapter.content} placeholder="从一个人物、一个场景，或者一句对白开始……" onChange={(event) => update({ content: event.target.value })} />
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><span className="text-xs text-muted-foreground">{chapter.content.length.toLocaleString()} / 100000 字</span><div className="flex flex-wrap gap-2"><Button onClick={() => onEdit((value) => changeProductionChapter(value, chapter.id, (item) => ({ ...snapshotChapter(item), content: formatNovelText(item.content) })))}>段落排版</Button><Dropdown trigger={["click"]} menu={{ items: (["continue", "rewrite", "review"] as WritingAction[]).map((action) => ({ key: action, label: writingActions[action], disabled: action !== "continue" && !chapter.content.trim(), onClick: () => onWrite(action, chapter.id) })) }}><Button icon={<Sparkles className="size-4" />}>AI 写作助手</Button></Dropdown><Button icon={<FileText className="size-4" />} onClick={beginScript}>对照原文写剧本</Button><Button type="primary" disabled={!chapter.content.trim()} onClick={() => onWrite("adapt", chapter.id)}>AI 改编为剧本</Button></div></div>
            {adapted.length > 0 && <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-border pt-4"><span className="text-xs text-muted-foreground">由本章改编</span>{adapted.map((episode) => <Button type="link" size="small" key={episode.id} onClick={() => onEpisode(episode.id)}>{episode.title} →</Button>)}</div>}
        </> : <div className="flex min-h-[480px] flex-col items-center justify-center px-6 text-center"><BookOpen className="mb-5 size-9 text-muted-foreground" strokeWidth={1.3} /><h2 className="text-xl font-medium">先把故事写下来</h2><p className="mt-3 max-w-md text-sm leading-7 text-muted-foreground">写小说、整理章节与人物，再把喜欢的章节改编为剧本。原文和每一集剧本都能继续编辑。</p><div className="mt-6 flex gap-3"><Button type="primary" onClick={() => add()}>写第一章</Button><Button icon={<Sparkles className="size-4" />} onClick={() => onWrite("outline", "")}>先构思大纲</Button></div></div>}</section>
        <Modal open={history && Boolean(chapter)} title={`章节历史 · ${chapter?.title || ""}`} width={1000} onCancel={() => setHistory(false)} footer={<div className="flex flex-wrap justify-end gap-2"><Button onClick={() => { if (chapter && onEdit((value) => changeProductionChapter(value, chapter.id, snapshotChapter))) void message.success("已保留当前章节版本；最多保留最近 5 版"); }}>保留当前版本</Button><Button danger disabled={!version} onClick={() => { if (chapter && version) modal.confirm({ title: "删除这个历史版本？", content: "当前正文保留，此历史版本删除后不能恢复。", okText: "删除历史版", cancelText: "保留", onOk: () => { if (onEdit((value) => changeProductionChapter(value, chapter.id, (item) => ({ ...item, versions: item.versions.filter((entry) => entry.id !== version.id) })))) setVersionId(""); } }); }}>删除选中版本</Button><Button type="primary" disabled={!version} onClick={() => { if (chapter && version && onEdit((value) => restoreProductionChapter(value, chapter.id, version.id))) setHistory(false); }}>恢复选中版本</Button></div>}>
            <p className="mb-4 text-xs leading-6 text-muted-foreground">每章保留最近 5 版。AI 续写、润色和恢复前会保留当前版本。恢复包括标题、梗概和正文；历史随计划保存和项目包备份。</p>
            <div className="mb-4 flex flex-wrap gap-2">{chapter?.versions.map((item) => <Button key={item.id} size="small" type={item.id === version?.id ? "primary" : "default"} onClick={() => setVersionId(item.id)}>{new Date(item.createdAt).toLocaleString("zh-CN")}</Button>)}</div>
            {version ? <div className="grid gap-5 md:grid-cols-2">{[["当前正文", chapter?.content], [version.title, version.content]].map(([title, text], index) => <section key={index}><h3 className="mb-2 text-sm font-medium">{title}</h3><pre className="max-h-[48vh] overflow-auto whitespace-pre-wrap rounded-lg bg-muted/40 p-4 font-sans text-sm leading-7">{text || "暂无正文"}</pre></section>)}</div> : <p className="py-12 text-center text-sm text-muted-foreground">还没有历史版本，可以先保留当前版本。</p>}
        </Modal>

    </div>;
}
