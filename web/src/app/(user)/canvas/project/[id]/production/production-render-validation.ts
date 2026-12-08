import { ApiError } from "@/services/api/request";
import type { ProductionDocument } from "../../../lib/production-types";

export function productionRenderSourceIssues(document: ProductionDocument, episodeId: string) {
    return document.shots.filter((shot) => shot.episodeId === episodeId).flatMap((shot) => {
        const kind = shot.selectedVideoCandidateId ? "video" : "image";
        const id = shot.selectedVideoCandidateId || shot.selectedImageCandidateId;
        const candidate = shot.candidates.find((item) => item.id === id && item.kind === kind);
        if (!candidate) return [`${shot.title}：尚未采用有效图片或视频`];
        if (!/^server:[^/:\\\x00\r\n]{1,128}$/.test(candidate.storageKey)) return [`${shot.title}：采用的${kind === "video" ? "视频" : "图片"}尚未转入账号`];
        return [];
    });
}

/** Network loss, proxy timeouts and malformed replies may follow an accepted request. */
export function isProductionRenderRejected(error: unknown) {
    return error instanceof ApiError && error.status >= 200 && error.status < 500 && error.status !== 408 && error.applicationCode !== undefined && error.applicationCode !== 0;
}
