# 小盟视频工作台

在一张画布中组织剧本、参考素材、图像、视频和短剧镜头。

创建项目与画布，连接素材和模型节点，再将生成结果整理到制作计划、任务中心和成片中。模型由管理员统一配置，用户选择已发布的能力与价格。

## 核心功能

- **项目画布：** 多画布项目、节点连线、参考素材、撤销重做、项目导入导出及 3D 导演台。
- **短剧制作：** 分集与镜头计划、AI 拆镜确认、生成任务、配音字幕、成片导出和团队审片。
- **模型接入：** 画布后端直连 New，统一视频请求，按配置限制素材、比例与时长，支持 Token、秒和次计费及预扣退补。
- **素材与空间：** 文件夹、标签、多目录归类和账号空间，支持服务器文件存储与 Cloudflare R2。

具体实现与待验收边界见[功能说明](docs/overview/features.md)及[待测试记录](docs/progress/pending-test.md)。浏览器业务缓存仍有保留，全云存储收敛尚未完成。

## 快速开始

在当前源码仓库根目录使用 Docker Compose。先复制配置：

```bash
cp .env.example .env
```

修改 `.env` 中的 `ADMIN_USERNAME`、`ADMIN_PASSWORD` 和固定随机的 `JWT_SECRET`，再构建当前源码：

```bash
docker compose -f docker-compose.local.yml up -d --build
```

访问 `http://localhost:3000`，使用配置的管理员账号登录。进入「模型接入」填写服务端 New 连接与模型规则，进入「系统设置」配置存储；用户侧不填写供应商 Key。首次启动创建管理员，修改 `.env` 不会重置已有账号密码。

上述单容器使用 SQLite，适合本地体验。正式部署使用[PostgreSQL 配置](docs/backend/postgresql.md)；已有数据库、媒体和在途任务按文档保留，切换数据库不等于迁移数据。仓库默认的 `docker-compose.yml` 指向上游发布镜像，不包含本分支改动。

## 文档

- [快速开始与首次配置](docs/overview/quick-start.md)
- [Docker 部署](docs/overview/docker.md) · [本地开发](docs/backend/local-development.md)
- [画布通用视频接口](docs/backend/canvas-video-api.md) · [New 插件](integrations/new-api/README.md)
- [节点手册](docs/canvas/canvas-node-manual.md) · [快捷键](docs/canvas/canvas-shortcuts.md)
- [待办](docs/progress/todo.md) · [待测试](docs/progress/pending-test.md) · [完整文档索引](docs/index.md)

## 来源与许可

本分支基于 [tigerowo/infinite-canvas](https://github.com/tigerowo/infinite-canvas)，沿用其基于 [basketikun/infinite-canvas](https://github.com/basketikun/infinite-canvas) 并合并 [HuFakai/infinite-canvas](https://github.com/HuFakai/infinite-canvas) 的工作。原作者及第三方许可声明保留。

项目许可见 [LICENSE](LICENSE)，二开记录见[保护清单](docs/forkCustomizations.md)。
