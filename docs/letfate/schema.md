# FateClaw 数据库结构

PostgreSQL 的 `public` 模式包含 59 张表和 3 个视图。字段类型、索引和约束以 [SQL 定义](../../apps/api/src/infrastructure/schema/0001/)为准。

## 一轮解读如何关联数据

一次提问对应一条 `turns` 记录。按 `session_id` 查会话历史，按 `request_id` 查单轮执行，按 `version_id` 复现当时使用的盘面。

```mermaid
erDiagram
    users ||--o{ chat_sessions : owns
    chat_sessions ||--o{ messages : contains
    chat_sessions ||--o{ turns : contains
    turns ||--o{ turn_charts : uses
    charts ||--|{ chart_versions : has
    chart_versions ||--o{ turn_charts : referenced_by
    turns ||--o{ skill_reads : records
    turns ||..o{ model_calls : chat
    turns ||..o| turn_charges : billed_as
```

实线表示外键。虚线表示按 `request_id` 查询的业务关联。查询对话模型调用时还需限定 `model_calls.purpose = 'chat'`。

| 要查的内容 | 查询依据 |
| --- | --- |
| 提问与回复 | `turns.user_message_id` 和 `final_message_id` 分别指向 `messages.id`。会话内按 `session_sequence` 排序，序号由触发器分配。 |
| 执行状态 | 正常流程为 `queued → running → result_ready → completed`。`completed` 表示回复已交付，执行结果看 `outcome`。同一会话最多有一轮未完成。 |
| 排盘依据 | `turn_charts` 按 `position` 记录引用或生成的版本。最终答复采用的版本见回复的 `metadata.reading.chartVersionIds`。 |
| 解读资料 | `skill_reads` 记录 `read` 和指定 Skill 的 `grep` 命中，按请求、技能、版本、路径和操作去重。自动推荐的候选项不计入。 |
| 模型用量与扣费 | `model_calls` 每次调用尝试一行。`turn_charges` 每轮至多一行。核账时按请求单独汇总流水，避免多次调用导致金额重复计入。 |

### 按请求排查

将 `DATABASE_URL` 指向要检查的数据库，`REQUEST_ID` 设为目标请求的 `turns.request_id`。在仓库根目录执行[只读查询](../examples/inspect-turn.sql)。

```bash
psql -X "$DATABASE_URL" -v request_id="$REQUEST_ID" -f docs/examples/inspect-turn.sql
```

脚本在同一个只读事务内返回五组结果。先看 `reading_versions`，确认最终答复引用了哪些盘面。若 `usage_known = false`，该次模型调用的用量未知。若 `ledger_check` 为 `check_ledger`，需核对 `actual_charge_coins` 与 `wallet_transactions` 中的扣费流水。

## 表索引

| 模块与 SQL | 表 |
| --- | --- |
| [账户与钱包](../../apps/api/src/infrastructure/schema/0001/identity.sql) | `letfate_schema`、`users`、`wallets` |
| [会话、分享与日记](../../apps/api/src/infrastructure/schema/0001/conversations.sql) | `chat_sessions`、`messages`、`chat_shares`、`reading_matters`、`reading_updates` |
| [盘库](../../apps/api/src/infrastructure/schema/0001/charts.sql) | `charts`、`chart_versions`、`chart_bookmarks`、`chart_saves` |
| [解读任务](../../apps/api/src/infrastructure/schema/0001/execution.sql) | `turns`、`turn_charts`、`turn_questions`、`turn_steps`、`turn_actions`、`turn_logs` |
| [技能](../../apps/api/src/infrastructure/schema/0001/skills.sql) | `skill_global_config`、`site_skills`、`skill_revisions`、`skill_reference_index`、`skill_reads` |
| [模型与用量](../../apps/api/src/infrastructure/schema/0001/models.sql) | `model_nodes`、`model_credentials`、`model_service`、`provider_rates`、`model_calls`、`provider_cost_evidence`、`ai_service_status_checks`、`ai_service_status_schedule` |
| [计费与充值](../../apps/api/src/infrastructure/schema/0001/billing.sql) | `turn_charges`、`balance_grants`、`wallet_transactions`、`recharge_orders`、`recharge_payment_config`、`daily_usage` |
| [跨会话记忆](../../apps/api/src/infrastructure/schema/0001/memory.sql) | `memory_control`、`memory_settings`、`subjects`、`memory_sources`、`memory_items`、`memory_evidence`、`memory_exclusions`、`memory_jobs`、`memory_index_entries`、`memory_tool_results`、`memory_daily_budgets`、`memory_calls` |
| [反馈、公告与审计](../../apps/api/src/infrastructure/schema/0001/operations.sql) | `issues`、`issue_participants`、`issue_entries`、`issue_user_moderation`、`popup_announcements`、`announcement_polls`、`announcement_poll_options`、`announcement_poll_votes`、`ops_exception_followups`、`config_audit_logs` |

## 版本与归属

**盘面版本**由 `chart_versions.id` 唯一标识。每张盘的 `generation` 从 1 开始，`(chart_id, generation)` 唯一。版本禁止更新，父版本必须属于同一用户、同一张盘。收藏和笔记绑定具体版本。

**Skill 版本**保存在不可修改的 `skill_revisions` 记录中。`site_skills.current_revision_id` 指向草稿，`released_revision_id` 指向已发布版本，空值表示未发布。[回退](../../apps/api/src/infrastructure/repositories/platform-skills-repository.ts)只改变发布指针，保留当前草稿。

**跨会话记忆**由 `memory_settings` 按用户分别控制学习、召回和对话编辑。`epoch` 隔离清空前后的任务，`revision` 标识设置版本。临时会话仍保存消息，跳过跨会话记忆。

**钱包**在创建用户时自动开立。订单、赠送批次和流水引用 `wallets.id`。注销用户后，原钱包与登录身份解除关联，财务记录保留。

## 余额与成本视图

| 视图 | 用途 |
| --- | --- |
| [`wallet_balances`](../../apps/api/src/infrastructure/schema/0001/billing.sql) | 按未关闭的钱包汇总购买余额、有效赠送余额和待结算冻结额。[可用积分](../../apps/api/src/shared/balance-coins.ts)按 `max(0, purchased_coins + bonus_coins - reserved_coins)` 计算。 |
| [`provider_cost_ledger`](../../apps/api/src/infrastructure/schema/0001/reporting.sql) | 按模型调用计算采购成本，使用调用记录及有效的用量、费率补录凭据。 |
| [`provider_public_estimates`](../../apps/api/src/infrastructure/schema/0001/reporting.sql) | 按公开价格估算模型成本。`method` 标明用量来自回执还是估算。 |

## 初始化与校验

首次启动需要专用空库和 `pg_trgm` 扩展。[初始化程序](../../apps/api/src/infrastructure/schema/bootstrap.ts)在事务内执行建表脚本、[外键定义](../../apps/api/src/infrastructure/schema/0001/relations.sql)和[触发器](../../apps/api/src/infrastructure/schema/0001/hooks.sql)，将结构标识和 SQL 校验值写入 `letfate_schema`。

再次启动时，API 核对结构标识、校验值、表、视图及启用的触发器。校验失败时，先核对 `DATABASE_URL` 和部署的 SQL 文件，避免手工改写 `letfate_schema`。
