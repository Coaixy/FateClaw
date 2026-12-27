# 数据库迁移与回退

[文档首页](README.md) · [部署指南](deployment-split.md) · [数据清单](letfate/v2-data-plan.md) · [迁移清单](../apps/api/src/infrastructure/migrations/manifest.ts)

## 启动时会改动什么

完整和轻量后端启动时都会调用 [runDatabaseMigrations](../apps/api/src/infrastructure/migrations/runner.ts)。进程先取得数据库迁移锁，然后读 `schema_migrations`。不要把开发实例指向线上数据库。

| 目标库状态 | 执行方式 |
| --- | --- |
| 没有迁移记录，`public` 中没有未跟踪对象 | 应用最新已注册快照，再按清单补齐后续迁移。快照和覆盖的迁移记录在同一事务提交 |
| 没有迁移记录，但已有非扩展、非迁移账本的业务对象 | 启动中止。先找回与库匹配的账本和备份，查明数据库来源 |
| 有迁移记录 | 保留现有记录，按清单逐个执行缺少的迁移。每个迁移与对应账本记录一起提交 |

当前快照覆盖到 [0077](../apps/api/src/infrastructure/migrations/baselines/0077-current-schema.ts)。当前清单末项为 [`0128_simplify_agent`](../apps/api/src/infrastructure/migrations/versions/0128-simplify-agent.ts)，会删除助手配置、整站发布和人工评测使用的五张表。核对实际安装时读取完整编号，旧账本可能还含早期合并前的编号。

```sql
SELECT id, description, applied_at
FROM schema_migrations
ORDER BY id DESC
LIMIT 10;
```

## 从旧站升级

旧版的会员、免费模型池、邀请码、外部 API、微信通道、技能订阅和创作者流程已退出 V2 主流程。历史身份、订单、资料归属、授权和结算记录仍需核对。旧额度会话由用户本人确认转换为按量计费。升级脚本不会替站长决定未到期权益如何处理，也不会自动把用户私有资料发布给全站。

1. **确认来源。** 记录迁移账本、应用构建版本、模型配置、已发布资料和余额。检查旧队列、未完成请求、待支付订单、待结算记录、退款与未到期权益。先在副本中排查异常。
2. **保存一致的备份。** 暂停新写入，等在途业务处理完，停止旧执行进程。保存 PostgreSQL 自定义格式备份、必要的 Redis 状态、旧会话与资料文件、环境配置及配套应用包。备份放在代码仓库之外，先验证能还原。
3. **验证升级。** 在隔离副本运行下方演练，检查仍在用的表、账本、提交归属、资料授权、原盘、外键、索引和历史帧。保留问题记录。旧表仍在的原因见[数据清单](letfate/v2-data-plan.md)。
4. **切换。** 在维护窗口内再次核对停写点和最终备份。先启动一份新 API 执行迁移，检查就绪和共享执行器，再切换配套的用户站、管理站。按[上线验收](deployment-split.md#上线验收)检查。
5. **决定是否开放写入。** 若出现重复扣费、归属错误、权限越界或无法恢复的交付，继续维护。重新开放写入后发生问题，要保留最新消息、订单和钱包记录，避免用切换前的备份覆盖它们。

### 在临时库演练

需要[本地验证工具](development.md#使用临时数据库)及 `pg_dump`、`pg_restore`。`--demo` 会创建含虚构账户、历史权益和账单的 `0114` 数据。也可把它替换成授权的、已脱敏的 PostgreSQL 自定义格式备份路径。

```bash
pnpm v2 migrate-check --demo
pnpm v2 rollback-check --demo
```

- [迁移演练](../scripts/v2-rehearsal.mjs)只在新建的临时 PostgreSQL 中还原和写入。它要求源账本从第一项起与当前清单逐项匹配，且至少达到 `0114`。更早或有额外历史编号的库需要先单独核对升级路径。不要改写账本来满足检查。
- 第一次迁移后应看到 `altered: []`，第二次为 `second: []`。同时检查 `business.consistent`、目标版本和 `unlisted`、`missing`、`pending`。未结业务和异常数据的核对依据见[业务检查](../scripts/v2-migration-report.mjs)。
- [回退演练](../scripts/v2-rollback.mjs)会在升级后增加一笔充值、一次扣费和一组消息，再备份并只读还原。应得到 `blocked: true` 和 `drift: []`。该命令只模拟恢复，不切换任何运行中的站点。

已有[隔离联调环境](development.md#隔离联调)时，`pnpm v2 backup` 会在 `.fateclaw/v2-local/backups/` 写入本机 PostgreSQL 快照。`pnpm v2 rehearse` 把快照恢复到临时库，比较表内容并运行迁移与场景测试。`pnpm v2 audit` 核对当前联调库。这几个命令的目标限定在专用本机实例。

### 补录旧公开资料

只有旧站还依靠磁盘文件、目标库缺少对应内容修订时，才使用[补录入口](../apps/api/src/app/backfill-public-skills.ts)。先在备份副本上给进程设置 `SKILL_BACKFILL_DATABASE_URL` 和 `FATECLAW_TEXT_SKILLS_DIR`，从完整源码构建后逐个指定公开技能 ID。

```bash
pnpm run build:backend
node apps/api/dist/app/backfill-public-skills.js "$SKILL_ID"
```

核对 `missing`、`mismatched`、`invalid` 和跳过数量，发现内容不一致时查回原始文件。补录、创建站点草稿和发布是不同操作。生产运行包只包含在线入口。

## 只读维护

如果切换后已经产生新账，先停写并保存最新一致副本。在与新结构匹配的后端运行包中，使用指向这份副本的独立配置。保留原站 JWT 签名配置，确保用户还能凭已有登录状态查看记录。

```bash
LETFATE_RECOVERY=read-only node --env-file=/etc/fateclaw/recovery.env apps/api/dist/app/index.js
```

[维护入口](../apps/api/src/app/index.ts)检查数据库连接是否只读，跳过迁移、Redis、执行进程和后台写入。反向代理需把用户站根路径、`/recovery.js` 和 `/api/` 指向维护服务，使浏览器沿用原用户站的登录状态。

- `GET /api/ready` 应返回 `mode: "read-only"` 和 `status: "ready"`。
- `GET /api/recovery` 仅向仍有有效登录状态的用户提供本人会话、消息或流水，`section` 为 `sessions`、`messages` 或 `ledger`。读取消息还要传 `session`。
- 其他业务 API 返回 503。核账完毕并确认恢复目标后，恢复正常构建和路由，移除 `LETFATE_RECOVERY` 再启动。

## 新增迁移或快照

在 [versions](../apps/api/src/infrastructure/migrations/versions/) 增加独立迁移，并按顺序注册到 `MIGRATIONS`。修复既有数据时追加迁移，保留旧版本可重放。

[检查脚本](../scripts/check-published-migrations.mjs)对照基准提交和当前工作区。对截至 `0127` 的历史迁移，只接受从基准源码移除独立注释行并按项目格式整理后得到的文件。已发布的快照和后续迁移仍需逐字保留。

确需新快照时，启动 Docker，选用从未写入过的输出文件名。以下命令默认重放到清单最后一项，也可以把有效迁移 ID 作为第二个参数。

```bash
pnpm run build:backend
node scripts/generate-database-baseline.mjs apps/api/src/infrastructure/migrations/baselines/0128-current-schema.sql
```

[生成器](../scripts/generate-database-baseline.mjs)在临时容器重放迁移，只导出结构和默认种子。为快照增加读取模块，填好 `throughMigrationId`，再注册到 `BASELINES`。对照空库初始化与历史逐项升级后的表、列、默认值、约束、触发器、索引和默认配置。

```bash
node scripts/check-published-migrations.mjs origin/main
pnpm v2 test apps/api/tests/infrastructure/migrations.test.ts apps/api/tests/infrastructure/migrations-postgres.integration.test.ts
```
