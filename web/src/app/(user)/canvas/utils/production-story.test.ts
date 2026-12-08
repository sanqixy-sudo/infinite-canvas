import assert from "node:assert/strict";
import test from "node:test";
import type { ProductionDocument } from "../lib/production-types";
import type { CanvasProject } from "../stores/use-canvas-store";
import type { CanvasExportFile } from "../export-types";
import { createZip, readZip } from "@/lib/zip";
import { applyProductionWriting, emptyProductionStory, productionNovelMarkdown, productionWritingPrompt, productionWritingSource, removeProductionChapter, restoreProductionChapter, snapshotChapter, validateProductionStory, type ProductionWritingDraft, type WritingAction } from "./production-story";
import { buildCanvasArchive, prepareCanvasBundleImport, remapCanvasBundle } from "./canvas-transfer";
import { structureProductionEpisode } from "./reveric-screenplay";
import { duplicateProductionEpisode } from "../project/[id]/production/production-operations";

function document(): ProductionDocument {
    return { id: "plan", workspaceId: "root", title: "归来", synopsis: "多年后重逢", styleGuide: "克制", revision: 1, createdAt: "", updatedAt: "", episodes: [], scenes: [], shots: [],
        assets: [{ id: "actor", kind: "character", title: "小雨", description: "持有钥匙", variantOf: "", references: [{ canvasId: "private-media", nodeId: "secret-file" }] }],
        story: { ...emptyProductionStory(), world: "海边", outline: "重逢，误会，和解", chapters: [{ id: "chapter", title: "第一章", summary: "回到故乡", content: "她推开门。", order: 0, versions: [{ id: "version", title: "旧标题", summary: "旧梗概", content: "旧正文", createdAt: "2026-11-10T00:00:00Z" }] }], notes: [{ id: "key", kind: "foreshadow", title: "钥匙", content: "结尾开门", status: "open" }], relations: [{ id: "relation", fromId: "actor", toId: "key", label: "持有" }] } };
}
const draft = (doc: ProductionDocument, action: WritingAction, text = "新的创作内容"): ProductionWritingDraft => ({ id: "generated", action, chapterId: action === "outline" ? "" : "chapter", sourceSnapshot: productionWritingSource(doc, action === "outline" ? "" : "chapter"), text });

test("改编新增分集并关联小说，既有剧本、镜头与原文不被覆盖", () => {
    const doc = document(); doc.episodes.push({ id: "existing", title: "旧剧本", script: "不能覆盖", order: 0 });
    const original = structuredClone(doc), result = applyProductionWriting(doc, draft(doc, "adapt", "【场景】家门外\n小雨：我回来了。"));
    assert.deepEqual(doc, original); assert.equal(result.episodes[0].script, "不能覆盖");
    assert.deepEqual(result.episodes[1].sourceChapterIds, ["chapter"]);
    assert.equal(result.story!.chapters[0].content, "她推开门。");
    assert.throws(() => applyProductionWriting(result, draft(doc, "adapt")), /变化|已加入/);
    const copied = duplicateProductionEpisode(result, "generated", true);
    assert.deepEqual(copied.document.episodes.find((item) => item.id === copied.episodeId)!.sourceChapterIds, ["chapter"]);
});

test("续写和润色保留可恢复原稿，历史最多五版", () => {
    const doc = document(), continued = applyProductionWriting(doc, draft(doc, "continue", "海风吹来。"));
    assert.equal(continued.story!.chapters[0].content, "她推开门。\n\n海风吹来。");
    assert.equal(continued.story!.chapters[0].versions.at(-1)!.content, "她推开门。");
    const restored = restoreProductionChapter(continued, "chapter", "version");
    assert.equal(restored.story!.chapters[0].content, "旧正文"); assert.equal(restored.story!.chapters[0].title, "旧标题");
    assert.equal(restored.story!.chapters[0].versions.at(-1)!.content, "她推开门。\n\n海风吹来。");
    let chapter = doc.story!.chapters[0];
    for (let i = 0; i < 8; i++) chapter = snapshotChapter({ ...chapter, content: `草稿 ${i}` });
    assert.equal(chapter.versions.length, 5); assert.equal(chapter.versions[0].content, "草稿 3");
    assert.deepEqual(snapshotChapter(chapter), chapter);
});

test("原文、梗概、角色、伏笔或世界观变化后拒绝采用旧生成结果", () => {
    for (const change of [
        (doc: ProductionDocument) => { doc.story!.chapters[0].content += "新修改"; },
        (doc: ProductionDocument) => { doc.story!.chapters[0].summary += "新修改"; },
        (doc: ProductionDocument) => { doc.assets[0].description += "新修改"; },
        (doc: ProductionDocument) => { doc.story!.notes[0].status = "resolved"; },
        (doc: ProductionDocument) => { doc.story!.world += "新修改"; },
    ]) {
        const doc = document(), result = draft(doc, "rewrite"); change(doc);
        const before = structuredClone(doc); assert.throws(() => applyProductionWriting(doc, result), /变化/); assert.deepEqual(doc, before);
    }
});

test("上下文仅使用当前正文和各章梗概，不包含历史、媒体或无关剧本", () => {
    const doc = document(); doc.story!.chapters.push({ id: "other", title: "第二章", summary: "第二章梗概", content: "不能发送的其他章节正文", order: 1, versions: [] });
    doc.episodes.push({ id: "unrelated", title: "无关剧本", script: "无关剧本正文", order: 0 });
    const prompt = productionWritingPrompt(doc, "chapter", "continue", "保留节奏");
    assert.match(prompt.user, /她推开门|第二章梗概|持有钥匙|结尾开门/);
    assert.doesNotMatch(prompt.user, /不能发送的其他章节正文|旧正文|private-media|secret-file|无关剧本正文/);
    doc.story!.outline = "x".repeat(140001); assert.throws(() => productionWritingPrompt(doc, "chapter", "adapt", ""), /过长/);
});

test("连贯性报告可保存为设定，删除章节只解除剧本原文关联", () => {
    const doc = applyProductionWriting(document(), draft(document(), "adapt"));
    const report = { ...draft(doc, "review", "钥匙的主人需要交代"), id: "report" };
    const reviewed = applyProductionWriting(doc, report);
    assert.equal(reviewed.story!.notes.at(-1)!.content, report.text);
    const removed = removeProductionChapter(reviewed, "chapter");
    assert.equal(removed.story!.chapters.length, 0); assert.deepEqual(removed.episodes[0].sourceChapterIds, []); assert.equal(removed.episodes[0].script, "新的创作内容");
    validateProductionStory(removed);
});

test("小说项目完整ZIP往返保留历史和关系，导入时重新绑定章节和资产", async () => {
    const doc = structureProductionEpisode(applyProductionWriting(document(), draft(document(), "adapt", "【场景】海边\n小雨：我回来了。")), "generated"); doc.assets[0].references = []; doc.story!.rules = "克制"; doc.story!.state = "归乡"; doc.story!.chapters[0].volume = "第一卷";
    const projects = [{ id: "root", title: "画布", nodes: [], connections: [] }] as unknown as CanvasProject[];
    const files = await buildCanvasArchive(projects, async () => { throw new Error("不应下载媒体"); }, [doc]);
    const zip = await readZip(await createZip(files)), manifest = JSON.parse(await zip.get("projects.json")!.text()) as CanvasExportFile;
    const restored = await prepareCanvasBundleImport(manifest, zip, async () => { throw new Error("不应上传媒体"); });
    const imported = remapCanvasBundle(restored.projects, restored.productions).productions[0];
    assert.equal(imported.story!.chapters[0].content, doc.story!.chapters[0].content);
    assert.equal(imported.story!.rules, "克制"); assert.equal(imported.story!.state, "归乡"); assert.equal(imported.story!.chapters[0].volume, "第一卷");
    assert.notEqual(imported.episodes[0].elements![0].id, doc.episodes[0].elements![0].id); assert.equal(imported.episodes[0].elements![0].sceneId, imported.scenes[0].id); assert.equal(imported.episodes[0].elements![1].characterId, imported.assets[0].id);
    assert.notEqual(imported.story!.chapters[0].id, "chapter");
    assert.equal(imported.episodes[0].sourceChapterIds![0], imported.story!.chapters[0].id);
    assert.equal(imported.story!.relations[0].fromId, imported.assets[0].id);
    assert.equal(imported.story!.relations[0].toId, imported.story!.notes[0].id);
    assert.equal(imported.story!.chapters[0].versions[0].content, "旧正文");
    validateProductionStory(imported);
    assert.match(productionNovelMarkdown(imported), /第一章[\s\S]*她推开门/);
});

test("拒绝失效关系、重复章节ID、缺失来源、过长正文和无效状态", () => {
    for (const change of [
        (doc: ProductionDocument) => { doc.story!.relations[0].toId = "missing"; },
        (doc: ProductionDocument) => { doc.story!.chapters[0].id = "actor"; },
        (doc: ProductionDocument) => { doc.episodes.push({ id: "episode", title: "剧本", script: "", order: 0, sourceChapterIds: ["missing"] }); },
        (doc: ProductionDocument) => { doc.story!.chapters[0].content = "长".repeat(100001); },
        (doc: ProductionDocument) => { Object.assign(doc.story!.notes[0], { status: "invalid" }); },
    ]) { const doc = document(); change(doc); assert.throws(() => validateProductionStory(doc)); }
    const doc = document(); assert.throws(() => applyProductionWriting(doc, draft(doc, "continue", "x".repeat(20001))), /20000/);
});
