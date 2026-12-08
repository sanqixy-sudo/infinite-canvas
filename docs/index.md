# 无限画布文档索引

## 项目介绍

- [快速开始](overview/quick-start.md)
- [功能介绍](overview/features.md)
- [Docker 部署](overview/docker.md)
- [第三方 GitHub 提示词仓库](overview/third-party-prompt-repositories.md)

## 操作手册

- [画布节点操作手册](canvas/canvas-node-manual.md)
- [画布快捷键](canvas/canvas-shortcuts.md)

## 开发文档

- [统一多渠道模型接入：四类发布、默认与身份绑定](plans/unified-model-access.md)
- [短剧制作开发路线与阶段进度](plans/short-drama-production.md)
- [故事创作、小说改编与 Reveric 工作流融合](plans/story-writing.md)
- [Seedance 分组、中间件与 Token 结算](plans/seedance-model-gateway.md)
- [通用视频直连 New：配置、协议与结算](plans/generic-video-new.md)
- [NewToken四模型特殊竖屏：Token分项与官方宿主校验](../integrations/new-api/plugins/tasks/xiaomeng-newtoken/0.3.1/README.md)
- [算力 AI Mini 301 / Fast 933：New 按次插件、模型映射与超时](../integrations/new-api/plugins/tasks/xiaomeng-suanli-seedance/0.1.1/README.md)

- [本地开发](backend/local-development.md)
- [接口响应约定](backend/api-response.md)
- [画布通用视频调用接口：素材、报价、任务与出站合同](backend/canvas-video-api.md)
- [系统配置数据结构](backend/system-settings.md)
- [后端数据库说明](backend/backend-database.md)
- [PostgreSQL 正式部署与数据切换](backend/postgresql.md)
- [画布数据结构](backend/canvas-data-structure.md)

## 商务合作

- [开源协议](business/license.md)
- [商务合作](business/business.md)

## 赞助支持

- [打赏支持](support/donate.md)

## 项目进度

- [待测试](progress/pending-test.md)
- [TODO](progress/todo.md)

## 说明

- 未登录时画布项目与「我的素材」保存在浏览器本地；登录且账号同步可用时同步到账号。制作计划和本轮故事创作沿用登录账号范围，本机草稿继续保留。历史本地数据与业务缓存尚未全部迁出，见[存储待办](progress/todo.md#云存储与数据恢复)，不直接清空未同步创作。
- 创作模型统一由平台云端提供，供应商协议和密钥由管理员在服务端维护；用户不能自配模型 Key 或回退浏览器直连。历史个人配置不主动删除，但不参与调用。
- 登录账号的个人空间默认含 1 GiB 免费基础额度，后台可调整；钱包显示文件索引统计，充值与永久扩容采用管理员人工确认，尚未接入在线支付。
