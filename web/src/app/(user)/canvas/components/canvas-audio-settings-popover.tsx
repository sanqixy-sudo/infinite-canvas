"use client";

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Settings2 } from "lucide-react";
import { Button, ConfigProvider } from "antd";

import { AudioSettingsPanel, type AudioSettingKey } from "@/components/audio-settings-panel";
import { isAutoDLConfig } from "@/lib/autodl";
import { modelNameForConfig } from "@/lib/model-access";
import { audioFormatLabel, audioSpeedLabel, audioVoiceLabel, glmTtsVoiceLabel, isGlmTtsModel, normalizeGlmTtsFormat, normalizeGlmTtsSpeed } from "@/lib/audio-generation";
import { canvasThemes } from "@/lib/canvas-theme";
import { isGrok2APITtsConfig, normalizeGrokTtsFormat, normalizeGrokTtsLanguage, normalizeGrokTtsSpeed } from "@/lib/grok-tts";
import { isMimoPresetTtsModel, isMimoTtsModel, isMimoVoiceCloneModel, isMimoVoiceDesignModel, mimoTtsVoiceLabel, normalizeMimoTtsFormat } from "@/lib/mimo-tts";
import { isGeminiConfig, isGeminiTtsModel } from "@/lib/gemini";
import { normalizeGeminiTtsVoice } from "@/lib/gemini-tts";
import { useThemeStore } from "@/stores/use-theme-store";
import type { AiConfig } from "@/stores/use-config-store";
import { ResourceSinglePicker, type CanvasVideoResourceOption } from "./canvas-video-settings-popover";
import type { CanvasNodeMetadata } from "../types";
import { useCanvasPopoverPosition } from "../hooks/use-canvas-popover-position";

export type CanvasAudioSettingKey = AudioSettingKey;

type CanvasAudioSettingsPopoverProps = {
    config: AiConfig;
    onConfigChange: (key: CanvasAudioSettingKey, value: string) => void;
    resourceOptions?: CanvasVideoResourceOption[];
    metadata?: CanvasNodeMetadata;
    onMetadataChange?: (patch: Partial<CanvasNodeMetadata>) => void;
    onOpenChange?: (open: boolean) => void;
    buttonClassName?: string;
    placement?: "topLeft" | "top" | "topRight" | "bottomLeft" | "bottom" | "bottomRight";
};

export function CanvasAudioSettingsPopover({ config, onConfigChange, resourceOptions = [], metadata, onMetadataChange, onOpenChange, buttonClassName, placement = "topLeft" }: CanvasAudioSettingsPopoverProps) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const buttonRef = useRef<HTMLSpanElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const popupClassName = `canvas-audio-settings-${useId()}`;
    const [open, setOpen] = useState(false);
    const positionStyle = useCanvasPopoverPosition(open, buttonRef, panelRef, 300, placement);

    useEffect(() => {
        if (!open) return;
        onOpenChange?.(true);
        return () => onOpenChange?.(false);
    }, [open, onOpenChange]);

    useEffect(() => {
        if (!open) return;
        const closeOnOutsidePointer = (event: PointerEvent) => {
            const target = event.target;
            if (!(target instanceof Node)) return;
            if (buttonRef.current?.contains(target) || panelRef.current?.contains(target)) return;
            if (target instanceof Element && target.closest(`.${CSS.escape(popupClassName)}`)) return;
            setOpen(false);
        };

        window.addEventListener("pointerdown", closeOnOutsidePointer, true);
        return () => {
            window.removeEventListener("pointerdown", closeOnOutsidePointer, true);
        };
    }, [open, popupClassName]);

    const audioOptions = useMemo(() => resourceOptions.filter((item) => item.kind === "audio"), [resourceOptions]);
    const cloneAudioNodeId = validCloneAudioNodeId(isAutoDLConfig(config) ? metadata?.referenceAudioNodeId : metadata?.mimoVoiceCloneAudioNodeId, audioOptions);
    const panel = open ? (
        <ConfigProvider
            theme={{ token: { controlHeight: 30, fontSize: 12 }, components: { Select: { optionHeight: 28, optionFontSize: 12 } } }}
            getPopupContainer={() => document.body}
            select={{ classNames: { popup: { root: popupClassName } }, styles: { popup: { root: { zIndex: 1300, background: theme.node.panel, maxHeight: "min(224px, calc(50dvh - 24px))", overflowY: "auto" } } } }}
        >
            <AudioSettingsPortal positionStyle={positionStyle} panelRef={panelRef} theme={theme} config={config} onConfigChange={onConfigChange} audioOptions={audioOptions} cloneAudioNodeId={cloneAudioNodeId} onMetadataChange={onMetadataChange} />
        </ConfigProvider>
    ) : null;

    return (
        <>
            <span ref={buttonRef} className="inline-flex min-w-0">
                <Button size="small" type="text" className={buttonClassName || "!h-8 !max-w-[170px] !justify-start !rounded-full !px-2.5"} style={{ background: theme.node.fill, color: theme.node.text }} icon={<Settings2 className="size-3.5" />} onClick={() => setOpen((current) => !current)}>
                    <span className="truncate">{audioSettingsSummary(config, cloneAudioNodeId, audioOptions)}</span>
                </Button>
            </span>
            {panel}
        </>
    );
}

function AudioSettingsPortal({ positionStyle, panelRef, theme, config, onConfigChange, audioOptions, cloneAudioNodeId, onMetadataChange }: { positionStyle: CSSProperties; panelRef: RefObject<HTMLDivElement | null>; theme: (typeof canvasThemes)[keyof typeof canvasThemes]; config: AiConfig; onConfigChange: CanvasAudioSettingsPopoverProps["onConfigChange"]; audioOptions: CanvasVideoResourceOption[]; cloneAudioNodeId: string; onMetadataChange?: CanvasAudioSettingsPopoverProps["onMetadataChange"] }) {
    const style = {
        ...positionStyle,
        zIndex: 1200,
        background: theme.node.panel,
        borderRadius: 12,
        boxShadow: "0 8px 28px rgba(0, 0, 0, 0.14)",
        padding: 12,
        overflowY: "auto",
        color: theme.node.text,
    } as const;
    const model = config.model || config.audioModel || "";

    return createPortal(
        <div ref={panelRef} data-canvas-no-zoom className="canvas-image-settings-popover thin-scrollbar overscroll-contain" style={style} onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()}>
            <div className="space-y-3">
                <div className="text-sm font-semibold">音频设置</div>
                {isMimoVoiceCloneModel(modelNameForConfig(config, model)) || isAutoDLConfig(config, model) ? (
                    <ResourceSinglePicker
                        label="参考音频"
                        value={cloneAudioNodeId}
                        options={audioOptions}
                        placeholder="请选择音频节点"
                        emptyText={audioOptions.length ? "请选择已连接音频" : "暂无已连接音频节点"}
                        theme={theme}
                        onChange={(value) => onMetadataChange?.(isAutoDLConfig(config, model) ? { referenceAudioNodeId: value || undefined } : { mimoVoiceCloneAudioNodeId: value || undefined })}
                    />
                ) : null}
                <AudioSettingsPanel config={config} onConfigChange={onConfigChange} theme={theme} showTitle={false} className="space-y-3 [&_.text-sm]:text-xs [&_.grid]:gap-1.5 [&_.h-9]:h-[30px] [&_[class~='space-y-2.5']]:space-y-1.5 [&_textarea]:h-16 [&_textarea]:px-2 [&_textarea]:py-1.5" />
            </div>
        </div>,
        document.body,
    );
}

function validCloneAudioNodeId(value: string | undefined, options: CanvasVideoResourceOption[]) {
    if (value && options.some((item) => item.nodeId === value)) return value;
    return options.length === 1 ? options[0].nodeId : "";
}

function audioSettingsSummary(config: AiConfig, cloneAudioNodeId: string, audioOptions: CanvasVideoResourceOption[]) {
    const model = config.model || config.audioModel || "";
    const upstreamModel = modelNameForConfig(config, model);
    if (isGeminiTtsModel(upstreamModel) && isGeminiConfig(config, model)) return normalizeGeminiTtsVoice(config.geminiTtsVoice);
    if (isGlmTtsModel(upstreamModel)) return `${glmTtsVoiceLabel(config.glmTtsVoice)} · ${normalizeGlmTtsFormat(config.glmTtsFormat).toUpperCase()} · ${normalizeGlmTtsSpeed(config.glmTtsSpeed)}x`;
    if (isGrok2APITtsConfig(config, model)) return `${config.grokTtsVoice || "eve"} · ${normalizeGrokTtsLanguage(config.grokTtsLanguage)} · ${normalizeGrokTtsFormat(config.grokTtsFormat).toUpperCase()} · ${normalizeGrokTtsSpeed(config.grokTtsSpeed)}x`;
    if (!isMimoTtsModel(upstreamModel)) return `${audioVoiceLabel(config.audioVoice)} · ${audioFormatLabel(config.audioFormat)} · ${audioSpeedLabel(config.audioSpeed)}`;
    const format = normalizeMimoTtsFormat(config.mimoTtsFormat).toUpperCase();
    if (isMimoPresetTtsModel(upstreamModel)) return `${mimoTtsVoiceLabel(config.mimoTtsVoice)} · ${format}`;
    if (isMimoVoiceDesignModel(upstreamModel)) return `音色设计 · ${format}`;
    if (isMimoVoiceCloneModel(upstreamModel)) return `${audioOptions.find((item) => item.nodeId === cloneAudioNodeId)?.label || "参考音频"} · ${format}`;
    return format;
}
