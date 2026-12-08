#!/bin/sh
set -eu

# 官方镜像仅在空数据目录执行；应用使用普通库所有者，不使用 postgres 超级用户。
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  --set=ON_ERROR_STOP=1 --set=app_password="$APP_DB_PASSWORD" <<'SQL'
CREATE ROLE canvas_app LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
ALTER DATABASE infinite_canvas OWNER TO canvas_app;
ALTER SCHEMA public OWNER TO canvas_app;
SQL
