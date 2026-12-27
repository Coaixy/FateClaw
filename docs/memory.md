# 记忆与隐私

[使用指南](letfate/README.md) · [站长手册](operations.md) · [接口参考](api-reference.md)

## 选哪种方式

在同一条对话里追问，守义可以沿用本次对话中的消息和盘面。想让它在另一次对话里记住自己的习惯，可以开启自动记忆，也可以在个人设定里直接写明偏好的表达方式。

| 想做的事 | 操作 | 影响范围 |
| --- | --- | --- |
| 让守义逐渐记住偏好 | 到 `/memory/` 开启「自动记忆」 | 默认关闭。开启后从后续符合条件的普通对话中整理资料，遇到相关问题时可引用 |
| 不想在这次提问中使用记忆 | 发送前勾选「本轮不读取或写入跨对话记忆」 | 本轮跳过跨对话记忆，清除待用的手动操作授权。原会话仍有自己的上下文 |
| 整段对话与个人资料分开 | 开启「临时对话」 | 关闭跨对话召回、自动整理、记忆工具和个人设定。会话仍可在历史中查看，模型用量照常结算 |
| 纠正、补充或忘记一条记忆 | 在 `/memory/` 里查看条目和原文，再编辑、添加或遗忘 | 修改保存的资料。原对话历史单独保留 |
| 调整长期表达偏好 | 在 `/persona/` 修改个人设定（Soul） | 由本人维护，可单独控制对话中的编辑权限 |

## 授权单次操作

普通提问可以在「允许本轮操作」中选「保存本轮原话」「更正一条记忆」「遗忘一条记忆」或「修改长期表达偏好」。请在消息中写清对象和动作，例如「把我的回答偏好改为先给结论，再列依据」。授权只对下一次普通提问有效。选项不保证一定写入，账号设置、原文依据和版本校验仍然有效。

回答问题卡、提交自贴盘面和临时对话不能携带这类手动修改授权。默认的「不允许手动修改」会保留自动记忆设置。前端选择见[本轮权限](../apps/web/components/ai-chat/turn-permissions.tsx)，后端校验见[请求受理](../apps/api/src/runtime/turns/admit.ts)。

## 关闭、遗忘和清空

- **关闭自动记忆**会停止后续整理和自动引用，同时关闭聊天中的记忆编辑权限，取消个人尚未完成的整理任务。已保存内容仍可以查看。再次开启不会自动导入关闭期间的全部历史。
- **排除来源**会阻止该来源继续提供记忆依据。查看来源时只展示仍可访问、修订一致的原文。已有其他有效证据的条目可能继续保留。
- **遗忘条目**会撤销相关证据和检索记录。原对话里已经说过的内容仍可能出现在当前会话上下文里。需要脱离这段上下文时，新开一条临时对话。
- **清空记忆**会推进记忆代次，停止旧任务，移除索引并撤销引用。记忆页面使用 `reset_context: false`，保留个人设定和聊天记录。`/api/billing/reset` 属于范围更大的数据重置操作，其中 `memories` 还会清除 Soul。

已经发送给模型的上下文无法通过后续设置收回。手动分享前请再次检查[公开范围](letfate/README.md#决定谁能看到什么)。

## 站长检查

管理站 `/system/memory/` 的总开关和用户个人开关分别生效。站长可以暂停全站整理和召回，查看来源统计、近期变更、供应商确认的用量及失败任务。站点恢复后仍按个人设置处理。今日整理用量按 UTC 统计。召回次数只能说明资料曾被取出。

[普通对话的权限范围](../apps/api/src/modules/memory/repository.ts)在受理时确定。自动整理以用户原话为依据，过滤临时选项、单纯的排盘参数、第三方信息和缺少依据的推断。历史整理需要显式发起。使用完整后端启动记忆工作进程，`dev:light` 不会持续处理这些任务。

排查遗漏时先看个人与全站开关、会话类型和单轮授权，再查任务状态与来源是否仍有效。[默认策略](../packages/contracts/src/memory/index.ts)使用两个后台工作名额，单项超时 45 秒，最多尝试三次。检索限制为 12 条、6,000 Token 和 2 秒，实际返回内容还受本轮上下文预算影响。

## 接口清单

[用户记忆路由](../apps/api/src/interfaces/http/memory-routes.ts)使用 `/api/memory` 前缀，要求登录。更新时携带最近读取的 `revision`。遇到 409，重新加载后核对变化。

| 方法与相对路径 | 关键字段 |
| --- | --- |
| `GET /settings`、`PATCH /settings` | `revision` 及要更新的 `learning_enabled`、`recall_enabled`、`chat_editing_enabled` |
| `GET /`、`POST /` | 列表可按 `q`、`subject_id`、`scope_id`、`kind`、`status`、`cursor`、`limit` 查询。手动新建传 `content`，可附 `kind` 和 `subject_id` |
| `PATCH /:id`、`DELETE /:id?revision=…` | 修改传 `content` 和 `revision`。遗忘使用查询参数传版本 |
| `GET /:id/evidence`、`POST /sources/:id/exclude` | 查证据或排除指定的来源 ID |
| `GET /turns/:id` | 查指定轮次的记忆记录 |
| `GET /sessions`、`PATCH /sessions/:id` | 读取或更新会话的 `learning_enabled` 和 `revision` |
| `GET /scopes`、`PATCH /scopes/:id/binding` | 核对主体、资料共享和绑定版本。约束见[范围管理](../apps/api/src/modules/memory/scope-management.ts) |
| `GET /status`、`POST /backfill` | 查看进度或提交历史整理范围。可指定 `session_ids`、`scope_ids`、`client_id`、`from` 和 `to` |
| `POST /jobs/:id/pause`、`POST /jobs/:id/resume` | 暂停或继续可管理的任务 |
| `POST /clear` | 默认 `reset_context: false`。传 `true` 还会重置会话上下文代次并请求取消在途任务 |

[站长接口](../apps/api/src/interfaces/http/admin-memory-routes.ts)提供 `GET /api/admin/memory`、`PUT /api/admin/memory/policy` 和 `POST /api/admin/memory/jobs/:id/retry`。处理记忆问题时用请求编号、任务状态、错误码和匿名统计定位，不在工单中粘贴用户原文。
