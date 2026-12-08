"use client";

import { Button, Select } from "antd";
import { BookOpen } from "lucide-react";
import type { ProductionDocument, ProductionEpisode } from "../../../../lib/production-types";

export default function ProductionScriptSource({ document, episode, onEdit, onChapter }: { document: ProductionDocument; episode: ProductionEpisode; onEdit: (update: (doc: ProductionDocument) => ProductionDocument) => boolean; onChapter: (id: string) => void }) {
    const chapters = [...(document.story?.chapters || [])].sort((a, b) => a.order - b.order);
    return <section className="rounded-xl border border-border p-4"><h2 className="mb-3 flex items-center gap-2 text-sm font-semibold"><BookOpen className="size-4" />对照小说原文</h2><Select aria-label="剧本来源章节" mode="multiple" className="w-full" maxCount={100} showSearch={{ optionFilterProp: "label" }} placeholder="关联小说章节" value={episode.sourceChapterIds || []} options={chapters.map((item) => ({ value: item.id, label: item.title }))} onChange={(sourceChapterIds) => onEdit((value) => ({ ...value, episodes: value.episodes.map((item) => item.id === episode.id ? { ...item, sourceChapterIds } : item) }))} />{(episode.sourceChapterIds || []).map((id) => {
        const chapter = chapters.find((item) => item.id === id);
        return chapter && <details key={id} open className="mt-4"><summary className="cursor-pointer text-xs font-medium">{chapter.title}</summary><pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap font-sans text-sm leading-7 text-muted-foreground">{chapter.content || "这章尚未填写正文"}</pre><Button type="link" className="!px-0" size="small" onClick={() => onChapter(id)}>返回编辑本章 →</Button></details>;
    })}<p className="mt-3 text-xs leading-6 text-muted-foreground">这里显示关联章节的当前原文。编辑小说不会覆盖剧本，编辑剧本也不会改写小说。</p></section>;
}
