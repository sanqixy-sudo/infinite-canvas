---
title: Docker 部署
description: 从当前分支构建画布应用并保留业务数据
---

# Docker 部署

本分支从源码构建，使用 `docker-compose.local.yml`。默认 `docker-compose.yml` 指向上游发布镜像，不能用它安装或更新本分支功能。

正式部署选择[PostgreSQL](../backend/postgresql.md)：已有宝塔/1Panel 数据库直接连接；全新双容器安装可叠加 `docker-compose.postgres.yml`。当前服务器使用自己的 `/opt/xiaomeng-canvas/compose.yml` 与私有 `.env`，不要直接用仓库模板覆盖。

## 从源码启动

在仓库根目录复制配置：

```bash
cp .env.example .env
```

设置管理员账号、独立密码和固定随机 `JWT_SECRET`，再构建：

```bash
docker compose -f docker-compose.local.yml up -d --build
```

前端监听 3000，后端通过镜像内部代理提供接口；访问 `http://localhost:3000`。已有部署先备份数据库、配置和媒体，更新时沿用原 Compose 项目与数据卷。更新应用不需要清空数据库或删除卷。

## 数据与存储

单容器模板将 `./data` 挂载至 `/app/data`，保存本地文件、临时素材及 SQLite 开发数据库。SQLite 可显式设置 `DATABASE_DSN=/app/data/infinite-canvas.db`；正式 PG 数据存储与连接方式见数据库文档，不能把 SQLite 文件当 PG 备份恢复。

R2 文件实际写入对象存储，数据库保留文件索引；通用视频参考素材在 `data/gateway-inputs` 保留临时暂存与清理元数据。已有对象仍按原提供商读取，配置切换不自动搬迁旧数据。R2 凭据和 New 令牌仅保存在服务端。

## 更新与验收

使用仓库模板的部署，在原目录沿用相同Compose文件构建并更新app；当前服务器还须先按下节合并静态文件，不能只执行`build app`与`up -d --no-deps app`。切换后检查`/api/health`、登录、项目读回、素材读取和任务中心；失败按备份与旧镜像回退。数据库已经产生新写入时，应先核对新增数据再决定回退，不能直接恢复旧库覆盖。

当前部署为`xiaomeng-canvas:review-775f1a8ad5cf`，源码入口`/opt/xiaomeng-canvas/source`指向`releases/review-775f1a8ad5cf`。Docker生产构建和23项线上只读检查通过；实际画布交互、长片、真实渠道扣退及复杂故障恢复仍须按[待测试记录](../progress/pending-test.md#节点底栏更新与首页静态缓存修复)逐项验收，构建通过不代表完整类型检查或真实生成通过。

## 当前服务器的静态资源维护

以下仅适用于现有`/opt/xiaomeng-canvas`部署。服务器已有维护脚本`/opt/xiaomeng-canvas/incoming/repair_static.py`，它不是仓库内可通用于新服务器的脚本；其他服务器须单独配置与验证，不能直接假定这些路径存在。

该站点的Nginx使用`/_next/static/`到`/opt/xiaomeng-canvas/static-assets/`的alias，静态文件保留长期`immutable`缓存，其他页面入口使用`Cache-Control: no-store`；HSTS与Alt-Svc保留。共享目录已合并原始镜像、上一镜像和当前镜像共213个静态文件，保留旧版本资源供尚未刷新的页面使用；同路径内容冲突时脚本停止，不覆盖旧文件。Nginx配置备份位于`/opt/xiaomeng-canvas/backups/static-cache-repair/nginx.conf`，当前配置已通过检查与重载，未修改其他站点。

后续更新顺序：

1. 备份PG、data、私有`.env`、Compose及当前源码/镜像引用；本轮备份为`/opt/xiaomeng-canvas/backups/before-775f1a8ad5cf`。构建带唯一版本标签的新镜像，不覆盖当前运行标签。
2. 切换app之前，用该新镜像的完整唯一标签执行服务器现有脚本：

   ```bash
   python3 /opt/xiaomeng-canvas/incoming/repair_static.py <唯一版本image标签>
   ```

   成功后再继续；路径冲突或收集失败时停下，不切换容器、不删掉旧归档来绕过错误。
3. 将现有Compose的app镜像和源码入口切到本次版本，再用原Compose项目更新app，沿用PG连接与data挂载；检查健康、入口HTML引用的全局/模块CSS、登录及原项目/素材/任务。
4. 若Cloudflare仍返回引用旧文件的入口HTML，使用控制台自定义清除具体URL。此次仅清除`/`、`/login`、`/workspace`、`/models`和旧`1u0rq93r6bpvb.css`的完整URL，随后公网首页引用新`1lu8_vfux8qmb.css`；4个页面与40个去重静态资源共44项实际GET通过，含旧hash CSS，响应类型正确。根据实际异常选择URL，不清业务数据、不改R2素材域名，也不以全站清除代替核对源站资源。

静态归档用于减少跨版本缓存失配，仍需验证旧标签页、长期CDN缓存和独立静态工具入口；本次首页截图恢复不能代替真实画布登录后的宽窄节点、浮层缩放与任务状态验收。
