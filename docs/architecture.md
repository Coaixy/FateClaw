# 一轮对话如何执行与恢复

[文档首页](README.md) · [站内接口](api-reference.md) · [站长手册](operations.md) · [联调场景](letfate/scenarios.json)

一次发送对应一条请求。浏览器给这次提交分配 `submission_id`，服务端用 `request_id` 串起执行、消息、费用和日志。网络断开后，先查提交回执，再决定是否需要重新发送。

```mermaid
flowchart LR
  Web[用户站] -->|HTTP| API[Fastify API]
  Admin[管理站] -->|管理接口| API
  API -->|事务受理| DB[(PostgreSQL)]
  API -->|启动与监督| Worker[共享执行进程]
  Worker <-->|领取请求与交付| DB
  Worker --> Engine[单轮 Agent]
  Engine --> Provider[模型供应商]
  Engine -->|工具调用| Charts[排盘线程池]
  API -->|手动预览| Charts
  Worker -->|实时事件| Cache[(Redis)]
  Cache --> API
  API -->|WebSocket| Web
```

## 进程边界

[主入口](../apps/api/src/app/index.ts)初始化数据库、同步排盘开关、连接 Redis，启动排盘线程池和[执行器监督程序](../apps/api/src/app/executor-supervisor.ts)。完整模式还负责跟踪记录清理、未结算巡检、服务状态探测和记忆任务。

每个 API 实例用 `fork` 启动一个[共享执行进程](../apps/api/src/app/executor.ts)。该进程连接同一套数据库与 Redis，加载 [Agent 单轮引擎](../apps/agent-runtime/src/shared-turn.ts)，并拥有自己的排盘线程池。进程退出后，API 会尝试重新启动它。部署时只启动 API 入口。

[运行包筛选脚本](../scripts/v2-runtime-files.mjs)从 API、执行器和工作线程等入口追踪编译依赖。生产运行包不加载旧账号常驻进程、旧队列处理器和离线会话归档入口。

## 从发送到交付

1. **受理。** 用户站[保存待确认的提交](../apps/web/features/chat/utils/outbox.ts)。服务端在[同一事务](../apps/api/src/infrastructure/repositories/agent-requests-repository.ts)中核对身份与会话、处理重复提交、写入用户消息和请求。受理时保存本轮的计费条件、可用资料、问题卡答复和记忆授权范围。旧额度会话需本人单独确认。
2. **排队。** [准入逻辑](../apps/api/src/runtime/turns/admit.ts)把工作写进 `agent_requests`。执行进程通过 PostgreSQL 通知获知新请求，另有定时补查。[领取查询](../apps/api/src/runtime/turns/queue.ts)按容量、等待时间和用户占用选择请求，用行锁避免多个执行者同时领取。每次接管递增 `execution_epoch`。
3. **重建上下文。** [历史加载器](../apps/api/src/runtime/turns/context.ts)读取同一用户、会话、受众和记忆代次下可见的已交付问答。近期问答成对保留，旧内容按预算裁剪。指定盘面按消息编号取回。新请求无需从旧 Pi 会话文件恢复。
4. **调用模型。** [调用前检查](../apps/api/src/runtime/turns/gateway.ts)核对执行权、期限、取消状态、节点及可用预算。每次上游尝试分别登记 `provider_usage`。模型可以回答、发问题卡或使用被授权的工具。浏览器展示的过程来自实际工具事件。
5. **保存结果。** 正文流经[工具标记检查](../packages/contracts/src/chat/model-output.ts)。混入内部调用标记的答复会被拦截，文本里的动作不会获得执行权限。完成的结果先写入 `result_ready`，再由[交付逻辑](../apps/api/src/runtime/turns/deliver.ts)保存最终消息和回执，进入结算。
6. **核账。** 计费按请求汇总，供应商用量按尝试记录。用户主动停止时只结算已确认用量，系统失败轮次免收用户费用。核对扣款看 `billing_request_reservations` 和 `wallet_transactions`，核对调用看 `provider_usage`。一次回答可以对应多次调用。

## 守义收到的内容

[单轮提示词](../apps/agent-runtime/src/pi-runtime/turn-prompt.ts)把以下内容组成系统消息。模型自行判断是否调用工具、查阅哪些资料、如何组织回答。

| 部分 | 内容来源 |
| --- | --- |
| 守义 | [内置人设](../packages/contracts/src/agent/prompt.ts)描述守义的性格、专业背景和与人交谈的方式 |
| 本轮工具 | [可用工具](../apps/agent-runtime/src/pi-runtime/tools.ts)各自说明用途、参数、返回值和实际影响。模型同时收到对应的结构化参数定义 |
| 解读技能 | [Skill 目录](../packages/contracts/src/agent/routing.ts)按盘种并列展示用途、常见问法和别名。入口编号对应本轮原始清单的位置，分组不会改变读取目标。模型按需查阅正文，默认项和推荐项供参考 |
| 本轮上下文 | 受理时间、当前可用的盘种、用户指定的盘面和已授权的个人偏好等。长对话还可能带有早期摘录 |

对于「财运」「工作」「感情」等常见问法，[主题检索](../apps/agent-runtime/src/pi-runtime/tools/skill-search.ts)在首次请求模型前把日常说法扩展为资料里的近义词，搜索本轮可用的 Markdown 正文。按标题、章节、段落及已有盘面排序，每份资料选一条线索，最多 12 条、1,800 字符。用户的问题、盘种和工具选择保持独立。关键词只用于找资料，模型可以继续跨书搜索、打开原文或直接回答。

近期问答和本次用户输入作为独立消息传入。用户提交问题卡时，模型会收到原题和对应答案。工具的实际访问权限由服务端核验。

## 排盘和资料

| 操作 | 约束 |
| --- | --- |
| 手动预览 | [预览服务](../apps/api/src/modules/chat/paipan-service.ts)调用本站启用的算法，结果临时放在 Redis。用户登录并确认后才把盘面写入会话 |
| 对话排盘 | [对话排盘服务](../apps/api/src/modules/chat/conversation-paipan-service.ts)核对请求和盘种，按动作回执防止重试产生重复盘面。选定原盘或粘贴已有盘面时遵守本轮只读限制 |
| 补问 | [问题卡](../apps/agent-runtime/src/pi-runtime/question-tool.ts)可收集分支答案。提交时校验题号、选项和时效，同一张卡只能消费一次 |
| 查阅技能 | [能力清单](../apps/api/src/modules/agent/capabilities.ts)固定本轮可见的修订。[资料工具](../apps/agent-runtime/src/pi-runtime/tools/official-knowledge.ts)可直接打开检索命中的章节。查阅同书其他文件时从 `SKILL.md` 进入。检索、读取和向模型发送资料时均核验访问权 |
| 个人资料 | 记忆检索、写入和个人设定分别受授权限制。临时会话和站长试读不使用用户的长期资料。详见[记忆与隐私](memory.md) |

## 容量与时限

这些是当前代码中的限制。单轮预算从受理开始计算，排队时间也算在内。

| 范围 | 限制 | 实现 |
| --- | --- | --- |
| 对话 | 全站最多 8 轮，复杂任务最多 6 轮，后台调用占用相应名额 | [领取队列](../apps/api/src/runtime/turns/queue.ts) |
| 用户 | 同时最多 2 轮，低余额最多 1 轮。同一会话只允许一轮在途 | [准入](../apps/api/src/runtime/turns/admit.ts) |
| 整轮 | 480 秒。工具调用和模型请求不设累计次数上限。连续两轮只重复读取或连续五轮没有新结果时结束查阅 | [受理时限](../apps/api/src/runtime/resident-agent.ts) · [查阅状态](../apps/agent-runtime/src/pi-runtime/turn-reads.ts) |
| 单次模型调用 | 首次有效内容 45 秒，流停顿 60 秒，单次总时限 180 秒 | [模型调用](../apps/agent-runtime/src/pi-runtime/model-pool.ts) |
| 执行权 | 租约 60 秒，10 秒续期，2.5 秒补查队列 | [执行进程](../apps/api/src/runtime/turns/worker.ts) |
| 排盘 | 每个进程最多 2 个计算线程，最多 16 项等候，排队与计算合计 8 秒 | [排盘线程池](../apps/api/src/modules/chat/chart-pool.ts) |

## 断线与进程恢复

浏览器断线不等于取消请求。重新连接时申请新的 WebSocket 票据，按 `request_id` 查询[本轮快照](../apps/api/src/runtime/turns/snapshot.ts)。Redis 中的正文快照有时限，最终消息和动作记录从 PostgreSQL 读取。执行代次改变时从新代次重新读取事件。

| 发现的状态 | 恢复动作 |
| --- | --- |
| 已受理，尚未开始调用 | 容量允许且仍在期限内时可重新领取 |
| 租约已过期，已有出站记录 | 结束中断轮次，避免自动再次调用。缺失的供应商回执进入核对流程 |
| 结果已存，尚未交付 | 从已存结果补交付，沿用请求编号 |
| 已交付，费用尚未结清 | 按原请求核对结算和钱包流水，避免重复记账 |

用 `pnpm v2 verify` 在临时库模拟进程中断。对运行站点排查时，先在管理站 `/status/` 判断卡在哪一步，再用 `/logs/` 查对应请求。操作说明见[站长手册](operations.md#排查一轮对话)。
