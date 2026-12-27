# LetFate V2 文档

[项目首页](../README.md) · [快速开始](../README.md#快速开始) · [English](../README.md#english)

## 使用和管理站点

| 我想做什么 | 去哪里看 |
| --- | --- |
| 试算一卦、选盘追问、查看费用、分享 | [使用指南](letfate/README.md) |
| 设置自动记忆、临时对话和个人偏好 | [记忆与隐私](memory.md) |
| 配置对话模型、发布技能、回退版本、核对账单 | [站长手册](operations.md) |
| 管理公告、投票和用户反馈 | [公告与投票](announcements.md) · [问题与建议](issues.md) |
| 分辨模型连通性、API 就绪和对话运行状态 | [服务状态](service-status.md) |

## 开发和部署

| 我想做什么 | 去哪里看 |
| --- | --- |
| 本地启动、调试、运行测试 | [开发指南](development.md) |
| 区分启动变量与前端构建参数 | [配置项](runtime-configuration.md) · [配置模板](../.env.example) |
| 理解一轮请求如何执行、计费和恢复 | [执行架构](architecture.md) · [可执行场景](letfate/scenarios.json) |
| 修改站内请求、排盘参数或流式事件 | [HTTP 与 WebSocket 接口](api-reference.md) · [共享类型](../packages/contracts/src/) |
| 修改前端控件与交互 | [组件库](../packages/chat-ui/src/components/ui/README.md) |
| 打包、安装和检查服务 | [部署指南](deployment-split.md) |
| 从旧站迁移、演练中断恢复、核对历史表 | [数据库迁移](database-migrations.md) · [数据清单](letfate/v2-data-plan.md) |

旧链接可能仍能打开跳转页，旧表也可能仍保留数据。判断服务能力时请查看 [HTTP 路由注册](../apps/api/src/interfaces/http/server.ts)、[站长权限](../apps/api/src/interfaces/http/admin-routes.ts)和本站实际发布的配置。

[参与开发](../CONTRIBUTING.md) · [报告安全问题](../SECURITY.md)
