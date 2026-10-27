export const CANVAS_CLIPBOARD_TYPE = "application/x-xiaomeng-canvas";

type CanvasPaste = { kind: "nodes"; marker: string } | { kind: "expired" } | { kind: "image"; file: File } | { kind: "text"; text: string } | { kind: "empty" };

export function readCanvasClipboard(data: Pick<DataTransfer, "getData" | "items" | "files">, currentMarker?: string): CanvasPaste {
    const marker = data.getData(CANVAS_CLIPBOARD_TYPE);
    if (marker) return marker === currentMarker ? { kind: "nodes", marker } : { kind: "expired" };
    const image = Array.from(data.items).find((item) => item.kind === "file" && item.type.startsWith("image/"))?.getAsFile()
        || Array.from(data.files).find((file) => file.type.startsWith("image/"));
    if (image) return { kind: "image", file: image };
    const text = data.getData("text/plain");
    return text.trim() ? { kind: "text", text } : { kind: "empty" };
}
