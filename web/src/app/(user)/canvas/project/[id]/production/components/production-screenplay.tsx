"use client";

import { useRef, useState } from "react";
import { Alert, App, Button, Dropdown, Input, Modal, Select } from "antd";
import { ArrowDown, ArrowUp, Plus, Trash2, Undo2 } from "lucide-react";
import { nanoid } from "nanoid";
import type { ProductionDocument, ProductionScriptElement } from "../../../../lib/production-types";
import { changeScreenplayType, prepareScreenplayDialogue, screenplayLabels, screenplayWarnings, setScreenplayElements, splitScreenplayElement, structureProductionEpisode, type ScriptElementType } from "../../../../utils/reveric-screenplay";

export default function ProductionScreenplay({ document: doc, episodeId, onEdit }: { document: ProductionDocument; episodeId: string; onEdit: (update: (value: ProductionDocument) => ProductionDocument) => boolean }) {
    const { modal } = App.useApp(), editor = useRef<HTMLDivElement>(null);
    const [selected, setSelected] = useState(""), [undo, setUndo] = useState<ProductionScriptElement[][]>([]), [create, setCreate] = useState<{ kind: "character" | "scene"; elementId: string; title: string } | null>(null);
    const episode = doc.episodes.find((item) => item.id === episodeId)!;
    const elements = episode.elements, characters = doc.assets.filter((item) => item.kind === "character"), scenes = doc.scenes.filter((item) => item.episodeId === episodeId);
    const focus = (id: string) => { setSelected(id); requestAnimationFrame(() => editor.current?.querySelector<HTMLTextAreaElement>(`[data-element="${CSS.escape(id)}"] textarea`)?.focus()); };
    const change = (next: ProductionScriptElement[], remember = true) => {
        if (!onEdit((value) => setScreenplayElements(value, episodeId, next))) return false;
        if (remember) setUndo((items) => [...items, elements || []].slice(-20));
        return true;
    };
    const insert = (type: ScriptElementType) => {
        const next = changeScreenplayType({ id: nanoid(), type: "action", text: "" }, type), index = elements!.findIndex((item) => item.id === selected);
        const at = index < 0 ? elements!.length : index + 1;
        if (change([...elements!.slice(0, at), next, ...elements!.slice(at)])) focus(next.id);
    };
    const warnings = elements ? screenplayWarnings(elements) : [];
    return <div ref={editor} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><span className="text-xs text-muted-foreground">{elements ? `${elements.length} 个元素 · Enter 新元素，Shift + Enter 换行` : "纯文本剧本可转换为可编辑的场景、角色与对白"}</span>{elements ? <div className="flex gap-1"><Button type="text" icon={<Undo2 className="size-4" />} disabled={!undo.length} onClick={() => { if (change(undo.at(-1)!, false)) setUndo((items) => items.slice(0, -1)); }}>撤销结构操作</Button><Button type="text" onClick={() => modal.confirm({ title: "切换为纯文本编辑？", content: "保留当前剧本文字，解除元素与角色、场次的联动。可再次转换为元素。", okText: "切换", cancelText: "保留元素", onOk: () => onEdit((value) => ({ ...value, episodes: value.episodes.map((item) => item.id === episodeId ? { ...item, elements: undefined } : item) })) })}>纯文本</Button></div> : <Button onClick={() => { if (onEdit((value) => structureProductionEpisode(value, episodeId))) setUndo([]); }}>转换为剧本元素</Button>}</div>
        {!elements ? <Input.TextArea aria-label="本集剧本" className="!p-5 !leading-8" autoSize={{ minRows: 18, maxRows: 36 }} maxLength={100000} value={episode.script} placeholder="粘贴或写下剧本，再转换为元素。" onChange={(event) => onEdit((value) => ({ ...value, episodes: value.episodes.map((item) => item.id === episodeId ? { ...item, script: event.target.value, elements: undefined } : item) }))} /> : <>
            {warnings.length > 0 && <Alert type="warning" title={warnings.slice(0, 3).join("；")} />}
            <div className="max-h-[65vh] space-y-2 overflow-y-auto rounded-xl border border-border p-3 sm:p-5">{elements.map((element, index) => <section key={element.id} data-element={element.id} className={`group rounded-lg p-2 ${selected === element.id ? "bg-muted/60" : "hover:bg-muted/30"}`} onFocus={() => setSelected(element.id)}>
                <div className="mb-2 flex flex-wrap items-center gap-1"><span className="mr-1 w-5 text-xs text-muted-foreground">{index + 1}</span><Select aria-label={`元素 ${index + 1} 类型`} size="small" value={element.type} className="w-24" options={Object.entries(screenplayLabels).map(([value, label]) => ({ value, label }))} onChange={(type) => change(elements.map((item) => item.id === element.id ? changeScreenplayType(item, type) : item))} /><div className="ml-auto flex"><Button type="text" size="small" aria-label={`元素 ${index + 1} 前移`} disabled={!index} icon={<ArrowUp className="size-3.5" />} onClick={() => { const next = [...elements]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; change(next); }} /><Button type="text" size="small" aria-label={`元素 ${index + 1} 后移`} disabled={index === elements.length - 1} icon={<ArrowDown className="size-3.5" />} onClick={() => { const next = [...elements]; [next[index + 1], next[index]] = [next[index], next[index + 1]]; change(next); }} /><Button type="text" size="small" aria-label={`删除元素 ${index + 1}`} icon={<Trash2 className="size-3.5" />} onClick={() => change(elements.length === 1 ? [{ id: nanoid(), type: "action", text: "" }] : elements.filter((item) => item.id !== element.id))} /></div></div>
                {element.type === "scene_heading" || element.type === "character" ? <div className="flex flex-wrap gap-2"><Select aria-label={`元素 ${index + 1} ${element.type === "character" ? "角色" : "场次"}`} className="min-w-40 flex-1" showSearch={{ optionFilterProp: "label" }} value={(element.type === "character" ? element.characterId : element.sceneId) || undefined} placeholder={element.type === "character" ? "选择角色" : "选择场次"} options={(element.type === "character" ? characters : scenes).map((item) => ({ value: item.id, label: item.title }))} onChange={(id) => change(elements.map((item) => item.id === element.id ? { ...item, [element.type === "character" ? "characterId" : "sceneId"]: id } : item))} /><Button onClick={() => setCreate({ kind: element.type === "character" ? "character" : "scene", elementId: element.id, title: "" })}>新建{element.type === "character" ? "角色" : "场次"}</Button>{element.type === "character" && <><Input aria-label={`元素 ${index + 1} 角色补充`} className="!w-36" maxLength={180} placeholder="画外音、电话声等" value={element.extension || ""} onChange={(event) => change(elements.map((item) => item.id === element.id ? { ...item, extension: event.target.value } : item), false)} /><Button onClick={() => { const next = prepareScreenplayDialogue(elements, element.id); if (change(next.elements)) focus(next.focusId); }}>写对白</Button></>}</div> : <Input.TextArea aria-label={`元素 ${index + 1} ${screenplayLabels[element.type]}`} variant="borderless" className={`!leading-8 ${element.type === "dialogue" || element.type === "parenthetical" ? "!px-8" : "!px-1"}`} autoSize={{ minRows: 1, maxRows: 12 }} maxLength={20000} value={element.text} placeholder={screenplayLabels[element.type]} onChange={(event) => change(elements.map((item) => item.id === element.id ? { ...item, text: event.target.value } : item), false)} onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                    event.preventDefault(); const input = event.currentTarget, next = splitScreenplayElement(elements, element.id, input.selectionStart, input.selectionEnd);
                    if (change(next.elements)) focus(next.focusId);
                }} />}
            </section>)}</div>
            <Dropdown trigger={["click"]} menu={{ items: Object.entries(screenplayLabels).map(([key, label]) => ({ key, label, onClick: () => insert(key as ScriptElementType) })) }}><Button disabled={elements.length >= 1000} icon={<Plus className="size-4" />}>在选中位置后插入元素</Button></Dropdown>
        </>}
        <Modal open={Boolean(create)} title={`新建${create?.kind === "character" ? "角色" : "场次"}`} okText="创建并关联" cancelText="取消" onCancel={() => setCreate(null)} okButtonProps={{ disabled: !create?.title.trim() }} onOk={() => {
            if (!create) return;
            const id = nanoid();
            if (onEdit((value) => {
                const next = create.kind === "character" ? { ...value, assets: [...value.assets, { id, kind: "character" as const, title: create.title.trim(), description: "", variantOf: "", references: [] }] } : { ...value, scenes: [...value.scenes, { id, episodeId, title: create.title.trim(), description: "", order: scenes.length }] };
                return setScreenplayElements(next, episodeId, elements!.map((item) => item.id === create.elementId ? { ...item, [create.kind === "character" ? "characterId" : "sceneId"]: id } : item));
            })) setCreate(null);
        }}><Input autoFocus aria-label="新建元素引用名称" maxLength={180} value={create?.title || ""} onChange={(event) => setCreate((value) => value && { ...value, title: event.target.value })} /></Modal>
    </div>;
}
