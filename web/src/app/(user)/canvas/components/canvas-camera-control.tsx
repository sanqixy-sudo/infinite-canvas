"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Camera, X } from "lucide-react";
import { Button, Switch, Tooltip } from "antd";

import { canvasThemes, type CanvasTheme } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import {
    APERTURES,
    APERTURE_META,
    CAMERA_PROFILES,
    FOCAL_LENGTHS,
    FOCAL_LENGTH_META,
    LENS_PROFILES,
    type CameraProfile,
    type LensProfile,
} from "../utils/canvas-camera";
import type { CameraControlOptions } from "../types";
import { useCanvasPopoverPosition } from "../hooks/use-canvas-popover-position";

type CanvasCameraControlProps = {
    value?: CameraControlOptions;
    onChange: (value: CameraControlOptions) => void;
    onOpenChange?: (open: boolean) => void;
    buttonClassName?: string;
};

const DEFAULT_CAMERA_CONTROL: CameraControlOptions = {
    enabled: false,
    camera: CAMERA_PROFILES[0].id,
    lens: LENS_PROFILES[0].id,
    focalLength: 50,
    aperture: 4,
};

export function CanvasCameraControl({ value, onChange, onOpenChange, buttonClassName }: CanvasCameraControlProps) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const buttonRef = useRef<HTMLSpanElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const positionStyle = useCanvasPopoverPosition(open, buttonRef, panelRef, 320, "top");
    const cameraControl = value || DEFAULT_CAMERA_CONTROL;
    const camera = CAMERA_PROFILES.find((item) => item.id === cameraControl.camera) || CAMERA_PROFILES[0];
    const lens = LENS_PROFILES.find((item) => item.id === cameraControl.lens) || LENS_PROFILES[0];
    const focalMeta = FOCAL_LENGTH_META[cameraControl.focalLength];
    const apertureMeta = APERTURE_META[cameraControl.aperture];
    const updateCameraControl = (patch: Partial<CameraControlOptions>) => onChange({ ...cameraControl, ...patch });

    useEffect(() => {
        if (!open) return;
        onOpenChange?.(true);
        return () => onOpenChange?.(false);
    }, [open, onOpenChange]);

    useEffect(() => {
        if (!open) return;

        const closeOnOutsidePointer = (event: PointerEvent) => {
            const target = event.target;
            if (!(target instanceof Node) || buttonRef.current?.contains(target) || panelRef.current?.contains(target)) return;
            setOpen(false);
        };

        window.addEventListener("pointerdown", closeOnOutsidePointer, true);

        return () => {
            window.removeEventListener("pointerdown", closeOnOutsidePointer, true);
        };
    }, [open]);

    const panelStyle = {
        ...positionStyle,
        zIndex: 1200,
        overflowY: "auto",
        background: theme.node.panel,
        border: "1px solid " + theme.toolbar.border,
        borderRadius: 12,
        boxShadow: "0 8px 28px rgba(0, 0, 0, 0.14)",
        color: theme.node.text,
    } as const;

    return (
        <>
            <span ref={buttonRef} className="inline-flex min-w-0" onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
                <Button
                    icon={<Camera className="size-4" />}
                    className={buttonClassName || "!h-10 !min-w-[92px] !justify-start !rounded-full !px-3"}
                    style={{
                        background: value?.enabled ? theme.toolbar.activeBg : theme.node.fill,
                        borderColor: value?.enabled ? theme.node.activeStroke : theme.node.stroke,
                        color: value?.enabled ? theme.toolbar.activeText : theme.node.text,
                    }}
                    aria-expanded={open}
                    onClick={() => setOpen((current) => !current)}
                >
                    摄像机
                </Button>
            </span>

            {open
                ? createPortal(
                      <div
                          ref={panelRef}
                          data-canvas-no-zoom
                          className="thin-scrollbar overscroll-contain"
                          style={panelStyle}
                          onPointerDown={(event) => event.stopPropagation()}
                          onMouseDown={(event) => event.stopPropagation()}
                          onClick={(event) => event.stopPropagation()}
                          onWheel={(event) => event.stopPropagation()}
                      >
                          <div className="flex h-11 items-center justify-between border-b px-3" style={{ borderColor: theme.toolbar.border }}>
                              <h2 className="text-sm font-semibold">摄像机</h2>
                              <div className="flex items-center gap-2">
                                  <span className="text-xs" style={{ color: theme.node.muted }}>{cameraControl.enabled ? "已开启" : "未开启"}</span>
                                  <Switch size="small" checked={cameraControl.enabled} aria-label="摄像机控制" onChange={(enabled) => updateCameraControl({ enabled })} />
                                  <button type="button" className="grid size-6 place-items-center rounded-md transition hover:opacity-70" style={{ color: theme.node.muted }} aria-label="关闭摄像机设置" onClick={() => setOpen(false)}><X className="size-4" /></button>
                              </div>
                          </div>
                          <div className="space-y-2 p-3">
                              {[
                                  { label: "相机", value: camera.id, description: camera.zhName + " · " + camera.description, useCase: camera.useCase, visual: <CameraVisual profile={camera} theme={theme} />, options: CAMERA_PROFILES.map((item) => ({ value: item.id, label: item.label })), change: (next: string | number) => updateCameraControl({ camera: String(next) }) },
                                  { label: "镜头", value: lens.id, description: lens.zhName + " · " + lens.description, useCase: lens.useCase, visual: <LensVisual profile={lens} theme={theme} />, options: LENS_PROFILES.map((item) => ({ value: item.id, label: item.label })), change: (next: string | number) => updateCameraControl({ lens: String(next) }) },
                                  { label: "焦距", value: cameraControl.focalLength, description: focalMeta?.description, useCase: focalMeta?.useCase, visual: null, options: FOCAL_LENGTHS.map((value) => ({ value, label: `${value} mm · ${FOCAL_LENGTH_META[value]?.zhName || ""}` })), change: (next: string | number) => updateCameraControl({ focalLength: Number(next) }) },
                                  { label: "光圈", value: cameraControl.aperture, description: apertureMeta?.description, useCase: apertureMeta?.useCase, visual: null, options: APERTURES.map((value) => ({ value, label: `f/${value} · ${APERTURE_META[value]?.zhName || ""}` })), change: (next: string | number) => updateCameraControl({ aperture: Number(next) }) },
                              ].map((setting) => (
                                  <div key={setting.label} className="flex min-h-8 items-center gap-2">
                                      <Tooltip title={<div className="max-w-56 text-xs">{setting.description}{setting.useCase ? <div className="mt-1 opacity-75">适合：{setting.useCase}</div> : null}</div>} trigger={["hover", "focus"]} mouseEnterDelay={0.7} color={theme.node.panel} zIndex={1300}>
                                          <span tabIndex={0} className="w-8 shrink-0 cursor-help text-xs" style={{ color: theme.node.muted }}>{setting.label}</span>
                                      </Tooltip>
                                      {setting.visual ? <span className="w-8 shrink-0">{setting.visual}</span> : null}
                                      <select aria-label={setting.label} className="h-8 min-w-0 flex-1 rounded-md border px-2 text-xs outline-offset-2" style={{ background: theme.node.fill, borderColor: theme.node.stroke, color: theme.node.text }} value={setting.value} onChange={(event) => setting.change(event.target.value)}>
                                          {setting.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                                      </select>
                                  </div>
                              ))}
                          </div>
                      </div>,
                      document.body,
                  )
                : null}
        </>
    );
}

function CameraVisual({ profile, theme }: { profile: CameraProfile; theme: CanvasTheme }) {
    const body = profile.bodyColor;
    const accent = profile.accentColor;
    const dark = theme.canvas.background;
    const detail = theme.node.panel;
    const text = theme.node.muted;
    const svg = (children: ReactNode) => <svg viewBox="0 0 72 52" className="h-7 w-full" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">{children}</svg>;

    switch (profile.id) {
        case "panavision_dxl2":
            return svg(<><rect x="18" y="8" width="30" height="32" rx="3" fill={body} stroke={accent} /><rect x="10" y="12" width="12" height="24" rx="2" fill={detail} stroke={accent} /><rect x="48" y="14" width="16" height="20" rx="2" fill={detail} stroke={accent} /><circle cx="56" cy="24" r="6" fill={dark} stroke={accent} /><rect x="26" y="3" width="14" height="6" rx="1" fill={body} /><rect x="20" y="42" width="26" height="4" rx="1" fill={accent} opacity="0.6" /></>);
        case "arri_alexa_mini_lf":
            return svg(<><rect x="14" y="12" width="38" height="28" rx="4" fill={body} stroke={accent} /><circle cx="52" cy="26" r="10" fill={dark} stroke={accent} /><circle cx="52" cy="26" r="6" fill={detail} stroke={text} /><rect x="20" y="6" width="18" height="8" rx="1.5" fill={body} /><rect x="18" y="18" width="8" height="6" rx="1" fill={accent} opacity="0.3" /></>);
        case "red_komodo_6k":
        case "red_v_raptor_8k": {
            const raptor = profile.id === "red_v_raptor_8k";
            return svg(<><rect x="18" y="14" width={raptor ? 32 : 28} height="26" rx="2" fill={body} stroke={accent} /><circle cx={raptor ? 50 : 46} cy="27" r="9" fill={dark} stroke={accent} /><circle cx={raptor ? 50 : 46} cy="27" r="5" fill={detail} stroke={text} /><rect x="20" y="8" width="8" height="7" rx="1" fill={accent} opacity="0.85" /><text x="22" y="36" fontSize="6" fill={text} fontWeight="bold">RED</text></>);
        }
        case "sony_venice_2":
        case "sony_fx6":
            return svg(<><rect x="14" y="14" width="36" height="26" rx="3" fill={body} stroke={accent} /><circle cx="52" cy="27" r="9" fill={dark} stroke={accent} /><rect x="16" y="18" width="6" height="6" rx="1" fill={accent} opacity="0.5" /><rect x="22" y="8" width="16" height="8" rx="1.5" fill={body} /><text x="22" y="36" fontSize="5.5" fill={text}>SONY</text></>);
        case "blackmagic_ursa_12k":
            return svg(<><rect x="16" y="12" width="32" height="28" rx="2" fill={body} stroke={accent} /><circle cx="50" cy="26" r="10" fill={dark} stroke={accent} /><circle cx="50" cy="26" r="6" fill={detail} stroke={text} /><rect x="24" y="5" width="12" height="8" rx="1" fill={body} /><text x="18" y="35" fontSize="5" fill={accent} fontWeight="bold">URSA</text></>);
        case "canon_c500_mk2":
            return svg(<><rect x="16" y="12" width="34" height="28" rx="3" fill={body} stroke={accent} /><circle cx="50" cy="26" r="9" fill={dark} stroke={accent} /><rect x="18" y="16" width="10" height="5" rx="1" fill={accent} opacity="0.7" /><text x="20" y="36" fontSize="5.5" fill={text}>Canon</text></>);
        default:
            return svg(<><rect x="16" y="14" width="36" height="26" rx="3" fill={body} stroke={accent} /><circle cx="52" cy="27" r="9" fill={dark} stroke={accent} /></>);
    }
}

function LensVisual({ profile, theme }: { profile: LensProfile; theme: CanvasTheme }) {
    const rings = profile.id.startsWith("anamorphic") ? 4 : 3;
    return (
        <svg viewBox="0 0 88 56" className="h-7 w-full" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <rect x="8" y="17" width="68" height="24" rx="5" fill={profile.lensColor} stroke={theme.node.faint} />
            {Array.from({ length: rings }).map((_, index) => <rect key={index} x={18 + index * 14} y="17" width="5" height="24" fill={profile.ringColor} opacity="0.65" />)}
            <circle cx="72" cy="29" r="10" fill={theme.canvas.background} stroke={profile.ringColor} strokeWidth="2" />
            <circle cx="72" cy="29" r="5" fill={theme.node.panel} stroke={theme.node.faint} />
            {profile.id.startsWith("anamorphic") ? <ellipse cx="72" cy="29" rx="10" ry="4" fill="none" stroke={profile.ringColor} opacity="0.75" /> : null}
        </svg>
    );
}

