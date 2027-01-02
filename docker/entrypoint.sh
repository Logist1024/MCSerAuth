#!/usr/bin/env bash
# MCSerAuth 单镜像入口（PID 1）：先执行数据库迁移，再同容器拉起 server 与 web。
# 任一进程退出即整体退出（交给 Docker restart 策略重启），SIGTERM/SIGINT 转发给两个子进程。
#
# 手动执行一次性命令（entrypoint 会先切到 /app/server，相对路径与受监管进程一致）：
#   docker run --rm mcserauth node scripts/migrate.mjs   # 只跑迁移
# 已在运行的容器内执行时用绝对路径：
#   docker compose exec mcserauth node /app/server/scripts/migrate.mjs
set -euo pipefail

# 镜像内本脚本位于 /app/entrypoint.sh，从自身位置推导根目录
APP_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

stopping=0
shutdown() {
  stopping=1
  # 只 kill 已启动的进程：信号可能在迁移阶段到达，此时两个服务进程还不存在。
  for pid in "${MIGRATE_PID:-}" "${SERVER_PID:-}" "${WEB_PID:-}"; do
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done
  true # trap 处理函数不能以非零退出，否则 set -e 会让脚本直接死掉
}

# trap 必须先于迁移安装（P1-14）：迁移期间的 docker stop 也要能立刻中断迁移并退出，
# 而不是信号被忽略、10 秒后被 SIGKILL —— 迁移被打断时留下半套变更的风险更高。
trap shutdown TERM INT

# 显式传参时直接 exec，不进入监管模式。一次性命令从 server 目录执行：
# `node scripts/migrate.mjs`、备份脚本的相对 DATABASE_URL 都按这个基准解析。
if [ "$#" -gt 0 ]; then
  cd "$APP_ROOT/server"
  exec "$@"
fi

echo '[entrypoint] applying database migrations...'
cd "$APP_ROOT/server"
# 迁移放后台再 wait：这样 trap 的 kill 才能立刻中断它；前台子进程只能等
# 迁移自然结束或被外部 SIGKILL。
node scripts/migrate.mjs & MIGRATE_PID=$!
if ! wait "$MIGRATE_PID"; then
  if [ "$stopping" -eq 1 ]; then
    echo '[entrypoint] stop signal received during migration, aborted cleanly'
    exit 0
  fi
  echo '[entrypoint] database migration failed'
  exit 1
fi

node dist/main.js & SERVER_PID=$!
cd "$APP_ROOT/web/apps/web"
node server.js & WEB_PID=$!

echo "[entrypoint] server (pid $SERVER_PID) on :8000, web (pid $WEB_PID) on :3000"

# 任一子进程退出都视为容器失败，收掉另一个后以相同码退出
set +e
wait -n "$SERVER_PID" "$WEB_PID"
CODE=$?
if [ "$stopping" -eq 1 ]; then
  echo "[entrypoint] stop signal received, shutting down (child exit code $CODE)"
else
  echo "[entrypoint] a child process exited with code $CODE, shutting down"
fi
shutdown
exit "$CODE"
