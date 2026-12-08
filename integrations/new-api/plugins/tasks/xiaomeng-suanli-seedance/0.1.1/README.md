# 算力 AI Seedance · 按次任务插件 0.1.1

调用链：**画布前端 → 画布后端 → 你的 New API → 算力 AI**。此插件独立于原有 NewToken 四模型插件，不覆盖旧插件。一个 `plugin.js` 同时包含画布请求转换、上游任务提交/查询和按次用量提取。

## 文件

- `plugin.js`：在 New 的「任务插件」上传的文件。
- `model-mapping.json`：复制到 New 渠道「模型映射」的示例，可修改左侧对外名称。
- `billing-expression.txt`：两个模型分别配置的用量表达式；价格留给管理员填写。
- `new-timeout.env.example`：New 容器的全局任务等待配置，不是插件上传文件。
- `canvas-settings.md`：画布后台逐项填写说明，没有新增 JSON 导入入口。
- `golden.json`：官方 New 宿主可离线回放的25项样例；不向供应商发送请求。

## 0.1.1 修复与验证

旧版0.1.0遗漏了视频协议必需的 `listArtifacts` 和 `buildContentRequest`，官方宿主会拒绝上传。此版补齐成品列表及GET/HEAD读取描述，只暴露成功视频的稳定 `video` 标识；由New转发安全的Range/条件请求头并执行SSRF校验，不向成品CDN发送渠道密钥。原生路由解码同时改为在渠道选择后校验映射型号，不再依赖原生解码上下文中不存在的model字段。

已用官方发布的 `v1.0.0-rc.47` Windows二进制复现旧版同一报错，并验证此版宿主加载通过、25项宿主样例与16项Node业务回归通过。官方二进制SHA256已与发布附件核对。你的实例仍需重新导入、激活并验证真实渠道；没有代替你安装插件或调用收费模型。原0.1.0文件保留，不再推荐上传。

```sh
new-api plugin lint plugin.js
new-api plugin test plugin.js --fixture golden.json
```

## 两个型号

| New 实际上游 ID（须原样填写） | 示例对外 ID | 图片 / 视频 / 音频上限 | 整数时长 | 规格 |
| --- | --- | --- | --- | --- |
| `特价sd2.0mini(301/4-15秒/720P)` | `seedance-2.0-mini` | **3 / 0 / 1** | 4–15 秒 | 720p |
| `004系列/sd2.0(fast933/5-15秒720P)` | `seedance-2.0-fast` | **9 / 3 / 3** | 5–15 秒 | 720p |

`301` 的顺序按用户确认是图片、视频、音频。各类型分别限制，不截断超限素材。画布连线/提交、画布后端和插件都须使用对应能力。插件不从任意自定义名称中猜测数量。

适配当前只开放上游文档示例中的 `9:16 → 720x1280`、`16:9 → 1280x720`；文档没有逐模型完整比例表，真实渠道仍须验证。只做竖屏时在画布后台仅选 `9:16`，不要填写 `720*1280` 作为分辨率。未开放其他比例、自适应、首尾帧角色、仅音频参考。参考音频须搭配图片或视频。

上游文档未定义独立的生成声音/水印开关，因此画布能力中关闭这两个选项；请求只接受未设置或 false，且不向上游发送这两个开关。这表示使用供应商默认输出，**不保证结果静音或无水印**。

## 在 New 安装

1. 上传本目录 `plugin.js`，核对 key `xiaomeng-suanli-seedance`、版本 `0.1.1`，保存并激活。若旧版从未保存成功，仍使用“上传任务插件”；已有同key插件时使用“上传新版本”。无需修改渠道模型映射或按次表达式。
2. 新建「任务插件（type 61）」渠道，绑定此插件；接口根地址填 `https://suanliai.top`，也接受末尾 `/v1`。密钥填你在该供应商的 Key，仅留在 New 服务端。
3. 配置 `model-mapping.json`，左侧是你自己的对外 ID，右侧是上表原始 ID。渠道/令牌分组发布对外 ID，避免同名模型落到其他渠道；画布后台调用 ID 使用左侧名称，展示名称另填。
4. 给两个目标型号分别设置 `billing-expression.txt` 中的按次表达式。替换价格占位符后才能保存、启用，不使用 Token 或按秒倍率，也不另外叠加旧固定收费。
5. 核对 New 全局重试预算 `RetryTimes=0`，避免一次画布 POST 被宿主重投成多个收费任务。这会影响整个实例，其他业务需要重试时建议使用独立 New 实例。代理层也不要对创建 POST 重试。
6. 配置下节等待时间，再按 `canvas-settings.md` 配置画布，填妥原价与售价后发布。此交付没有操作你的 New、容器、令牌或真实渠道。

要求宿主支持插件 API v1、`meta.protocols`、`protocols.openai_video.decodeRequest/render`、任务用量表达式及模型映射后的协议路由。已核对官方 New 提交 `ea343c4a81151bfd537d33b66527c25fa21a1112` 与插件 API 文档提交 `e9b80f12e59e561d7c10d487faa6916a66fc611d`。上传后能保存不等于模型映射、路由、扣退已实测通过。

插件保留 `ctx.model` 作为公开任务/计费身份，通过 `ctx.upstreamModel` 选择实际型号，只改发给供应商的 `body.model` 与 `rewriteModel`。因此改对外名称不需要修改 JS；右侧换成此插件未实现的上游型号会明确拒绝。

## 6000 秒等待与超时

官方当前插件元信息没有单插件任务超时字段。不要给 `meta` 加 `timeoutSeconds`。在 **New 容器**环境中设置：

```env
TASK_TIMEOUT_MINUTES=100
```

100 分钟 = 6000 秒；修改后重建 New 容器。它是整个实例异步任务的总等待上限，清理扫描不保证恰好在第 6000 秒执行。连续查询失败阈值 `TASK_POLL_MAX_FAILURES` 仍可能提前结束任务。插件 JS 执行时限、单次 HTTP 请求和反向代理超时是另外几件事，不能靠提高 JS 执行时限实现百分钟生成。

画布通用视频已使用持久化异步任务：前端每 5 秒读取进度，没有按开始时间强制失败；关页面不取消后端查询。画布后端访问 New 的单次 HTTP 超时是 90 秒，查询超时/断网仅延后查询，不释放预扣、不重新创建任务。创建 POST 超时无法证明上游未受理，进入待核对，禁止自动重发。

New 超时或查询失败而供应商快照仍未明确失败时，本插件返回 `generation_status: "unknown"`、`billing_status: "submission_unknown"`。画布保留原任务 ID 与预扣并提示核对；只有原任务有明确成功结果或供应商明确失败才结算/退款。New 已停止查询后，画布继续读取 New **不能让 New 自动恢复向供应商轮询**，这时需要管理员核对原任务。New 服务账号退款也不代表画布用户可以自动免单。

## 画布请求与上游转换

画布后端向 New 发送：

```http
POST /v1/videos
Authorization: Bearer <你的New令牌>
Content-Type: application/json
```

```json
{
  "model": "seedance-2.0-mini",
  "prompt": "雨后街道，镜头缓慢向前推进。",
  "inputs": [
    {"kind":"image","role":"reference_image","url":"https://media.example.com/person.jpg"},
    {"kind":"audio","role":"reference_audio","url":"https://media.example.com/sound.mp3"}
  ],
  "parameters": {"resolution":"720p","ratio":"9:16","duration":5,"generateAudio":false,"watermark":false},
  "billing_mode": "total_tokens"
}
```

`billing_mode` 是画布既有出站合同在非 Token 模式的占位字段，不决定此插件按次收费。插件会删除它并转换为供应商字段：

```json
{
  "model": "特价sd2.0mini(301/4-15秒/720P)",
  "prompt": "雨后街道，镜头缓慢向前推进。",
  "images": ["https://media.example.com/person.jpg"],
  "audios": ["https://media.example.com/sound.mp3"],
  "seconds": 5,
  "size": "720x1280"
}
```

Fast 视频参考使用 `videos` 数组，不是 `reference_videos`。素材必须是可访问的 HTTP(S) URL；本机文件由画布上传后获取 URL，不在插件里下载或转 Base64。无素材传 `inputs:[]`；未知参数拒绝，不静默丢弃。

提交提取文档返回的 `task_id`，New 持久化后，插件仅 GET 供应商 `/v1/videos/{task_id}`。画布查询 New 创建返回的公开 `id`；不把供应商 ID 暴露为新的画布请求 ID。另保留自有原生路径 `/xiaomeng-suanli/v1/videos`，不与宿主 `/v1/videos` 重复注册。

当前识别 `queued/in_progress/completed/failed`。成功需要有效 `url` 或 `video_url`；文档没有给出完整成功 JSON，此字段映射仍须真实响应核对。仅 completed 没有结果地址时继续等待，不假造成功。供应商可能内部修正不支持的时长，最终时长与规格也须实测。

## 两本账与验收

- New：提交预扣 `calls=1`，成功 `calls=1`，明确失败 `calls=0`；表达式每次价格单位为 USD。无 Token 估算，也不读取消费账单。
- 画布：管理员填人民币原价及算力售价；冻结报价预扣一次，成功按一次结算，明确不计费失败退回。两个模型可不同价格，4/5 秒与 15 秒不因秒数相乘。
- 价格全部待你填写，本包没有默认生产金额。没有价格时不要发布。

本版运行 `node --test integrations/new-api/plugin-suanli.test.mjs`，16项离线业务用例通过，新增覆盖成品接口、下载鉴权不泄露、GET/HEAD限制及原生映射上下文；官方New宿主加载和25项样例回放均通过。此前前端能力/报价6项回归结果保留，本次未改画布代码或重跑这些用例，没有调用收费模型或构建画布。

待你导入后核对：插件激活及模型路由、两个公开名称、真实成功响应地址字段、所有素材类型的上游接受情况、横竖屏与时长、New/画布各一次预扣和成功/失败差额。先从后台核对价格和请求预览，实际生成会产生供应商费用。

依据：[算力 AI 视频接口](https://suanliai.top/docs#video)、[New插件类型合同](https://github.com/QuantumNous/new-api-plugins/blob/e9b80f12e59e561d7c10d487faa6916a66fc611d/docs/plugin-api/v1.d.ts)、[官方宿主发布](https://github.com/QuantumNous/new-api/releases/tag/v1.0.0-rc.47)、[New超时清理](https://github.com/QuantumNous/new-api/blob/ea343c4a81151bfd537d33b66527c25fa21a1112/service/task_polling.go)。
