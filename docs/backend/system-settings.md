---
title: 系统配置数据结构
description: settings 表中的统一模型接入、公开目录与私有配置
---

# 系统配置数据结构

模型的唯一管理入口为后台「模型接入」：渠道、模型目录和四类默认模型。系统设置保留账号、存储等配置，不再重复编辑普通模型。当前实现与验收边界见[统一多渠道模型接入](../plans/unified-model-access.md)和[待测试](../progress/pending-test.md#统一多渠道模型接入)。

## 配置存储与保存

`settings` 以 JSON 保存配置：`public`、`private`，以及独立的 `commerce` 和默认 Skill 初始化标记。统一模型接入复用现有表，不新增渠道或模型关系表，也不自动迁移旧模型配置。

| 私有字段 | 内容 |
| --- | --- |
| `private.channels[]` | 独立渠道 ID、名称、分组、协议、Base URL、服务端密钥池、启停、超时及可选媒体地址/高级转译 |
| `private.modelAccess` | `revision`、平台模型开放开关 `enabled`、发布项 `models[]` 和 `defaults.text/image/video/audio` |
| `private.promptSync` | 提示词同步开关与 Cron |
| `private.auth` / `private.storage` | 登录密钥与服务器存储设置，分别沿用现有配置 |

`GET/PUT /api/admin/model-access` 读取/保存统一模型配置；渠道及池内密钥只返回 `hasApiKey`，不回传 Key。池内空 Key 仅按同一渠道 ID、密钥 ID、协议和站点保留；删除项即删除密钥，更换站点或协议须重填。一个渠道可管理多个 Key，不必重复填写地址和模型。

保存检查 `revision`，事务内更新普通渠道与 `modelAccess`；并发冲突拒绝覆盖。系统工作流渠道由原入口维护，不被该保存覆盖。普通系统设置保存保留最新统一模型配置。容量统计只更新对应提供商的容量字段，不回写网络请求前的整份系统配置。上述保护不代表其他表单均具备同样的版本冲突流程。

旧 `private.gateway` 不再作为新模型发布的配置入口；没有自动导入、旧字段回退或清理历史任务的逻辑。部署前须备份并在新入口明确配置/发布模型。

## 渠道与发布模型

| 渠道字段 | 说明 |
| --- | --- |
| `id` / `name` | 独立、稳定的渠道标识与中文显示名 |
| `protocol` | 现有供应商协议，新增 `new-api`；`gateway` 用于独立视频中间件 |
| `baseUrl` / `apiKey` | 仅管理端配置，实际供应商认证由服务端添加 |
| `group` | 可选渠道分组，用于管理列表筛选 |
| `keys[]` | 最多 100 个 `{id,name,apiKey,enabled,hasApiKey}`；非空时为权威凭据并清空单 `apiKey`，池空时使用单密钥模式 |
| `keyStrategy` | `round-robin`（默认）或 `random`，只选择已启用且有值的密钥 |
| `enabled` / `timeout` | 渠道启停与超时；停用后不接受新任务 |
| `mediaBaseUrl` | New/gateway 本地参考素材可访问地址；R2/S3 使用对象存储公开地址 |
| `parameterTranslation` | 可选高级请求转译原文；按真实上游型号编写，不向普通用户返回 |
| `models` / `modelCapabilities` | 保存时从发布项生成的平台 ID 列表与显式分类；不按名称猜测或权重随机切换 |

启用渠道至少需要一个有效密钥。目录、声音列表和报价不推进轮询；新执行选择密钥，异步任务与视频查询沿用提交时的快照。请求失败不自动切 Key 重投。轮询游标在当前后端进程中并发保护，重启后归零，多副本各自调度，不代表跨实例的全局轮询。

| 发布项字段 | 说明 |
| --- | --- |
| `id` / `name` | 稳定平台模型 ID 与显示名称 |
| `channelId` / `upstreamModel` | 唯一渠道绑定与真实上游型号；请求、任务、报价和账本使用平台 ID，服务端出站才映射为上游型号 |
| `kind` | `text`、`image`、`video`、`audio` |
| `enabled` | 是否发布；只有有效且启用渠道中的已发布项进入公开目录 |
| `apiMode` | 文字 `chat/responses`，图片 `images/chat/responses`，音频 `speech`，视频 `video` |
| `credits` | 文字、图片、音频固定单价，非负、最多两位小数；图片批量请求按数量计费 |
| `capabilities` | `imageEdit/maxImages/vision/tools/structuredOutput`；服务端在调用和扣费前校验 |
| `requestOptions` | `responseFormat: url/b64_json`、`sendQuality`、固定 `quality/size`、`stream`、`maxTokens`；按实际协议映射，关闭质量参数时不携带 quality |
| `video` | 视频 `definition`（能力、原价、规格）和 `policy`（售价与展示信息），沿用专用报价和结算 |

Gemini 原生文字使用 `chat`、图片使用 `images`；服务端映射到原生 GenerateContent。Gemini TTS 使用 `speech`，原生 PCM 结果按现有路径转成 WAV。可配置协议不等于任意上游型号均已实测。

视频发布仅绑定 `new-api` 或 `gateway` 渠道。同一 New 渠道可混合文字、图片、音频和视频，不能把整个渠道识别成视频。New 视频由管理员填写独立模型能力和价格，暂不支持直接编辑多规格；gateway 通过 `POST /api/admin/model-access/channel-catalog` 按指定渠道读取完整目录。视频变更渠道或上游绑定后，须先保存未发布草稿、核对能力和价格再发布。已有视频任务继续使用冻结连接、能力和售价。

高级转译只允许发布 **Images 图片或 Speech 音频**，且 `requestOptions` 必须为空；不允许以此绕过文字能力或通用视频报价。公开 `parameterTranslationModels` 使用平台 ID，服务端按绑定的 `upstreamModel` 找脚本；规则原文和凭据不公开。

## 管理端渠道与 Key 检测

`POST /api/admin/model-access/channel-test` 接收 `{ revision, channelId, keyId? }`，仅管理员可调用。密钥池必须指定 `keyId`，单密钥模式省略；检测已保存的配置，支持停用渠道和停用 Key。版本冲突在出站前拒绝，不接受客户端传入地址或密钥。

响应沿用 `{ code, data, msg }`，`data` 包含 `channelId`、`keyId`、`checkedAt`（RFC3339）、`elapsedMs`、`status`、可选 `httpStatus/modelCount/hasMore`、`requestSent` 和安全中文 `message`。上游异常正文、密钥与地址不回传。状态区分 `ok/unauthorized/forbidden/rate_limited/unsupported/timeout/dns_error/tls_error/network_error/upstream_error/invalid_response`。

OpenAI/New API/Grok2API/APIMart/Ark/TokenDance 使用配置地址对应的 `/models`，Gemini 读取 `/v1beta/models` 首页，gateway 读取 `/v1/models`。每次只做一次 GET，15 秒超时、响应上限 4 MiB、不跟随重定向、不重试。MiniMax/MiMo/KIE 的静态目录及 AutoDL 的公开目录不能验证密钥，返回 `unsupported` 且不出站。目录请求通过不证明生成权限、余额或额度；检测不生成、不扣费、不改变启停和轮询游标。

后台渠道行检测首个已启用且已保存的 Key；密钥管理支持逐项与跨页所选批量检测，最多并行 3 项，可取消未发送项，已发项仍等待结果。草稿须先保存；结果只保留当前页面会话，配置版本或登录会话变化后丢弃迟到结果。渠道/Key 编辑保存还检查打开时版本，防止脱敏读回相同导致旧编辑覆盖新密钥；默认模型草稿单独核对编辑前默认快照，冲突时保留草稿并提供放弃重载。

## 公开目录

`GET /api/settings` 返回的 `modelChannel` 由发布配置投影，不直接返回私有配置。

| 字段 | 说明 |
| --- | --- |
| `availableModels` | 已发布平台 ID 列表 |
| `channels[]` | 按真实渠道 ID 分组的可用模型；可包含系统工作流公开信息 |
| `modelCosts` | 固定收费项使用平台 ID 和 `billingUnit: call`；视频携带冻结报价所需能力与售价概览，不把预扣概览当最终金额 |
| `defaultModel` / `defaultTextModel` | 默认文字模型的平台 ID |
| `defaultImageModel` / `defaultVideoModel` / `defaultAudioModel` | 对应类别的默认平台 ID；默认项必须已发布且渠道启用 |
| `allowUserRemoteChannel` | 来自统一模型开放开关；管理员测试仍需登录及有效发布配置 |
| `systemPrompt` / `systemPrompts` | 现有系统提示词 |
| `allowCustomChannel` | 历史字段，不开放个人 Key 或浏览器模型直连 |

每个公开渠道的 `models` 为平台 ID；以下映射均以平台 ID 为键：`modelCapabilities`（显式类别）、`modelNames`、`modelUpstreamModels`、`modelApiModes`、`modelRequestOptions`、`modelAccessCapabilities`。`gatewayModels` 只含该渠道已发布的视频定义。公开元信息不包含 Base URL、API Key 或转译脚本。

用户选择无历史值时使用对应默认模型；已选模型或渠道失效时显示不可用并阻断新提交，不自动换模型或渠道。画布、助手、小说、拆解、团队和独立创作入口均传递同一平台身份。旧个人模型设置不参与调用；浏览器本地素材保存不受此限制。

`public.auth.allowRegister` 控制注册入口与注册接口；`public.auth.linuxDo.enabled` 控制 Linux.do 登录，客户端密钥仍在私有配置中。

## 临时参考素材与存储配置保护

通用视频的R2参考素材不入正式文件表，位置记录在 `gateway-inputs/*.r2.json`。系统设置保存同时检查正式文件与临时引用：仍有临时对象时不能删除提供商或改动其ID、类型、Endpoint和Bucket，可停用新上传或更新访问凭据。损坏的临时索引不能视作没有引用；清理完毕后才解除位置保护。

配置保存与临时引用登记使用同一把进程内短锁；登记前重读当前存储，拒绝已移除、停用、切换模式或改地址/桶的旧配置快照，网络上传和删除都在锁外执行。此约束适用于当前单后端进程；多副本需共享临时索引与跨进程协调，不能仅复制此进程锁。

`promptSync` 字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `enabled` | boolean | 是否开启定时同步，默认开启 |
| `cron` | string | Cron 表达式，默认每天 0 点 |
