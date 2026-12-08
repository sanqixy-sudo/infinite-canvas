// Adapted from Reveric novel_import.dart and chapter_text_formatter.dart.
// Copyright (c) 2026 looplj and contributors. AGPL-3.0 + NOTICES.
// Changes: browser decoding, non-destructive preview, retained headings and limits.
// See third_party/reveric/README.md for pinned sources and attribution.
import { nanoid } from "nanoid";
import type { ProductionDocument } from "../lib/production-types";
import { emptyProductionStory, validateProductionStory } from "./production-story";

export type ImportedNovelChapter = { title: string; volume: string; content: string };
const number = "[0-9零〇一二两三四五六七八九十百千万]+";
const volumeHeading = new RegExp(`^(第\\s*${number}\\s*[卷部集篇]|卷\\s*${number})(\\s|[:：]|$)`, "i");
const chapterHeading = new RegExp(`^((正文\\s+)?第\\s*${number}\\s*[章节回]|番外|序章|楔子|chapter\\s+\\d+|prologue|epilogue)(\\s|[:：]|$)`, "i");

export function parseNovelChapters(text: string, fallbackTitle: string): ImportedNovelChapter[] {
    const chapters: ImportedNovelChapter[] = [];
    let volume = "", title = "", previous = "", content: string[] = [], headings = 0;
    const flush = () => { const body = content.join("\n").trim(); if (body) chapters.push({ title: title || fallbackTitle || "序言", volume, content: body }); content = []; };
    for (const raw of text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n")) {
        const line = raw.trim().replace(/^#{1,6}\s+/, "");
        if (line.length <= 80 && volumeHeading.test(line)) { flush(); volume = line; title = ""; previous = ""; continue; }
        if (line.length <= 100 && chapterHeading.test(line)) {
            headings++;
            const normalized = line.replace(/【[^】]*】/g, "").replace(/\s+/g, " ").replace(/^正文\s+/, "").trim();
            if (!content.join("").trim() && previous === normalized) { title = normalized; continue; }
            flush(); title = normalized; previous = normalized; continue;
        }
        content.push(raw);
    }
    flush();
    if (!headings) throw new Error("未识别章节标题。可选择整份导入一章，或使用独立一行的「第1章 标题」「Chapter 1」等标题。");
    if (!chapters.length) throw new Error("文件没有章节正文");
    return chapters;
}

export function importNovelChapters(doc: ProductionDocument, chapters: ImportedNovelChapter[]) {
    const story = doc.story || emptyProductionStory();
    if (!chapters.length || story.chapters.length + chapters.length > 100) throw new Error("加入后超过 100 章，请分作品导入");
    const order = Math.max(-1, ...story.chapters.map((chapter) => chapter.order)) + 1;
    const added = chapters.map((chapter, index) => ({ ...chapter, id: nanoid(), summary: "", order: order + index, versions: [] }));
    const next = { ...doc, story: { ...story, chapters: [...story.chapters, ...added] } };
    validateProductionStory(next);
    if (new TextEncoder().encode(JSON.stringify(next)).byteLength > 4 * 1024 * 1024) throw new Error("导入后作品超过 4 MiB，请分卷导入不同作品；已有内容未改动");
    return { document: next, chapterId: added[0].id };
}

export function decodeNovelFile(bytes: ArrayBuffer, encoding: "auto" | "utf-8" | "gb18030") {
    const data = new Uint8Array(bytes);
    if (encoding !== "auto") return new TextDecoder(encoding, { fatal: true }).decode(data);
    if (data[0] === 255 && data[1] === 254) return new TextDecoder("utf-16le", { fatal: true }).decode(data);
    if (data[0] === 254 && data[1] === 255) return new TextDecoder("utf-16be", { fatal: true }).decode(data);
    try { return new TextDecoder("utf-8", { fatal: true }).decode(data); }
    catch { return new TextDecoder("gb18030", { fatal: true }).decode(data); }
}

export function formatNovelText(input: string, allowSpaces = true) {
    const cjk = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65]/;
    return input.replace(/\r\n?/g, "\n").split("\n").map((raw) => {
        let line = raw.trim();
        if (!allowSpaces) line = line.replace(/[\s\u3000]+/g, (space, offset: number) => cjk.test(line[offset - 1] || "") || cjk.test(line[offset + space.length] || "") ? "" : " ");
        return line ? `　　${line}` : "";
    }).filter(Boolean).join("\n\n");
}
