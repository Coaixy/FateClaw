# 参与 FateClaw 开发

按[快速开始](README.md#快速开始)启动本地服务。用合成数据复现问题，提交时注明操作步骤、预期结果和实际结果。安全问题请[私下报告](SECURITY.md#报告漏洞)。

## 从哪里改起

| 改动 | 源码入口 | 验证重点 |
| --- | --- | --- |
| 排盘算法 | [排盘注册表](apps/api/src/modules/chat/paipan-registry.ts)、[计算实现](apps/api/src/modules/chat/paipan-runners/) | 固定时间、时区和输入，核对原始结果与展示盘面。涉及随机起卦时保留爻码。 |
| Agent 与 Skill | [运行时](apps/agent-runtime/src/shared-turn.ts)、[工具](apps/agent-runtime/src/pi-runtime/tools/)、[执行器](apps/api/src/runtime/turns/) | 确认读取的资料版本、工具调用和最终答复。涉及重试时检查消息与扣费次数。 |
| 接口与 UI | [共享协议](packages/contracts/src/)、[对话组件](packages/chat-ui/src/)、[基础控件](packages/chat-ui/src/components/ui/) | 同步更新调用方。检查窄屏和宽屏下的加载、空数据、错误与键盘操作。 |
| 数据库 | [结构索引](docs/letfate/schema.md)、[初始化程序](apps/api/src/infrastructure/schema/bootstrap.ts) | 在一次性空库验证初始化。建表脚本的校验值变化会阻止已有库启动，需说明部署影响。 |

## 本地检查

根据改动范围选择命令。`pnpm v2 test` 和 `pnpm v2 verify` 会各自启动临时 PostgreSQL 和 Redis，按顺序运行。

| 命令 | 检查内容 |
| --- | --- |
| `node scripts/check-markdown-links.mjs` | 仓库内的文档链接和锚点 |
| `pnpm lint`、`pnpm run typecheck` | ESLint 和 TypeScript |
| `pnpm v2 test agent-runtime skill-bundles` | Agent 运行时、Skill 读取和发布 |
| `pnpm v2 test` | 全部单元测试与集成测试 |
| `pnpm v2 verify` | 后端打包、生产依赖安装、启动与执行器中断恢复 |

## 提交 Pull Request

按 [PR 模板](.github/PULL_REQUEST_TEMPLATE.md)说明改动和验证结果。涉及用户或运维流程时，写明在实际服务上走过的步骤和未验证的部分。新增依赖或素材请注明来源和许可。

请遵守[行为准则](CODE_OF_CONDUCT.md)。提交前检查补丁、日志和截图，移除密钥、真实账号、对话及盘面数据。
