import assert from "node:assert/strict";
import test from "node:test";
import { CANVAS_CLIPBOARD_TYPE, readCanvasClipboard } from "./canvas-clipboard";

const clipboard = (values: Record<string, string>, files: File[] = []): Pick<DataTransfer, "getData" | "items" | "files"> => ({
    getData: (type) => values[type] || "",
    items: [] as unknown as DataTransferItemList,
    files: files as unknown as FileList,
});

test("复制节点后再复制外部文本，不会粘贴旧节点", () => {
    assert.deepEqual(readCanvasClipboard(clipboard({ "text/plain": "新剧本内容" }), "old-nodes"), { kind: "text", text: "新剧本内容" });
});

test("外部截图优先于随附文本，也不会被旧节点剪贴板抢占", () => {
    const file = new File(["image"], "screenshot.png", { type: "image/png" });
    assert.deepEqual(readCanvasClipboard(clipboard({ "text/plain": "截图说明" }, [file]), "old-nodes"), { kind: "image", file });
});

test("同画布节点只通过当前复制标记粘贴，失效或其他画布标记不还原旧节点", () => {
    const data = clipboard({ [CANVAS_CLIPBOARD_TYPE]: "current-nodes", "text/plain": "节点名称" });
    assert.deepEqual(readCanvasClipboard(data, "current-nodes"), { kind: "nodes", marker: "current-nodes" });
    assert.deepEqual(readCanvasClipboard(data, "older-nodes"), { kind: "expired" });
    assert.deepEqual(readCanvasClipboard(data), { kind: "expired" });
});

test("空剪贴板不触发旧节点粘贴", () => {
    assert.deepEqual(readCanvasClipboard(clipboard({ "text/plain": "  \n" }), "old-nodes"), { kind: "empty" });
});
