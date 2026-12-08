import { nanoid } from "nanoid";
import type { ProductionDocument } from "@/app/(user)/canvas/lib/production-types";
import { productionWritingPrompt, type ProductionWritingDraft, type WritingAction } from "@/app/(user)/canvas/utils/production-story";
import { channelProtocolForConfig, type AiConfig } from "@/stores/use-config-store";
import type { AdminModelCost } from "./admin";
import { requestCanvasAgentTurn } from "./canvas-agent";
import { requireCloudModelAccess } from "./cloud-model-access";
import { productionBreakdownPrice } from "./production-breakdown";

export async function requestProductionWriting(input: { document: ProductionDocument; chapterId: string; action: WritingAction; instructions: string; config: AiConfig; prices: AdminModelCost[]; signal: AbortSignal }): Promise<ProductionWritingDraft> {
    requireCloudModelAccess(input.config);
    productionBreakdownPrice(input.config, input.prices);
    const prompt = productionWritingPrompt(input.document, input.chapterId, input.action, input.instructions);
    const result = await requestCanvasAgentTurn({ config: { ...input.config, model: input.config.textModel, apiMode: channelProtocolForConfig(input.config) === "gemini" ? "chat" : input.config.apiMode, count: "1" }, systemPrompt: prompt.system, messages: [{ role: "user", content: prompt.user }], tools: [], toolMode: "prompt-json", signal: input.signal });
    if (result.toolCalls.length || result.toolError) throw new Error("模型返回了不允许执行的工具调用，本次未写入作品");
    const text = result.content.trim();
    if (!text || text.length > 20000) throw new Error("模型未返回有效正文，或超过 20000 字；本次未写入作品");
    return { id: nanoid(), action: input.action, chapterId: input.chapterId, sourceSnapshot: prompt.sourceSnapshot, text };
}
