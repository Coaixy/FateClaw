# 公告与投票

[站长手册](operations.md) · [问题与建议](issues.md) · [路由和参数](../apps/api/src/interfaces/http/announcements-routes.ts)

用户站和管理站都使用 `/announcements/`。用户可以回看已发布的公告，站长在管理站创建、发布、更新或归档公告。

## 发布前检查

1. 先保存为草稿。标题最多 120 字，Markdown 正文最多 20,000 字。投票可省略。
2. 如需投票，填写一个问题（最多 200 字）和 2 至 10 个不同选项（每项最多 120 字）。选择单选或多选，按需设截止时间。
3. 发布后，使用新浏览器会话检查公告列表和弹窗。用户关闭弹窗的记录保存在浏览器里。修改已发布内容会产生新版本，旧的关闭记录只对原版本有效。
4. 归档后，公告从用户列表移除，已投选票仍保留。需要再次展示时可重新发布。

有投票记录后，题目、单选或多选模式、选项 ID、文字和顺序都会锁定。公告正文、截止时间和手动关闭状态仍可修改。重新开放过期的投票时，还需要移除或延后截止时间。

## 如何读票数

登录用户每人一张选票。投票截止前再次提交时，会用这次的全部选择替换原选择。选项顺序变化不会增加票数。管理员可以提前关闭投票，截止时间以数据库时钟为准。

`total_votes` 统计参与人数。每个选项的 `vote_count` 是选中它的人数，多选结果的百分比之和可能超过 100%。未登录者可看汇总。`selected_option_ids` 只返回当前用户的选择。投票不会更新公告版本或重新触发弹窗。

## 接口

| 请求 | 参数或结果 |
| --- | --- |
| `GET /api/announcements` | 返回已发布公告 `items`。附用户令牌时可见自己的选择 |
| `PUT /api/announcements/:id/vote` | 登录后传 `expected_revision` 和非空、无重复的 `option_ids` |
| `GET /api/admin/announcements` | 站长按 `page` 和可选 `status` 查看列表 |
| `PUT /api/admin/announcements/:id` | 站长传 `title`、`body_markdown`、`status`、`expected_revision` 和可选 `poll` |

客户端为新公告分配 UUID，首次写入版本用 `0`。`status` 为 `draft`、`published` 或 `archived`。投票字段包括 `question`、`allow_multiple`、`options`、`closes_at` 和 `is_closed`。选项使用稳定的 `{ id, label }`。省略 `poll` 保留现有设置，传 `null` 可移除尚无人投票的投票。

修改前读取当前版本。遇到 409 先刷新公告，核对内容，再决定是否重试。保存响应丢失时，用相同的 ID 和原内容重试可避免重复发布。
