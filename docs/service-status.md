# 服务状态

[站长手册](operations.md) · [执行与恢复](architecture.md)

| 检查位置 | 回答的问题 |
| --- | --- |
| `GET /api/health` | API 进程能否响应 |
| `GET /api/ready` | 常规模式的 PostgreSQL 和 Redis 是否可用 |
| 用户站 `/status/` | 最近一次上游网络探测能否收到响应，近七天用量如何 |
| 管理站 `/status/` | 执行服务是否在线、有多少请求在等待、交付和结算各积压多少 |
| 管理站 `/logs/` | 某次请求实际使用了什么节点，生成、交付和计费结果如何 |

## 公开探测

完整后端在共享调度下每六小时至多探测一次同一模型池。用户站访问 `GET /api/service-status` 读取已保存的结果。刷新页面不会立即发起新探测。轻量模式只读取已有采样。

- `operational` 表示至少一个上游返回了 HTTP 响应头。鉴权、推理和工具调用仍需用实际对话单独验证。
- `unavailable` 表示所有受测地址均连接失败或超时。
- `unknown` 可能是没有合适的探测目标、缺少结果、任务中断或最近一次采样已超过十二小时。

`latency_ms` 是服务端从请求开始到收到响应头的耗时。用户等待首段正文的时长还包含排队、模型处理与工具执行，可在管理站查看。

## 响应字段

[公开接口](../apps/api/src/interfaces/http/service-status-routes.ts)缓存成功结果 60 秒。[响应内容](../apps/api/src/modules/system/service-status.ts)包括 `probe_kind: "http_head"`、`status`、`checked_at`、`latency_ms`、`check_interval_seconds`、`stale_after_seconds` 和 `history`。`services` 列出 `official` 对话服务。历史最多 28 个采样窗口。

`token_usage` 包括 `total_tokens`、`today_tokens`、`updated_at` 和按 UTC 日期排列的七个 `daily` 数据点。没有用量的日期记零。总量汇总仍保留的每日记录，清理旧记录后可能减少。公开页面不会列出账号、模型凭据或单个用户的余额。
