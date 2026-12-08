// SPDX-License-Identifier: Apache-2.0
// Adapted from QuantumNous/new-api-plugins, Doubao 1.3.0 (Apache-2.0).
// Changes: NewToken's fixed 720x1280 portrait group, native routes, per-model capabilities,
// explicit total or input/output token settlement, fixed reservation and
// pending-usage handling and a host-owned /v1/videos canvas JSON protocol.
// Billing mode is private task state, never vendor input.
// This channel only accepts 720p at 9:16, even when a model supports more elsewhere.
const MODELS = {
  "doubao-seedance-2-0-260128": { resolutions: ["720p"], maxDuration: 15, images: 9, videos: 3, audios: 3 },
  "doubao-seedance-2-0-fast-260128": { resolutions: ["720p"], maxDuration: 15, images: 9, videos: 3, audios: 3 },
  "doubao-seedance-2-0-mini-260615": { resolutions: ["720p"], maxDuration: 15, images: 9, videos: 3, audios: 3 },
  "doubao-seedance-2-5-260628": { resolutions: ["720p"], maxDuration: 30, images: 30, videos: 10, audios: 10, audioOnly: true },
};
const PREFIX = "/xiaomeng-newtoken";
const TASK_PATH = "/api/v3/contents/generations/tasks";
const RESERVE_TOKENS = 500000;
const RESERVE_INPUT_TOKENS = 250000;
const RESERVE_OUTPUT_TOKENS = 250000;
const BILLING_MODES = ["total_tokens", "input_output_tokens"];
const OPTIONAL_FIELDS = ["seed", "generate_audio", "watermark", "return_last_frame"];

function usageSchema(resolutions) {
  return {
    billing_mode: {
      enum: BILLING_MODES,
      enumLabels: { total_tokens: { en: "Total tokens", zh: "总 Token" }, input_output_tokens: { en: "Input and output tokens", zh: "输入／输出分项" } },
      description: { en: "Billing mode", zh: "计费模式" },
    },
    tokens: { type: "number", unit: "token", description: { en: "Total token unit price", zh: "总 Token 单价" } },
    input_tokens: { type: "number", unit: "token", description: { en: "Input token unit price", zh: "输入 Token 单价" } },
    output_tokens: { type: "number", unit: "token", description: { en: "Output token unit price", zh: "输出 Token 单价" } },
    resolution: { enum: resolutions, description: { en: "Output resolution", zh: "输出分辨率" } },
    video_input: {
      enum: ["none", "video"],
      enumLabels: { none: { en: "No reference video", zh: "无参考视频" }, video: { en: "With reference video", zh: "有参考视频" } },
      description: { en: "Reference video input", zh: "参考视频输入" },
    },
  };
}

function usageExamples(resolutions) {
  // New API caps each example list at 16: this group has 4 scenarios × 1 resolution × 2 reference modes.
  const scenarios = [
    { label: "总量 · 预扣 50 万", billing_mode: "total_tokens", tokens: RESERVE_TOKENS, input_tokens: 0, output_tokens: 0 },
    { label: "总量 · 结算 40 万", billing_mode: "total_tokens", tokens: 400000, input_tokens: 0, output_tokens: 0 },
    { label: "分项 · 预扣输入 25 万／输出 25 万", billing_mode: "input_output_tokens", tokens: 0, input_tokens: RESERVE_INPUT_TOKENS, output_tokens: RESERVE_OUTPUT_TOKENS },
    { label: "分项 · 输入 10 万／输出 20 万", billing_mode: "input_output_tokens", tokens: 0, input_tokens: 100000, output_tokens: 200000 },
  ];
  return resolutions.flatMap((resolution) => ["none", "video"].flatMap((video) => scenarios.map((scenario) => ({
    label: resolution + (video === "video" ? " · 有参考视频 · " : " · 无参考视频 · ") + scenario.label,
    facts: { billing_mode: scenario.billing_mode, tokens: scenario.tokens, input_tokens: scenario.input_tokens, output_tokens: scenario.output_tokens, resolution: resolution, video_input: video },
  }))));
}

export const meta = {
  apiVersion: 1,
  key: "xiaomeng-newtoken",
  name: "newtoken 特殊渠道 · 720×1280",
  version: "0.3.1",
  author: { name: "小盟视频工作台" },
  icon: "Doubao.Color",
  description: {
    en: "Four NewToken Seedance models limited to 720p at 9:16, with total-token or separate input/output pricing and settlement on verified task usage",
    zh: "Seedance 2.0、Fast、Mini、2.5：仅限720×1280竖屏，各模型独立Token计价，支持输入／输出不同价和预扣退补",
  },
  models: Object.keys(MODELS),
  fetchMode: "per_task",
  protocols: [{ name: "openai_video", models: Object.keys(MODELS) }],
  routes: [
    { method: "POST", path: PREFIX + TASK_PATH, type: "submit", decode: "createTask", render: "taskCreated" },
    { method: "GET", path: PREFIX + TASK_PATH + "/:task_id", type: "query", render: "taskStatus" },
  ],
  usageSchema: usageSchema(["720p"]),
  usageExamples: usageExamples(["720p"]),
  usageProfiles: Object.keys(MODELS).map((model) => ({
    models: [model], schema: usageSchema(MODELS[model].resolutions), examples: usageExamples(MODELS[model].resolutions),
  })),
};

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function resultURL(body) {
  const url = object(body) && object(body.content) ? text(body.content.video_url) : "";
  return /^https?:\/\/[^\s\\]+$/i.test(url) ? url : "";
}

function hasVideo(content) {
  return content.some((item) => item.type === "video_url");
}

function totalTokens(body) {
  const value = object(body) && object(body.usage) ? body.usage.total_tokens : undefined;
  // Missing, strings, fractions, zero and negatives are not authoritative usage.
  // Do not fall back to completion_tokens or the submit-time reservation.
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function billingMode(value) {
  const mode = value === undefined ? "total_tokens" : value;
  if (!BILLING_MODES.includes(mode)) throw new Error("计费模式必须为 total_tokens 或 input_output_tokens");
  return mode;
}

function taskBillingMode(ctx) {
  // Polling contexts have no requestBody; the host persists only returned state.
  // Never change a split task to total-token pricing because usage is missing.
  if (!object(ctx.state) || !BILLING_MODES.includes(ctx.state.billing_mode)) throw new Error("任务缺少已锁定的计费模式，不能结算");
  return ctx.state.billing_mode;
}

function splitTokens(body) {
  if (!object(body) || !object(body.usage)) return null;
  const usage = body.usage;
  const owns = (key) => Object.prototype.hasOwnProperty.call(usage, key);
  const valid = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  let pair = null;
  for (const keys of [["input_tokens", "output_tokens"], ["prompt_tokens", "completion_tokens"]]) {
    if (!owns(keys[0]) && !owns(keys[1])) continue;
    if (!owns(keys[0]) || !owns(keys[1]) || !valid(usage[keys[0]]) || !valid(usage[keys[1]])) return null;
    const candidate = { input_tokens: usage[keys[0]], output_tokens: usage[keys[1]] };
    if (pair && (pair.input_tokens !== candidate.input_tokens || pair.output_tokens !== candidate.output_tokens)) return null;
    pair = candidate;
  }
  if (!pair) return null;
  const sum = pair.input_tokens + pair.output_tokens;
  if (!Number.isSafeInteger(sum) || (owns("total_tokens") && (!valid(usage.total_tokens) || usage.total_tokens !== sum))) return null;
  return pair;
}

function actualUsage(body, mode) {
  if (mode === "input_output_tokens") {
    const pair = splitTokens(body);
    return pair === null ? null : { billing_mode: mode, tokens: 0, input_tokens: pair.input_tokens, output_tokens: pair.output_tokens };
  }
  const total = totalTokens(body);
  return total === null ? null : { billing_mode: mode, tokens: total, input_tokens: 0, output_tokens: 0 };
}

function normalizeRequest(value) {
  if (!object(value)) throw new Error("请求必须是 JSON 对象");
  if (!Object.prototype.hasOwnProperty.call(MODELS, value.model)) throw new Error("此插件不支持该模型");
  const profile = MODELS[value.model];
  if (!profile.resolutions.includes(value.resolution)) throw new Error("该模型在此分组仅支持 " + profile.resolutions.join("、") + "，请显式填写 resolution");
  const duration = value.duration === undefined ? 4 : value.duration;
  if (!Number.isInteger(duration) || duration < 4 || duration > profile.maxDuration) throw new Error("时长必须是 4 至 " + profile.maxDuration + " 秒的整数");
  const ratio = value.ratio === undefined ? "9:16" : value.ratio;
  if (ratio !== "9:16") throw new Error("此特殊渠道仅支持720×1280竖屏，请使用 resolution=720p、ratio=9:16");
  if (!Array.isArray(value.content) || !value.content.length) throw new Error("content 不能为空");
  const allowed = ["model", "content", "resolution", "duration", "ratio", "omni_reference_task_type", "billing_mode"].concat(OPTIONAL_FIELDS);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error("本插件尚不支持参数：" + key);
  }
  const counts = { image_url: 0, video_url: 0, audio_url: 0, first_frame: 0, last_frame: 0 };
  let prompt = false;
  const content = value.content.map((item) => {
    if (!object(item)) throw new Error("素材条目格式错误");
    if (item.type === "text") {
      if (!text(item.text)) throw new Error("提示词不能为空");
      prompt = true;
      return { type: "text", text: item.text };
    }
    const roles = { image_url: ["reference_image", "first_frame", "last_frame"], video_url: ["reference_video"], audio_url: ["reference_audio"] };
    if (!roles[item.type]) throw new Error("仅支持普通图片、视频和音频素材");
    const url = object(item[item.type]) ? text(item[item.type].url) : "";
    if (!/^https?:\/\//i.test(url) || /[\s\\]/.test(url)) throw new Error("参考素材必须是可访问的 HTTP(S) URL");
    const role = item.role === undefined ? roles[item.type][0] : item.role;
    if (!roles[item.type].includes(role)) throw new Error("素材角色不受支持");
    counts[item.type] += 1;
    if (role === "first_frame" || role === "last_frame") counts[role] += 1;
    return { type: item.type, [item.type]: { url: url }, role: role };
  });
  if (!prompt) throw new Error("至少需要一条非空提示词");
  // Do not invent a separate combined limit; each model owns its input counts.
  if (counts.image_url > profile.images || counts.video_url > profile.videos || counts.audio_url > profile.audios)
    throw new Error("该模型最多支持 " + profile.images + " 张图片、" + profile.videos + " 段视频、" + profile.audios + " 段音频");
  if (counts.first_frame > 1 || counts.last_frame > 1) throw new Error("首尾帧各最多一个");
  if ((counts.first_frame || counts.last_frame) && (counts.image_url > 2 || counts.video_url > 0))
    throw new Error("使用首尾帧时最多 2 张图片，且不能同时连接参考视频");
  if (!profile.audioOnly && counts.audio_url && !counts.image_url && !counts.video_url) throw new Error("该模型的音频参考需要同时提供图片或视频");
  const body = { model: value.model, content: content, resolution: value.resolution, duration: duration, ratio: ratio, billing_mode: billingMode(value.billing_mode) };
  if (value.omni_reference_task_type !== undefined && (!profile.audioOnly || value.omni_reference_task_type !== "reference" || !counts.video_url))
    throw new Error("此版本仅支持 2.5 带参考视频时的 reference 模式，不支持 edit、extend 或 auto");
  // Pin ordinary reference generation instead of letting 2.5 infer edit mode,
  // whose adaptive ratio and automatic duration require a separate canvas UI.
  if (profile.audioOnly && counts.video_url) body.omni_reference_task_type = "reference";
  for (const key of OPTIONAL_FIELDS) {
    if (value[key] === undefined) continue;
    if (key === "seed") {
      if (!Number.isSafeInteger(value[key]) || value[key] < -1 || value[key] > 2147483647) throw new Error("seed 必须是 -1 至 2147483647 的整数");
    } else if (typeof value[key] !== "boolean") throw new Error(key + " 必须是布尔值");
    body[key] = value[key];
  }
  return body;
}

function upstreamURL(ctx) {
  // Bind a type-61 Task Plugin channel to NewToken's API origin, with no /v1 suffix.
  const base = text(ctx.baseUrl).replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) throw new Error("请在渠道设置 NewToken 接口根地址");
  return base + TASK_PATH;
}

function headers(ctx) {
  return { Accept: "application/json", "Content-Type": "application/json", Authorization: ctx.authHeader || "Bearer " + ctx.apiKey };
}

function snapshot(task) {
  const data = object(task.data) ? task.data : {};
  const output = Object.assign({}, data, { id: task.task_id });
  // NewToken's underlying Ark id is private provider data, not a polling id.
  delete output["doubao-id"];
  if (data.status === "succeeded") {
    // Native TaskView has no private state. SUCCESS is the host result of our
    // mode-aware parseTaskResult; inspecting total_tokens here would bypass it.
    output.billing_status = task.status === "SUCCESS" ? "usage_available" : "pending_usage";
    if (task.status !== "SUCCESS") output.billing_message = "视频已生成，计费用量尚未完整确认，等待结算";
    // Keep succeeded + pending_usage even if the host later times out/refunds.
    // Canvas must never interpret the host's timeout as generation failure here.
    return output;
  }
  const statuses = { NOT_START: "queued", SUBMITTED: "queued", QUEUED: "queued", IN_PROGRESS: "processing", SUCCESS: "succeeded", FAILURE: "failed" };
  output.status = statuses[task.status] || data.status || "queued";
  if (task.fail_reason) output.error = { message: task.fail_reason };
  return output;
}

export const native = {
  createTask(ctx) {
    if (!ctx.body || ctx.body.kind !== "json") throw new Error("只接受 JSON 请求");
    const body = normalizeRequest(ctx.body.value);
    return { kind: "submit", model: body.model, action: body.content.some((item) => item.type !== "text") ? "image_to_video" : "text_to_video", requestBody: body };
  },
  taskCreated(ctx, task) {
    return { id: task.task_id };
  },
  taskStatus(ctx, task) {
    return snapshot(task);
  },
  error(ctx, error) {
    return { error: { code: error.code, message: error.message } };
  },
};

function onlyKeys(value, allowed, label) {
  if (!object(value)) throw new Error(label + "必须是 JSON 对象");
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(label + "不支持参数：" + key);
  }
}

export const protocols = {
  openai_video: {
    decodeRequest(ctx) {
      if (!ctx.body || ctx.body.kind !== "json") throw new Error("画布统一视频协议只接受 JSON 请求");
      const req = ctx.body.value;
      onlyKeys(req, ["requestId", "model", "revision", "variantId", "prompt", "parameters", "inputs", "billing_mode"], "请求");
      if (ctx.model !== req.model) throw new Error("模型与宿主解析结果不一致");
      if (!BILLING_MODES.includes(req.billing_mode)) throw new Error("画布后端必须显式填写已锁定的 billing_mode");
      for (const key of ["requestId", "revision", "variantId"]) {
        if (req[key] !== undefined && (typeof req[key] !== "string" || req[key].length > 128)) throw new Error(key + "必须为最多128字符的字符串");
      }
      onlyKeys(req.parameters, ["resolution", "ratio", "duration", "generateAudio", "watermark"], "parameters");
      if (!Array.isArray(req.inputs)) throw new Error("inputs 必须是数组，无参考素材时传 []");
      const content = [{ type: "text", text: req.prompt }].concat(req.inputs.map((input) => {
        onlyKeys(input, ["kind", "url", "role"], "素材");
        if (!["image", "video", "audio"].includes(input.kind)) throw new Error("仅支持 image、video、audio 素材");
        const type = input.kind + "_url";
        const role = input.role === undefined || input.role === "" || input.role === "reference" ? "reference_" + input.kind : input.role;
        return { type: type, [type]: { url: input.url }, role: role };
      }));
      const parameters = req.parameters;
      const body = normalizeRequest({
        model: req.model, content: content, billing_mode: req.billing_mode,
        resolution: parameters.resolution, ratio: parameters.ratio, duration: parameters.duration,
        generate_audio: parameters.generateAudio, watermark: parameters.watermark,
      });
      // Tracking fields stay at the canvas boundary. The New host does not
      // deduplicate POSTs by requestId, nor can a stateless decoder implement it.
      return { kind: "submit", model: body.model, action: req.inputs.length ? "image_to_video" : "text_to_video", requestBody: body };
    },
    render(ctx, task) {
      const data = snapshot(task);
      const raw = object(task.data) ? task.data : {};
      const statuses = { queued: "queued", pending: "queued", processing: "processing", running: "processing", succeeded: "succeeded", failed: "failed", expired: "failed", cancelled: "failed" };
      const generationStatus = raw.status === undefined ? data.status : Object.prototype.hasOwnProperty.call(statuses, raw.status) ? statuses[raw.status] : "unknown";
      let billingStatus = data.billing_status || "pending";
      if (["failed", "expired", "cancelled"].includes(raw.status)) {
        billingStatus = totalTokens(raw) !== null || splitTokens(raw) !== null ? "usage_available" : raw.usage == null ? "not_billable" : "pending_usage";
      } else if (task.status === "FAILURE" && !data.billing_status) billingStatus = "pending_usage";
      const output = {
        generation_status: generationStatus,
        billing_status: billingStatus,
        usage: object(data.usage) ? data.usage : null,
      };
      const url = resultURL(data);
      if (url) output.video_url = url;
      if (raw.status === "succeeded" && Number.isSafeInteger(raw.duration) && raw.duration > 0) output.duration = raw.duration;
      if (data.billing_message) output.billing_message = data.billing_message;
      if (generationStatus === "failed" && data.error) output.error = data.error;
      // New overwrites status/id/model/progress itself. These extensions keep
      // successful media pending settlement distinct from a host poll timeout.
      return output;
    },
  },
};

export function buildSubmitRequest(ctx) {
  const body = normalizeRequest(ctx.requestBody);
  if (ctx.upstreamModel && ctx.upstreamModel !== body.model) throw new Error("此插件不支持映射为其他上游模型");
  // This is an adapter-only control, not a supported NewToken request field.
  delete body.billing_mode;
  return { url: upstreamURL(ctx), method: "POST", headers: headers(ctx), body: body, rewriteModel: body.model };
}

export function parseSubmitResponse(ctx, response) {
  const body = response.body;
  if (!object(body) || !text(body.id) || body.error) throw new Error("NewToken 未返回有效任务 ID，请核对渠道日志后处理，避免重复提交");
  return { taskId: body.id, taskData: body, state: { billing_mode: billingMode(ctx.requestBody.billing_mode) } };
}

export function extractUsage(ctx) {
  const body = normalizeRequest(ctx.requestBody);
  // Only task-usage expressions settle actual tokens. Legacy per-call ratios
  // must not multiply the reservation by 500,000 or the resolution enum.
  if (ctx.usagePurpose === "billing_ratios") return null;
  const split = body.billing_mode === "input_output_tokens";
  return {
    billing_mode: body.billing_mode,
    tokens: split ? 0 : RESERVE_TOKENS,
    input_tokens: split ? RESERVE_INPUT_TOKENS : 0,
    output_tokens: split ? RESERVE_OUTPUT_TOKENS : 0,
    resolution: body.resolution,
    video_input: hasVideo(body.content) ? "video" : "none",
  };
}

export function buildQueryRequest(ctx) {
  if (!text(ctx.taskId)) throw new Error("缺少任务 ID");
  return { url: upstreamURL(ctx) + "/" + encodeURIComponent(ctx.taskId), method: "GET", headers: headers(ctx) };
}

export function parseTaskResult(ctx, body) {
  if (!object(body)) return { status: "UNKNOWN", reason: "NewToken 返回格式无效" };
  if (body.status === "queued" || body.status === "pending") return { status: "QUEUED", progress: "10%" };
  if (body.status === "processing" || body.status === "running") return { status: "IN_PROGRESS", progress: "50%" };
  if (body.status === "succeeded") {
    const mode = taskBillingMode(ctx);
    const facts = actualUsage(body, mode);
    const url = resultURL(body);
    if (facts === null) return { status: "IN_PROGRESS", progress: "99%", reason: mode === "input_output_tokens" ? "生成成功，等待完整且一致的输入／输出 Token" : "生成成功，等待有效 usage.total_tokens" };
    if (!url) return { status: "IN_PROGRESS", progress: "99%", reason: "生成成功，等待结果地址" };
    const total = mode === "input_output_tokens" ? facts.input_tokens + facts.output_tokens : facts.tokens;
    return { status: "SUCCESS", progress: "100%", url: url, totalTokens: total };
  }
  if (["failed", "expired", "cancelled"].includes(body.status)) return { status: "FAILURE", progress: "100%", reason: object(body.error) ? text(body.error.message) || body.status : body.status };
  return { status: "UNKNOWN", reason: "未识别的 NewToken 任务状态" };
}

export function extractUsageOnComplete(task, result, body) {
  if (!body || body.status !== "succeeded") return {};
  const facts = actualUsage(body, taskBillingMode(task));
  if (facts === null) throw new Error("实际计费用量缺失或不一致，不能使用预扣用量结算");
  // resolution and video_input remain the frozen submit facts. No reference
  // classification or price is inferred from generated output media.
  return facts;
}

export function listArtifacts(task) {
  if (task.status !== "SUCCESS" || !object(task.data) || task.data.status !== "succeeded" || !resultURL(task.data)) return [];
  return [{ key: "video", type: "video" }];
}

export function buildContentRequest(ctx) {
  if (ctx.artifactKey !== "video" || !object(ctx.data) || ctx.data.status !== "succeeded") throw new Error("artifact_not_found");
  const url = resultURL(ctx.data);
  if (!url) throw new Error("artifact_not_found");
  if (text(ctx.data.id) && ctx.data.id !== ctx.upstreamTaskId) throw new Error("成品任务 ID 与当前任务不一致");
  const method = ctx.clientRequest && ctx.clientRequest.method;
  if (method !== "GET" && method !== "HEAD") throw new Error("成品只支持 GET 或 HEAD");
  // New forwards safe Range/conditional headers and performs SSRF checks; never send keys to the CDN.
  return { url: url, method: method, credentialless: true };
}
