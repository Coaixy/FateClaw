# LetFate 的数据库结构对照

v1 按本仓库 `legacy` 的 `854dc34e`（v1.2.21）静态核对，范围覆盖 `0077` 基线至 `0104`，另计 `schema_migrations`。尚未核对线上实例的实际结构和数据量。原 v2 的数字来自 `770fe9fc` 的 README。新 v2 以[初始化 SQL](../../apps/api/src/infrastructure/schema/0001/)为准。

| 版本 | 顶级表 | 口径 |
| --- | ---: | --- |
| v1.2.21 | 66 | 含结构记录表，去掉定义中后来已删除的表 |
| 此次重构前的 v2 | 101 | 原文档记录，未连接旧实例复查 |
| 当前 v2 | 59 | 含 `letfate_schema`，另有 3 个视图 |

## v1 表清单

| 范围 | 数量 | 表 | 数据关系 |
| --- | ---: | --- | --- |
| 登录、渠道和档案 | 7 | `users`、`accounts`、`user_api_keys`、`user_oauth_identities`、`wechat_chat_session_links`、`client_profiles`、`client_follow_ups` | 用户、渠道账号、外部身份和客户档案分开维护。 |
| 会话和原盘 | 6 | `chat_sessions`、`messages`、`open_sessions`、`pi_session_frames`、`pi_session_cleanup_cursors`、`direct_paipan_commits` | 消息按渠道与会话组织。盘面从消息的工具上下文和预览提交记录中定位。 |
| 执行和运行记录 | 7 | `agent_requests`、`agent_result_deliveries`、`conversation_logs`、`conversation_log_payloads`、`runtime_ipc_receipts`、`runtime_upgrade_tasks`、`runtime_config` | 受理、交付、运行时通信和会话跟踪分开持久化。 |
| 会员和福利 | 6 | `membership_config`、`user_memberships`、`user_model_preferences`、`benefit_daily_usage`、`benefit_requests`、`benefit_model_attempts` | 会员期限、模型偏好、福利额度和消费请求。 |
| 收费和充值 | 9 | `model_billing_config`、`monthly_billing_state`、`billing_request_reservations`、`daily_usage`、`balance_grants`、`recharge_orders`、`recharge_payment_config`、`completed_recharge_refunds`、`wallet_transactions` | 购买、赠送、预留余额在用户记录上。订单和流水按用户关联。 |
| 模型和状态 | 8 | `official_model_configs`、`official_model_pool_settings`、`official_model_pool_nodes`、`user_model_configs`、`user_model_selections`、`system_secrets`、`ai_service_status_schedule`、`ai_service_status_checks` | 站点和用户分别有模型配置，另有模型池和凭据。 |
| 技能和订阅 | 10 | `skill_global_config`、`skill_content_revisions`、`skill_content_imports`、`skill_access_invites`、`skill_bundles`、`skill_bundle_items`、`skill_comments`、`user_custom_skills`、`user_skill_subscriptions`、`user_skill_subscription_bundle_sources` | 同时承载技能内容、导入、订阅、套餐和授权。 |
| 注册邀请 | 3 | `registration_invite_policy`、`registration_invite_accounts`、`registration_invites` | 邀请策略、用户额度和邀请记录。 |
| 运营 | 9 | `issues`、`issue_participants`、`issue_entries`、`issue_user_moderation`、`popup_announcements`、`announcement_polls`、`announcement_poll_options`、`announcement_poll_votes`、`config_audit_logs` | 反馈、公告、投票和管理操作。 |
| 数据库 | 1 | `schema_migrations` | 逐条登记旧版结构变更。 |

## v2 表清单

| 范围 | 数量 | 表 | 数据关系 |
| --- | ---: | --- | --- |
| [用户与钱包](../../apps/api/src/infrastructure/schema/0001/identity.sql) | 3 | `letfate_schema`、`users`、`wallets` | 用户持有登录凭据、角色和个人设定。钱包 ID 独立于登录 ID，用户创建时自动开户。初始化记录只存结构标识和校验值。 |
| [盘库](../../apps/api/src/infrastructure/schema/0001/charts.sql) | 4 | `charts`、`chart_versions`、`chart_bookmarks`、`chart_saves` | 一张盘有多个不可变版本。收藏、标签和笔记绑定具体版本。一次预览只能确认到一个目标。 |
| [会话与日记](../../apps/api/src/infrastructure/schema/0001/conversations.sql) | 5 | `chat_sessions`、`messages`、`chat_shares`、`reading_matters`、`reading_updates` | 消息归属一个用户和一个会话，按会话内序号排序。分享保留展示快照。日记引用已交付的解读，后续记录独立追加。 |
| [单轮解读](../../apps/api/src/infrastructure/schema/0001/execution.sql) | 6 | `turns`、`turn_charts`、`turn_questions`、`turn_steps`、`turn_actions`、`turn_logs` | 一轮保存提交标识、问题与回复引用、用量和执行状态。盘面有明确顺序，问题卡只能回答一次，工具操作可去重，运营日志可单独清理。 |
| [排盘和解读技能](../../apps/api/src/infrastructure/schema/0001/skills.sql) | 5 | `skill_global_config`、`site_skills`、`skill_revisions`、`skill_reference_index`、`skill_reads` | 内置算法按盘种启停。解读技能的草稿、发布指针与内容版本分开存，索引服务于资料搜索，读取记录用于追溯。 |
| [模型与采购成本](../../apps/api/src/infrastructure/schema/0001/models.sql) | 8 | `model_nodes`、`model_credentials`、`model_service`、`provider_rates`、`model_calls`、`provider_cost_evidence`、`ai_service_status_checks`、`ai_service_status_schedule` | 服务统一定价。节点自己保存路由权重、冷却与探测状态。凭据隔离。每次调用有独立记录，费率与补录依据用于采购核对。 |
| [计费和支付](../../apps/api/src/infrastructure/schema/0001/billing.sql) | 6 | `turn_charges`、`balance_grants`、`wallet_transactions`、`recharge_orders`、`recharge_payment_config`、`daily_usage` | 一轮一张费用单。充值订单、赠送批次、钱包流水按钱包 ID 关联，交易渠道配置与用户数据隔离。按日累计供运营查询。 |
| [跨会话记忆](../../apps/api/src/infrastructure/schema/0001/memory.sql) | 12 | `memory_control`、`memory_settings`、`subjects`、`memory_sources`、`memory_items`、`memory_evidence`、`memory_exclusions`、`memory_jobs`、`memory_index_entries`、`memory_tool_results`、`memory_daily_budgets`、`memory_calls` | 站点、用户分别控制权限。事实和证据按主体归属，删除与遗忘由排除记录约束。任务管理租约和重试。每次后台调用在同一行预留和结算。 |
| [运营](../../apps/api/src/infrastructure/schema/0001/operations.sql) | 10 | `issues`、`issue_participants`、`issue_entries`、`issue_user_moderation`、`popup_announcements`、`announcement_polls`、`announcement_poll_options`、`announcement_poll_votes`、`ops_exception_followups`、`config_audit_logs` | 反馈、参与人、评论、审核、公告、投票、异常跟进及配置审计。 |

三个视图分别是 [`wallet_balances`](../../apps/api/src/infrastructure/schema/0001/billing.sql)、[`provider_cost_ledger` 和 `provider_public_estimates`](../../apps/api/src/infrastructure/schema/0001/reporting.sql)。它们计算可用余额、可核对的采购成本以及公开价格估算。外键与触发器见 [relations.sql](../../apps/api/src/infrastructure/schema/0001/relations.sql) 和 [hooks.sql](../../apps/api/src/infrastructure/schema/0001/hooks.sql)。

## 关键关系

- `users.id` 直接拥有会话和盘面。`messages.id` 在全库唯一，`(session_id, session_sequence)` 在会话内唯一。`chat_sessions.last_sequence` 由数据库在写消息时递增。
- `charts.id` 表示同一张盘。`chart_versions.id` 是一次不可改写的结果。`parent_id` 只允许关联同一用户、同一张盘。`chart_saves.preview_id` 约束重复提交。临时盘的 `temporary_session_id` 限定可见会话。
- `turns.request_id` 关联发问消息和最终回复。`(owner_user_id, submission_id)` 约束请求重试。`turn_charts` 记载提交时引用和执行中创建的版本，最终解读依据取自回复的 `metadata.reading.chartVersionIds`，按展示顺序排列。
- `wallets.user_id` 对活跃用户唯一。购买余额存入钱包。赠送余额按未过期批次汇总，冻结余额按待结算费用单汇总。`turn_charges.request_id` 对应一轮，`model_calls.id` 对应一次实际调用尝试。关闭用户后，财务记录通过原钱包 ID 保留，不会挂到同名新用户。
- `memory_settings.owner_user_id` 是主键。来源、事实、证据、任务都要校验用户归属。`epoch` 隔离清空前后的任务，`revision` 用于拒绝过期的设置修改和授权。

## 将来处理 v1 数据时的取舍

以下只描述判断依据。初始化程序只接受专用空库，不读取 v1。旧数据清洗、导入和切换须另行安排。

| 来源 | v2 的判断依据 |
| --- | --- |
| 登录和个人设定 | 确认用户归属、手机号唯一性和可用的验证状态。渠道机器人、外部身份与用户档案不能直接当成新用户。个人设定只取能确认属于该用户的内容。 |
| 对话 | 仅考虑归属明确的用户消息和最终回复，保留原先的先后关系与删除状态。工具过程、系统提示和运行帧不进入正文。无法确认问答配对时不编造一轮解读。 |
| 盘面 | 从消息工具上下文和预览提交记录定位盘面。能核验的算法、原始参数、结果和随机爻码才能成为可复核的盘面。只有盘文的记录必须标明来源，不补造输入、计算凭据或随机结果。 |
| 钱包与订单 | 分开核对购买余额、有效赠送批次、已入账订单、扣费流水、退款和未结清款项。旧预留额需查明结果，不能作为可消费积分。对账差异单列处理。 |
| 记忆 | 历史聊天、客户资料和模型推断都不能直接设为已授权记忆。自动提取与历史整理都需要用户选择。 |
| 站点内容 | 经确认的站点解读资料应重新审核发布。模型、支付、短信凭据与分享链接独立配置，旧令牌和旧任务不复用。 |
| 移除的功能 | 不创建渠道账号、客户关系、会员、福利、注册邀请、用户自有模型、技能市场、订阅套餐、旧运行时通信和会话归档等对应表。 |

[返回系统架构](../../README.md#系统架构)
