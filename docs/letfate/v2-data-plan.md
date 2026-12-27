# V2 数据清单

[迁移与回退](../database-migrations.md) · [执行架构](../architecture.md) · [核对脚本](../../scripts/v2-audit.mjs)

排查表数量差异时，先看 `schema_migrations` 最后一条记录。下列 89 个表名对应 `0114` 的核对清单，含一个仅在早期联调库存在的对象。`0115` 至 `0127` 另有 18 张新增表。`0128` 移除 5 张表，全新安装到 `0128` 的常规库应有 101 张 `public` 顶级表。视图和分区子表另计。

`pnpm v2 audit` 读取下表前两列。新增表由脚本按版本核对。报告中的 `unlisted` 是未列入清单的表，`missing` 是当前版本缺少的表，`pending` 是尚待迁移的表。发现差异先核对迁移账本和目标库。

「在线」表示当前流程使用。「兼容」涉及历史读取、补录或对账。「历史」表示旧功能留下的记录。后两类数据仍可能受外键、审计或用户归属约束，不能仅凭功能下线就删表。

## 用户与账户

| 表名 | 用途 | 核对内容 |
| --- | --- | --- |
| users | 在线 | 用户身份、授权版本、个人偏好和余额 |
| accounts | 兼容 | 账户归属和按账户查询的消息 |
| wechat_chat_session_links | 历史 | 微信会话与原账号的关联 |
| user_oauth_identities | 历史 | 外部登录身份映射 |
| user_api_keys | 历史 | 原访问凭据的关联记录 |
| open_sessions | 历史 | 开放渠道会话，排除在站内个人历史以外 |
| client_profiles | 兼容 | 已关联的人物和原盘资料 |
| client_follow_ups | 历史 | 原有跟进记录 |

## 会话与执行

| 表名 | 用途 | 核对内容 |
| --- | --- | --- |
| chat_sessions | 在线 | 会话归属、计费确认、记忆代次和归档状态 |
| messages | 在线 | 按会话序号核对用户消息、盘面和已交付的回复 |
| chat_submissions | 在线 | 客户端提交编号与受理回执 |
| agent_requests | 在线 | 请求状态、执行代次、期限、结果与配置依据 |
| agent_result_deliveries | 在线 | 最终交付回执与消息的关联 |
| direct_paipan_commits | 在线 | 手动排盘预览的提交记录 |
| pi_session_contexts | 兼容 | 旧会话上下文及受众 |
| pi_session_frames | 兼容 | 历史 Pi 帧与增量链，核对归属和工具配对 |
| pi_session_cleanup_cursors | 历史 | 旧会话清理位置 |
| conversation_logs | 在线 | 对话日志和请求索引 |
| conversation_log_payloads | 兼容 | 历史跟踪详情及清理对象 |
| daily_usage | 在线 | 每日用量 |
| runtime_ipc_receipts | 历史 | 旧进程通信回执 |
| runtime_upgrade_tasks | 在线 | 启动升级记录 |
| runtime_config | 兼容 | 历史运行配置，当前并发限制见共享执行器 |
| schema_migrations | 在线 | 迁移账本与应用顺序 |

## 模型和技能

| 表名 | 用途 | 核对内容 |
| --- | --- | --- |
| agent_profiles | 已移除 | `0128` 删除，助手身份和风格写在系统提示词里 |
| skill_global_config | 在线 | 全站排盘开关 |
| user_custom_skills | 在线 | 站点草稿与历史资料归属，保留原作者 |
| skill_content_revisions | 在线 | 内容文件、修订和校验值 |
| skill_content_imports | 兼容 | 旧文件导入记录 |
| platform_skill_releases | 在线 | 站点当前发布的解读资料版本 |
| platform_skill_trash | 在线 | 已移入回收站的资料 |
| skill_routing | 在线 | 适用范围、优先级、别名和默认流派 |
| agent_skill_reads | 在线 | 按请求核对实际查阅的文件 |
| skill_access_invites | 历史 | 旧资料访问邀请 |
| skill_bundles | 历史 | 旧资料包 |
| skill_bundle_items | 历史 | 资料包组成关系 |
| skill_comments | 历史 | 历史评论 |
| user_skill_subscriptions | 历史 | 历史订阅关系 |
| user_skill_subscription_bundle_sources | 历史 | 历史订阅来源 |
| official_model_configs | 在线 | 模型配置和连接信息 |
| official_model_pool_nodes | 在线 | 模型池成员、版本和权重 |
| official_model_pool_settings | 在线 | 启用状态、主节点和输入输出售价 |
| user_model_configs | 历史 | 原用户模型配置 |
| user_model_preferences | 历史 | 原用户模型偏好 |
| user_model_selections | 历史 | 原用户节点选择 |
| model_billing_config | 兼容 | 旧计费配置 |
| system_secrets | 在线 | 敏感服务配置 |
| ai_service_status_schedule | 在线 | 服务探测调度 |
| ai_service_status_checks | 在线 | 连通性采样历史 |
| v2_local_model_controls | 本机 | 早期隔离联调的节点覆盖设置，正式库可以没有 |

## 钱包与订单

| 表名 | 用途 | 核对内容 |
| --- | --- | --- |
| billing_request_reservations | 在线 | 按请求核对计费状态和扣费金额 |
| wallet_transactions | 在线 | 钱包实扣、入账和调整流水 |
| balance_grants | 在线 | 赠送余额、剩余额度和有效期 |
| monthly_billing_state | 在线 | 按月用量及费用汇总 |
| recharge_orders | 在线 | 支付订单、上游编号与入账状态 |
| completed_recharge_refunds | 兼容 | 已完成退款及原订单 |
| recharge_payment_config | 在线 | 充值开关、上下限与支付网关 |
| provider_rates | 在线 | 供应节点的采购单价 |
| provider_usage | 在线 | 按调用核对尝试、用量、价格和估算依据 |
| benefit_requests | 历史 | 原权益请求 |
| benefit_daily_usage | 历史 | 原权益每日消耗 |
| benefit_model_attempts | 历史 | 旧模型尝试记录 |
| membership_config | 历史 | 原会员配置 |
| user_memberships | 历史 | 已有会员周期及未到期权益 |
| registration_invite_policy | 历史 | 旧邀请规则 |
| registration_invite_accounts | 历史 | 原邀请额度归属 |
| registration_invites | 历史 | 旧邀请码记录 |

## 记忆

| 表名 | 用途 | 核对内容 |
| --- | --- | --- |
| memory_control | 在线 | 全站记忆开关与策略版本 |
| memory_scopes | 在线 | 记忆归属、访问范围和授权 |
| memory_entities | 在线 | 记忆主体 |
| memory_items | 在线 | 条目、修订、状态和召回时间 |
| memory_sources | 在线 | 记忆来源及其有效状态 |
| memory_evidence | 在线 | 来源引用和原文范围 |
| memory_exclusions | 在线 | 排除记录 |
| memory_index_entries | 在线 | 可检索索引 |
| memory_jobs | 在线 | 自动整理、历史整理与重试状态 |
| memory_tool_results | 在线 | 记忆工具操作回执 |
| memory_usage | 在线 | 整理用量与供应商调用的对应关系 |
| memory_budget_reservations | 在线 | 记忆任务预算占用和结算 |
| memory_daily_budgets | 在线 | 每日预算与已用量 |

## 站点运营

| 表名 | 用途 | 核对内容 |
| --- | --- | --- |
| config_audit_logs | 在线 | 配置变更审计 |
| popup_announcements | 在线 | 公告、发布状态和版本 |
| announcement_polls | 在线 | 投票题目、模式与截止时间 |
| announcement_poll_options | 在线 | 投票选项及顺序 |
| announcement_poll_votes | 在线 | 按账号保存的选票 |
| issues | 在线 | 问题状态和内容 |
| issue_entries | 在线 | 讨论及状态变更记录 |
| issue_participants | 在线 | 参与者与阅读位置 |
| issue_user_moderation | 在线 | 反馈治理记录 |

## 共享执行器上线后的变更

| 版本 | 变更及核对重点 |
| --- | --- |
| `0115` | `closed_billing_accounts` 保留注销后的财务归属 |
| `0116` | `turn_commitments`、`conversation_summaries`、`turn_questions`、`turn_steps`、`conversation_actions` 记录费用占用、摘要、补问、步骤和动作 |
| `0117` | `agent_publications` 固定能力清单。结算触发器释放占用并更新交付记录 |
| `0118` | `chat_sequence_counters` 管理会话顺序，`skill_reference_index` 索引已发布资料 |
| `0119` | 核对记忆任务的成本记录与供应商调用 |
| `0120` | `chat_shares` 保存分享范围、时效和撤销状态 |
| `0121–0122` | `reading_matters`、`reading_updates` 和 `chart_bookmarks` 保存事项、后续记录与原盘书签 |
| `0123` | `provider_cost_evidence` 记录人工凭证，`provider_cost_ledger` 视图汇总采购依据 |
| `0124` | `site_releases` 保存配置版本快照与回退来源 |
| `0125` | `ops_exception_followups` 保存异常状态、跟进人和备注 |
| `0126` | `reading_quality_samples`、`reading_quality_reviews` 分开存放固定样例与人工评审 |
| `0127` | `provider_usage` 增加估算依据，`provider_public_estimates` 视图生成 DeepSeek 人民币估算 |
| `0128` | 移除 `agent_profiles`、`agent_publications`、`site_releases`、`reading_quality_samples` 和 `reading_quality_reviews` |

迁移清单见 [manifest.ts](../../apps/api/src/infrastructure/migrations/manifest.ts)。演练时同时检查归属、订单、结算、资料授权和交付结果。表数一致只能说明清单覆盖相符。
