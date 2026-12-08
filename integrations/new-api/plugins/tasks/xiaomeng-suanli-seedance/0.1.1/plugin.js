// SPDX-License-Identifier: Apache-2.0
// Xiaomeng canvas -> New API task plugin -> Suanli /v1/videos.
// Prices belong to New's administrator settings; usage is one successful task.
// New owns the total task-age timeout; TASK_TIMEOUT_MINUTES=100 is not an idle timeout.
const MODELS = {
  "特价sd2.0mini(301/4-15秒/720P)": { images: 3, videos: 0, audios: 1, minSeconds: 4 },
  "004系列/sd2.0(fast933/5-15秒720P)": { images: 9, videos: 3, audios: 3, minSeconds: 5 },
};
const SIZES = { "9:16": "720x1280", "16:9": "1280x720" };
const PREFIX = "/xiaomeng-suanli";
const USAGE = { calls: { type: "number", unit: "count", description: { en: "Video generation unit price", zh: "视频生成单价" } } };

export const meta = {
  apiVersion: 1,
  key: "xiaomeng-suanli-seedance",
  name: "小盟 · 算力 AI Seedance 按次",
  version: "0.1.1",
  author: { name: "小盟视频工作台" },
  icon: "Doubao.Color",
  description: { en: "Canvas and OpenAI-style video requests, mapped model identities and per-call billing", zh: "Mini 301 与 Fast 933，720p、模型映射、统一视频转换和按次计费" },
  models: Object.keys(MODELS),
  fetchMode: "per_task",
  protocols: [{ name: "openai_video", models: Object.keys(MODELS) }],
  routes: [
    { method: "POST", path: PREFIX + "/v1/videos", type: "submit", decode: "create", render: "created" },
    { method: "GET", path: PREFIX + "/v1/videos/:task_id", type: "query", render: "retrieve" },
  ],
  usageSchema: USAGE,
  usageExamples: [{ label: "提交预扣 · 1 次", facts: { calls: 1 } }, { label: "成功结算 · 1 次", facts: { calls: 1 } }, { label: "明确失败 · 0 次", facts: { calls: 0 } }],
};

const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const text = (v) => typeof v === "string" ? v.trim() : "";
function keys(value, allowed, label) {
  if (!object(value)) throw new Error(label + "须为 JSON 对象");
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(label + "不支持字段 " + key);
}
function profile(ctx) {
  const id = text(ctx.upstreamModel) || text(ctx.model);
  if (!Object.prototype.hasOwnProperty.call(MODELS, id)) throw new Error("请将对外模型映射到此插件声明的 Mini 301 或 Fast 933 上游 ID");
  return { id: id, caps: MODELS[id] };
}
function inputURL(value) {
  if (!text(value) || !/^https?:\/\/[^/\s\\?#@]+(?:[/?][^\s\\#]*)?$/i.test(value)) throw new Error("参考素材须为无账号密码和 fragment 的 HTTP(S) 直链");
  return value;
}
function urls(value, label) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(label + "须为数组");
  return value.map((item) => inputURL(item));
}
function normalize(ctx, body) {
  keys(body, ["model", "prompt", "images", "videos", "audios", "seconds", "size"], "视频请求");
  if (!text(body.model) || body.model !== ctx.model) throw new Error("请求模型与 New 解析的对外模型不一致");
  const p = profile(ctx);
  if (!text(body.prompt) || body.prompt.length > 32000) throw new Error("提示词不能为空或过长");
  if (!Number.isInteger(body.seconds) || body.seconds < p.caps.minSeconds || body.seconds > 15) throw new Error("当前模型支持 " + p.caps.minSeconds + "–15 秒整数时长");
  if (!Object.values(SIZES).includes(body.size)) throw new Error("本插件只开放文档示例的 720x1280 与 1280x720");
  const images = urls(body.images, "images"), videos = urls(body.videos, "videos"), audios = urls(body.audios, "audios");
  if (images.length > p.caps.images || videos.length > p.caps.videos || audios.length > p.caps.audios) throw new Error("当前模型最多 " + p.caps.images + " 图、" + p.caps.videos + " 视频、" + p.caps.audios + " 音频；不截断超限素材");
  if (audios.length && !images.length && !videos.length) throw new Error("当前接入不开放仅音频参考，请搭配图片或视频");
  return { model: body.model, prompt: body.prompt, images: images, videos: videos, audios: audios, seconds: body.seconds, size: body.size };
}
function decode(ctx) {
  if (!ctx.body || ctx.body.kind !== "json") throw new Error("此插件仅接受 JSON 请求");
  const req = ctx.body.value;
  let body;
  if (object(req) && (Object.prototype.hasOwnProperty.call(req, "parameters") || Object.prototype.hasOwnProperty.call(req, "inputs"))) {
    keys(req, ["model", "prompt", "inputs", "parameters", "billing_mode", "requestId", "revision", "variantId"], "画布请求");
    if (req.model !== ctx.model) throw new Error("画布模型与 New 对外模型不一致");
    if (req.billing_mode !== undefined && req.billing_mode !== "total_tokens") throw new Error("此模型按次收费，画布出站须使用按次销售对应的 total_tokens 占位模式");
    keys(req.parameters, ["resolution", "ratio", "duration", "generateAudio", "watermark"], "parameters");
    if (req.parameters.resolution !== "720p") throw new Error("仅支持 720p");
    if (!Object.prototype.hasOwnProperty.call(SIZES, req.parameters.ratio)) throw new Error("当前接入只支持 9:16 或 16:9");
    for (const flag of ["generateAudio", "watermark"]) if (req.parameters[flag] !== undefined && req.parameters[flag] !== false) throw new Error("上游文档未定义独立的 " + flag + " 开关，本插件不接受开启");
    if (!Array.isArray(req.inputs)) throw new Error("inputs 必须是数组，无素材时传 []");
    body = { model: req.model, prompt: req.prompt, images: [], videos: [], audios: [], seconds: req.parameters.duration, size: SIZES[req.parameters.ratio] };
    for (const input of req.inputs) {
      keys(input, ["kind", "url", "role"], "素材");
      if (!["image", "video", "audio"].includes(input.kind)) throw new Error("素材类型仅支持 image/video/audio");
      if (input.role !== undefined && input.role !== "" && input.role !== "reference" && input.role !== "reference_" + input.kind) throw new Error("此接入仅支持普通参考素材，不支持首尾帧角色");
      body[{ image: "images", video: "videos", audio: "audios" }[input.kind]].push(input.url);
    }
  } else body = req;
  body = normalize(ctx, body);
  return { kind: "submit", model: ctx.model, action: body.images.length || body.videos.length || body.audios.length ? "image_to_video" : "text_to_video", requestBody: body };
}
function endpoint(ctx) {
  const base = text(ctx.baseUrl).replace(/\/+$/, "").replace(/\/v1$/, "");
  if (!/^https?:\/\/[^\s?#@]+$/i.test(base)) throw new Error("请填写无账号密码、查询参数和 fragment 的上游接口根地址");
  return base + "/v1/videos";
}
function headers(ctx) {
  return { "Content-Type": "application/json", Accept: "application/json", Authorization: ctx.authHeader || "Bearer " + ctx.apiKey };
}
function taskID(body) {
  const id = text(body && body.id), task = text(body && body.task_id);
  if (id && task && id !== task) throw new Error("上游 id 与 task_id 冲突，请核对任务，禁止重复提交");
  const value = id || task;
  if (!value || value.length > 256) throw new Error("上游未返回有效任务 ID，请核对原任务，禁止重复提交");
  return value;
}
function resultURL(body) {
  const url = text(body.url), video = text(body.video_url);
  if (url && video && url !== video) throw new Error("上游结果 URL 冲突，请核对");
  return url || video ? inputURL(url || video) : "";
}
function checkResult(ctx, body) {
  if (!object(body)) throw new Error("上游任务响应须为 JSON 对象");
  if ((text(body.id) || text(body.task_id)) && taskID(body) !== ctx.taskId) throw new Error("上游任务 ID 与当前查询不一致");
  if (body.model !== undefined && body.model !== profile(ctx).id) throw new Error("上游任务模型与冻结型号不一致");
}
function presentation(task) {
  const raw = object(task.data) ? task.data : {};
  const statuses = { queued: "queued", in_progress: "processing", completed: "succeeded", failed: "failed" };
  const output = { generation_status: statuses[raw.status] || "unknown", billing_status: "pending", usage: null };
  if (raw.status === "completed") {
    const url = resultURL(raw);
    output.generation_status = url ? "succeeded" : "processing";
    output.billing_status = url ? "usage_available" : "pending_usage";
    if (url) { output.video_url = url; output.usage = { calls: 1 }; }
  } else if (raw.status === "failed") {
    output.billing_status = "not_billable";
    output.error = { message: "上游明确返回视频生成失败" };
  }
  if (task.status === "FAILURE" && raw.status !== "failed" && output.generation_status !== "succeeded") {
    output.generation_status = "unknown";
    output.billing_status = "submission_unknown";
    output.notice = "New 已结束查询，但上游生成结果未确认；保留画布预扣，请核对原任务，不要重复生成";
  }
  return output;
}

export const protocols = { openai_video: { decodeRequest: decode, render(ctx, task) { return presentation(task); } } };
export const native = {
  create(ctx) {
    if (!ctx.body || ctx.body.kind !== "json" || !object(ctx.body.value) || !text(ctx.body.value.model)) throw new Error("原生视频请求须为包含 model 的 JSON 对象");
    const body = ctx.body.value;
    const references = [body.inputs, body.images, body.videos, body.audios].some((value) => Array.isArray(value) && value.length);
    // Native decoding precedes channel mapping. Validate the mapped profile in driver hooks.
    return { kind: "submit", model: body.model, action: references ? "image_to_video" : "text_to_video", requestBody: body };
  },
  created(ctx, task) { return { id: task.task_id, status: "queued" }; },
  retrieve(ctx, task) { return Object.assign({ id: task.task_id }, presentation(task)); },
  error(ctx, error) { return { error: { code: error.code, message: error.message } }; },
};

// Part 2: same public model identity, independently mapped upstream identity.
export function buildSubmitRequest(ctx) {
  const body = decode({ ...ctx, body: { kind: "json", value: ctx.requestBody } }).requestBody, p = profile(ctx);
  const outbound = { model: p.id, prompt: body.prompt, seconds: body.seconds, size: body.size };
  for (const key of ["images", "videos", "audios"]) if (body[key].length) outbound[key] = body[key];
  return { url: endpoint(ctx), method: "POST", headers: headers(ctx), body: outbound, rewriteModel: p.id };
}
export function parseSubmitResponse(ctx, response) {
  if (!object(response.body) || response.body.error) throw new Error("上游未返回有效任务，请核对原记录，不要重复提交");
  return { taskId: taskID(response.body), taskData: response.body, state: { billingUnit: "call" } };
}
export function buildQueryRequest(ctx) {
  if (!text(ctx.taskId)) throw new Error("缺少上游任务 ID");
  return { url: endpoint(ctx) + "/" + encodeURIComponent(ctx.taskId), method: "GET", headers: headers(ctx) };
}
export function parseTaskResult(ctx, body) {
  checkResult(ctx, body);
  if (!object(ctx.state) || ctx.state.billingUnit !== "call") throw new Error("任务缺少已持久化的按次计费状态");
  switch (body.status) {
    case "queued": return { status: "QUEUED", progress: "10%" };
    case "in_progress": return { status: "IN_PROGRESS", progress: "50%" };
    case "completed": {
      const url = resultURL(body);
      return url ? { status: "SUCCESS", progress: "100%", url: url } : { status: "IN_PROGRESS", progress: "99%", reason: "上游标记完成但缺少 url/video_url，请核对响应格式" };
    }
    case "failed": return { status: "FAILURE", progress: "100%", reason: "上游明确返回生成失败" };
    default: return { status: "UNKNOWN", reason: "未识别的上游任务状态，不推断为免费失败" };
  }
}

export function listArtifacts(task) {
  if (task.status !== "SUCCESS" || !object(task.data) || task.data.status !== "completed" || !resultURL(task.data)) return [];
  return [{ key: "video", type: "video" }];
}
export function buildContentRequest(ctx) {
  if (ctx.artifactKey !== "video" || !object(ctx.data) || ctx.data.status !== "completed") throw new Error("artifact_not_found");
  const url = resultURL(ctx.data);
  if (!url) throw new Error("artifact_not_found");
  if ((text(ctx.data.id) || text(ctx.data.task_id)) && taskID(ctx.data) !== ctx.upstreamTaskId) throw new Error("成品任务 ID 与当前任务不一致");
  const method = ctx.clientRequest && ctx.clientRequest.method;
  if (method !== "GET" && method !== "HEAD") throw new Error("成品只支持 GET 或 HEAD");
  // New forwards safe Range/conditional headers and applies SSRF checks. Never send channel keys to the CDN.
  return { url: url, method: method, credentialless: true };
}

// Part 3: facts are counts, not money or fabricated tokens. Admins set prices.
export function extractUsage(ctx) {
  decode({ ...ctx, body: { kind: "json", value: ctx.requestBody } });
  return ctx.usagePurpose === "billing_ratios" ? null : { calls: 1 };
}
export function extractUsageOnComplete(ctx, result, body) {
  checkResult(ctx, body);
  if (!object(ctx.state) || ctx.state.billingUnit !== "call") throw new Error("任务缺少按次计费状态");
  if (body.status === "completed" && resultURL(body)) return { calls: 1 };
  if (body.status === "failed") return { calls: 0 };
  return {};
}
