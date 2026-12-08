// Adapted from Reveric's chapter_reading_boundary prompt and resource editing protocol.
// Copyright (c) 2026 looplj and contributors. AGPL-3.0 + NOTICES.
// Changes: project-scoped text resources, bounded reads, staged writes and browser history.
import { nanoid } from "nanoid";
import type { ProductionDocument, ProductionStory } from "../lib/production-types";
import { emptyProductionStory, snapshotChapter, validateProductionStory } from "./production-story";
import { syncScreenplays } from "./reveric-screenplay";

export type StoryResource = { path: string; title: string; text: string };
export type StoryRead = { path: string; offset: number; end: number; total: number; text: string };
export type StoryEdit = { op: "replace"; path: string; before: string; after: string };
export type StoryCreate = { op: "create"; kind: "chapter" | "episode" | "asset" | "note" | "relation" | "scene" | "shot"; key: string; title?: string; content?: string; summary?: string; volume?: string; assetKind?: string; noteKind?: string; fromId?: string; toId?: string; label?: string; episodeId?: string; sourceChapterIds?: string[] };
export type StoryOperation = StoryEdit | StoryCreate;
export type StoryProposal = { sourceSnapshot: string; document: ProductionDocument; summary: string; changes: { title: string; before: string; after: string }[] };

const resourceLabels: Record<string, string> = { title: "标题", content: "正文", summary: "梗概", volume: "卷名", script: "剧本", description: "说明", dialogue: "对白", camera: "运镜" };

export function storyResources(doc: ProductionDocument): StoryResource[] {
    const story = doc.story || emptyProductionStory(), result: StoryResource[] = [];
    const add = (path: string, title: string, text: string | undefined) => result.push({ path, title, text: text || "" });
    for (const key of ["title", "synopsis", "styleGuide"] as const) add(`/project/${key}`, { title: "作品名称", synopsis: "作品梗概", styleGuide: "作品风格" }[key], doc[key]);
    for (const key of ["outline", "world", "rules", "state"] as const) add(`/story/${key}`, { outline: "故事大纲", world: "世界观", rules: "长期规则", state: "当前状态" }[key], story[key]);
    for (const chapter of story.chapters) for (const key of ["title", "content", "summary", "volume"] as const) add(`/chapters/${chapter.id}/${key}`, `${chapter.title} · ${resourceLabels[key]}`, chapter[key]);
    for (const episode of doc.episodes) for (const key of ["title", "script"] as const) add(`/episodes/${episode.id}/${key}`, `${episode.title} · ${resourceLabels[key]}`, episode[key]);
    for (const asset of doc.assets) for (const key of ["title", "description"] as const) add(`/assets/${asset.id}/${key}`, `${asset.title} · ${resourceLabels[key]}`, asset[key]);
    for (const note of story.notes) for (const key of ["title", "content"] as const) add(`/notes/${note.id}/${key}`, `${note.title} · ${resourceLabels[key]}`, note[key]);
    for (const scene of doc.scenes) for (const key of ["title", "description"] as const) add(`/scenes/${scene.id}/${key}`, `${scene.title} · ${resourceLabels[key]}`, scene[key]);
    for (const shot of doc.shots) for (const key of ["title", "description", "dialogue", "camera"] as const) add(`/shots/${shot.id}/${key}`, `${shot.title} · ${resourceLabels[key]}`, shot[key]);
    return result;
}

export function readStoryResource(doc: ProductionDocument, path: string, offset = 0, limit = 8000): StoryRead {
    const resource = storyResources(doc).find((item) => item.path === path);
    if (!resource || !Number.isInteger(offset) || offset < 0 || offset > resource.text.length || !Number.isInteger(limit) || limit < 1 || limit > 12000) throw new Error("作品资源路径、读取位置或长度无效");
    const end = Math.min(resource.text.length, offset + limit);
    return { path, offset, end, total: resource.text.length, text: resource.text.slice(offset, end) };
}

export function searchStoryResources(doc: ProductionDocument, query: string, offset = 0) {
    if (!query.trim() || query.length > 120 || !Number.isInteger(offset) || offset < 0) throw new Error("搜索词或分页无效");
    const found = storyResources(doc).flatMap((item) => { const at = item.text.indexOf(query); return at < 0 ? [] : [{ path: item.path, title: item.title, offset: Math.max(0, at - 80), excerpt: item.text.slice(Math.max(0, at - 80), at + query.length + 120) }]; });
    return { total: found.length, offset, results: found.slice(offset, offset + 20), nextOffset: offset + 20 < found.length ? offset + 20 : null };
}

export function storyResourceCatalog(doc: ProductionDocument, offset = 0) {
    if (!Number.isInteger(offset) || offset < 0) throw new Error("资源目录分页无效");
    const all = storyResources(doc);
    return { total: all.length, offset, resources: all.slice(offset, offset + 80).map(({ path, title, text }) => ({ path, title, length: text.length })), nextOffset: offset + 80 < all.length ? offset + 80 : null };
}

function replaceResource(doc: ProductionDocument, path: string, text: string) {
    const [, group, id, field] = path.split("/");
    if (group === "project") return { ...doc, [id]: text };
    if (group === "story") return { ...doc, story: { ...(doc.story || emptyProductionStory()), [id]: text } };
    if (group === "chapters" || group === "notes") {
        const story = doc.story || emptyProductionStory();
        if (group === "chapters") return { ...doc, story: { ...story, chapters: story.chapters.map((item) => item.id === id ? { ...item, [field]: text } : item) } };
        return { ...doc, story: { ...story, notes: story.notes.map((item) => item.id === id ? { ...item, [field]: text } : item) } };
    }
    if (group === "episodes") return { ...doc, episodes: doc.episodes.map((item) => item.id === id ? { ...item, [field]: text, ...(field === "script" ? { elements: undefined } : {}) } : item) };
    if (group === "assets") return { ...doc, assets: doc.assets.map((item) => item.id === id ? { ...item, [field]: text } : item) };
    if (group === "scenes") return { ...doc, scenes: doc.scenes.map((item) => item.id === id ? { ...item, [field]: text } : item) };
    if (group === "shots") return { ...doc, shots: doc.shots.map((item) => item.id === id ? { ...item, [field]: text } : item) };
    throw new Error("此资源不允许修改");
}

export function prepareStoryProposal(doc: ProductionDocument, operations: StoryOperation[], reads: StoryRead[], summary: string): StoryProposal {
    if (!Array.isArray(operations) || !operations.length || operations.length > 40 || typeof summary !== "string" || summary.length > 4000) throw new Error("一次最多提出 40 项修改");
    let next = structuredClone(doc);
    const resources = storyResources(doc), changes: StoryProposal["changes"] = [], ids = new Map<string, string>(), snapshots = new Set<string>();
    for (const op of operations) if (op.op === "create") { if (typeof op.key !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(op.key) || ids.has(op.key)) throw new Error("新增内容标识重复或无效"); ids.set(op.key, nanoid()); }
    const reference = (id: string | undefined) => typeof id === "string" && id.startsWith("@") ? ids.get(id.slice(1)) || "" : id || "";
    for (const op of operations) {
        if (op.op === "replace") {
            if (typeof op.path !== "string" || typeof op.before !== "string" || typeof op.after !== "string" || op.after.length > 100000) throw new Error("修改格式无效");
            const resource = resources.find((item) => item.path === op.path), current = storyResources(next).find((item) => item.path === op.path);
            if (!resource || !current) throw new Error("修改对象不存在");
            const at = resource.text.indexOf(op.before);
            if (at < 0 || (op.before ? resource.text.indexOf(op.before, at + 1) !== -1 : Boolean(resource.text))) throw new Error("原文匹配不唯一，请提供更完整的原文片段");
            const covered = reads.filter((read) => read.path === op.path && read.text === resource.text.slice(read.offset, read.end)).sort((a, b) => a.offset - b.offset);
            let reached = at; for (const read of covered) if (read.offset <= reached && read.end >= reached) reached = read.end;
            if (!covered.length || reached < at + op.before.length || !covered.some((read) => read.offset <= at && read.end >= at)) throw new Error("助手尚未读到待修改原文，不允许凭梗概或搜索摘要改写正文");
            const currentAt = current.text.indexOf(op.before);
            if (currentAt < 0 || (op.before ? current.text.indexOf(op.before, currentAt + 1) !== -1 : Boolean(current.text))) throw new Error("多项修改互相覆盖，请分批处理");
            const [, group, chapterId] = op.path.split("/");
            if (group === "chapters" && !snapshots.has(chapterId)) { next.story!.chapters = next.story!.chapters.map((item) => item.id === chapterId ? snapshotChapter(item) : item); snapshots.add(chapterId); }
            const after = current.text.slice(0, currentAt) + op.after + current.text.slice(currentAt + op.before.length);
            next = replaceResource(next, op.path, after);
            changes.push({ title: resource.title, before: op.before, after: op.after });
        } else if (op.op === "create") {
            const id = ids.get(op.key)!, title = op.title?.trim() || "", content = op.content || "", story: ProductionStory = next.story || emptyProductionStory();
            if (typeof title !== "string" || (op.kind !== "relation" && (!title || title.length > 180)) || typeof content !== "string" || content.length > 100000 || (op.summary !== undefined && typeof op.summary !== "string") || (op.volume !== undefined && typeof op.volume !== "string")) throw new Error("新增内容名称或正文无效");
            if (op.kind === "chapter") next = { ...next, story: { ...story, chapters: [...story.chapters, { id, title, content, summary: op.summary || "", volume: op.volume || "", order: Math.max(-1, ...story.chapters.map((item) => item.order)) + 1, versions: [] }] } };
            else if (op.kind === "episode") { if (op.sourceChapterIds && (!Array.isArray(op.sourceChapterIds) || op.sourceChapterIds.some((value) => typeof value !== "string"))) throw new Error("来源章节无效"); next.episodes.push({ id, title, script: content, sourceChapterIds: op.sourceChapterIds?.map(reference), order: Math.max(-1, ...next.episodes.map((item) => item.order)) + 1 }); }
            else if (op.kind === "asset") { if (!["character", "scene", "prop", "voice", "style"].includes(op.assetKind || "")) throw new Error("资产类型无效"); next.assets.push({ id, title, description: content, kind: op.assetKind as "character", variantOf: "", references: [] }); }
            else if (op.kind === "note") { if (!["faction", "lore", "foreshadow"].includes(op.noteKind || "")) throw new Error("设定类型无效"); next.story = { ...story, notes: [...story.notes, { id, title, content, kind: op.noteKind as "lore", status: "open" }] }; }
            else if (op.kind === "relation") next.story = { ...story, relations: [...story.relations, { id, fromId: reference(op.fromId), toId: reference(op.toId), label: op.label || "" }] };
            else if (op.kind === "scene" || op.kind === "shot") {
                const episodeId = reference(op.episodeId);
                if (!next.episodes.some((item) => item.id === episodeId)) throw new Error("所属分集不存在，请先创建分集");
                if (op.kind === "scene") next.scenes.push({ id, episodeId, title, description: content, order: next.scenes.filter((item) => item.episodeId === episodeId).length });
                else next.shots.push({ id, episodeId, title, description: content, order: next.shots.filter((item) => item.episodeId === episodeId).length, sceneId: "", dialogue: "", camera: "", seconds: 5, assetIds: [], canvasId: "", textNodeId: "", imageNodeId: "", videoNodeId: "", status: "draft", candidates: [], selectedImageCandidateId: "", selectedVideoCandidateId: "" });
            } else throw new Error("不支持的新增内容类型");
            const entityName = (value: string | undefined) => { const key = reference(value); return [...next.assets, ...(next.story?.notes || []), ...next.episodes, ...(next.story?.chapters || [])].find((item) => item.id === key)?.title || key; };
            changes.push({ title: `新增 · ${title || op.label}`, before: "", after: [title, content, op.volume && `所属卷：${op.volume}`, op.summary && `梗概：${op.summary}`, op.episodeId && `所属分集：${entityName(op.episodeId)}`, op.sourceChapterIds?.length && `来源章节：${op.sourceChapterIds.map(entityName).join("、")}`, op.kind === "relation" && `${entityName(op.fromId)} → ${entityName(op.toId)}：${op.label}`].filter(Boolean).join("\n\n") });
        } else throw new Error("不支持的作品操作");
    }
    next = syncScreenplays(next); validateProductionStory(next);
    if (!next.title.trim() || next.title.length > 180 || next.synopsis.length > 20000 || next.styleGuide.length > 20000 || next.episodes.length > 100 || next.scenes.length > 500 || next.assets.length > 200 || next.shots.length > 500) throw new Error("修改后超过作品容量限制");
    for (const item of [...next.episodes, ...next.assets, ...next.scenes, ...next.shots]) { if (!item.title.trim() || item.title.length > 180 || ("description" in item && item.description.length > 20000) || ("script" in item && item.script.length > 100000) || ("dialogue" in item && (item.dialogue.length > 20000 || item.camera.length > 20000))) throw new Error("修改后文字超过长度限制"); }
    if (new TextEncoder().encode(JSON.stringify(next)).byteLength > 4 * 1024 * 1024) throw new Error("修改后作品超过 4 MiB，尚未写入");
    return { sourceSnapshot: JSON.stringify(doc), document: next, summary, changes };
}

export function applyStoryProposal(doc: ProductionDocument, proposal: StoryProposal) {
    if (JSON.stringify(doc) !== proposal.sourceSnapshot || doc.workspaceId !== proposal.document.workspaceId || doc.id !== proposal.document.id) throw new Error("作品已在其他位置修改，请重新生成建议，避免覆盖新内容");
    validateProductionStory(proposal.document);
    return proposal.document;
}
