# PostgreSQL 正式部署

本项目正式部署选择 PostgreSQL。本地开发仍可用 SQLite；MySQL 驱动保留，Redis 不作为用户、余额、流水、订单、任务和制作计划的主数据库。

SQLite 本身可以用于商业软件，选择 PostgreSQL 的依据是本项目有并行扣费、任务状态更新、素材登记与团队操作，而不是“轻量就不能商用”。PostgreSQL 提供并发事务和行锁；现有 GORM、事务、条件更新和唯一约束继续使用。图片、视频和音频文件仍放本地存储或 R2 等对象存储，数据库保存业务记录与文件索引。

已在用户新服务器的现有宝塔PostgreSQL18.6与新建 `huabu` 空库部署应用，完成构建、登录、业务列表、项目保存/读回及容器重启后的数据保留检查，范围见[恢复记录](../progress/pending-test.md#新服务器画布与现有-postgresql-恢复)。下方PG17双容器模板、旧数据迁移、并发扣费与恢复演练仍需单独验证，不能由这次单实例部署推定通过。

## 现有宝塔 PostgreSQL 的本机连接

当前运行实例位于 `/opt/xiaomeng-canvas`，使用该目录下的 `compose.yml` 和私有 `.env`；不要拿仓库PG17模板直接覆盖它。应用镜像由 `source/` 当前源码构建，上传数据挂载 `data/`，固定JWT和密码保存在 `.env`。

用户原库仅本机监听时，可为PG增加专用Unix socket目录并将该目录只读挂载到应用容器。当前宿主目录是 `/www/server/pgsql/socket`，容器路径 `/pgsocket`，DSN为 `host=/pgsocket port=5432 user=huabu dbname=huabu sslmode=disable connect_timeout=10`。密码通过 `PGPASSWORD` 单独传入，认证沿用已有 `pg_hba.conf`；此方式没有验证外部TCP密码连接，也不需要把数据库端口公开。

增加socket目录前备份PG配置，并保留原socket目录及其他客户端连接。本轮实测宝塔PG18.6将 `ALTER SYSTEM` 中单个带逗号的字符串写成了一个带引号路径，启动失败；改为配置文件中的正确列表 `/tmp, /www/server/pgsql/socket` 后恢复，两处均验证接受连接。勿把该错误配置当作可直接复制的操作步骤。

日常操作：进入 `/opt/xiaomeng-canvas` 后使用 `docker compose -f compose.yml ps`、`logs --tail 100 app`、`restart app`；更新源码后使用 `build app` 和 `up -d app`。域名由用户后续反代到 `http://127.0.0.1:3000`，本轮未改既有网站配置。

## 同服务器双容器：新安装

使用 `docker-compose.local.yml` 作为应用基础配置，叠加 `docker-compose.postgres.yml`。数据库使用 `postgres:17-alpine`，命名卷挂载 `/var/lib/postgresql/data`；未使用 `latest` 跨大版本升级。

1. 复制 `.env.example` 为 `.env`。设置管理员密码和固定的 `JWT_SECRET`，再填写两个独立随机数据库密码：

   ```dotenv
   POSTGRES_ADMIN_PASSWORD='<数据库管理密码>'
   POSTGRES_APP_PASSWORD='<画布连接密码>'
   ```

   示例中没有可直接使用的默认数据库密码。`.env` 不提交 Git；文件备份按凭据保管。单引号可避免 `.env` 将密码中的 `$` 当成变量展开。

2. 在新安装目录启动，以下命令会构建镜像，应由部署者执行：

   ```bash
   docker compose -f docker-compose.local.yml -f docker-compose.postgres.yml up -d --build
   ```

   后续 `ps/logs/stop/start` 等操作也使用这两个 `-f`，保持同一目录与 Compose 项目名。不要在已有站点旁直接执行后把新空库当成迁移成功。

3. 应用仍从原来的 3000 端口提供服务，沿用现有反向代理入口。PG 容器没有 `ports`，应用通过 Compose 网络中的 `postgres:5432` 访问数据库。

4. PostgreSQL 健康检查使用 TCP；正式服务就绪后应用才启动。空数据卷的初始化脚本创建 `canvas_app`，它拥有 `infinite_canvas` 数据库和 `public` schema，无超级用户、建库或建角色权限。应用通过 `PGPASSWORD` 使用该账号，应用容器中的管理密码变量被清空覆盖。

5. 画布启动时按现有模型执行 `AutoMigrate`，首次空库会创建默认管理员。建表不等于把原 SQLite 记录导入 PG。

叠加配置会覆盖应用的 `STORAGE_DRIVER/DATABASE_DSN`，所以 `.env` 中本地开发的 SQLite 设置不会被当作生产连接。现有 `./data:/app/data` 继续保存上传文件、日志和临时素材；PG 数据在独立命名卷内。

官方镜像的初始化脚本只在空卷运行。已有卷更改 `.env` 不会自动修改数据库密码，须在 PostgreSQL 内修改对应角色密码，再同步应用环境并重建应用容器；不要删除数据卷来“修复密码”。PG 大版本升级要单独迁移，不能仅改镜像数字或挂载目录。

## 已有 1Panel 或独立 PostgreSQL

若 1Panel 已管理 PostgreSQL，无须再启用上面的数据库服务。在其控制台创建专用数据库及普通数据库所有者账号，让应用容器所在网络能够访问，再在应用 `.env` 设置：

```dotenv
STORAGE_DRIVER=postgres
DATABASE_DSN='host=db.example.com port=5432 user=canvas_app dbname=infinite_canvas sslmode=verify-full connect_timeout=10'
PGPASSWORD='<对应账号密码>'
DATABASE_MAX_OPEN_CONNS=20
DATABASE_MAX_IDLE_CONNS=5
DATABASE_CONN_MAX_LIFETIME=30m
DATABASE_CONN_MAX_IDLE_TIME=5m
```

`postgresql` 也是合法驱动名，建议统一写 `postgres`。pgx 从 `PGPASSWORD` 读取密码，避免手动拼接含特殊字符的 URL。远程数据库的 TLS 证书和根证书按实际数据库配置；同服务器的隔离 Docker 网络可按实际条件使用 `sslmode=disable`。应用容器内的 `127.0.0.1` 指向应用容器自身，不能用它连接另一个数据库容器。

数据库需事先创建，应用账号有目标 schema 的建表、读写权限即可，不需要服务器级 `CREATEDB`。源码保留“数据库不存在时尝试创建”的现有行为，但普通账号遇到不存在的数据库会报错，不应通过授予超级用户权限来代替正确创建数据库。

## 连接池与启动行为

| 配置 | 默认 | 作用 |
| --- | --- | --- |
| `DATABASE_MAX_OPEN_CONNS` | 20 | 每个后端进程最多连接数，必须大于 0 |
| `DATABASE_MAX_IDLE_CONNS` | 5 | 空闲连接数，允许 0，不大于最大连接数 |
| `DATABASE_CONN_MAX_LIFETIME` | 30m | 连接复用最长时间，0 表示不按寿命关闭 |
| `DATABASE_CONN_MAX_IDLE_TIME` | 5m | 空闲连接最长保留时间，0 表示不按空闲时长关闭 |

这些设置应用于 PostgreSQL/MySQL，不改变 SQLite 的连接模式。连接数需要按后端实例数合计，并为管理和备份预留额度；20 是初始配置，不是经过压测得出的容量保证。

初始化检查/建库的调用设置 10 秒上下文超时，示例 DSN 也配置 `connect_timeout=10`。未知驱动和不合法连接池配置会在启动时直接报错，不再把 `redis`、`postresql` 等拼写当成 SQLite 回退。

本轮修正任务中心 `UNION ALL` 的首分支空金额为 `DECIMAL(20,2)`，避免 PostgreSQL 将前两段 NULL 合并成 text 后无法与视频任务的 numeric 金额合并。数据库实际金额字段继续使用现有定点数定义，不另做价格或账本重构。

## 已有 SQLite 数据切换

**本次没有执行数据迁移，也没有提供自动迁移器。** SQLite `.db` 文件、SQL `.dump` 不能当作 PostgreSQL 备份直接恢复。应用自动建表也不会复制原有数据。

切换时按实际数据库执行：

1. 停止新生成、支付写入和项目编辑，确认在途任务的处理方式；暂停应用与后台 worker 写入，不只关闭网页。保留已经提交任务的上游 ID、请求快照、预扣和结算状态，不换编号重投。
2. 备份 SQLite 一致快照（使用 SQLite backup 功能或完整停写后的快照）、原 `.env`、部署文件以及整个媒体数据目录。不要在仍写入时只复制主 `.db` 而遗漏 WAL 中的数据。
3. 在隔离 PG 库中按当前 GORM 模型建立目标结构。选择并核对 SQLite → PG 导入工具和字段映射后再导入；不能直接运行 PG 应用产生新默认账号后无条件覆盖原账号。导入须保留主键、账号归属、唯一键、JSON、可空用量、时间与定点金额；重点处理 SQLite 整数布尔值到 PG boolean 的转换。
4. 比对各表行数和主键，核对用户余额、流水总额、订单状态、任务预扣与实扣、画布 JSON、制作计划、团队关系和文件索引。媒体文件无需搬进数据库；原路径、对象键及访问配置须保留。
5. 在隔离连接上验收登录、项目保存/恢复、素材标签筛选、任务中心、团队操作、模拟预扣/退补及重复提交。PG 查询行为与 SQLite 不完全相同，不能仅因驱动可连接就算验收通过。
6. 保持停写，备份最后一致快照并完成正式导入，修改应用数据库连接后重启。确认实际连接为 PG，验收通过后开放写入。
7. 若 PG 尚未开放写入，可恢复原 SQLite 与配置回退；PG 已产生新数据后必须先核对和回迁新增数据，不能直接切回旧 SQLite 丢失期间订单和创作记录。

是否保留或放弃现有测试数据需要在实际切换时明确，默认保留。本轮没有清空、删除或覆盖任何现有数据库和媒体。

## 备份与恢复

同服务器模板的数据库备份可使用 PG 自带 `pg_dump`。在 Linux 部署目录执行下列示例，输出为 custom 格式备份，命令不包含数据库密码：

```bash
mkdir -p backups
docker compose -f docker-compose.local.yml -f docker-compose.postgres.yml exec -T postgres pg_dump -U postgres -d infinite_canvas -Fc --no-owner --no-acl > backups/infinite_canvas.dump
```

每次使用不同文件名并确认命令成功，避免覆盖上一份有效备份。正式定时备份应检查退出状态、备份大小并复制到异机存储；此处未安装定时任务。备份还应包含上传文件/对象存储清单、JWT 与渠道加密配置，只有 SQL 不代表整个产品可恢复。

恢复先在空的隔离 PG 数据库中用 `pg_restore --exit-on-error --no-owner --no-acl` 验证，再比对核心记录并操作登录、画布和素材。不要以“备份命令成功”代替恢复演练，也不要对运行中的业务库执行清空恢复命令。

## 参考

- [SQLite 官方选型说明](https://www.sqlite.org/whentouse.html)：单文件数据库同一时刻只有一个写者，是否适合取决于写入并发。
- [PostgreSQL 并发控制](https://www.postgresql.org/docs/17/mvcc-intro.html)：MVCC、事务隔离与行锁。
- [PostgreSQL 官方容器](https://hub.docker.com/_/postgres)：持久卷、初始化和密码行为。
- [pgx 连接配置](https://pkg.go.dev/github.com/jackc/pgx/v5/pgconn#ParseConfig)：DSN 与 PG 环境变量。
- [PostgreSQL UNION 类型推断](https://www.postgresql.org/docs/17/typeconv-union-case.html)。
