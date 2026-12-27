# 站内 HTTP 与 WebSocket 接口

[文档首页](README.md) · [注册入口](../apps/api/src/interfaces/http/server.ts) · [共享类型](../packages/contracts/src/) · [运行流程](architecture.md)

本文覆盖 V2 用户站和管理站调用的接口。路径以 `/api` 开头，表格内注明了省略的前缀。JSON 请求带 `Content-Type: application/json`。用户登录后发送 `Authorization: Bearer <token>`，管理端使用 `x-admin-key`。一般错误返回 `{"error":"说明"}`，支付通知使用纯文本。遇到 `409` 先读取当前状态，遇到 `429` 按响应的重试提示等待。

## 健康与公开接口

| 方法与路径 | 用途 |
| --- | --- |
| `GET /api/health` | 进程存活，正常返回 `{"status":"ok"}` |
| `GET /api/ready` | 常规模式检查 PostgreSQL 和 Redis，成功为 `ready`，依赖不可用时返回 503 |
| `GET /api/service-status` | 最近一次[上游连通性采样及用量](service-status.md) |
| `GET /api/paipan/catalog` | 本站启用的排盘目录，包含 `skill`、`name`、`description` 和可用的 `parameters`、`examples` |
| `GET /api/chat-sessions/shared/:token` | 持链接读取有效分享，返回范围内的会话和消息 |
| `GET /api/announcements`、`GET /api/issues` | [已发布公告](announcements.md)、[公开反馈](issues.md)。登录状态影响个人投票和未读标记 |

[只读维护](database-migrations.md#只读维护)有独立路由，常规接口在维护期间不可用。

## 预览和保存盘面

`POST /api/paipan/preview` 的请求体为 `{"skill":"…","input":{…}}`。普通预览可匿名调用。下表每行都能单独作为对应体系的 `input`。完整参数、枚举和必填条件见[排盘注册表](../apps/api/src/modules/chat/paipan-registry.ts)与本站目录。

| 体系 | `skill` | 示例 `input` |
| --- | --- | --- |
| 八字 | `bazi-paipan` | `{"solarDate":"1990-05-15","hour":10,"minute":30,"gender":"男"}` |
| 紫微斗数 | `ziwei-paipan` | `{"solarDate":"1990-05-15","hour":10,"minute":30,"gender":"男"}` |
| 六爻 | `iching-paipan` | `{"method":"three","numbers":[38,72,19],"datetime":"2026-12-23 10:30"}` |
| 经占 | `jingzhan-paipan` | `{"method":"three","numbers":[38,72,19],"datetime":"2026-12-23 10:30"}` |
| 梅花易数 | `meihua-paipan` | `{"method":"time","datetime":"2026-12-23 10:30"}` |
| 奇门遁甲 | `qimen-paipan` | `{"solarDate":"2026-12-23","hour":10,"minute":30,"panType":"转盘"}` |
| 大六壬 | `liuren-paipan` | `{"method":"time","solarDate":"2026-12-23","hour":10,"minute":30,"timeMode":"custom"}` |

返回 `previewId`、`skillContextEntry`、`expiresAt`。文本取 `skillContextEntry.output`，结构化盘面取 `artifactData`。预览缓存保留 30 分钟，未提交的结果过期后需重新预览。修订原盘时在请求体顶层附 `revisionOf: { sessionId, messageId }`，修订须保存到原会话。

`POST /api/paipan/ganzhi-reverse` 按 `year`、`month`、`day` 三柱和可选 `hour` 反查，另传数字 `startYear`、`endYear` 和可选 `limit`。结果包括 `matches`、`total`、`truncated`。反查与预览共用按 IP 计算的限流。

`POST /api/paipan/commit` 需要登录。新建会话用 `target: "new_session_from_preview"` 和 `previewId`。保存到已有会话用 `target: "current_session"`、`sessionId`，再传 `previewId` 或一组 `skill`、`input`。两种输入互斥。成功返回 `session`、`requestMessage` 和 `resultMessage`。随后可用 `resultMessage.id` 指定要解读的盘。

## 登录与账户

下表使用 `/api/auth` 前缀。手机号按中国大陆手机号校验，注册及重设时密码至少 8 位。字段大小写以[认证路由](../apps/api/src/interfaces/http/auth-routes.ts)为准。

| 方法与相对路径 | 输入与结果 |
| --- | --- |
| `GET /captcha` | 返回 `token`、`svg`。后续图形验证提交 `captcha_token` 和 `captcha_answer` |
| `POST /send-sms-captcha` | `phoneNumber`、图形验证字段以及 `type`。注册用 `1`，找回用 `0` |
| `POST /register` | `phoneNumber`、`password`、`smsCaptchaCode`。成功返回 201 和 `{ token, user }` |
| `POST /login` | `phone`、`password` 和图形验证字段。成功返回 `{ token, user }` |
| `POST /reset-password` | `phoneNumber`、`newPassword`、`smsCaptchaCode` |
| `GET /me` | 登录后读取当前用户 |
| `POST /change-password` | 登录后传 `current_password` 和 `new_password` |
| `POST /me/send-sms-captcha`、`POST /me/reset-password` | 登录后向当前手机号发送验证码，第一步提交图形验证，第二步传 `newPassword` 和 `smsCaptchaCode` |

[账户路由](../apps/api/src/interfaces/http/account-routes.ts)在 `/api/account`。`GET /api/account` 列出本人账户，`GET` 和 `DELETE /api/account/:id` 处理指定账户。`GET /api/messages/:accountId` 读取本人账户消息，可传 `limit`、`before`。

个人设定用 `GET` 和 `PUT /api/account/me/soul`。写入传 `content`，可附 `base_hash` 和 `edit_enabled`。单独改编辑权限用 `PUT /api/account/me/soul/edit-enabled`。按账户读写的路径为 `/api/account/:id/soul`。

## 会话与提交回执

下表使用 `/api/chat-sessions` 前缀，需要用户登录。`:sid` 表示本人的会话 ID。完整结构见[聊天契约](../packages/contracts/src/chat/index.ts)和[会话路由](../apps/api/src/interfaces/http/chat-sessions-routes.ts)。

| 方法与相对路径 | 用途 |
| --- | --- |
| `GET /`、`GET /archived` | 进行中和已归档列表。兼容按历史关联查询的 `GET /by-client/:clientId` |
| `POST /` | 创建会话。可传 `title`、`temporary`、`submission_id` |
| `GET /created/:id` | 按建会话时的提交编号找回会话。临时会话带 `?temporary=true` |
| `GET /s/:sid`、`PATCH /s/:sid` | 读取会话或用 `title` 重命名 |
| `DELETE /s/:sid`、`POST /s/:sid/restore` | 归档或恢复。正在执行的会话先等本轮结束 |
| `GET /s/:sid/messages` | 默认 50 条，最多 200 条。向前分页用 `before` 和 `before_id` |
| `POST /s/:sid/messages` | 发送一轮，成功受理后保存 `request_id` |
| `GET /s/:sid/messages/receipts/:id` | 按发送时的 `submission_id` 查找受理回执，暂未查到时为 404 |
| `GET /s/:sid/turns/:id` | 按 `request_id` 查状态、结果消息、计费状态和事件。可传 `after_seq`、`epoch` |
| `POST /s/:sid/messages/cancel` | 可传 `request_id`，建议指定目标轮次 |
| `GET /s/:sid/messages/:messageId/query-process` | 查询这条消息保存的处理过程 |

使用 `crypto.randomUUID()` 为每个独立提交生成 UUID v4。客户端超时后先查回执。重试同一次提交沿用相同编号和原始内容，用户主动重发才换新编号。建会话和发送消息各用自己的编号。

```json
{
  "submission_id": "520be90d-eb25-4573-b8de-d95060486a22",
  "content": "请说明原盘的世爻和应爻。",
  "selected_board_message_id": "<resultMessage.id>",
  "max_charge_coins": 2
}
```

用真实的盘面消息编号替换示例占位符。普通问题只需要 `content`。费用上限可选，单位为积分，范围 `0.01` 至 `1000000`，最多两位小数。还有以下几种常用组合。

- 粘贴盘面用 `input_kind: "user_pasted_board"` 和 `pasted_board: { category, content, question }`。普通消息不传 `pasted_board`。
- 指定两张盘用 `selected_board_message_id` 和 `comparison_board_message_id`。要求按两种体系新建盘面用 `new_chart_pair`。
- 回答问题卡传 `question_id` 及 `question_answers`，保留服务返回的题号与选项。详见[问题结构](../packages/contracts/src/chat/questions.ts)。
- 本轮跳过记忆用 `skip_memory`。显式授权操作用 `memory_action`，取值有 `remember`、`update`、`forget`、`soul`。

## 流式回复和恢复

1. 登录后 `POST /api/chat-sessions/s/:sid/stream-ticket` 取 `ticket` 和 `expiresAt`。票据有效期 60 秒，单次使用。
2. 用 `wss://<API 主机>/api/chat-sessions/s/:sid/stream?ticket=<编码后的票据>` 建立 WebSocket。本机 HTTP 环境使用 `ws://`。重连时重新申请票据。
3. `connected` 表示连接建立。按当前请求和执行代次处理 `assistant_delta`、工具事件、`final` 和 `error`。字段见[事件契约](../packages/contracts/src/chat/stream.ts)。
4. 网络中断后用 `turns/:id` 读取快照。执行代次变化会重置游标，已落库的结果以消息历史为准。参考[浏览器端实现](../apps/web/features/chat/api.ts)。

## 原盘、记录与分享

下表仍用 `/api/chat-sessions` 前缀，除持有分享链接的公开读取外均需登录。

| 方法与相对路径 | 用途 |
| --- | --- |
| `GET /s/:sid/boards`、`GET /s/:sid/boards/:messageId` | 本会话的原盘列表与单张原盘 |
| `POST /boards/search` | [按条件搜索](../apps/api/src/modules/chat/board-search.ts)本人可见的原盘 |
| `GET /s/:sid/boards/:id/bookmark`、`PUT /s/:sid/boards/:id/bookmark` | 读取和更新盘面书签 |
| `GET /matters`、`GET /matters/:id`、`POST /matters/:id` | [事项记录](../apps/api/src/modules/chat/journal.ts)的列表、详情与更新 |
| `POST /s/:sid/share/preview` | 发送 `ShareScopeDto`，返回 `view` 和 `digest` |
| `POST /s/:sid/share` | 发送 `{ scope, digest }`，使用预览时的范围和摘要，获取 `share_url_path` |
| `GET /s/:sid/shares`、`DELETE /s/:sid/shares/:id` | 列出或撤销本人创建的链接 |

`scope` 包含 `message_ids`、`include_questions`、`include_charts`、`hide_personal`、`mask_terms`、`follow` 和 `days`。有效期选 1、7 或 30 天。预览后若范围或内容发生变化，请重新预览再确认。详见[分享实现](../apps/api/src/modules/chat/scoped-shares.ts)。

## 模型与钱包

`GET /api/model-settings` 返回登录用户可用的对话服务和价格信息。继续旧额度会话前，由本人明确确认后调用 `PUT /api/model-settings/confirm-metered`，传 `{"session_id":"<会话 ID>"}`。仅更新指定会话，有在途请求时返回 409。

[钱包路由](../apps/api/src/interfaces/http/billing-routes.ts)使用 `/api/billing` 前缀。除支付网关通知外都需登录。

| 方法与相对路径 | 用途 |
| --- | --- |
| `GET /`、`GET /usage`、`GET /usage/daily` | 余额与计费概览、用量、每日用量 |
| `GET /transactions` | 流水每页 20 条，用 `before` 继续读取 |
| `GET /recharge/orders`、`GET /recharge/stats` | 充值订单与统计 |
| `POST /recharge/orders` | `amount_coins` 和 `pay_type`，创建订单 |
| `POST /recharge/orders/:tradeId/sync` | 同步指定订单的支付状态 |
| `GET /recharge/notify`、`POST /recharge/notify` | 网关通知，响应 `success` 或 `fail` |
| `POST /reset` | **清除用户数据**。`scope` 为 `messages`、`memories` 或 `all`，省略默认 `all`。`memories` 同时清除个人设定。不得用作账单刷新 |

记忆的各项读写、来源排除、整理任务和版本字段见[记忆接口](memory.md#接口清单)。公告、投票与问题反馈的写入参数见[公告](announcements.md)和[问题](issues.md)。

## 管理权限

管理接口使用 `/api/admin` 前缀。所有操作都要提供 `x-admin-key`。调用 `POST /verify` 读取 `role`、`scopes`、`home_path`。未配置任何管理密钥时返回 503。权限判定见[管理路由](../apps/api/src/interfaces/http/admin-routes.ts)。

- `owner` 可以访问全部管理模块。
- `user_manager` 可用 `GET /users`、`POST /users`、`GET /users/:id`、`GET /users/:id/transactions`、`GET /users/:id/balance/grants`、`GET /messages` 和 `GET /chat-sessions`。创建用户仅限 `consumer`。

### 站长操作

以下路径也省略 `/api/admin`。接口所在文件定义了输入验证及冲突响应。

| 模块 | 主要接口 |
| --- | --- |
| [服务与模型](../apps/api/src/interfaces/http/admin-system-routes.ts) | `GET /stats`、`GET /status`、`GET /runtime-status`、`GET /system-config`。模型用 `POST /system-config/model/preflight`、`PUT /system-config/model` |
| [联合发布](../apps/api/src/modules/agent/site-release.ts) | `GET /site-releases`、`POST /site-releases/preview`、`POST /site-releases/publish` |
| [角色与技能路由](../apps/api/src/interfaces/http/admin-agent-routes.ts) | `GET /agent`、`PUT /agent`。在 `/skills/custom/:id` 下用 `GET /activity`、`PUT /routing`、`POST /preview`、`POST /rollback` |
| [排盘和解读资料](../apps/api/src/interfaces/http/admin-skills-routes.ts) | `GET /skills/global`、`POST /skills/global/:name/enable` 或 `disable`。`GET /skills/custom`、`POST /skills/drafts`、`GET /skills/trash`。对 `/skills/custom/:id` 读取、删除，或在其下 `PUT /release`、`POST /restore` |
| [长期记忆](../apps/api/src/interfaces/http/admin-memory-routes.ts) | `GET /memory`、`PUT /memory/policy`、`POST /memory/jobs/:id/retry` |
| [用户](../apps/api/src/interfaces/http/admin-users-routes.ts) | `GET /users`、`POST /users`。在 `/users/:id` 下用 `POST /password`、`POST /balance/grant`、`POST /balance/adjust`，查询 `GET /transactions` 和 `GET /balance/grants` |
| [消息与日志](../apps/api/src/interfaces/http/admin-conversation-routes.ts) | `GET /messages`、`GET /chat-sessions`、`GET /chat-sessions/:sessionId`、`GET /logs`、`GET /logs/:logId`、`GET /logs/by-request/:requestId` |
| [计费](../apps/api/src/interfaces/http/admin-billing-routes.ts) | `GET /billing/recharge-orders`、`GET /billing/wallet-transactions`、`GET /billing/reservations`、`POST /billing/reconcile`。充值配置用 `GET`、`PUT /recharge-config` |
| [成本](../apps/api/src/interfaces/http/admin-agent-routes.ts) | `GET /provider-costs/estimate` 获取人民币估算。`GET /provider-costs`、`GET /provider-costs/review`、`PUT /provider-costs/:id`、`POST /provider-costs/evidence` 和 `POST /provider-costs/withdraw` 用于独立的采购核对 |
| [运营](../apps/api/src/interfaces/http/admin-routes.ts) | `GET /operations/metrics`、`GET` 和 `PATCH /operations/exceptions`、`GET` 和 `PATCH /operations/quality` |

联合发布先读取当前 `version`，再提交 `version`、`label` 和 `plan` 或 `restore` 其中之一进行预检。将通过预检的同一份输入连同 `confirm` 提交发布，成功后读取 `released`。`restore` 使用历史发布编号。字段约束见[发布请求结构](../apps/api/src/modules/agent/release-config.ts)。
