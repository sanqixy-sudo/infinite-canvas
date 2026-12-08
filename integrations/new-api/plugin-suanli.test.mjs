// Business contract fixtures only. Never contacts New, Suanli or a paid model.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("./plugins/tasks/xiaomeng-suanli-seedance/0.1.1/plugin.js", import.meta.url), "utf8");
const plugin = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const mini = "特价sd2.0mini(301/4-15秒/720P)", fast = "004系列/sd2.0(fast933/5-15秒720P)";
const reference = (kind, i = 0) => ({ kind, role: "reference_" + kind, url: `https://media.example.com/${kind}-${i}` });
const request = (model = "my-mini") => ({ model, prompt: "雨后街道，镜头缓慢推进", billing_mode: "total_tokens", inputs: [], parameters: { resolution: "720p", ratio: "9:16", duration: 5, generateAudio: false, watermark: false } });
const context = (body = request(), upstreamModel = mini) => ({ model: body.model, upstreamModel, body: { kind: "json", value: body }, baseUrl: "https://suanli.example.com/v1/", apiKey: "fixture-only" });
const decode = (body = request(), upstreamModel = mini) => plugin.protocols.openai_video.decodeRequest(context(body, upstreamModel));
const submittedContext = (body = request(), upstreamModel = mini) => ({ ...context(body, upstreamModel), requestBody: decode(body, upstreamModel).requestBody });
const query = (upstreamModel = mini) => ({ model: "public-name", upstreamModel, taskId: "upstream-task", publicTaskId: "new-public", baseUrl: "https://suanli.example.com", apiKey: "fixture-only", state: { billingUnit: "call" } });
const render = (status, data) => plugin.protocols.openai_video.render({}, { task_id: "new-public", status, data });

test("one plugin declares both upstream models, bounded examples and per-call facts", () => {
  assert.deepEqual(plugin.meta.models, [mini, fast]);
  assert.ok(plugin.meta.key.length <= 30);
  assert.equal(plugin.meta.usageSchema.calls.unit, "count");
  assert.ok(plugin.meta.usageExamples.length <= 16);
  assert.ok(plugin.meta.usageExamples.every((e) => Object.keys(e.facts).join() === "calls"));
  assert.equal(Object.hasOwn(plugin.meta, "timeoutSeconds"), false);
  assert.deepEqual(plugin.meta.protocols[0].models, [mini, fast]);
});

test("New alias is retained for display/billing while upstream receives its mapped model", () => {
  for (const [alias, target] of [["my-mini", mini], ["电影Fast", fast]]) {
    const body = request(alias), ctx = submittedContext(body, target);
    assert.equal(decode(body, target).model, alias);
    const outgoing = plugin.buildSubmitRequest(ctx);
    assert.equal(outgoing.url, "https://suanli.example.com/v1/videos");
    assert.equal(outgoing.body.model, target);
    assert.equal(outgoing.rewriteModel, target);
    assert.equal(Object.hasOwn(outgoing, "model"), false);
    for (const key of ["billing_mode", "parameters", "inputs", "revision", "requestId"]) assert.equal(Object.hasOwn(outgoing.body, key), false);
    assert.equal(outgoing.headers.Authorization, "Bearer fixture-only");
  }
  assert.throws(() => decode(request(), "unknown-upstream"));
  assert.throws(() => plugin.protocols.openai_video.decodeRequest({ ...context(), model: "other-alias" }));
});

test("Mini 301 means 3 images, zero videos and one audio, without truncation", () => {
  const body = { ...request(), inputs: [reference("image", 0), reference("image", 1), reference("image", 2), reference("audio")] };
  const intent = decode(body);
  assert.deepEqual(intent.requestBody.images, body.inputs.slice(0, 3).map((i) => i.url));
  assert.deepEqual(intent.requestBody.audios, [body.inputs[3].url]);
  assert.deepEqual(intent.requestBody.videos, []);
  for (const extra of [reference("image", 3), reference("video"), reference("audio", 1)]) assert.throws(() => decode({ ...body, inputs: [...body.inputs, extra] }));
});

test("Fast 933 enforces each kind independently at 9 images / 3 videos / 3 audios", () => {
  const inputs = ["image", "video", "audio"].flatMap((kind, index) => Array.from({ length: [9, 3, 3][index] }, (_, i) => reference(kind, i)));
  const body = { ...request("my-fast"), inputs };
  const ctx = submittedContext(body, fast);
  const outgoing = plugin.buildSubmitRequest(ctx).body;
  assert.equal(outgoing.images.length, 9);
  assert.equal(outgoing.videos.length, 3);
  assert.equal(outgoing.audios.length, 3);
  assert.equal(Object.hasOwn(outgoing, "reference_videos"), false);
  for (const kind of ["image", "video", "audio"]) assert.throws(() => decode({ ...body, inputs: [...inputs, reference(kind, 99)] }, fast));
});

test("profiles keep distinct time bounds, 720p and documented portrait/landscape sizes", () => {
  for (const [model, lower] of [[mini, 4], [fast, 5]]) {
    for (const duration of [lower, 15]) assert.equal(decode({ ...request(), parameters: { ...request().parameters, duration } }, model).requestBody.seconds, duration);
    for (const duration of [lower - 1, 16, 5.5, "5"]) assert.throws(() => decode({ ...request(), parameters: { ...request().parameters, duration } }, model));
  }
  assert.equal(decode({ ...request(), parameters: { ...request().parameters, ratio: "16:9" } }).requestBody.size, "1280x720");
  assert.throws(() => decode({ ...request(), parameters: { ...request().parameters, resolution: "1080p" } }));
  assert.throws(() => decode({ ...request(), parameters: { ...request().parameters, ratio: "1:1" } }));
});

test("unsupported flags, roles and private input formats are rejected instead of silently dropped", () => {
  for (const key of ["generateAudio", "watermark"]) assert.throws(() => decode({ ...request(), parameters: { ...request().parameters, [key]: true } }));
  assert.throws(() => decode({ ...request(), inputs: [reference("audio")] }));
  for (const role of ["first_frame", "last_frame", "reference_video"]) assert.throws(() => decode({ ...request(), inputs: [{ ...reference("image"), role }] }));
  for (const url of ["blob:local", "data:image/png;base64,AAAA", "https://user:pass@example.com/a", "https://example.com/a#fragment"]) assert.throws(() => decode({ ...request(), inputs: [{ ...reference("image"), url }] }));
  assert.throws(() => decode({ ...request(), n: 2 }));
  assert.throws(() => decode({ ...request(), parameters: { ...request().parameters, seed: 1 } }));
  assert.throws(() => plugin.protocols.openai_video.decodeRequest({ ...context(), body: { kind: "multipart" } }));
});

test("standard upstream-format requests use the same mapping and limits", () => {
  const body = { model: "my-mini", prompt: "画面描述", images: ["https://media.example.com/a"], audios: ["https://media.example.com/b"], seconds: 6, size: "720x1280" };
  assert.equal(decode(body).requestBody.seconds, 6);
  assert.throws(() => decode({ ...body, videos: ["https://media.example.com/v"] }));
  assert.throws(() => decode({ ...body, reference_videos: [] }));
});

test("documented task_id is accepted and all queries use the persisted provider id", () => {
  const saved = plugin.parseSubmitResponse(submittedContext(), { body: { task_id: "upstream-task", status: "queued" } });
  assert.equal(saved.taskId, "upstream-task");
  assert.deepEqual(saved.state, { billingUnit: "call" });
  assert.equal(plugin.buildQueryRequest(query()).url, "https://suanli.example.com/v1/videos/upstream-task");
  assert.throws(() => plugin.parseSubmitResponse(submittedContext(), { body: {} }));
  assert.throws(() => plugin.parseSubmitResponse(submittedContext(), { body: { id: "one", task_id: "two" } }));
  assert.throws(() => plugin.parseTaskResult(query(), { task_id: "another", status: "queued" }));
});

test("one call is reserved and settled regardless of prompt, reference count or seconds", () => {
  for (const model of [mini, fast]) for (const seconds of [5, 15]) {
    const ctx = submittedContext({ ...request(), parameters: { ...request().parameters, duration: seconds } }, model);
    assert.deepEqual(plugin.extractUsage({ ...ctx, usagePurpose: "facts" }), { calls: 1 });
    assert.equal(plugin.extractUsage({ ...ctx, usagePurpose: "billing_ratios" }), null);
    const done = { task_id: "upstream-task", status: "completed", url: "https://media.example.com/result.mp4" };
    assert.equal(plugin.parseTaskResult(query(model), done).status, "SUCCESS");
    assert.deepEqual(plugin.extractUsageOnComplete(query(model), {}, done), { calls: 1 });
  }
  assert.deepEqual(plugin.extractUsageOnComplete(query(), {}, { status: "failed" }), { calls: 0 });
  assert.deepEqual(plugin.extractUsageOnComplete(query(), {}, { status: "in_progress" }), {});
  assert.throws(() => plugin.parseTaskResult({ ...query(), state: undefined }, { status: "completed", url: "https://media.example.com/a.mp4" }));
});

test("completion requires a usable result and never fabricates Token usage", () => {
  assert.equal(plugin.parseTaskResult(query(), { status: "completed" }).status, "IN_PROGRESS");
  assert.deepEqual(plugin.extractUsageOnComplete(query(), {}, { status: "completed" }), {});
  assert.equal(plugin.parseTaskResult(query(), { status: "mystery" }).status, "UNKNOWN");
  assert.throws(() => plugin.parseTaskResult(query(), { status: "completed", url: "https://media.example.com/a", video_url: "https://media.example.com/b" }));
  const output = render("SUCCESS", { status: "completed", video_url: "https://media.example.com/a" });
  assert.equal(output.generation_status, "succeeded");
  assert.deepEqual(output.usage, { calls: 1 });
  assert.equal(Object.hasOwn(output.usage, "total_tokens"), false);
  assert.equal(Object.hasOwn(output, "model"), false);
});

test("host timeout is uncertain; only an explicit upstream failure authorizes release", () => {
  const timeout = render("FAILURE", { status: "in_progress" });
  assert.equal(timeout.generation_status, "unknown");
  assert.equal(timeout.billing_status, "submission_unknown");
  assert.equal(timeout.usage, null);
  const failed = render("FAILURE", { status: "failed" });
  assert.equal(failed.generation_status, "failed");
  assert.equal(failed.billing_status, "not_billable");
  const completed = render("FAILURE", { status: "completed", url: "https://media.example.com/result.mp4" });
  assert.equal(completed.generation_status, "succeeded");
  assert.equal(completed.billing_status, "usage_available");
});

test("video protocol exports both required artifact driver hooks", () => {
  assert.equal(plugin.meta.version, "0.1.1");
  for (const hook of ["buildSubmitRequest", "parseSubmitResponse", "buildQueryRequest", "parseTaskResult", "listArtifacts", "buildContentRequest"]) assert.equal(typeof plugin[hook], "function", hook);
});

test("only a persisted successful video exposes a stable artifact, including older producer tasks", () => {
  const data = { task_id: "upstream-task", status: "completed", video_url: "https://cdn.example.com/result.mp4?signature=fixture" };
  const task = { taskId: "new-public", status: "SUCCESS", action: "text_to_video", producerVersion: "0.1.0", data };
  const before = JSON.stringify(task);
  assert.deepEqual(plugin.listArtifacts(task), [{ key: "video", type: "video" }]);
  assert.equal(JSON.stringify(task), before);
  for (const status of ["QUEUED", "IN_PROGRESS", "FAILURE"]) assert.deepEqual(plugin.listArtifacts({ ...task, status }), []);
  for (const data of [null, {}, { status: "completed" }, { status: "failed", url: "https://cdn.example.com/a" }]) assert.deepEqual(plugin.listArtifacts({ ...task, data }), []);
});

test("artifact proxy requests never forward channel or client credentials to the output CDN", () => {
  const url = "https://cdn.example.com/output.mp4?signature=fixture";
  for (const method of ["GET", "HEAD"]) {
    const ctx = { artifactKey: "video", upstreamTaskId: "upstream-task", data: { task_id: "upstream-task", status: "completed", url }, apiKey: "private-channel-key", authHeader: "Bearer private-channel-key", clientRequest: { method, headers: { Range: "bytes=0-1023", Authorization: "Bearer private-client-key" } } };
    assert.deepEqual(plugin.buildContentRequest(ctx), { url, method, credentialless: true });
  }
});

test("artifact reads reject invalid keys, methods, task identities and result URLs", () => {
  const ctx = { artifactKey: "video", upstreamTaskId: "upstream-task", data: { task_id: "upstream-task", status: "completed", url: "https://cdn.example.com/a.mp4" }, clientRequest: { method: "GET", headers: {} } };
  for (const override of [{ artifactKey: "audio" }, { clientRequest: { method: "POST" } }, { clientRequest: undefined }, { upstreamTaskId: "another-task" }, { data: { status: "completed" } }, { data: { status: "in_progress", url: ctx.data.url } }, { data: { status: "completed", url: "https://user:password@cdn.example.com/a" } }, { data: { status: "completed", url: ctx.data.url, video_url: "https://other.example.com/b" } }]) assert.throws(() => plugin.buildContentRequest({ ...ctx, ...override }));
});

test("native decoder works with the real host context before model mapping", () => {
  const body = request("custom-mini"), intent = plugin.native.create({ method: "POST", path: "/xiaomeng-suanli/v1/videos", params: {}, query: {}, body: { kind: "json", value: body } });
  assert.equal(intent.model, "custom-mini");
  const ctx = { ...context(body), requestBody: intent.requestBody };
  assert.equal(plugin.buildSubmitRequest(ctx).body.model, mini);
  assert.deepEqual(plugin.extractUsage({ ...ctx, usagePurpose: "facts" }), { calls: 1 });
  const invalid = { ...ctx, requestBody: { ...body, inputs: [reference("video")] } };
  assert.throws(() => plugin.buildSubmitRequest(invalid));
  assert.throws(() => plugin.extractUsage({ ...invalid, usagePurpose: "facts" }));
  assert.throws(() => plugin.native.create({ body: { kind: "json", value: {} } }));
});
