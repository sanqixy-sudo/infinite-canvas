import assert from "node:assert/strict";
import { test } from "node:test";
import { CANVAS_AGENT_TOOLS, normalizeCanvasAgentAction } from "./canvas-agent-tools";

test("视频工具允许超过30秒的参数，由实际模型能力决定是否接受", () => {
    const action = normalizeCanvasAgentAction("generate_video", { prompt: "连续长镜头", sourceNodeIds: [], seconds: 60, size: "16:9" });
    assert.equal(action.arguments.seconds, 60);
    assert.equal(action.arguments.size, "16:9");
    const schema = CANVAS_AGENT_TOOLS.find((tool) => tool.function.name === "generate_video")!.function.parameters.properties.seconds;
    assert.equal((schema as { maximum: number }).maximum, 86400);
    assert.throws(() => normalizeCanvasAgentAction("generate_video", { prompt: "过长", sourceNodeIds: [], seconds: 86401 }), /86400/);
    assert.throws(() => normalizeCanvasAgentAction("generate_video", { prompt: "小数", sourceNodeIds: [], seconds: 6.5 }), /整数/);
});
