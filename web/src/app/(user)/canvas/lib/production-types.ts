export type ProductionAudioTrack = { role?: "dialogue" | "sfx" | "music"; id: string; shotId: string; storageKey: string; label: string; startSeconds: number; trimStartSeconds: number; durationSeconds: number; gain: number };
export type ProductionSubtitle = { id: string; shotId: string; startSeconds: number; endSeconds: number; text: string };
export type ProductionDeliveryEdit = { lockedTracks?: string[]; originalGain: number; burnSubtitles: boolean; audioTracks: ProductionAudioTrack[]; subtitles: ProductionSubtitle[] };
export type ProductionScriptElement = { id: string; type: "scene_heading" | "action" | "character" | "parenthetical" | "dialogue" | "transition" | "subtitle" | "note"; text: string; sceneId?: string; characterId?: string; extension?: string };
export type ProductionEpisode = { id: string; title: string; script: string; order: number; delivery?: ProductionDeliveryEdit; sourceChapterIds?: string[]; elements?: ProductionScriptElement[] };
export type ProductionChapterVersion = { id: string; title: string; summary: string; content: string; createdAt: string };
export type ProductionChapter = { id: string; volume?: string; title: string; summary: string; content: string; order: number; versions: ProductionChapterVersion[] };
export type ProductionStoryNote = { id: string; kind: "faction" | "lore" | "foreshadow"; title: string; content: string; status: "open" | "resolved" };
export type ProductionStoryRelation = { id: string; fromId: string; toId: string; label: string };
export type ProductionStory = { outline: string; world: string; rules?: string; state?: string; chapters: ProductionChapter[]; notes: ProductionStoryNote[]; relations: ProductionStoryRelation[] };
export type ProductionScene = { id: string; episodeId: string; title: string; description: string; order: number };
export type ProductionAssetKind = "character" | "scene" | "prop" | "voice" | "style";
export type ProductionReference = { canvasId: string; nodeId: string };
export type ProductionAsset = { id: string; kind: ProductionAssetKind; title: string; description: string; variantOf: string; references: ProductionReference[] };
export type ProductionCandidate = { id: string; title: string; kind: "image" | "video"; canvasId: string; nodeId: string; storageKey: string; content: string };
export type ProductionShot = {
    id: string; episodeId: string; sceneId: string; order: number; title: string;
    description: string; dialogue: string; camera: string; seconds: number; sourceStartSeconds?: number; assetIds: string[];
    canvasId: string; textNodeId: string; imageNodeId: string; videoNodeId: string; status: "draft" | "ready";
    candidates: ProductionCandidate[]; selectedImageCandidateId: string; selectedVideoCandidateId: string;
};
export type ProductionDocument = {
    id: string; workspaceId: string; title: string; synopsis: string; styleGuide: string;
    revision: number; createdAt: string; updatedAt: string;
    story?: ProductionStory;
    episodes: ProductionEpisode[]; scenes: ProductionScene[]; assets: ProductionAsset[]; shots: ProductionShot[];
};
export const productionAssetLabels: Record<ProductionAssetKind, string> = { character: "角色", scene: "场景", prop: "道具", voice: "声音", style: "风格" };
