// Adapted from Reveric lib/shared/services/editing/commands.dart.
// Copyright (c) 2026 looplj and contributors. AGPL-3.0 + NOTICES.
// Changes: magnetic shot sequence, existing account audio/subtitles, 24 fps audio edits.
import { nanoid } from "nanoid";
import type { ProductionDocument, ProductionShot } from "../lib/production-types";
import { emptyProductionDelivery, productionShotTimings } from "./production-delivery-edit";

export const timelineRoles = { main: "画面主轨", dialogue: "对白", sfx: "音效", music: "音乐", subtitle: "字幕" } as const;
export type TimelineRole = keyof typeof timelineRoles;
export type TimelineClip = { id: string; role: TimelineRole; title: string; start: number; duration: number; sourceStart: number };
const frame = (value: number) => Math.round(value * 24) / 24;

export function timelineClips(doc: ProductionDocument, episodeId: string): TimelineClip[] {
    const delivery = doc.episodes.find((episode) => episode.id === episodeId)?.delivery || emptyProductionDelivery();
    return [...productionShotTimings(doc, episodeId).map(({ shot, start }) => ({ id: shot.id, role: "main" as const, title: shot.title, start, duration: shot.seconds, sourceStart: shot.sourceStartSeconds || 0 })), ...delivery.audioTracks.map((track) => ({ id: track.id, role: track.role || "music" as const, title: track.label, start: track.startSeconds, duration: track.durationSeconds, sourceStart: track.trimStartSeconds })), ...delivery.subtitles.map((cue) => ({ id: cue.id, role: "subtitle" as const, title: cue.text, start: cue.startSeconds, duration: cue.endSeconds - cue.startSeconds, sourceStart: 0 }))];
}

/** Apply to all editing entrances, so a locked lane cannot change via the form below it. */
export function enforceTimelineLocks(before: ProductionDocument, after: ProductionDocument) {
    for (const episode of before.episodes) {
        const next = after.episodes.find((item) => item.id === episode.id);
        for (const role of episode.delivery?.lockedTracks || []) {
            // An explicit unlock is its own ordinary edit.
            if (next && !next.delivery?.lockedTracks?.includes(role)) continue;
            const signature = (doc: ProductionDocument) => {
                const value = doc.episodes.find((item) => item.id === episode.id)?.delivery || emptyProductionDelivery();
                if (role === "main") return productionShotTimings(doc, episode.id).map(({ shot }) => ({ id: shot.id, seconds: shot.seconds, sourceStart: shot.sourceStartSeconds || 0 }));
                if (role === "subtitle") return value.subtitles;
                return value.audioTracks.filter((track) => (track.role || "music") === role);
            };
            if (JSON.stringify(signature(before)) !== JSON.stringify(signature(after))) throw new Error(`请先解锁「${timelineRoles[role as TimelineRole]}」轨道`);
        }
    }
}

export function editTimelineClip(doc: ProductionDocument, episodeId: string, id: string, patch: { start?: number; duration?: number; sourceStart?: number; role?: TimelineRole }) {
    const clip = timelineClips(doc, episodeId).find((item) => item.id === id);
    if (!clip) throw new Error("片段已不存在");
    const value = { ...clip, ...patch }, role = value.role;
    if (![value.start, value.duration, value.sourceStart].every(Number.isFinite) || value.start < 0 || value.duration <= 0 || value.sourceStart < 0 || value.sourceStart > 3600 || !Object.hasOwn(timelineRoles, role)) throw new Error("片段位置或时长无效");
    const next = structuredClone(doc), episode = next.episodes.find((item) => item.id === episodeId)!;
    const delivery = episode.delivery ||= emptyProductionDelivery();
    if (clip.role === "main") {
        if (role !== "main" || value.start !== clip.start || !Number.isInteger(value.duration) || value.duration > 60) throw new Error("画面主轨按镜头连续排列，时长须为 1–60 秒的整数");
        next.shots = next.shots.map((shot) => shot.id === id ? { ...shot, seconds: value.duration, sourceStartSeconds: frame(value.sourceStart) } : shot);
    } else {
        if (value.start + value.duration > 300.001 || value.sourceStart + value.duration > 3600) throw new Error("片段超过 300 秒时间线或源文件截取范围");
        if (clip.role === "subtitle") {
            if (role !== "subtitle") throw new Error("字幕只能放在字幕轨道");
            delivery.subtitles = delivery.subtitles.map((cue) => cue.id === id ? { ...cue, startSeconds: frame(value.start), endSeconds: frame(value.start + value.duration) } : cue);
        } else {
            if (!["dialogue", "sfx", "music"].includes(role)) throw new Error("音频只能放在对白、音效或音乐轨道");
            delivery.audioTracks = delivery.audioTracks.map((track) => track.id === id ? { ...track, role: role as "music", startSeconds: frame(value.start), trimStartSeconds: frame(value.sourceStart), durationSeconds: frame(value.duration) } : track);
        }
    }
    if (value.duration < 1 / 24) throw new Error("片段至少保留一帧");
    enforceTimelineLocks(doc, next); return next;
}

export function reorderTimelineMain(doc: ProductionDocument, episodeId: string, id: string, at: number) {
    const ordered = productionShotTimings(doc, episodeId).map((row) => row.shot), from = ordered.findIndex((shot) => shot.id === id);
    if (from < 0 || at < 0 || at >= ordered.length || !Number.isInteger(at)) throw new Error("镜头目标位置无效");
    ordered.splice(at, 0, ordered.splice(from, 1)[0]);
    const order = new Map(ordered.map((shot, index) => [shot.id, index]));
    const next = { ...doc, shots: doc.shots.map((shot) => order.has(shot.id) ? { ...shot, order: order.get(shot.id)! } : shot) };
    enforceTimelineLocks(doc, next); return next;
}

export function splitTimelineClip(doc: ProductionDocument, episodeId: string, id: string, seconds: number) {
    const clip = timelineClips(doc, episodeId).find((item) => item.id === id);
    if (!clip || !Number.isFinite(seconds)) throw new Error("分割位置无效");
    const at = clip.role === "main" ? Math.round(seconds) : frame(seconds);
    if (at <= 0 || at >= clip.duration) throw new Error("分割位置须在片段内部");
    const next = structuredClone(doc), episode = next.episodes.find((item) => item.id === episodeId)!, newId = nanoid();
    const delivery = episode.delivery ||= emptyProductionDelivery();
    if (clip.role === "main") {
        if (next.shots.length >= 500) throw new Error("镜头数量已达上限");
        const original = next.shots.find((shot) => shot.id === id)!, candidates = new Map(original.candidates.map((candidate) => [candidate.id, nanoid()]));
        if ((original.sourceStartSeconds || 0) + at > 3600 || next.shots.reduce((sum, shot) => sum + shot.candidates.length, 0) + original.candidates.length > 1000) throw new Error("分割后超过源起点或候选数量上限");
        const right: ProductionShot = { ...original, id: newId, title: `${original.title.slice(0, 170)} · 后段`, seconds: original.seconds - at, sourceStartSeconds: (original.sourceStartSeconds || 0) + at, canvasId: "", textNodeId: "", imageNodeId: "", videoNodeId: "", status: "draft", candidates: original.candidates.map((candidate) => ({ ...candidate, id: candidates.get(candidate.id)! })), selectedImageCandidateId: candidates.get(original.selectedImageCandidateId) || "", selectedVideoCandidateId: candidates.get(original.selectedVideoCandidateId) || "" };
        original.seconds = at;
        const ordered = productionShotTimings(next, episodeId).map((row) => row.shot); ordered.splice(ordered.findIndex((shot) => shot.id === id) + 1, 0, right);
        const order = new Map(ordered.map((shot, index) => [shot.id, index])); next.shots.push(right); next.shots = next.shots.map((shot) => order.has(shot.id) ? { ...shot, order: order.get(shot.id)! } : shot);
    } else if (clip.role === "subtitle") {
        if (delivery.subtitles.length >= 500) throw new Error("字幕数量已达上限");
        const cue = delivery.subtitles.find((item) => item.id === id)!; delivery.subtitles.push({ ...cue, id: newId, startSeconds: cue.startSeconds + at }); cue.endSeconds = cue.startSeconds + at;
    } else {
        if (delivery.audioTracks.length >= 64) throw new Error("音轨数量已达上限");
        const track = delivery.audioTracks.find((item) => item.id === id)!; delivery.audioTracks.push({ ...track, id: newId, startSeconds: track.startSeconds + at, trimStartSeconds: track.trimStartSeconds + at, durationSeconds: track.durationSeconds - at }); track.durationSeconds = at;
    }
    enforceTimelineLocks(doc, next); return next;
}

export function removeTimelineClip(doc: ProductionDocument, episodeId: string, id: string) {
    const clip = timelineClips(doc, episodeId).find((item) => item.id === id);
    if (!clip) throw new Error("片段已不存在");
    const next = structuredClone(doc), episode = next.episodes.find((item) => item.id === episodeId)!, delivery = episode.delivery ||= emptyProductionDelivery();
    if (clip.role === "main") { next.shots = next.shots.filter((shot) => shot.id !== id); delivery.audioTracks = delivery.audioTracks.map((track) => track.shotId === id ? { ...track, shotId: "" } : track); delivery.subtitles = delivery.subtitles.map((cue) => cue.shotId === id ? { ...cue, shotId: "" } : cue); }
    else if (clip.role === "subtitle") delivery.subtitles = delivery.subtitles.filter((cue) => cue.id !== id);
    else delivery.audioTracks = delivery.audioTracks.filter((track) => track.id !== id);
    enforceTimelineLocks(doc, next); return next;
}
