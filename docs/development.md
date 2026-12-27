# 本地开发与验证

[文档首页](README.md) · [配置项](runtime-configuration.md) · [数据库迁移](database-migrations.md)

日常开发用 `pnpm run dev`。要验证代码和打包结果，用 `pnpm v2 test` 和 `pnpm v2 verify`。只有需要从已有数据库读取模型配置时，才用 `pnpm v2 up`。

## 从新工作区启动

使用 [package.json](../package.json) 指定的 Node.js 版本（`>=24.15 <25`）和 pnpm 11.5.0。以下命令从 V2 仓库根目录运行。

```bash
pnpm install --frozen-lockfile
docker compose up -d
docker compose ps
cp -n .env.example .env
```

[Compose](../docker-compose.yml) 启动 PostgreSQL 18 和 Redis 7，端口为 5432 和 6379，数据保存在命名卷中。已有这两个服务时，跳过 Docker 命令，给项目单独创建一个空的开发数据库。

1. 核对 `.env` 的 `DATABASE_URL` 和 `REDIS_URL`。API 启动时会对目标库执行迁移。
2. 用 `openssl rand -hex 32` 分别生成 `JWT_SECRET` 和 `MANAGER_KEY`。已有环境保留原值。更多选项见[配置项](runtime-configuration.md)。
3. 启动后等到 API 显示「共享对话执行器已就绪」，再访问两个站点。

```bash
pnpm run dev
```

| 命令 | 启动内容 |
| --- | --- |
| `pnpm run dev` | 构建共享类型，启动 API、共享执行器、后台任务、用户站与管理站 |
| `pnpm run dev:light` | 仍可运行对话和排盘，跳过日常清理、结算巡检、服务探测和记忆后台任务 |
| `pnpm run dev:api` / `pnpm run dev:api-only` | 分别单独启动完整或轻量后端 |
| `pnpm run dev:web` / `pnpm run dev:admin` | 单独启动用户站或管理站，需要已有 API |

用户站 [3001](http://localhost:3001/) 和管理站 [3002](http://localhost:3002/) 默认把 `/api/*` 代理给 `localhost:3000`。若自行更改 API 端口，同时给两个前端进程设置 `NEXT_PUBLIC_API_BASE`。在本机调试可用 `API_HOST=127.0.0.1 pnpm run dev` 限制 API 监听地址。

```bash
curl -fsS http://localhost:3000/api/ready
curl -fsS http://localhost:3001/api/ready
curl -fsS http://localhost:3002/api/ready
curl -fsS http://localhost:3000/api/paipan/catalog
```

三个就绪响应都应包含 `"status":"ready"`。空库首次启动会同步七种排盘开关。按[六爻示例](../README.md#快速开始)做一次预览即可验证排盘线程。AI 解读还需要[配置模型和测试账户](operations.md#开通对话)。

停止开发进程用 `Ctrl+C`。使用 Compose 的开发环境可以另行执行 `docker compose stop`，下次用 `docker compose start` 启动。

## 代码和测试

接口改动从 [contracts](../packages/contracts/src/) 开始。共享包的导出指向 `dist`，单独运行 Vitest 或开发脚本前应先执行 `pnpm run build:contracts`。在仓库根目录执行后端 TypeScript 入口时使用 `pnpm exec tsx --conditions=development`，让 `#modules/*` 等别名指向源码。

| 目的 | 命令 |
| --- | --- |
| 类型、Lint、API 格式 | `pnpm run typecheck`、`pnpm lint`、`pnpm run format:check` |
| 只检查改动的模块 | 给 Vitest 传测试文件或目录，例如 `pnpm exec vitest run apps/agent-runtime/tests/shared-turn.test.ts` |
| 默认测试 | `pnpm test`。依赖专用数据库变量的集成用例会跳过 |
| 浏览器环境下的组件测试 | `pnpm exec vitest run --project dom`。需要 DOM 的文件在 [Vitest 配置](../vitest.config.ts)中登记 |
| 构建后端与两个静态站 | `pnpm run build:all` |
| 对照主线程和工作线程的排盘结果 | `pnpm run build:backend` 后执行 `node scripts/v2-check-charts.mjs` |
| 文档链接、已发布的迁移 | `node scripts/check-markdown-links.mjs`、`node scripts/check-published-migrations.mjs origin/main` |

### 使用临时数据库

[验证脚本](../scripts/v2-verify.sh)需要 Bash、`lsof`、PostgreSQL 工具（含 `initdb`、`pg_ctl`、`createdb`、`psql`）和 `redis-server`。以能运行 `initdb` 的普通用户执行。可执行文件可以在 `PATH`，也可以放在 `.fateclaw/v2-local/pg/bin/` 和 `.fateclaw/v2-local/redis-server`。只安装 Docker 容器内的数据库，宿主机上仍会缺这些命令。

| 需要验证的范围 | 命令 |
| --- | --- |
| 对话场景 | `pnpm v2 test apps/api/tests/runtime/v2-scenarios-postgres.integration.test.ts` |
| 只跑集成测试，范围与 [CI](../.github/workflows/ci.yml) 一致 | `pnpm v2 test .integration.test.ts` |
| 全量回归，包含上述两项 | `pnpm v2 test` |
| 打包后启动、排盘和执行器恢复 | `pnpm v2 verify` |

按需选择命令，同一时间运行一条。脚本创建临时 PostgreSQL 和 Redis，使用 55484、56484 端口，另预留 3654 给打包验证。测试结束会关闭并清理临时服务。`verify` 解包后复用工作区依赖，检查就绪、排盘、共享执行器异常退出后的接管和单次交付。生产机器的依赖安装仍要按[部署指南](deployment-split.md)单独验证。

迁移演练使用 `pnpm v2 migrate-check --demo` 和 `pnpm v2 rollback-check --demo`，适用版本和验收条件见[数据库迁移](database-migrations.md)。

## 隔离联调

[本地管理脚本](../scripts/v2-local.mjs)为已有站点维护一套独立数据库与静态站。除上述工具外需要 `rsync`、Python 3、`pg_dump` 和 `pg_restore`。

**启动前先确认配置来源。** [启动器](../scripts/start-local-v2.mjs)通过[只读连接](../scripts/v2-read-source.mjs)访问根目录 `.env` 的 `DATABASE_URL` 指向的数据库。它需要已启用的模型池、可用的主节点和对应凭据。自定义上游地址必须使用 HTTPS。空库无法完成此步骤。

模型窗口预检在本地完成。联调时的对话、试读和记忆整理会访问配置的供应商，可能产生费用。请用授权的配置源与虚构测试资料。

```bash
pnpm v2 up
pnpm v2 status
```

| 项目 | 地址或文件 |
| --- | --- |
| 用户站与 API | [127.0.0.1:3620](http://127.0.0.1:3620/) |
| 管理站 | [127.0.0.1:3621](http://127.0.0.1:3621/) |
| 本地 PostgreSQL 与 Redis | `127.0.0.1:55482` 和 `127.0.0.1:56482` |
| 测试用户与管理密钥 | `.fateclaw/v2-local/local-login.txt`，仅首次初始化时生成 |
| 运行文件与日志 | `.fateclaw/v2-local/runtime/`、`.fateclaw/v2-local/logs/` |

- 改动前端后执行 `pnpm v2 refresh web` 或 `pnpm v2 refresh admin`。改动后端用 `pnpm v2 refresh api`。涉及协议时用 `pnpm v2 refresh all`。更新后端会检查在途请求并先备份本机库。
- `pnpm v2 import-skills public` 会备份联调库，再从配置源导入符合条件的公开资料。名称和内容校验值都与[技能目录](../scripts/v2-skill-catalogue.json)一致时，自动补齐缺失的目录记录，保留已有设置。核对草稿和内容后，在管理站单独发布。
- `pnpm v2 audit` 只读核对本机表清单、发布目录、历史会话链及账本。`pnpm v2 backup` 保存数据库快照，`pnpm v2 rehearse` 在临时库还原并校验。
- `pnpm v2 down` 停止服务。若提示仍有排队或执行中的请求，等它们结束后重试。重启沿用原数据，保管好整个 `.fateclaw/v2-local/` 目录。
