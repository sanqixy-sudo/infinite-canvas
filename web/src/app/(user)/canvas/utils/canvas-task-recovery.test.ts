import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// Execute the page's real reducers without mounting its browser-only editor.
const source = readFileSync(new URL("../[id]/canvas-client-page.tsx", import.meta.url), "utf8");
const file = ts.createSourceFile("canvas-client-page.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = new Set(["applyCanvasImageTaskUpdate", "applyCanvasAudioTaskUpdate", "canvasImageTaskURLs", "canvasTaskCompleted", "canvasTaskFailed", "parseCanvasTaskTime"]);
const functions = file.statements.filter((statement) => ts.isFunctionDeclaration(statement) && statement.name && names.has(statement.name.text));
assert.equal(functions.length, names.size);
const constants = file.statements.filter((statement) => ts.isVariableStatement(statement) && statement.declarationList.declarations.some((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text.startsWith("NODE_STATUS_")));
const script = ts.transpileModule([...constants, ...functions].map((statement) => statement.getText(file)).join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const reducers = runInNewContext(script + "\n({ image: applyCanvasImageTaskUpdate, audio: applyCanvasAudioTaskUpdate })");

for (const kind of ["image", "audio"]) {
    for (const status of ["loading", "stopping"]) {
        test(`${kind} 待核对响应结束 ${status}，刷新后保留原任务标识和提示`, () => {
            const original = [{ id: "node", metadata: { status, clientTaskId: "request", [`${kind}TaskId`]: "task" } }];
            const args = kind === "image" ? [1, { width: 320, height: 200 }, "request"] : [1, "request"];
            const result = reducers[kind](original, "node", { id: "task", status: "unknown" }, ...args);
            assert.equal(result[0].metadata.status, "error");
            assert.match(result[0].metadata.errorDetails, /待核对/);
            assert.equal(result[0].metadata[`${kind}TaskId`], "task");
            assert.equal(result[0].metadata.clientTaskId, "request");
            assert.equal(JSON.parse(JSON.stringify(result))[0].metadata.status, "error");
            assert.equal(original[0].metadata.status, status);
        });
    }
    test(`${kind} 已停止或新请求的节点拒绝旧任务响应`, () => {
        for (const metadata of [{ status: "stopped", clientTaskId: "request" }, { status: "loading", clientTaskId: "new-request" }]) {
            const nodes = [{ id: "node", metadata }];
            const args = kind === "image" ? [1, { width: 320, height: 200 }, "request"] : [1, "request"];
            assert.equal(reducers[kind](nodes, "node", { id: "old", status: "unknown" }, ...args), nodes);
        }
    });
}

test("音频成品已返回时采用成品，普通排队仍继续等待", () => {
    const nodes = [{ id: "node", metadata: { status: "loading" } }];
    const complete = reducers.audio(nodes, "node", { id: "task", status: "unknown", audio_url: "https://media.invalid/audio.mp3" }, 1);
    assert.equal(complete[0].metadata.status, "success");
    assert.equal(complete[0].metadata.content, "https://media.invalid/audio.mp3");
    const queued = reducers.audio(nodes, "node", { id: "task", status: "queued" }, 1);
    assert.equal(queued[0].metadata.status, "loading");
});
