"use client";

import { useLayoutEffect, useState, type CSSProperties, type RefObject } from "react";

type Placement = "topLeft" | "top" | "topRight" | "bottomLeft" | "bottom" | "bottomRight";

export function observeCanvasAnchor(trigger: HTMLElement, onPositionChange: () => void, panel?: HTMLElement | null) {
    let frame = 0;
    const sync = () => { frame = 0; onPositionChange(); };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(sync); };
    const mutations = new MutationObserver(schedule);
    const resize = new ResizeObserver(schedule);
    for (let element: HTMLElement | null = trigger; element; element = element.parentElement) {
        mutations.observe(element, { attributes: true, attributeFilter: ["style", "class"] });
        resize.observe(element);
    }
    if (panel) resize.observe(panel);
    sync();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    return () => {
        cancelAnimationFrame(frame);
        mutations.disconnect();
        resize.disconnect();
        window.removeEventListener("resize", schedule);
        window.removeEventListener("scroll", schedule, true);
    };
}

/** Keep portal panels readable while following their trigger through canvas pan and zoom. */
export function useCanvasPopoverPosition(open: boolean, triggerRef: RefObject<HTMLElement | null>, panelRef: RefObject<HTMLElement | null>, width: number, placement: Placement = "topLeft", maxHeight = 320, getAnchorRect?: () => DOMRect | null) {
    const [style, setStyle] = useState<CSSProperties>({ position: "fixed", width, visibility: "hidden" });

    useLayoutEffect(() => {
        const trigger = triggerRef.current;
        if (!open || !trigger) return;
        const sync = () => {
            const triggerRect = trigger.getBoundingClientRect();
            if (!triggerRect.width) return;
            const anchor = getAnchorRect?.() || triggerRect;
            const modal = trigger.closest(".ant-modal-content")?.getBoundingClientRect();
            const bounds = { left: Math.max(12, (modal?.left || 0) + 8), right: Math.min(window.innerWidth - 12, (modal?.right || window.innerWidth) - 8), top: Math.max(12, (modal?.top || 0) + 8), bottom: Math.min(window.innerHeight - 12, (modal?.bottom || window.innerHeight) - 8) };
            const panelWidth = Math.min(width, Math.max(1, bounds.right - bounds.left));
            const gap = 8;
            const above = Math.max(0, Math.min(bounds.bottom - bounds.top, anchor.top - gap - bounds.top));
            const below = Math.max(0, Math.min(bounds.bottom - bounds.top, bounds.bottom - anchor.bottom - gap));
            const height = Math.min(panelRef.current?.scrollHeight || 260, maxHeight);
            const preferTop = placement.startsWith("top");
            const top = preferTop ? above >= height || above >= below : below < height && above > below;
            const left = placement.endsWith("Right") ? anchor.right - panelWidth : placement === "top" || placement === "bottom" ? anchor.left + (anchor.width - panelWidth) / 2 : anchor.left;
            const next: CSSProperties = {
                position: "fixed", width: panelWidth, visibility: "visible",
                left: Math.max(bounds.left, Math.min(bounds.right - panelWidth, left)),
                top: top ? undefined : Math.max(bounds.top, Math.min(bounds.bottom, anchor.bottom + gap)),
                bottom: top ? window.innerHeight - Math.max(bounds.top, Math.min(bounds.bottom, anchor.top - gap)) : undefined,
                maxHeight: Math.min(maxHeight, top ? above : below),
            };
            setStyle((current) => Object.entries(next).every(([key, value]) => current[key as keyof CSSProperties] === value) ? current : next);
        };
        return observeCanvasAnchor(trigger, sync, panelRef.current);
    }, [open, triggerRef, panelRef, width, placement, maxHeight, getAnchorRect]);

    return style;
}
