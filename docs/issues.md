# 问题与建议

[站长手册](operations.md) · [路由](../apps/api/src/interfaces/http/issues-routes.ts) · [状态与标签](../packages/contracts/src/issues/index.ts)

用户站列表在 `/issues/`，详情地址形如 `/issues/detail/?id=123`。访客可以浏览公开讨论。登录后可报告故障、提出建议、评论或编辑本人内容。正文支持部分 Markdown 语法和 HTTP(S) 链接。发布前删去联系方式、私密对话和密钥。涉及安全问题时，请走[私下报告渠道](../SECURITY.md)。

## 处理反馈

站长在管理站 `/issues/` 查看待回复条目。公开页面使用参与者编号，私有账户信息仅供站长处理反馈。官方回复或状态变化会影响参与者的站内未读提示，打开最新讨论后更新已读位置。

- 关闭问题时选择已解决、暂不计划或重复，保留讨论记录。锁定会阻止新评论和编辑。
- 隐藏问题或单条评论会将它从公开视图移除。禁言针对该账号在整个反馈区的发帖与编辑权限。
- 「待回复」用于筛选需要公开官方回应的可见开放问题。处理后检查用户站能看到的结果。

## 用户接口

前缀为 `/api/issues`。公开读取可选带登录令牌，传入失效令牌会被拒绝。写操作、个人筛选和未读计数需要登录。新建问题和评论使用 UUID 作为 `request_key`，同一次提交重试沿用原编号。

| 方法与相对路径 | 字段与用途 |
| --- | --- |
| `GET /` | `q`、`state`、`kind`、`label`、`mine=true`、`unread=true`、`page`、`page_size`。`unread_ids` 为本页未读问题编号 |
| `GET /unread-count` | 返回当前用户的 `unread_count` |
| `POST /` | `title` 最多 120 字，`body` 最多 10,000 字，`kind` 为 `bug` 或 `feature`，另传 `request_key` |
| `GET /:id`、`PATCH /:id` | 详情返回最近 50 条记录，`before` 用于翻页。作者可改 `title` 和 `body` |
| `POST /:id/comments`、`PATCH /:id/comments/:entryId` | 评论正文 `body` 最多 2,000 字。新建时另传 `request_key` |

## 站长接口

前缀为 `/api/admin/issues`，需要站长密钥。

| 方法与相对路径 | 字段与用途 |
| --- | --- |
| `GET /`、`GET /summary` | 列表含隐藏条目，可按 `awaiting=true` 筛选。摘要返回 `awaiting_reply_count` |
| `GET /:id`、`PATCH /:id` | 查看私有详情。按需提交 `state`、`close_reason`、`labels`、`locked`、`hidden` |
| `POST /:id/comments`、`PATCH /:id/comments/:entryId` | 发布官方回复，或修改指定条目的 `hidden` |
| `PATCH /:id/participants/:participant` | 更新参与账号的 `muted` 状态 |

遇到 429 时按 `Retry-After` 等待。多用户同时被限流时，先核对代理地址和 [TRUST_PROXY 配置](runtime-configuration.md#后端连接与身份)。
