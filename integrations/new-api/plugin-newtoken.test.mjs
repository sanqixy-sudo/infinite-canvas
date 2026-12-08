// Offline fixtures only: no upstream request, account mutation or paid generation.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("./plugins/tasks/xiaomeng-newtoken/0.3.1/plugin.js", import.meta.url), "utf8");
const plugin = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const fixture = async (name) => JSON.parse(await readFile(new URL("./fixtures/" + name + ".json", import.meta.url), "utf8"));
const request = await fixture("request-generic");
const pending = await fixture("video-task-pending-usage");
const decode = (body, extra = {}) => plugin.protocols.openai_video.decodeRequest({ protocol: "openai_video", operation: "create", method: "POST", path: "/v1/videos", params: {}, query: {}, stream: false, model: body?.model, body: { kind: "json", value: body }, ...extra });
const context = (requestBody) => ({ requestBody, baseUrl: "https://newtoken.example.com", apiKey: "fixture-only", model: requestBody.model, upstreamModel: requestBody.model });
const render = (task) => plugin.protocols.openai_video.render({ protocol: "openai_video", operation: "retrieve" }, task);

test("0.3.1 claims the host video protocol and retains native paths and bounded examples", () => {
  assert.equal(plugin.meta.version, "0.3.1");
  assert.equal(plugin.meta.key, "xiaomeng-newtoken");
  assert.deepEqual(plugin.meta.protocols, [{ name: "openai_video", models: plugin.meta.models }]);
  assert.deepEqual(plugin.meta.routes.map((route) => route.path), ["/xiaomeng-newtoken/api/v3/contents/generations/tasks", "/xiaomeng-newtoken/api/v3/contents/generations/tasks/:task_id"]);
  for (const examples of [plugin.meta.usageExamples, ...plugin.meta.usageProfiles.map((profile) => profile.examples)]) {
    assert.ok(examples.length <= 16);
    assert.ok(examples.every((item) => Array.from(item.label).length <= 48));
  }
});

test("gm Request JSON preserves input ordering and maps parameters without passing canvas controls", () => {
  const intent = decode({ ...request, requestId: "canvas-request", revision: "v1", variantId: "portrait" });
  assert.equal(intent.kind, "submit");
  assert.equal(intent.model, request.model);
  assert.equal(intent.action, "image_to_video");
  const outbound = plugin.buildSubmitRequest(context(intent.requestBody));
  assert.equal(outbound.url, "https://newtoken.example.com/api/v3/contents/generations/tasks");
  assert.deepEqual(outbound.body.content, [
    { type: "text", text: request.prompt },
    ...request.inputs.map(({ kind, url }) => ({ type: kind + "_url", [kind + "_url"]: { url }, role: "reference_" + kind })),
  ]);
  assert.equal(outbound.body.generate_audio, true);
  assert.equal(outbound.body.watermark, false);
  for (const key of ["billing_mode", "requestId", "revision", "variantId", "parameters", "inputs"]) assert.equal(Object.hasOwn(outbound.body, key), false);
  assert.equal(decode({ ...request, inputs: [] }).action, "text_to_video");
});

test("generic requests reject unknown keys, malformed bodies and implicit billing modes", () => {
  const invalid = [null, [], { ...request, prompt: 123 }, { ...request, billing_mode: undefined }, { ...request, billing_mode: "token" },
    { ...request, content: [] }, { ...request, seconds: 5 }, { ...request, parameters: null },
    { ...request, parameters: { ...request.parameters, seed: 42 } }, { ...request, inputs: null },
    { ...request, inputs: [{ ...request.inputs[0], size: 5 }] }, { ...request, requestId: 123 },
  ];
  for (const body of invalid) assert.throws(() => decode(body));
  assert.throws(() => decode(request, { body: { kind: "multipart", fields: {}, files: [] } }));
  assert.throws(() => decode(request, { model: "different" }));
  assert.throws(() => plugin.buildSubmitRequest({ ...context(decode(request).requestBody), upstreamModel: "another-provider-id" }));
});

test("all four generic models preserve fixed portrait and their individual duration limits", () => {
  for (const model of plugin.meta.models) {
    const max = model.includes("2-5") ? 30 : 15;
    assert.equal(decode({ ...request, model, parameters: { ...request.parameters, duration: max } }).requestBody.duration, max);
    for (const patch of [{ resolution: "1080p" }, { resolution: "720*1280" }, { ratio: "16:9" }, { duration: max + 1 }, { duration: 3 }, { duration: 5.5 }]) {
      assert.throws(() => decode({ ...request, model, parameters: { ...request.parameters, ...patch } }));
    }
  }
});

test("reference roles and first/last frame roles remain typed instead of flattened", () => {
  const images = ["first_frame", "last_frame"].map((role) => ({ ...request.inputs[0], role }));
  assert.deepEqual(decode({ ...request, inputs: images }).requestBody.content.slice(1).map((input) => input.role), ["first_frame", "last_frame"]);
  for (const role of [undefined, "", "reference", "reference_image"]) {
    assert.equal(decode({ ...request, inputs: [{ ...request.inputs[0], role }] }).requestBody.content[1].role, "reference_image");
  }
  for (const input of [{ ...request.inputs[0], role: "reference_video" }, { ...request.inputs[1], role: "first_frame" }, { ...request.inputs[0], kind: "document" }, { ...request.inputs[0], url: "blob:local-image" }]) {
    assert.throws(() => decode({ ...request, inputs: [input] }));
  }
  assert.throws(() => decode({ ...request, inputs: [...images, request.inputs[1]] }));
});

test("generic input counts reject excess without truncating and 2.5 pins reference mode", () => {
  for (const model of plugin.meta.models) {
    const limits = model.includes("2-5") ? [30, 10, 10] : [9, 3, 3];
    const inputs = request.inputs.flatMap((input, i) => Array.from({ length: limits[i] }, () => input));
    const body = decode({ ...request, model, inputs }).requestBody;
    assert.equal(body.content.length, inputs.length + 1);
    if (model.includes("2-5")) assert.equal(body.omni_reference_task_type, "reference");
    for (const input of request.inputs) assert.throws(() => decode({ ...request, model, inputs: [...inputs, input] }));
  }
  assert.throws(() => decode({ ...request, inputs: [request.inputs[2]] }));
  assert.equal(decode({ ...request, model: "doubao-seedance-2-5-260628", inputs: [request.inputs[2]] }).requestBody.content.length, 2);
});

test("generic split mode retains reservation, private state, actual usage and query id", async () => {
  const ctx = context(decode({ ...request, billing_mode: "input_output_tokens" }).requestBody);
  const facts = plugin.extractUsage(ctx);
  assert.equal(facts.input_tokens, 250000);
  assert.equal(facts.output_tokens, 250000);
  assert.equal(facts.tokens, 0);
  const submitted = plugin.parseSubmitResponse(ctx, { statusCode: 200, headers: {}, body: await fixture("created") });
  assert.deepEqual(submitted.state, { billing_mode: "input_output_tokens" });
  const query = { ...ctx, requestBody: undefined, state: submitted.state, taskId: submitted.taskId, publicTaskId: "public-task" };
  assert.ok(plugin.buildQueryRequest(query).url.endsWith("/" + submitted.taskId));
  const body = await fixture("succeeded-split");
  assert.equal(plugin.parseTaskResult(query, body).status, "SUCCESS");
  assert.deepEqual(plugin.extractUsageOnComplete(query, {}, body), { billing_mode: "input_output_tokens", tokens: 0, input_tokens: body.usage.input_tokens, output_tokens: body.usage.output_tokens });
});

test("video renderer exposes raw usage and keeps successful media through host status overwrites", async () => {
  for (const hostStatus of ["IN_PROGRESS", "FAILURE"]) {
    const extensions = render({ ...pending, status: hostStatus, fail_reason: "host timeout" });
    const hostResponse = { ...extensions, id: pending.task_id, object: "video", model: request.model, status: hostStatus === "FAILURE" ? "failed" : "in_progress", progress: 99 };
    assert.equal(hostResponse.generation_status, "succeeded");
    assert.equal(hostResponse.billing_status, "pending_usage");
    assert.equal(hostResponse.video_url, pending.data.content.video_url);
    assert.equal(hostResponse.usage, null);
    assert.equal(hostResponse.error, undefined);
    assert.equal(Object.hasOwn(extensions, "id"), false);
    assert.equal(Object.hasOwn(extensions, "task_id"), false);
    assert.equal(Object.hasOwn(extensions, "doubao-id"), false);
  }
  const body = await fixture("succeeded-split");
  const result = render({ ...pending, status: "SUCCESS", data: body });
  assert.equal(result.billing_status, "usage_available");
  assert.deepEqual(result.usage, body.usage);
});

test("only explicit upstream failure without usage is not billable; host failures stay uncertain", () => {
  const explicit = { ...pending, status: "FAILURE", data: { status: "failed", error: { message: "rejected" } } };
  assert.equal(render(explicit).billing_status, "not_billable");
  assert.equal(render(explicit).generation_status, "failed");
  assert.equal(render({ ...explicit, data: { status: "queued" } }).billing_status, "pending_usage");
  for (const usage of [{}, { total_tokens: "40" }, { input_tokens: 10 }]) assert.equal(render({ ...explicit, data: { ...explicit.data, usage } }).billing_status, "pending_usage");
  for (const usage of [{ total_tokens: 400000 }, { input_tokens: 0, output_tokens: 0 }]) {
    const result = render({ ...explicit, data: { ...explicit.data, usage } });
    assert.equal(result.billing_status, "usage_available");
    assert.deepEqual(result.usage, usage);
  }
});

test("host failure cannot replace upstream processing and unknown upstream states remain unknown", () => {
  for (const [rawStatus, expected] of [["processing", "processing"], ["running", "processing"], ["pending", "queued"], ["queued", "queued"], ["new-vendor-state", "unknown"], ["__proto__", "unknown"], [null, "unknown"]]) {
    const result = render({ ...pending, status: "FAILURE", data: { status: rawStatus } });
    assert.equal(result.generation_status, expected);
    assert.equal(result.billing_status, "pending_usage");
  }
  assert.equal(render({ ...pending, status: "QUEUED", data: {} }).generation_status, "queued");
});

test("upstream expired and cancelled normalize to failed even before host status catches up", () => {
  for (const status of ["expired", "cancelled"]) {
    const result = render({ ...pending, status: "IN_PROGRESS", data: { status, error: { message: status } } });
    assert.equal(result.generation_status, "failed");
    assert.equal(result.billing_status, "not_billable");
    assert.equal(result.error.message, status);
  }
});

test("response duration comes only from a positive integer in a successful upstream snapshot", async () => {
  const data = await fixture("succeeded");
  assert.equal(render({ ...pending, status: "SUCCESS", data }).duration, 6);
  assert.equal(render({ ...pending, data: { ...data, usage: null } }).duration, 6);
  for (const duration of [undefined, null, "6", 0, -1, 5.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(Object.hasOwn(render({ ...pending, data: { ...data, duration } }), "duration"), false);
  }
  assert.equal(Object.hasOwn(render({ ...pending, data: { status: "processing", duration: 6 } }), "duration"), false);
});

test("missing or inconsistent split facts never become final token usage", () => {
  const ctx = { state: { billing_mode: "input_output_tokens" } };
  for (const usage of [null, {}, { total_tokens: 200 }, { input_tokens: 1 }, { input_tokens: 1, output_tokens: 2, total_tokens: 4 }]) {
    const body = { ...pending.data, usage };
    assert.equal(plugin.parseTaskResult(ctx, body).status, "IN_PROGRESS");
    assert.throws(() => plugin.extractUsageOnComplete(ctx, {}, body));
    assert.deepEqual(render({ ...pending, data: body }).usage, usage);
  }
});

test("legacy native create/status still use public IDs and strict total-token facts", async () => {
  const legacy = await fixture("request");
  const intent = plugin.native.createTask({ body: { kind: "json", value: legacy } });
  assert.equal(plugin.buildSubmitRequest(context(intent.requestBody)).body.seed, 0);
  assert.equal(plugin.extractUsage(context(intent.requestBody)).tokens, 500000);
  const body = await fixture("succeeded");
  const result = plugin.native.taskStatus({}, { task_id: "public-task", status: "SUCCESS", data: body });
  assert.equal(result.id, "public-task");
  assert.deepEqual(result.usage, body.usage);
  assert.deepEqual(plugin.native.taskCreated({}, { task_id: "public-task" }), { id: "public-task" });
});

test("only settled successful videos expose the stable video artifact", async () => {
  const data = await fixture("succeeded");
  assert.deepEqual(plugin.listArtifacts({ status: "SUCCESS", data, producerVersion: "0.3.0" }), [{ key: "video", type: "video" }]);
  for (const status of ["IN_PROGRESS", "FAILURE", "QUEUED"]) assert.deepEqual(plugin.listArtifacts({ status, data }), []);
  for (const content of [undefined, {}, { video_url: "blob:preview" }, { video_url: "https://cdn.example.com/a b" }, { video_url: "https://cdn.example.com\\result.mp4" }]) {
    const body = { ...data, content };
    assert.deepEqual(plugin.listArtifacts({ status: "SUCCESS", data: body }), []);
    assert.equal(plugin.parseTaskResult({ state: { billing_mode: "total_tokens" } }, body).status, "IN_PROGRESS");
  }
});

test("content GET and HEAD use persisted vendor identity without leaking keys or browser headers", async () => {
  const data = await fixture("succeeded");
  for (const method of ["GET", "HEAD"]) {
    const ctx = { artifactKey: "video", upstreamTaskId: data.id, data, apiKey: "private-channel-fixture", authHeader: "Bearer private-channel-fixture", clientRequest: { method, headers: { Range: "bytes=0-9", Authorization: "Bearer private-browser-fixture" } } };
    assert.deepEqual(plugin.buildContentRequest(ctx), { url: data.content.video_url, method, credentialless: true });
    assert.throws(() => plugin.buildContentRequest({ ...ctx, upstreamTaskId: "wrong-task" }));
    assert.throws(() => plugin.buildContentRequest({ ...ctx, artifactKey: "audio" }));
    assert.throws(() => plugin.buildContentRequest({ ...ctx, clientRequest: { method: "POST" } }));
    assert.throws(() => plugin.buildContentRequest({ ...ctx, data: { ...data, status: "processing" } }));
  }
});
