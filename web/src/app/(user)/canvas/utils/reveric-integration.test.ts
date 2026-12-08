import assert from "node:assert/strict";
import test from "node:test";
import type { ProductionDocument } from "../lib/production-types";
import { emptyProductionStory, validateProductionStory } from "./production-story";
import { decodeNovelFile, formatNovelText, importNovelChapters, parseNovelChapters } from "./reveric-novel";
import { prepareScreenplayDialogue, renderScreenplay, splitScreenplayElement, structureProductionEpisode, syncScreenplays } from "./reveric-screenplay";
import { computeStoryGraph, graphDepths } from "./reveric-graph";
import { applyStoryProposal, prepareStoryProposal, readStoryResource, searchStoryResources, storyResourceCatalog } from "./reveric-agent";
import { editTimelineClip, enforceTimelineLocks, removeTimelineClip, reorderTimelineMain, splitTimelineClip, timelineClips } from "./reveric-timeline";
import { duplicateProductionEpisode, importProductionScript } from "../project/[id]/production/production-operations";

function document(): ProductionDocument {
    return { id: "plan", workspaceId: "root", title: "归来", synopsis: "", styleGuide: "", revision: 1, createdAt: "", updatedAt: "", scenes: [],
        assets: [{ id: "actor", kind: "character", title: "小雨", description: "持有钥匙", variantOf: "", references: [] }],
        story: { ...emptyProductionStory(), rules: "保持克制", state: "重逢之前", chapters: [{ id: "chapter", title: "第一章", content: "她推开门。\n\n海风吹来。", summary: "归乡", order: 0, versions: [] }] },
        episodes: [{ id: "episode", title: "第一集", script: "【场景】家门外\n△ 风吹过。\n小雨：我回来了。", order: 0, delivery: { originalGain: 1, burnSubtitles: true, audioTracks: [{ id: "voice", role: "dialogue", shotId: "shot", storageKey: "server:audio", label: "配音", startSeconds: 0, trimStartSeconds: 3, durationSeconds: 6, gain: 1 }], subtitles: [{ id: "cue", shotId: "shot", startSeconds: 0, endSeconds: 6, text: "归来" }] } }],
        shots: [{ id: "shot", episodeId: "episode", sceneId: "", title: "开门", description: "", dialogue: "", camera: "", seconds: 6, sourceStartSeconds: 2, order: 0, assetIds: [], canvasId: "", textNodeId: "", imageNodeId: "", videoNodeId: "", status: "draft", candidates: [{ id: "candidate", title: "采用", kind: "video", canvasId: "canvas", nodeId: "video", storageKey: "server:file", content: "" }], selectedVideoCandidateId: "candidate", selectedImageCandidateId: "" }],
    };
}

test("整本小说识别中英章节、分卷、重复标题并保留序言及原正文", () => {
    const parsed = parseNovelChapters("序言正文\r\n第一卷 初见\r\n第一章 归来\n第一章 归来\n她推开门。\n\nChapter 2 Reunion\nHello world.\n第二卷 新途\n第十章 启程\n出发。", "小说");
    assert.equal(parsed.length, 4); assert.equal(parsed[0].content, "序言正文"); assert.equal(parsed[1].volume, "第一卷 初见"); assert.equal(parsed[1].title, "第一章 归来"); assert.equal(parsed[2].content, "Hello world."); assert.equal(parsed[3].volume, "第二卷 新途");
    assert.throws(() => parseNovelChapters("普通段落", "标题"), /未识别/);
    const original = document(), added = importNovelChapters(original, parsed); assert.equal(original.story!.chapters.length, 1); assert.equal(added.document.story!.chapters.length, 5); assert.equal(added.document.story!.chapters[1].id, added.chapterId);
    assert.throws(() => importNovelChapters(original, [{ title: "过长", volume: "", content: "字".repeat(100001) }]), /长度/);
});

test("小说标准编码解码与排版保留英文词间空格", () => {
    assert.equal(decodeNovelFile(new TextEncoder().encode("中文").buffer, "auto"), "中文");
    assert.equal(decodeNovelFile(new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]).buffer, "auto"), "中文");
    assert.equal(formatNovelText("  第一段 \r\n\r\n Hello world.  "), "　　第一段\n\n　　Hello world.");
    assert.equal(formatNovelText("中 文 Hello world", false), "　　中文Hello world");
});

test("剧本元素引用角色与场次，名称变化同步文本且复制重映射场次", () => {
    const doc = structureProductionEpisode(document(), "episode"); validateProductionStory(doc);
    assert.deepEqual(doc.episodes[0].elements!.map((item) => item.type), ["scene_heading", "action", "character", "dialogue"]);
    doc.assets[0].title = "大雨"; const next = syncScreenplays(doc); assert.match(next.episodes[0].script, /大雨：/);
    const copy = duplicateProductionEpisode(next, "episode", true), copied = copy.document.episodes.find((item) => item.id === copy.episodeId)!;
    assert.notEqual(copied.elements![0].id, next.episodes[0].elements![0].id); assert.notEqual(copied.elements![0].sceneId, next.episodes[0].elements![0].sceneId); validateProductionStory(copy.document);
    const imported = importProductionScript(next, [{ title: "替换", script: "新剧本" }], "replace", "episode", next.episodes[0].script); assert.equal(imported.document.episodes[0].elements, undefined);
});

test("剧本回车拆分和角色后对白插入不重复，并阻止失效引用保存", () => {
    const doc = structureProductionEpisode(document(), "episode"), elements = doc.episodes[0].elements!;
    assert.equal(prepareScreenplayDialogue(elements, elements[2].id).elements.length, elements.length);
    const split = splitScreenplayElement(elements, elements[3].id, 2, 2); assert.equal(split.elements[3].text, "我回"); assert.equal(split.elements[4].text, "来了。");
    assert.match(renderScreenplay(split.elements, doc), /我回/);
    doc.scenes = []; assert.throws(() => validateProductionStory(doc), /场次/);
});

test("关系布局支持孤立实体、循环、重复边且不产生无穷坐标", () => {
    const edges = [{ fromId: "a", toId: "b" }, { fromId: "b", toId: "a" }, { fromId: "b", toId: "c" }, { fromId: "c", toId: "a" }];
    assert.equal(graphDepths("a", edges).get("c"), 1);
    const positions = computeStoryGraph(["a", "b", "c", "d"], edges, "a"); assert.deepEqual(positions.get("a"), { x: 0, y: 0 });
    for (const point of positions.values()) assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
    assert.deepEqual(computeStoryGraph(["a"], [], "a").get("a"), { x: 0, y: 0 });
    assert.throws(() => computeStoryGraph(Array.from({ length: 81 }, (_, i) => `${i}`), []), /80/);
});

test("作品助手分页读取与搜索不泄露媒体字段和历史版本", () => {
    const doc = document(), path = "/chapters/chapter/content";
    assert.equal(readStoryResource(doc, path, 1, 2).text, "推开"); assert.throws(() => readStoryResource(doc, path, 0, 12001), /无效/);
    assert.equal(searchStoryResources(doc, "海风").results[0].path, path);
    assert.ok(!JSON.stringify(storyResourceCatalog(doc)).includes("server:")); assert.throws(() => readStoryResource(doc, "/shots/shot/candidates"), /无效/);
});

test("作品助手拒绝未读、部分未读、歧义及并发旧稿；采用保存章节历史", () => {
    const doc = document(), path = "/chapters/chapter/content", edit = { op: "replace" as const, path, before: "她推开门。", after: "她轻轻推开门。" };
    assert.throws(() => prepareStoryProposal(doc, [edit], [], "润色"), /尚未读/);
    assert.throws(() => prepareStoryProposal(doc, [edit], [readStoryResource(doc, path, 0, 2)], "润色"), /尚未读/);
    const proposal = prepareStoryProposal(doc, [edit], [readStoryResource(doc, path)], "润色"); assert.equal(doc.story!.chapters[0].versions.length, 0);
    const applied = applyStoryProposal(doc, proposal); assert.equal(applied.story!.chapters[0].versions[0].content, doc.story!.chapters[0].content); assert.match(applied.story!.chapters[0].content, /轻轻/);
    const changed = structuredClone(doc); changed.story!.world = "改变世界观"; assert.throws(() => applyStoryProposal(changed, proposal), /已在其他位置修改/);
    doc.story!.chapters[0].content = "重复重复"; assert.throws(() => prepareStoryProposal(doc, [{ ...edit, before: "重复" }], [readStoryResource(doc, path)], "修改"), /不唯一/);
});

test("助手跨模块新增引用使用稳定新ID且无效批次原子拒绝", () => {
    const doc = document(), proposal = prepareStoryProposal(doc, [{ op: "create", kind: "asset", key: "new", title: "父亲", assetKind: "character", content: "守门人" }, { op: "create", kind: "relation", key: "bond", fromId: "actor", toId: "@new", label: "父女" }, { op: "create", kind: "episode", key: "ep", title: "新分集", content: "剧本" }, { op: "create", kind: "scene", key: "scene", episodeId: "@ep", title: "庭院" }, { op: "create", kind: "shot", key: "shot", episodeId: "@ep", title: "远景" }], [], "补全人物与分集");
    assert.equal(proposal.document.story!.relations[0].toId, proposal.document.assets[1].id); assert.equal(proposal.document.shots[1].episodeId, proposal.document.episodes[1].id); validateProductionStory(proposal.document);
    assert.throws(() => prepareStoryProposal(doc, [{ op: "create", kind: "relation", key: "bad", fromId: "actor", toId: "missing", label: "坏关系" }], [], "失败"), /已有/); assert.equal(doc.story!.relations.length, 0);
});

test("剪辑分割真实源范围、复制候选ID，画面重排保持连续，删除不删素材", () => {
    const doc = document(), split = splitTimelineClip(doc, "episode", "shot", 2), clips = timelineClips(split, "episode").filter((item) => item.role === "main");
    assert.equal(clips.length, 2); assert.deepEqual(clips.map((item) => [item.start, item.duration, item.sourceStart]), [[0, 2, 2], [2, 4, 4]]);
    assert.notEqual(split.shots[1].candidates[0].id, split.shots[0].candidates[0].id); assert.equal(split.shots[1].selectedVideoCandidateId, split.shots[1].candidates[0].id);
    const reordered = reorderTimelineMain(split, "episode", split.shots[1].id, 0); assert.deepEqual(timelineClips(reordered, "episode").filter((item) => item.role === "main").map((item) => item.start), [0, 4]);
    const removed = removeTimelineClip(split, "episode", "shot"); assert.equal(removed.shots.length, 1); assert.equal(removed.episodes[0].delivery!.audioTracks[0].shotId, ""); assert.equal(removed.shots[0].candidates[0].storageKey, "server:file");
});

test("音频与字幕分割、换轨、帧吸附和跨入口锁定", () => {
    const doc = document(), split = splitTimelineClip(doc, "episode", "voice", 2.5), tracks = split.episodes[0].delivery!.audioTracks;
    assert.deepEqual(tracks.map((item) => [item.startSeconds, item.trimStartSeconds, item.durationSeconds]), [[0, 3, 2.5], [2.5, 5.5, 3.5]]);
    const moved = editTimelineClip(split, "episode", tracks[1].id, { role: "sfx", start: 1.01 }); assert.equal(moved.episodes[0].delivery!.audioTracks[1].startSeconds, 1); assert.equal(moved.episodes[0].delivery!.audioTracks[1].role, "sfx");
    const subtitles = splitTimelineClip(doc, "episode", "cue", 3).episodes[0].delivery!.subtitles; assert.deepEqual(subtitles.map((item) => [item.startSeconds, item.endSeconds]), [[0, 3], [3, 6]]);
    doc.episodes[0].delivery!.lockedTracks = ["dialogue", "main"];
    assert.throws(() => splitTimelineClip(doc, "episode", "shot", 2), /解锁/); assert.throws(() => editTimelineClip(doc, "episode", "voice", { role: "music" }), /解锁/);
    const changed = structuredClone(doc); changed.episodes[0].delivery!.audioTracks[0].gain = .3; assert.throws(() => enforceTimelineLocks(doc, changed), /解锁/);
    assert.throws(() => editTimelineClip(document(), "episode", "voice", { start: 299 }), /超过/);
});
