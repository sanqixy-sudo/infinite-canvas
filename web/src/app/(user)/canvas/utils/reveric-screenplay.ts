// Port of Reveric screenplay_editing.dart / screenplay_element_render.dart.
// Copyright (c) 2026 looplj and contributors. AGPL-3.0 + NOTICES.
// Changes: stable nanoid keys, project scene/asset references, Chinese text export.
import { nanoid } from "nanoid";
import type { ProductionDocument, ProductionScriptElement } from "../lib/production-types";

export const screenplayLabels = { scene_heading: "场景", action: "动作", character: "角色", parenthetical: "括注", dialogue: "对白", transition: "转场", subtitle: "字幕", note: "备注" } as const;
export type ScriptElementType = ProductionScriptElement["type"];
export const nextScreenplayType = (type: ScriptElementType): ScriptElementType => type === "character" || type === "parenthetical" ? "dialogue" : "action";

export function renderScreenplay(elements: ProductionScriptElement[], doc: ProductionDocument) {
    return elements.map((element) => {
        if (element.type === "scene_heading") return `【场景】${doc.scenes.find((item) => item.id === element.sceneId)?.title || "未关联场次"}`;
        if (element.type === "character") return `${doc.assets.find((item) => item.id === element.characterId)?.title || "未选择角色"}${element.extension ? `（${element.extension}）` : ""}：`;
        if (element.type === "action") return `△ ${element.text}`;
        if (element.type === "parenthetical") { const text = element.text.trim(); return (text.startsWith("（") && text.endsWith("）")) || (text.startsWith("(") && text.endsWith(")")) ? text : `（${text}）`; }
        if (element.type === "transition") return `【转场】${element.text}`;
        if (element.type === "subtitle") return `【字幕】${element.text}`;
        if (element.type === "note") return `[[${element.text}]]`;
        return element.text;
    }).join("\n\n");
}

export function syncScreenplays(doc: ProductionDocument): ProductionDocument {
    return { ...doc, episodes: doc.episodes.map((episode) => episode.elements ? { ...episode, script: renderScreenplay(episode.elements, doc) } : episode) };
}

export function setScreenplayElements(doc: ProductionDocument, episodeId: string, elements: ProductionScriptElement[]) {
    if (elements.length > 1000) throw new Error("每集最多 1000 个剧本元素");
    const script = renderScreenplay(elements, doc);
    if (script.length > 100000) throw new Error("本集剧本超过 100000 字，请拆分分集");
    if (!doc.episodes.some((item) => item.id === episodeId)) throw new Error("分集已不存在");
    return { ...doc, episodes: doc.episodes.map((episode) => episode.id === episodeId ? { ...episode, elements, script } : episode) };
}

export function screenplayWarnings(elements: ProductionScriptElement[]) {
    let hasCharacter = false;
    const warnings: string[] = [];
    elements.forEach((element, index) => {
        if (element.type === "character") hasCharacter = Boolean(element.characterId);
        else if (element.type === "dialogue" || element.type === "parenthetical") { if (!hasCharacter) warnings.push(`第 ${index + 1} 个${screenplayLabels[element.type]}前缺少角色`); }
        else hasCharacter = false;
    });
    return warnings;
}

export function changeScreenplayType(element: ProductionScriptElement, type: ScriptElementType): ProductionScriptElement {
    return { id: element.id, type, text: type === "character" || type === "scene_heading" ? "" : element.text, ...(type === "character" ? { characterId: element.characterId || "", extension: element.extension || "" } : {}), ...(type === "scene_heading" ? { sceneId: element.sceneId || "" } : {}) };
}

export function splitScreenplayElement(elements: ProductionScriptElement[], id: string, start: number, end: number) {
    const index = elements.findIndex((item) => item.id === id), element = elements[index];
    if (!element || element.type === "scene_heading" || element.type === "character") throw new Error("请从正文元素中换行");
    const from = Math.max(0, Math.min(start < 0 ? element.text.length : start, element.text.length)), to = Math.max(from, Math.min(end < 0 ? element.text.length : end, element.text.length));
    const next = { id: nanoid(), type: nextScreenplayType(element.type), text: element.text.slice(to) };
    return { elements: [...elements.slice(0, index), { ...element, text: element.text.slice(0, from) }, next, ...elements.slice(index + 1)], focusId: next.id };
}

export function prepareScreenplayDialogue(elements: ProductionScriptElement[], id: string) {
    const character = elements.findIndex((item) => item.id === id);
    if (character < 0 || elements[character].type !== "character") throw new Error("请先选择角色元素");
    let index = character + 1;
    while (elements[index]?.type === "parenthetical") index++;
    if (elements[index]?.type === "dialogue") return { elements, focusId: elements[index].id };
    const next: ProductionScriptElement = { id: nanoid(), type: "dialogue", text: "" };
    return { elements: [...elements.slice(0, index), next, ...elements.slice(index)], focusId: next.id };
}

/** Converts a text script without discarding unrecognised lines or inventing actors. */
export function structureProductionEpisode(doc: ProductionDocument, episodeId: string) {
    const episode = doc.episodes.find((item) => item.id === episodeId);
    if (!episode) throw new Error("分集已不存在");
    const elements: ProductionScriptElement[] = [], scenes = [...doc.scenes];
    for (const line of episode.script.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
        let type: ScriptElementType = "action", text = line, sceneId: string | undefined;
        if (line.startsWith("【场景】")) {
            type = "scene_heading"; const title = line.slice(4).trim() || "未命名场次";
            let scene = scenes.find((item) => item.episodeId === episodeId && item.title === title);
            if (!scene) { scene = { id: nanoid(), episodeId, title: title.slice(0, 180), description: "", order: scenes.filter((item) => item.episodeId === episodeId).length }; scenes.push(scene); }
            sceneId = scene.id; text = "";
        } else if (line.startsWith("【转场】")) { type = "transition"; text = line.slice(4); }
        else if (line.startsWith("【字幕】")) { type = "subtitle"; text = line.slice(4); }
        else if (/^[（(].*[）)]$/.test(line)) { type = "parenthetical"; text = line.slice(1, -1); }
        else if (line.startsWith("[[") && line.endsWith("]]")) { type = "note"; text = line.slice(2, -2); }
        else if (line.startsWith("△")) text = line.slice(1).trim();
        else {
            const match = /^([^：:]{1,180})[：:](.*)$/.exec(line), name = match?.[1].trim(), extension = name && /[（(]([^）)]*)[）)]$/.exec(name), actor = name && doc.assets.find((item) => item.kind === "character" && item.title === (extension ? name.slice(0, extension.index).trim() : name));
            if (actor && match) { elements.push({ id: nanoid(), type: "character", text: "", characterId: actor.id, ...(extension ? { extension: extension[1] } : {}) }); if (match[2]) elements.push({ id: nanoid(), type: "dialogue", text: match[2] }); continue; }
            if (["character", "parenthetical", "dialogue"].includes(elements.at(-1)?.type || "")) type = "dialogue";
        }
        elements.push({ id: nanoid(), type, text, ...(sceneId ? { sceneId } : {}) });
    }
    if (scenes.length > 500) throw new Error("转换后场次超过 500 个");
    return setScreenplayElements({ ...doc, scenes }, episodeId, elements.length ? elements : [{ id: nanoid(), type: "action", text: "" }]);
}
