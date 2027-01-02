# 生产部署与备份

> 目标形态：**单台 VPS + Caddy 反代 + pm2 两个进程**，数据库按规模选 SQLite / MySQL 8.0+ /
> PostgreSQL 16+。不引入 Redis、对象存储（保持单体部署的简单性）。除下述手动 runbook 外，
> 另提供**可选的单镜像 Docker 部署**（见第 9 节），两种方式共享同一套环境变量约定。

配置实例都在 [`deploy/`](../deploy)：
[`ecosystem.config.cjs`](../deploy/ecosystem.config.cjs)（pm2）、
[`Caddyfile`](../deploy/Caddyfile)、
[`logrotate.mcserauth`](../deploy/logrotate.mcserauth)、
[`backup.cron`](../deploy/backup.cron)。

---

## 1. 先确认域名与 Cookie 边界（最容易踩的一条）

`APP_URL`（网站）与 `AUTH_URL`（认证服务）可以同域也可以分域，但有一条硬约束：

> **两个 URL 必须属于同一个注册域（registrable domain）。**

原因：better-auth 会话 Cookie 固定 `SameSite=Lax`
（[auth.instance.ts:156](../apps/server/src/modules/auth/auth.instance.ts#L156)），
Lax 只按「站点」而非「源」判定。`example.com` 与 `auth.example.com` 属同站，
网页跨子域 `fetch` 仍会带上 Cookie；`example.com` 与 `mcserauth.cn` 则**不会**，
症状是网页登录成功但一切需要会话的接口 401。

两种可用布局：

| 布局             | `APP_URL` / `AUTH_URL`                             | 启动器填的认证地址                  | 说明                                    |
| ---------------- | -------------------------------------------------- | ----------------------------------- | --------------------------------------- |
| 子域分域（推荐） | `https://example.com` / `https://auth.example.com` | `https://auth.example.com/api`      | 与 Caddyfile 默认段一致                 |
| 单域路径分派     | 两者都是 `https://mcserauth.example.com`           | `https://mcserauth.example.com/api` | 用 Caddyfile 末尾的 `handle /api*` 变体 |

---

## 2. 空 VPS → 上线 checklist

按顺序执行；Ubuntu 22.04/24.04 为例，装完后应能在 30 分钟内做到「可登录、可发帖」。
「可进服」还需要一台 Paper 测试服（见第 3 步末尾与 §7）。

### 2.1 系统与应用

- [ ] **1. 装运行时**（Node 大版本必须匹配 `.nvmrc` = 26）

  ```bash
  curl -fsSL https://deb.nodesource.com/setup_26.x | sudo -E bash -
  sudo apt-get install -y nodejs caddy git
  sudo npm install -g pnpm@9.15.9      # pnpm 版本与 package.json 的 packageManager 保持一致
  ```

  备份 cron 用的是独立低权限账号（下文 `deployer`），全局安装的 pnpm 位于
  `/usr/local/bin`，该账号可直接调用，无需额外配置：

  ```bash
  sudo useradd -m -s /bin/bash deployer      # 备份 cron 专用；已存在则跳过
  ```

- [ ] **2. 防火墙：只暴露 22/80/443**

  Node 进程监听的是全网卡（`app.listen(port)` 未绑 `127.0.0.1`，
  [main.ts:16](../apps/server/src/main.ts#L16)），所以 **8000 与 3000 必须在边界关闭**，
  否则绕过 Caddy 的 TLS 与安全头直接暴露：

  ```bash
  sudo ufw allow 22,80,443/tcp && sudo ufw deny 3000,8000/tcp && sudo ufw enable
  sudo ufw status verbose              # 确认 3000/8000 是 DENY
  ```

- [ ] **3. 取代码并构建**

  ```bash
  sudo mkdir -p /opt/mcserauth && sudo chown $USER /opt/mcserauth
  git clone <repo> /opt/mcserauth && cd /opt/mcserauth
  pnpm install --frozen-lockfile
  ```

- [ ] **4. 写生产环境变量（先写再构建）**

  见 §3 的逐项清单。`apps/web/.env.local` 里的 `NEXT_PUBLIC_*` 是**构建期内联**进浏览器包的，
  构建后再改无效——必须先写、后 `pnpm build`：

  ```bash
  cp .env.example apps/server/.env          # 然后按 §3 编辑
  cp apps/web/.env.example apps/web/.env.local
  nano apps/server/.env apps/web/.env.local
  pnpm build                                # shared → server → web
  ```

- [ ] **5. 日志目录与 pm2 启动**

  ```bash
  sudo mkdir -p /var/log/mcserauth
  # pm2 以当前用户写日志，备份 cron 以 deployer 追加日志：当前用户属主 + deployer 组写
  sudo chown $USER:deployer /var/log/mcserauth && sudo chmod 775 /var/log/mcserauth
  pm2 start deploy/ecosystem.config.cjs
  pm2 save && pm2 startup                    # 开机自启
  pm2 status                                 # 两个进程都应是 online
  ```

- [ ] **6. Caddy 反代与 TLS**

  编辑 [`deploy/Caddyfile`](../deploy/Caddyfile) 的两个域名，安装并校验：

  ```bash
  sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
  sudo caddy validate --config /etc/caddy/Caddyfile
  sudo systemctl reload caddy
  ```

  DNS 已指向本机时 Caddy 自动签发/续期 Let's Encrypt 证书。

### 2.2 数据与账号

- [ ] **7. 建库**

  **SQLite（默认，零建库动作）**：跳过，`pnpm db:migrate` 会创建
  `apps/server/data/mcserauth.db`（并启用 WAL 与外键）。

  **MySQL 8.0+**：必须显式 `utf8mb4`（见 [`database.md`](database.md) 的已知问题）：

  ```sql
  CREATE DATABASE mcserauth CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
  CREATE USER 'mcserauth'@'%' IDENTIFIED BY '<强密码>';
  GRANT ALL ON mcserauth.* TO 'mcserauth'@'%';
  ```

  并把 `DATABASE_URL=mysql://mcserauth:<密码>@127.0.0.1:3306/mcserauth` 写进 `apps/server/.env`。
  同机 MySQL 可不设 `DB_SSL`；跨机/托管库设 `DB_SSL=true`，私有 CA 用 `NODE_EXTRA_CA_CERTS`。

  **PostgreSQL 16+**：

  ```sql
  CREATE DATABASE mcserauth;
  CREATE USER mcserauth WITH PASSWORD '<强密码>';
  GRANT ALL PRIVILEGES ON DATABASE mcserauth TO mcserauth;
  ALTER SCHEMA public OWNER TO mcserauth;   -- 迁移需要建表权限
  ```

  `DATABASE_URL=postgres://mcserauth:<密码>@127.0.0.1:5432/mcserauth`。

- [ ] **8. 迁移**（幂等，可重复执行；三方言各应用 `drizzle/<dialect>/0000_*`）

  ```bash
  cd /opt/mcserauth && pnpm db:migrate
  ```

  迁移前先跑一次 `pnpm db:backup`（SQLite 是硬要求，见 §4）。**注意**：这条要求
  面向手动/裸机升级流程；Docker 单镜像路径的 entrypoint 启动时自动迁移但**不做
  迁移前备份**——走 Docker 升级前请先手动执行
  `docker compose exec -w /app/server mcserauth node scripts/backup.mjs`（见 §9.2）。

  首次启动时，若 `category` 表为空会自动写入 4 个默认版块（服务器动态 / 攻略交流 /
  建议反馈 / 水区）。`pnpm db:seed` 是开发/演练用的占位数据（种子管理员与站点名），
  **生产无需执行**。

- [ ] **9. 首个超级管理员**

  浏览器注册普通账号（若 `captchaEnabled` 为真需通过人机验证），然后：

  ```bash
  cd /opt/mcserauth && pnpm admin:grant you@example.com superadmin
  ```

  只有 `superadmin` 能登记服务器白名单与调整角色；`/console` 超级后台需另设
  `CONSOLE_KEY`（≥16 字符，留空即禁用）。

  注册若要求邮箱验证而 `MAIL_PROVIDER=console`，验证邮件只写进服务端日志，
  链接可直接复制打开：

  ```bash
  grep -A1 'mail:console' /var/log/mcserauth/server-out.log | tail -5
  ```

- [ ] **10. 登记游戏服务器白名单**（进服验证的前提，仅原生 `/api/session/*` 需要）

  用 superadmin 的网站会话调用。**生产环境带 Cookie 的写请求必须显式携带
  受信任的 `Origin` 头**（CSRF 防护会拒绝无来源的 Cookie 写操作，见
  [`faq.md`](faq.md)）——先用登录接口换取会话，再登记：

  ```bash
  curl -c jar.txt -X POST https://auth.example.com/api/auth/sign-in/email \
    -H 'Content-Type: application/json' \
    -H 'Origin: https://example.com' \
    -d '{"email":"you@example.com","password":"<你的密码>"}'

  curl -b jar.txt -X POST https://auth.example.com/api/admin/servers \
    -H 'Content-Type: application/json' \
    -H 'Origin: https://example.com' \
    -d '{"serverId":"survival-1","name":"生存服一区"}'
  ```

  响应里的 `secret` 只返回一次（库中只存哈希，当前协议不要求携带）。
  走 §2.5 的 authlib-injector 兼容层 `/api/sessionserver/*` 时不需要登记。

### 2.3 冒烟（每项都应有明确预期）

- [ ] **11. 探针与安全头**

  ```bash
  curl -s https://auth.example.com/health/live          # code:0，checks 为空
  curl -s https://auth.example.com/health/ready         # checks.database = "up"
  curl -sI https://auth.example.com/api/site            # 看 CSP / Strict-Transport-Security / Referrer-Policy
  curl -sI https://example.com                          # Next 侧 nosniff / X-Frame-Options
  ```

  临时把 `DATABASE_URL` 指到一个不存在的库再 `pm2 restart mcserauth-server`，
  `/health/ready` 应返 **503** 且 Caddy 快速 502 —— 这既验证探针也验证 Caddy 的
  `health_uri` 生效（验完记得改回来）。

- [ ] **12. 网站链路**：注册 → 邮箱验证 → 登录 → 发帖（带图）→ 回帖 → 点赞 →
      `/textures` 上传皮肤（64×32/64×64）→ 披风需先用积分解锁，否则 **403**（预期行为）。

- [ ] **13. 启动器直登**：HMCL「外置登录」填 `https://auth.example.com/api` + 网站邮箱密码
      → 应显示昵称与 UUID。进服还需要**客户端与 Paper 两侧都注入** authlib-injector
      （`online-mode=false` + `-javaagent:authlib-injector.jar=https://auth.example.com/api`）。
      「可进服」不在纯本站部署的自证范围内，需服主自备客户端与 Paper 两侧注入。

---

## 3. 生产 `.env` 逐项清单

全部变量由 [env.ts](../apps/server/src/config/env.ts) 在启动时用 zod 校验，**配错直接启动失败**，
不做运行期兜底。下表是必须相对开发默认值改动的项。

| 变量                                     | 生产值                                             | 为什么                                                                                                                                                                                                                 |
| ---------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                               | `production`                                       | 触发下面的强校验；pino 输出 JSON                                                                                                                                                                                       |
| `COOKIE_SECURE`                          | `true`                                             | **生产必填**，否则启动失败；Cookie 走 Secure/HttpOnly/SameSite=Lax                                                                                                                                                     |
| `BETTER_AUTH_SECRET`                     | `openssl rand -base64 48` 的输出                   | ≥32 字符，**不能用开发默认值**（启动即报错）；也是 SMTP 密码的加密密钥，换值会让已存密码解不开                                                                                                                         |
| `APP_URL` / `AUTH_URL`                   | 两个真实 https 源                                  | CORS 与 OriginGuard 白名单来源；必须同注册域（§1）。**回环地址（localhost / 127.0.0.1 / ::1 / 0.0.0.0）在生产启动即报错**，否则验证邮件会生成 `http://localhost:8000/...` 链接；**非 `https://` 的协议同样启动即报错** |
| `CONSOLE_KEY`                            | `openssl rand -base64 32`（或留空禁用 `/console`） | ≥16 字符                                                                                                                                                                                                               |
| `DATABASE_URL`                           | 目标库连接串                                       | 方言由协议自动识别；`DB_DIALECT` 只在需要显式覆盖时设置，冲突即失败                                                                                                                                                    |
| `DB_SSL`                                 | 跨机/托管库设 `true`                               | 运行时与迁移/备份脚本共用同一语义                                                                                                                                                                                      |
| `LOG_LEVEL`                              | `info`                                             | 见 §6；`debug` 会打印请求级细节                                                                                                                                                                                        |
| `HOST`                                   | `127.0.0.1`（裸机）/ `0.0.0.0`（容器）             | HTTP 监听地址，默认 `0.0.0.0`。裸机设 `127.0.0.1` 让 8000 只经本机 Caddy/Nginx 反代可达；容器内保持 `0.0.0.0` 以便宿主机/反代访问                                                                                      |
| `MAIL_PROVIDER` / `MAIL_FROM` / `SMTP_*` | 真实发件配置                                       | `console` 只把邮件打进日志（生产启动时输出 `warn` 提示）；发件配置也可在 `/console` 覆盖，SMTP 密码加密存储。`SMTP_REQUIRE_TLS` 默认 `true`（非 465 端口强制 STARTTLS，防明文回退；仅可信内网中继才设 `false`）        |
| `UPLOAD_DIR`                             | 默认 `./data/uploads` 或显式目录                   | 皮肤/披风/帖子图片/站点图标的落盘位置，属**需备份的第二个数据体**                                                                                                                                                      |

> **发件方式不会因填写 SMTP 参数而自动切换**：仅在 `/console` 填写 SMTP 主机/账号/密码时，
> 必须把「发件方式」显式设为 SMTP（或设置 `MAIL_PROVIDER=smtp`），否则邮件只会写入服务端
> 日志。`/console` 保存时若检测到这种状态会提示切换；`console` 模式下页面也会常驻标注
> 「仅写日志，不投递」。

`apps/web/.env.local`：`NEXT_PUBLIC_API_BASE_URL=https://auth.example.com`、
`NEXT_PUBLIC_SITE_URL=https://example.com`（仅本地开发需要；sitemap/robots 在请求时
按 `APP_URL → NEXT_PUBLIC_SITE_URL → 默认值` 取站点地址，Docker 部署由运行时的
`APP_URL` 覆盖，见 §9）、可选 `CONSOLE_PATH=/console`。

TTL 类变量（`OAUTH_*`、`SESSION_JOIN_TTL_SECONDS`、`TEXTURE_URL_TTL_SECONDS`）保持默认即可，
它们即协议暂定值的来源（见 `packages/shared/src/protocol/`）。

---

## 4. 备份

`pnpm db:backup` 按 `DATABASE_URL` 选引擎，产物统一落在 `apps/server/data/backups/`：

| 引擎       | 命令内部动作                                                                                                                                      | 产物                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| SQLite     | 以**可写连接**执行 `wal_checkpoint(TRUNCATE)` 后走 better-sqlite3 在线备份 API（只读连接无法 checkpoint 存活中的 WAL，会报 `SQLITE_IOERR_WRITE`） | `mcserauth-<时间戳>.db` |
| MySQL      | `mysqldump --no-tablespaces --single-transaction --routines --triggers --hex-blob --default-character-set=utf8mb4`                                | `.sql`                  |
| PostgreSQL | `pg_dump --format=plain --no-owner --no-acl`                                                                                                      | `.sql`                  |

要点：

- **密码不进命令行**。凭据通过 `MYSQL_PWD` / `PGPASSWORD` 传给子进程；命令行任何本地用户
  都能用 `ps` 读到，所以这里刻意绕开。`--dry-run` 打印的命令里连账号名也被掩成 `<user>`。

  ```bash
  pnpm db:backup -- --dry-run      # 只打印计划，不写任何文件
  ```

- 缺 `mysqldump`/`pg_dump` 时会明确报「未找到，安装 `mysql-client`/`postgresql-client-16`」，
  并且**删除写了一半的产物**，不会留下看起来成功的空文件。
- 上传目录不在数据库里，需要单独备份（内容寻址，删了会让历史皮肤/帖子图 404）：

  ```bash
  tar czf backups/uploads-$(date +%F).tar.gz -C apps/server data/uploads
  ```

- 定时任务与保留策略见 [`deploy/backup.cron`](../deploy/backup.cron)（每日 03:17、保留 14 天，
  附每周「还原到临时库并核对表数」的演练示例）。表数不要写死——与迁移集对比：

  ```bash
  # 还原库的实际表数（SQLite）
  sqlite3 restore-check.db ".tables" | wc -w
  # 迁移集应建出的表数（两边数字一致即还原完整）
  grep -h "CREATE TABLE" apps/server/drizzle/sqlite/*.sql | wc -l
  ```

---

## 5. 恢复

顺序固定为 **停服 → 先备份当前现场 → 覆盖 → `db:migrate` 校验版本 → 起服 → 冒烟**。
第 2 步不是多余：覆盖出问题时你还能退回「出事时」而不是退回上周。

```bash
pm2 stop mcserauth-server mcserauth-web
cd /opt/mcserauth && pnpm db:backup                    # 现场留档
```

- **SQLite**：`cp data/backups/mcserauth-<时间戳>.db data/mcserauth.db`，
  并删掉残留的 `-wal` / `-shm` 文件。
- **MySQL**：`CREATE DATABASE mcserauth_restored CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;`
  → `mysql mcserauth_restored < <dump.sql>` → 改 `DATABASE_URL` 指过去（或 drop 原库后改名）。
- **PostgreSQL**：`createdb mcserauth_restored` →
  `psql -v ON_ERROR_STOP=1 -d mcserauth_restored -f <dump.sql>`。
  必须带 `ON_ERROR_STOP=1`，否则 `psql` 出错仍返回 0，你会拿到一个「恢复成功」的半套库。

校验版本并起服：

```bash
cd /opt/mcserauth && pnpm db:migrate        # 应输出 no changes / 幂等，说明迁移历史随 dump 一起回来了
pm2 start mcserauth-server mcserauth-web
curl -s https://auth.example.com/health/ready   # checks.database = "up"
```

`db:migrate` 这里的作用是**确认版本一致而不是执行变更**：迁移记录表 `__drizzle_migrations`
本身在 dump 里，所以恢复后应报「无待应用迁移」。若它反而开始应用迁移，说明这份备份的
迁移历史与当前仓库不一致（例如来自发布前的内部构建或更旧的库）——不要继续覆盖，
改走「新建空库 → `pnpm db:migrate` → `pnpm db:copy-data -- --truncate` 搬迁」，
见 [`database.md`](database.md)。

恢复后冒烟：登录（Cookie 会话应仍有效，因为 `better-auth` 的 session 表在库里）、
`/textures` 皮肤仍能显示（同时验证 `UPLOAD_DIR` 未丢）、发一帖。

---

## 6. 日志、慢查询与轮转

- `LOG_LEVEL=info`；pino 生产输出 JSON 到 stdout，敏感字段（`authorization`、`cookie`、
  `set-cookie`、`password`、`token`、`code` 等）已在
  [pino.config.ts](../apps/server/src/common/logger/pino.config.ts) 里脱敏，客户端 IP 掩码。
- pm2 把 stdout/stderr 收进 `/var/log/mcserauth/*.log`，轮转用
  [`deploy/logrotate.mcserauth`](../deploy/logrotate.mcserauth)（daily / rotate 14 / copytruncate，
  因为 pm2 持有文件描述符）。装到 `/etc/logrotate.d/mcserauth`，用
  `sudo logrotate --debug /etc/logrotate.d/mcserauth` 先干跑一遍。
- 慢查询：`DbService` 在三方言统一入口统计耗时，超过 **200ms** 打 `warn`
  （`slow query on <dialect>: …ms — <语句前 500 字符>`）。检索：

  ```bash
  grep 'slow query' /var/log/mcserauth/server-out.log | tail -20
  ```

- 维护任务（`maintenance` 模块：清理过期授权码/游戏会话/过期会话/90 天前配额行）每小时执行，
  结果留日志；排查异常同样从 `server-out.log` 入手。
- 默认不接入 metrics 系统与错误上报 SaaS；需要规模化监控时再评审引入。

---

## 7. 已知约束（部署时要知道，不用改代码）

| 约束                                        | 影响                                                                                                      | 出处                                             |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| 限流、验证码、进程内缓存都是内存态          | **只能跑单进程**；pm2 cluster 或 `instances>1` 会把每个限流阈值除以进程数、并让一次性验证码令牌跨进程失效 | [ecosystem 注释](../deploy/ecosystem.config.cjs) |
| SQLite 单连接单写者、写事务全局串行         | 高并发写吞吐有限；需要时切 MySQL/PG（`DATABASE_URL` 一行 + `db:migrate` + `db:copy-data`）                | [`docs/database.md`](database.md)                |
| 无 `HOST` 环境变量，进程绑全网卡            | 必须靠防火墙关闭 3000/8000（§2.1 第 2 步）                                                                | main.ts                                          |
| `BETTER_AUTH_SECRET` 兼作 SMTP 密码加密密钥 | 轮换它会让后台已存的发件密码解不开；换密钥前先重置发件配置                                                | mail 模块                                        |
| 进服验证需要服主侧 authlib-injector         | 「可进服」不属于纯本站部署能自证的一环，需客户端与 Paper 两侧都注入                                       | [`features.md` §4](features.md)                  |

---

## 8. 首次部署踩坑提示

- **Caddy**：`apt install caddy` 会自动拉起默认配置；替换 `Caddyfile` 后先
  `caddy validate`，再 `systemctl reload caddy` 加载新配置（优雅重载即可，与
  §2.1 第 6 步一致）。
- **better-sqlite3**：原生模块需要编译环境，干净 VPS 上先补
  `apt install -y build-essential python3` 再 `pnpm install`。
- 进服半环（客户端与 Paper 两侧 authlib-injector 握手）不属于纯本站部署能自证的
  范围，需服主自行验证；本站侧的协议链路可用 §2.3 的 curl 冒烟覆盖。

---

## 9. Docker 单镜像部署（可选）

不想装 Node/pnpm/pm2 时，可用仓库根目录的单镜像方案：server 与 web 同容器运行，
`entrypoint` 先执行数据库迁移再拉起两个进程，任一进程退出即整体退出（交 Docker 重启）。
与 pm2 方案共享同一套 env 约束（§1、§3 全部适用，含「单进程」内存态限流约束——
**不要给该服务扩多副本**）。sitemap/robots 的站点地址在**请求时**按
`APP_URL → NEXT_PUBLIC_SITE_URL → 默认值` 解析，容器内设置 `APP_URL` 即可，
无需重建镜像（`NEXT_PUBLIC_*` 是构建期内联，运行时改动不生效）。

> **定位：Docker 是并存的第二条路径，不是默认路径的替代品。** 默认部署路径仍是上面的
> 裸机 runbook——对目标读者（国内中小服主），装 Docker 引擎与理解镜像/卷/端口映射
> 并不比照着 runbook 复制粘贴 `pnpm` 命令更容易；镜像首次构建要装 workspace 依赖，
> `better-sqlite3`/`sharp` 等原生模块是额外的失败点；且限流/验证码/缓存都在内存态，
> 只能单实例运行，编排带来的横向扩展收益在本项目用不上。若出现 NAS 一键部署需求、
> 第二套部署环境或缓存外置（如 Redis）后单进程约束解除，可再评审 Docker 的定位。

### 9.1 构建与启动

```bash
cp deploy/env.docker.example .env      # 按注释填好必填项
docker compose up -d --build           # 构建 mcserauth:latest 并启动
docker compose logs -f                 # 观察迁移与启动日志
```

- 端口默认只绑定到 `127.0.0.1:8000` / `127.0.0.1:3000`，仍由宿主机 Caddy 终止 TLS
  后反代（§2.1 的 Caddyfile 原样可用）；容器内的 web 会把 `/api` 代理给同容器的
  server，因此单域布局下宿主机也可以把整站反代到 `127.0.0.1:3000` 一个端口。
- 数据落盘在命名卷 `mcserauth-data`（容器的 `/app/server/data`：SQLite 数据库 +
  上传文件）。改用 MySQL/PG 时在 compose 的 `environment` 里设 `DATABASE_URL`，
  卷仍用于上传文件。
- 健康检查已内置（Dockerfile `HEALTHCHECK` 同时探测 8000 与 3000）。
- compose 已内置运行加固：`init: true`（僵尸进程回收）、
  `no-new-privileges:true`、`mem_limit: 1g`（两进程余量充足）与
  json-file 日志轮转（`max-size: 10m` × 5 份，防日志盘无限增长）。

### 9.1.1 直接用预构建镜像（推荐，避免本机构建）

推送 `v*` tag 后，[`.github/workflows/release.yml`](../.github/workflows/release.yml)
会把镜像发布到 GHCR（`ghcr.io/logist1024/mcserauth`），无需在目标机准备构建链，也
避开 `better-sqlite3`/`sharp` 等原生模块的本地编译。把 `docker-compose.yml` 里的
`build: .` 换成固定版本的 `image:` 即可：

```bash
# docker-compose.yml 里：注释掉 `build: .`，改用固定版本（不要用 latest，避免漂移）
#   image: ghcr.io/logist1024/mcserauth:1.0.1
docker login ghcr.io -u <你的GitHub用户名>   # 包为私有时才需要；公开包可匿名拉取
docker compose pull
docker compose up -d
```

- 镜像标签：`v1.0.1` 会同时产出 `1.0.1` / `1.0` / `1` / `latest`，**生产请固定到具体版本号**。
- 首次发布后 GHCR 包默认是**私有**的：到 GitHub 该包的 Settings 改为 Public，或在目标机
  `docker login ghcr.io` 用带 `read:packages` 的 token 拉取。
- 架构：默认只构建 `linux/amd64`；`arm64` 主机请自行构建或修改 workflow 的 `platforms`。

### 9.2 与裸机方案的差异（运维速查）

| 操作       | pm2 方案                         | Docker 方案                                                                                                                                                                                       |
| ---------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 数据库迁移 | `pnpm db:migrate`                | 容器启动时自动执行（也可 `docker compose run --rm mcserauth node scripts/migrate.mjs` 手动跑；entrypoint 会切到 server 目录）                                                                     |
| 备份       | `backup.cron` + `pnpm db:backup` | `docker compose exec -w /app/server mcserauth node scripts/backup.mjs`（产物在卷内 `data/backups/`，记得同步纳入宿主机备份；`-w` 不能省——exec 默认落在 `/app`，相对路径 `DATABASE_URL` 会解析错） |
| 授予管理员 | `pnpm admin:grant`               | 镜像内无 tsx，改用根控制台：设 `CONSOLE_KEY` 后在 `/console` 操作                                                                                                                                 |
| 查看日志   | pm2 logs                         | `docker compose logs -f`                                                                                                                                                                          |
| 升级       | 见 §10                           | `git pull && docker compose up -d --build`（迁移由 entrypoint 自动执行，数据在卷中不受影响）                                                                                                      |

### 9.3 镜像相关的实现备注

- 构建上下文必须是**仓库根目录**（web/server 依赖 workspace 里的 `packages/shared`）。
- `next.config.ts` 的 `API_PROXY_TARGET` rewrite 在 `next build` 时被序列化进 standalone
  产物，运行时改环境变量**不生效**；镜像构建时已烘焙 `http://127.0.0.1:8000`。
  `CONSOLE_PATH` 同理，若需自定义要在构建时传入（给 Dockerfile 中 web 构建步骤加 env）。
- 服务端生产依赖经 `pnpm deploy --prod` 裁剪（`dotenv` 已改为生产依赖，迁移/备份脚本
  在镜像内可用）；web 使用 Next `output: 'standalone'` 产物，monorepo 布局下
  `server.js` 位于 `standalone/apps/web/`（Turbopack 要求工作区根覆盖根 node_modules，
  见 `next.config.ts` 注释）。
- `apps/server/scripts/` 中 `seed.ts`、`grant-role.ts`、`copy-data.ts` 依赖 tsx（开发
  依赖），镜像内不可用；如需跑这些脚本，在开发机检出仓库执行并指向同一数据库。

---

## 10. 版本升级

升级前先看 [`CHANGELOG.md`](../CHANGELOG.md) 对应小节是否提到迁移或行为变更；
迁移前先 `pnpm db:backup`（数据库变更不可自动回滚）。

**pm2 方案：**

```bash
cd /opt/mcserauth
git pull && pnpm install --frozen-lockfile
pnpm build && pnpm db:migrate
pm2 restart mcserauth-server mcserauth-web
curl -s https://auth.example.com/health/ready   # 冒烟：checks.database = "up"
```

**Docker 方案（本地构建）：**

```bash
cd /opt/mcserauth && git pull && docker compose up -d --build
docker compose logs -f                          # 观察 entrypoint 的迁移与启动日志
```

**Docker 方案（GHCR 预构建镜像，见 §9.1.1）：** 用 `image:` 方式时无需 `git pull`，
改 compose 里的镜像版本后拉取重建即可：

```bash
cd /opt/mcserauth
# 编辑 docker-compose.yml，把 image: ghcr.io/logist1024/mcserauth:<新版本> 更新到目标 tag
docker compose pull && docker compose up -d
docker compose logs -f
```

**Docker 路径的迁移前备份要手动补**（entrypoint 不做）：

```bash
docker compose exec -w /app/server mcserauth node scripts/backup.mjs
```

升级后按 §2.3 抽查冒烟即可。回滚：`git checkout <旧 tag>` 后重复上述步骤；
数据库不回滚，用升级前的备份恢复（§5）。
