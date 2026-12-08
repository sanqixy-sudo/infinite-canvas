# 画布通用视频调用接口

本文件是当前画布通用视频链路的接入合同。固定画布的模型配置、素材限制、请求与结果格式；已交付 NewToken 与[算力 AI 双模型按次插件](../../integrations/new-api/plugins/tasks/xiaomeng-suanli-seedance/0.1.1/README.md)，用户实例导入和真实渠道联调仍待验收。不同上游由各自插件适配，不要求修改这份通用请求。

**调用链：画布前端 → 画布后端 → 你的 New → 上游。** 浏览器只持有画布登录凭证；New 地址和令牌由管理员配置并保存在画布后端。

现有代码、路由中的 `gateway` 是通用模型功能的内部名称。视频发布项绑定 `protocol: "new-api"` 渠道时，画布后端直接调用 New，不要求独立中间件；也可绑定 `gateway` 渠道。以下合同只覆盖统一「模型接入」中已发布的视频模型，不根据型号名字猜测能力，也不把同一 New 渠道的文字、图片和音频当作视频。

## 1. 两层接口，分别使用

| 调用方 → 接收方 | 创建请求 | 查询结果 | 响应形式 |
| --- | --- | --- | --- |
| 浏览器 → 画布后端 | 先报价，再提交 `/api/v1/model-gateway/tasks` | `/api/v1/videos/{画布任务ID}` | `{code,data,msg}` |
| 画布后端 → New | `/v1/videos` | `/v1/videos/{New任务ID}` | 任务 JSON，不包 `{code,data,msg}` |

第二层使用本项目约定的 JSON 扩展，路径采用 `/v1/videos`，**不代表任意 OpenAI Video 服务或原版 New 内置渠道自动识别 `inputs/parameters`**。后续转换器按本文件第 6 节实现，画布保持同一份请求。

## 2. 模型配置与能力来源

管理员在「模型接入」配置多个独立渠道与发布项。浏览器模型 ID 是稳定平台 ID，发布项通过 `channelId/upstreamModel` 绑定具体渠道和 New/gateway 实际型号；服务端出站时才替换真实型号。展示名称、分组、标签、备注独立配置。普通用户不能提交连接地址、密钥或自行指定价格。

### 读取已发布模型

`GET /api/settings` 的业务响应中，读取 `data.modelChannel.channels[]` 各渠道的 `gatewayModels[]`，不能固定查找 `id: "model-gateway"`。定义的 `id` 是平台 ID；未启用连接、未发布或配置无效的模型不进入目录。节点选项及报价保留平台 ID 和渠道绑定，禁止用展示名称或真实上游型号替代调用 ID。

每个模型包含 `id/name/revision/group/capabilities` 及售价 `sale`，还可包含 `displayName/badge/remark`。`revision` 由服务端生成，客户端原样回传。下面仅展示能力部分，非完整配置提交示例：

```json
{
  "id": "my-video-model",
  "name": "视频模型展示名称",
  "revision": "从当前目录读取",
  "group": "特殊渠道",
  "capabilities": {
    "maxImages": 3,
    "maxVideos": 3,
    "maxAudios": 1,
    "maxTotal": 7,
    "resolutions": ["720p"],
    "ratios": ["9:16"],
    "minDuration": 4,
    "maxDuration": 15,
    "firstFrame": true,
    "lastFrame": true,
    "audioOnly": false,
    "generateAudio": true,
    "watermark": false
  }
}
```

| 能力 | 规则 |
| --- | --- |
| `maxImages/maxVideos/maxAudios` | 各类型最多数量；0 表示不支持该类型。首帧、尾帧也占图片名额 |
| `maxTotal` | 素材总量上限；0 表示仅应用各类型上限 |
| `resolutions` | 白名单，如 `720p`、`1080p`；只提供已配置选项 |
| `ratios` | 白名单，如 `9:16`、`16:9`；`adaptive` 仅在明确支持时配置 |
| `minDuration/maxDuration` | 包含端点的整数秒范围；当前不提供 5/10 秒这样的离散白名单 |
| `firstFrame/lastFrame` | 是否支持首/尾帧；尾帧必须搭配首帧，首尾帧各最多 1 张 |
| `audioOnly` | 是否允许只有参考音频；false 时音频须搭配参考图片或视频 |
| `generateAudio` | 是否支持生成视频声音；与输入参考音频是不同能力 |
| `watermark` | 是否允许开启水印 |

例如固定 **720×1280** 的模型配置 `resolutions:["720p"]`、`ratios:["9:16"]`。没有额外独立宽高输入，用户不能组合出该模型不支持的比例。

首尾帧模式与普通参考模式互斥，不能混入参考图片、视频或音频。前端在连线和提交前检查；后端在报价、创建前再次检查。超过数量时拒绝整个请求，不截断、不丢素材、不自动换模型。

## 3. 浏览器调用画布后端

### 鉴权与接口表

除公开设置外，下列业务接口要求画布登录凭证：

```http
Authorization: Bearer <画布登录Token>
```

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/settings` | 读取已发布模型能力与售价 |
| POST | `/api/v1/model-gateway/media` | 将浏览器/鉴权素材转成临时可访问 URL |
| POST | `/api/v1/model-gateway/quote` | 校验模型、参数与素材，获取冻结报价；不提交生成、不扣费 |
| POST | `/api/v1/model-gateway/tasks` | 使用报价创建任务并预扣 |
| GET | `/api/v1/model-gateway/tasks/by-request/{requestId}` | 按当前用户的原始请求 ID 恢复任务 |
| GET | `/api/v1/videos/{id}` | 查询本人画布任务，`id` 使用创建返回的 `data.id` |
| GET | `/api/v1/videos/{id}/content` | 读取已就绪视频，支持 Range；返回媒体流 |

不存在 `/api/v1/model-gateway/tasks/{id}` 查询路由。`task_id` 可能是 New 任务 ID，不能替代 `data.id` 调用画布查询接口。

普通业务 JSON：

```json
{"code":0,"data":{},"msg":"ok"}
```

同时检查 HTTP 状态及 `code`；HTTP 200 不一定业务成功。报价和提交 JSON 请求体上限均为 2 MiB。响应约定详见[接口响应规则](api-response.md)。

### 3.1 准备素材

`POST /api/v1/model-gateway/media`，`Content-Type: multipart/form-data`，字段为所选平台模型 `modelId` 和文件 `file`。服务端按发布项绑定选择媒体访问配置；不要手动指定 multipart boundary。

```json
{
  "code": 0,
  "data": {
    "url": "https://canvas.example.com/api/model-gateway/media/REF_ID/content?token=SIGNED_TOKEN",
    "expiresAt": "<实际过期时间，RFC3339>"
  },
  "msg": "ok"
}
```

上例为本地存储的响应。系统存储模式为 R2 / S3 时，接口实际上传文件到当前启用的存储提供商，返回 `https://media.example.com/<路径前缀>/gateway-inputs/<文件ID>.<扩展名>`，不会在 R2 域名后拼接 `/api/model-gateway/...`。此模式只使用存储配置中的公开 HTTPS 域名，不需要填写模型接入的“本地临时素材访问地址”；本地模式仍需填写指向画布服务的 HTTPS 地址。

上传限制为单文件不超过 256 MiB、每账号未过期临时文件合计不超过 1 GiB；有效期 72 小时。R2 上传后会匿名 GET 文件前缀并核对原始字节，使用 Range 和产品 User-Agent，不向公开域名发送存储密钥；链接返回 404、拒绝访问或错误内容时直接拒绝准备素材，不进入报价或创建收费任务。该校验仅代表画布服务器此时可读取，不保证供应商网络可达或解锁；已经存在的外部直链仍直接引用。

R2过期清理使用独立非阻塞锁和单轮20秒预算，网络删除不占用全局上传锁；其他上传不等待正在执行的清理。扫描游标在下一轮接续，删除超时仍保留记录与占用。R2 临时文件保留在 `gateway-inputs` 本地暂存目录以核算容量，同目录 `.r2.json` 仅记录提供商 ID、Endpoint、Bucket 和对象路径，不含密钥。清理器按小时尝试删除过期的云端对象和本地暂存；删除失败时保留记录和容量，后续重试。仍有临时引用时，系统设置禁止删除或改动原提供商位置；上传在登记引用前重读当前配置，与设置保存共用进程内短锁，网络请求在锁外执行。管理员需保留对应桶的有效访问凭据直到清理完成；公开 URL 没有 JWT 到期机制，72 小时是计划清理时间，不能作为严格的公开访问撤销时刻。

文件类型根据文件头检查，接受常见图片、MP4/WebM/QuickTime 和 MP3/WAV/OGG/MP4 音频等已列入白名单的格式，不承诺任意编码都可上传。上游仍可有更小的体积、长度或格式限制。

浏览器 `blob:`、本地文件、需画布登录才能读取的素材先走此上传；外部公开 HTTP(S) URL 可直接引用。输入 JSON 不接受 Base64、`blob:`、本地磁盘路径或供应商素材库 ID。R2 公开 URL 可直接使用，私有对象须提供足够有效期的可访问 URL 或先按现有流程转成临时素材。

临时上传不会自动收藏到账号素材库。本地签名 URL 和 R2 公开直链均可供持有链接者读取，不要在日志、公开文档中暴露真实链接。超时排队后链接失效不自动重发收费任务。

### 3.2 报价请求

`POST /api/v1/model-gateway/quote`，`Content-Type: application/json`：

```json
{
  "requestId": "video_example_001",
  "model": "my-video-model",
  "revision": "从当前模型目录读取",
  "prompt": "人物沿街道向前走，镜头缓慢跟随。",
  "inputs": [
    {"kind":"image","role":"reference_image","url":"https://media.example.com/person.jpg"},
    {"kind":"video","role":"reference_video","url":"https://media.example.com/motion.mp4"},
    {"kind":"audio","role":"reference_audio","url":"https://media.example.com/sound.mp3"}
  ],
  "parameters": {
    "resolution": "720p",
    "ratio": "9:16",
    "duration": 5,
    "generateAudio": true,
    "watermark": false
  }
}
```

| 字段 | 类型 / 约束 |
| --- | --- |
| `requestId` | 非空字符串，最多 128 字节；生成前本地保存，重试/恢复保持相同 ID |
| `model` | 当前已发布模型 ID |
| `revision` | 目录返回的能力版本；失效后重新读取并报价 |
| `prompt` | 去空白后非空，最多 32000 UTF-8 字节 |
| `inputs` | 有序数组，无素材传 `[]`；数量与角色按能力检查 |
| `inputs[].kind` | `image`、`video` 或 `audio` |
| `inputs[].role` | 推荐明确填 `reference_image/reference_video/reference_audio`；图片另有 `first_frame/last_frame` |
| `inputs[].url` | 上游可读取的 HTTP(S) URL，不含用户名、密码或 fragment；拒绝明确内网 IP、localhost、`.local` |
| `parameters.resolution/ratio` | 必须属于该模型白名单 |
| `parameters.duration` | 整数秒，位于模型允许范围 |
| `parameters.generateAudio/watermark` | 布尔值，按能力决定能否设 true；画布后端向外发送时缺省补 false |
| `variantId` | 旧多规格目录使用的可选字段；本轮 New 直连单模型配置应省略 |

省略或留空 `role`、通用 `reference` 仍被现有校验接受，但新接入统一发送明确角色。不要依赖额外供应商字段；当前合同不提供任意参数透传、元素库、多镜头或供应商私有素材 ID。

报价响应中的主要字段（下面价格仅为解释字段的示例，不是渠道报价）：

```json
{
  "code": 0,
  "data": {
    "quoteId": "<服务端签名报价>",
    "expiresAt": "<5分钟后的实际RFC3339时间>",
    "reserveCredits": 15,
    "unit": "token",
    "tokenMode": "input_output_tokens",
    "inputPriceCreditsPerMillion": 10,
    "outputPriceCreditsPerMillion": 30,
    "reserveInputTokens": 0,
    "reserveOutputTokens": 500000
  },
  "msg": "ok"
}
```

实际还返回其他模式的字段；按 `unit/tokenMode` 读取，不把未采用模式的零字段当成另一份价格。总量模式用 `unitPriceCreditsPerMillion/reserveTokens`；按秒/次用 `unitPriceCredits/reserveUnits/quantitySource`。所有 `Credits` 字段单位为平台算力，非人民币。`reserveCredits` 才是本次预扣金额。

### 3.3 创建任务

`POST /api/v1/model-gateway/tasks`：保持报价请求的业务字段完全一致，追加 `quoteId`。可追加来源字段用于定位画布与节点：

```json
{
  "requestId": "video_example_001",
  "model": "my-video-model",
  "revision": "从当前模型目录读取",
  "prompt": "人物沿街道向前走，镜头缓慢跟随。",
  "inputs": [],
  "parameters": {"resolution":"720p","ratio":"9:16","duration":5,"generateAudio":true,"watermark":false},
  "quoteId": "<对应这份无素材请求的签名报价>",
  "source": "canvas",
  "sourceId": "<节点ID>",
  "canvasId": "<画布ID>"
}
```

此处是无素材示例，须先用同样的 `inputs:[]` 报价，不能复用上一节带素材请求的 `quoteId`。`source/sourceId/canvasId` 按实际业务填写；同一个已受理 `requestId` 的来源字段也不能更换。

提交成功响应节选：

```json
{
  "code": 0,
  "data": {
    "id": "gateway_<服务端生成的ID>",
    "object": "video",
    "model": "my-video-model",
    "status": "queued",
    "progress": 0,
    "billingStatus": "reserved",
    "billingUnit": "token",
    "tokenMode": "input_output_tokens",
    "reservedCredits": 15,
    "settledCredits": 0
  },
  "msg": "ok"
}
```

数据库先创建任务与预扣流水，再由持久任务轮询器提交外部请求。关闭浏览器不会撤销该任务。相同用户与相同 `requestId`、相同业务内容返回原任务，不重复预扣；换内容或来源会拒绝。`settledCredits:0` 在尚未结算时不是免费，必须同时检查 `billingStatus`。

### 3.4 查询、恢复与读取视频

```http
GET /api/v1/videos/gateway_TASK_ID
Authorization: Bearer <画布登录Token>
```

查询返回相同任务对象。结果就绪后提供 `video_url`（也有 `url`），费用字段平铺在任务对象上：

```json
{
  "code": 0,
  "data": {
    "id": "gateway_TASK_ID",
    "model": "my-video-model",
    "status": "completed",
    "progress": 100,
    "video_url": "https://media.example.com/result.mp4",
    "billingStatus": "settled",
    "billingUnit": "token",
    "tokenMode": "input_output_tokens",
    "actualTokens": 300000,
    "actualInputTokens": 100000,
    "actualOutputTokens": 200000,
    "actualUnits": null,
    "reservedCredits": 15,
    "settledCredits": 7
  },
  "msg": "ok"
}
```

以上示例实扣为 `100000×10/1000000 + 200000×30/1000000 = 7` 算力，退回 8 算力。按秒/次读取 `actualUnits`；不要把 `actualTokens` 当作秒数，也不要读取不存在的画布 `data.usage.input_tokens`。

页面重开或创建响应丢失，先调用：

```http
GET /api/v1/model-gateway/tasks/by-request/video_example_001
Authorization: Bearer <画布登录Token>
```

该恢复接口未找到返回 HTTP 404；它只表示当前尚未查到画布任务，不证明之前的创建请求永远不会到达。保持同一请求 ID 恢复或提交，不更换 ID 盲目重跑。

视频媒体接口返回原始媒体流，不包 JSON。使用画布登录 Token 请求 `/api/v1/videos/{data.id}/content`，可带 `Range`。长期保留仍走现有账号素材归档流程；临时上游 URL 不等于永久保存。

## 4. 状态和计费必须分别判断

| 字段 | 值 | 客户端行为 |
| --- | --- | --- |
| `status` | `queued/submitting/processing` | 任务未结束，按现有轮询继续查询 |
| `status` | `completed` | 必须同时返回有效的video_url或url；缺成品地址时继续查询原任务，不据此结算。地址有效后另看账务是否结清 |
| `status` | `failed/cancelled` | 生成未成功；不能仅凭此状态认定免费 |
| `status` | `unknown` | 外部提交或最终结果不明确，不新建请求重投 |
| `billingStatus` | `reserved` | 已预扣，尚未结算 |
| `billingStatus` | `pending_usage` | 任务结束但所需实际用量不完整，保留结果、等待核对 |
| `billingStatus` | `pending_balance` | 结果/用量已确认，补扣余额不足，等待余额处理 |
| `billingStatus` | `settled` | 最终金额已入账；此时读取 `settledCredits` |
| `billingStatus` | `released` | 已确认可释放预扣 |
| `billingStatus` | `submission_unknown` | 未能确认外部是否受理，或 New 结束查询但上游结果未确认；保留预扣，禁止自动重发 |
| `pollingPaused` | `true` | 网关任务待核对且没有任何上游任务/视频ID，后台停止无效轮询；前端显示静态提示，不转圈、不持续计时 |

待核对原因通过 `notice/error_detail` 返回安全说明，例如New返回HTTP400、参考图片HTTP404；不透传含签名直链或密钥的上游原文。画布保留任务与预扣，阻止直接重试生成；节点「信息」可查看任务ID和完整原因。暂停任务每次刷新画布只读取一次后端记录，读取失败也不形成定时循环；已有New任务ID的待核对任务仍可查询原任务并恢复结果。

Token 使用任务响应真实用量，总量或输入/输出分项由后台配置并随任务冻结。按次为成功任务一次；按秒使用配置的请求时长或响应实际时长。无参考视频/带参考视频、不同分辨率匹配相应价档。备注与折扣展示文案不参与计算。

同一任务的能力、连接与售价在创建时冻结，后续管理员改价或下架不改变原任务结算。画布用户账本与 New 服务账号账本独立；不读取上游消费账单来决定画布用户扣费。任务用量不完整时也不拿预扣量冒充实际消耗。

### 长等待与超时

可查询的通用视频任务前端每5秒读取一次，没有按 `startedAt` 强制失败的总时限；单次查询异常保留节点状态，下次继续读取原任务。任务由后端持久轮询，离开/刷新页面不取消任务。没有上游ID的待核对任务按上述`pollingPaused`暂停；不是通过等待固定时间将未知任务改成免费失败。后端访问 New 的单次 HTTP 超时为90秒，GET超时仅延后查询；POST超时为提交结果未知，不自动重发。

New 自己的异步任务总期限独立配置。当前官方宿主没有单插件超时元信息；`TASK_TIMEOUT_MINUTES=100` 是整个New实例的6000秒期限，扫描清理和连续查询失败阈值另行生效。New停止查询不能证明供应商未成功：插件须优先报告供应商实际状态；尚未确认时返回 `generation_status:"unknown"`、`billing_status:"submission_unknown"`。画布识别后保留预扣、原New任务ID及核对提示。仅不断GET已终止的New任务不会恢复其上游轮询，需管理员核对原任务，不能承诺自动找回结果。

此规则针对本文件的通用视频异步链路。其他文字同步请求、RunningHub工作流与独立旧协议使用各自等待策略，不共用这个6000秒设置。

## 5. 可供手动验证的请求顺序

以下使用 `curl` 语法，Windows 用 `curl.exe`。占位符和域名均须替换。执行创建请求可能产生实际费用，接口文档编写过程没有执行这些示例。

```sh
# 1. 已发布模型目录
curl "https://canvas.example.com/api/settings"

# 2. 如需上传素材；签名URL写回 quote.json 的 inputs
curl -H "Authorization: Bearer CANVAS_LOGIN_TOKEN" -F "modelId=PLATFORM_MODEL_ID" -F "file=@reference.png" "https://canvas.example.com/api/v1/model-gateway/media"

# 3. quote.json 按第3.2节填写，使用真实目录版本
curl -H "Authorization: Bearer CANVAS_LOGIN_TOKEN" -H "Content-Type: application/json" --data-binary "@quote.json" "https://canvas.example.com/api/v1/model-gateway/quote"

# 4. submit.json 为同一业务内容加上返回的 quoteId 和实际来源
curl -H "Authorization: Bearer CANVAS_LOGIN_TOKEN" -H "Content-Type: application/json" --data-binary "@submit.json" "https://canvas.example.com/api/v1/model-gateway/tasks"

# 5. 使用步骤4返回的 data.id
curl -H "Authorization: Bearer CANVAS_LOGIN_TOKEN" "https://canvas.example.com/api/v1/videos/CANVAS_TASK_ID"

# 6. 创建回执丢失时按原 requestId 恢复
curl -H "Authorization: Bearer CANVAS_LOGIN_TOKEN" "https://canvas.example.com/api/v1/model-gateway/tasks/by-request/ORIGINAL_REQUEST_ID"
```

## 6. 给下一阶段转换器的出站合同

这一节才是 New 转换器需要接收和返回的格式。`model` 已由服务端从平台 ID 映射为所绑定的 `upstreamModel`，以下示例的 `my-video-model` 表示 New 实际可调用的型号。New 令牌仅由画布后端添加；不能使用浏览器的画布登录 Token 调用 New。

### 创建

```http
POST /v1/videos
Authorization: Bearer <New服务端API令牌>
Content-Type: application/json
```

```json
{
  "model": "my-video-model",
  "prompt": "人物沿街道向前走，镜头缓慢跟随。",
  "inputs": [
    {"kind":"image","role":"reference_image","url":"https://media.example.com/person.jpg"}
  ],
  "parameters": {"resolution":"720p","ratio":"9:16","duration":5,"generateAudio":true,"watermark":false},
  "billing_mode": "input_output_tokens"
}
```

画布后端只发送以上五个顶层字段。用户 ID、画布 ID、报价、售价、`revision`、`requestId` 不向外透传。无素材时 `inputs:[]`；两个布尔参数显式发送。Token 分项模式传 `input_output_tokens`，总量模式传 `total_tokens`；画布按秒或次出售时当前出站 `billing_mode` 仍为 `total_tokens`，不混淆采购和销售单位。

创建的 2xx 响应必须有非空字符串 `id`（不超过 256 字节）；如果返回 `model`，必须与请求一致。推荐最小响应：

```json
{"id":"NEW_PUBLIC_TASK_ID","object":"video","model":"my-video-model","status":"queued","progress":0}
```

### 查询

```http
GET /v1/videos/NEW_PUBLIC_TASK_ID
Authorization: Bearer <New服务端API令牌>
```

推荐成功结果：

```json
{
  "id": "NEW_PUBLIC_TASK_ID",
  "object": "video",
  "model": "my-video-model",
  "status": "completed",
  "generation_status": "succeeded",
  "billing_status": "usage_available",
  "progress": 100,
  "video_url": "https://media.example.com/result.mp4",
  "duration": 5,
  "usage": {"total_tokens":300000,"input_tokens":100000,"output_tokens":200000}
}
```

| 字段 | 转换器返回约定 |
| --- | --- |
| `id` | 必须等于查询使用的公开任务 ID；禁止每次生成新 ID |
| `model` | 返回时须与创建请求一致 |
| `generation_status` | 查询时应明确返回 `queued/processing/succeeded/failed`；画布优先用它判断生成状态。上游未知时保留 `unknown`，不要省略后借宿主状态伪装成功或失败 |
| `billing_status` | `pending/pending_usage/usage_available/not_billable`；只描述事实，不授权跳过画布用量校验 |
| `video_url` | 成功时的 HTTP(S) 视频 URL；待用量时仍保留已成功的结果 |
| `duration` | 输出实际整数秒，有效范围 1–86400；仅能使用真实返回值。配置按响应时长结算时必须提供，否则待结算 |
| `usage.total_tokens` | 总量计费必需，正整数，不超过 9007199254740991 |
| `usage.input_tokens/output_tokens` | 分项计费必须成对返回真实非负整数，单项及合计不超过 9007199254740991；只给总量不能推算分项 |

分项模式可省略 `total_tokens`，画布仅将两个已知真实分项相加；如提供总量则必须与分项合计一致。现有解析也接受成对的 `prompt_tokens/completion_tokens`，两套别名同时存在必须一致。新转换器统一返回 `input_tokens/output_tokens`，不要发送数字字符串、小数或冲突值。

生成成功、用量未齐时：

```json
{"id":"NEW_PUBLIC_TASK_ID","generation_status":"succeeded","billing_status":"pending_usage","video_url":"https://media.example.com/result.mp4","usage":null}
```

仅明确生成失败且确认没有计费用量时：

```json
{"id":"NEW_PUBLIC_TASK_ID","generation_status":"failed","billing_status":"not_billable","usage":null}
```

上游/宿主查询超时不能伪装成第二种响应。仅有 HTTP 错误、丢失创建回执、无效任务 ID 或未知状态，不证明没有受理或没有费用。画布遇到不确定创建会保留预扣并停止自动 POST；拿到 ID 后只 GET。当前没有按画布 requestId 在 New 自动找回未知任务的接口，不能通过添加请求头宣称具备远端幂等。

## 7. 本阶段验收与后续工作

当前交付以代码和上述合同为准，不代表在线版本已经更新。画布的通用配置与调用已实现，既有原生协议入口仍保留。检查顺序：

1. 后台添加任意展示名称的通用模型，保存后重新打开，能力与原价一致。
2. 画布只提供该模型的分辨率、比例和秒数；素材超上限时明确拒绝，数量恰好到上限时正常进入报价。
3. 普通节点、助手生成、短剧镜头入口都使用同一通用模型目录和任务入口。
4. 模拟进行中、成功、失败、缺用量、提交未知与补扣不足；核对结果和账务独立显示，同一请求不重复扣费。
5. 上述画布合同确认后，再研究 New 如何映射请求、选择上游、规范状态与用量；按每种实际协议提供转换，而非凭模型名自动猜测。最后才进行真实渠道调用和账务核对。

既有插件文件作为上一阶段草稿保留，本轮不继续扩展、不要求导入、不部署。前一轮模拟测试记录见[待测试](../progress/pending-test.md#通用视频直连-new)，不将其当作本轮真实 New 联调结果。

### 实现入口

- 路由：`router/router.go`
- 前端统一请求：`web/src/services/api/model-gateway.ts`，入口分发：`web/src/services/api/video.ts`
- 能力合同与校验：`gateway/model/contract.go`、`gateway/service/validation.go`
- 报价、任务与结算：`service/model_gateway_tasks.go`
- 出站创建/查询及结果归一：`service/direct_new_video.go`
- 临时素材：`service/model_gateway_media.go`

配置操作说明见[通用视频接入](../plans/generic-video-new.md)。
