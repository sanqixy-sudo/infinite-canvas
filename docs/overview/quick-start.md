---
title: 快速开始
description: 运行当前分支并配置平台模型与存储
---

# 快速开始

当前分支使用源码构建。不要通过上游发布镜像安装本分支，也不要再把供应商 Key 填入用户浏览器。

## 启动当前源码

在仓库根目录复制环境配置：

```bash
cp .env.example .env
```

编辑 `.env`，设置 `ADMIN_USERNAME`、独立的 `ADMIN_PASSWORD` 和固定随机 `JWT_SECRET`。本地体验默认 SQLite；正式部署先按[PostgreSQL 文档](../backend/postgresql.md)配置数据库。

```bash
docker compose -f docker-compose.local.yml up -d --build
```

打开 `http://localhost:3000`，在登录页使用配置的管理员账号。管理员只在新库首次启动时创建，改环境变量不会重置已有密码。

## 首次配置

1. 进入后台「模型接入」，选择画布服务器直连 New，填写 New 地址和 New API 令牌。添加实际可调用的模型 ID、素材数量、分辨率、比例、秒数及价格，保存并发布。New 需要安装识别[画布合同](../backend/canvas-video-api.md)的对应插件，保存配置不等于渠道已联调。
2. 在「系统设置」选择服务器本地文件或 R2。R2 使用 S3 Access Key ID 和 Secret，不使用 Cloudflare API Token；配置启用及公开 HTTPS 域名后，再实际上传读回验证。本地存储的临时参考素材访问地址填写画布 HTTPS 域名；R2 模式无需此项，不能把 R2 域名拼接画布 API 路径。
3. 返回工作台，创建项目和画布，添加文本、图片或视频节点；从已发布清单选择模型。先核对能力、报价和参考素材，再提交生成。
4. 需要公共提示词时，在后台「提示词管理」按需同步。充值和扩容当前采用管理员人工确认，先配置真实套餐再对外使用。

## 数据与任务

业务页面要求登录。项目支持账号同步，素材可以保存在当前浏览器或账号空间；浏览器缓存并未全部移除。切换 R2 不自动搬迁旧文件，也不要直接清除尚未同步的创作。

通用视频由后端提交与轮询；浏览器关闭后已接受的任务继续处理。提交结果不确定时保留预扣、停止自动重投，请核对原任务。文字流及其他任务的恢复边界见[待办](../progress/todo.md)，不等同于所有类型都已实现重启恢复。

进一步阅读：[Docker 部署](docker.md)、[本地开发](../backend/local-development.md)、[New 插件](../../integrations/new-api/README.md)和[待测试记录](../progress/pending-test.md)。
