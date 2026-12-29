# FateClaw（命枢）

FateClaw 是一个可自托管的开源术数 AI 助手。它支持七种术数排盘，可以围绕原盘连续追问、对照两张盘，或比较不同流派对同一张盘的解读。

排盘由 TypeScript 算法完成。内置 Agent「守义」负责补问信息、调用工具和查阅资料。你可以用 Markdown 编写和发布解读技能（Skill），无需修改排盘代码。

## 演示

[打开 LetFate 在线演示](https://ai.letfate.com/ai-chat/) · 排盘免费，无需登录。AI 解读需登录，按用量计费。

1. 选择「免费排盘 → 六爻 → 三数起卦」，依次输入 `38`、`72`、`19`。
2. 指定北京时间 `2026-12-23 10:30`，点击「免费起卦」。应得到 **水地比，初爻动，变水雷屯**。
3. 登录后将盘面带入对话，试着问「为什么初爻变化后，下卦会从坤变成震？」

## 截图

| 对话首页 | 排盘工具 | 三数起卦 | 六爻盘面 |
| :---: | :---: | :---: | :---: |
| [![对话首页与免费排盘入口](docs/letfate/screens/iching-start.png)](docs/letfate/screens/iching-start.png) | [![七种排盘工具与粘贴盘面入口](docs/letfate/screens/tools.png)](docs/letfate/screens/tools.png) | [![填写三个数字并指定起卦时间](docs/letfate/screens/iching-input.png)](docs/letfate/screens/iching-input.png) | [![水地比初爻动，变水雷屯](docs/letfate/screens/iching-result.png)](docs/letfate/screens/iching-result.png) |

## 快速开始

在 macOS 或 Linux 上使用普通用户运行。请先安装以下依赖，并将命令行工具加入 `PATH`。

- Node.js `>=24.15 <25` 和 pnpm `11.5.0`
- PostgreSQL 17 或 18，含 `pg_trgm` 扩展、服务端工具（`initdb`、`pg_ctl`）及客户端工具
- Redis 7（`redis-server`）、Bash、Python 3、`rsync` 和 `lsof`

```bash
git clone https://github.com/Coaixy/FateClaw.git
cd FateClaw
pnpm install --frozen-lockfile
pnpm v2 up
```

首次启动会构建前后端，在 `.fateclaw/letfate-v2/` 下初始化独立的 PostgreSQL 和 Redis 实例并生成管理密钥。无需准备 `.env` 或模型密钥。

- [用户站](http://127.0.0.1:3630/ai-chat/) 可以直接复现上面的起卦示例。
- [管理站](http://127.0.0.1:3631/) 使用本机生成的 `.fateclaw/letfate-v2/owner-key.txt` 中的密钥登录。

运行[排盘验证脚本](docs/examples/verify-cast.mjs)，第一行应输出 `three 688878 比 1 屯`。

```bash
node docs/examples/verify-cast.mjs
```

用 `pnpm v2 status` 查看服务状态，`pnpm v2 down` 停止服务并保留数据。

## 核心功能

![守义 Agent 按问题查阅 Skill 资料，调用排盘工具并读取计算结果](docs/letfate/figures/agent-skills.webp)

### Agent 运行时

每次提问对应一轮解读（Turn）。[执行器](apps/api/src/runtime/turns/worker.ts)将问题、历史问答和盘面版本传给 [`runSharedTurn`](apps/agent-runtime/src/shared-turn.ts)。运行时基于 Pi Agent Core 组织推理循环，通过 [`TurnHost`](apps/api/src/runtime/turns/host.ts) 读取资料、执行排盘，再将结果交回模型。缺少输入时，Agent 可用问题卡收集参数，下一轮直接使用用户确认的答案。

[工具权限](apps/agent-runtime/src/pi-runtime/tools.ts)按轮次分配。选定原盘追问时，Agent 通过 `get_session_board` 读取对应版本，运行时禁用起盘工具 `create_paipan`。跨会话记忆默认关闭，开启后可查看记忆的来源并逐条删除。

### Skill 系统

每项解读 Skill 以 `SKILL.md` 为入口，规则、术语和案例可分文件编写。[检索器](apps/agent-runtime/src/pi-runtime/tools/skill-search.ts)根据问题和盘种筛选相关章节，Agent 用 `grep` 查找关键词，用 `read` 阅读原文。

例如，在管理站的[解读技能](http://127.0.0.1:3631/skills/#reading)中新建「六爻入门」，将下面的规则写入 `SKILL.md`。

> 解释动爻时，先按自下而上的顺序指出爻位和阴阳变化。再列出变化前后的上下卦，说明哪一卦发生了变化。

配置模型后，可先试读草稿或回放对话，再启用技能。每轮请求[固定已发布的版本](apps/api/src/modules/agent/capabilities.ts)，可以追溯回答时查阅的文件。回退版本时会保留当前草稿。

### 排盘与校验

[排盘工具](apps/api/src/modules/chat/paipan-registry.ts)支持八字、紫微斗数、六爻、经占、梅花易数、奇门遁甲和大六壬。每次改盘都会生成新版本，既有解读仍关联原版本。

[事实校验器](packages/contracts/src/chat/fact-check.ts)核对卦名、动爻和四柱等结构化字段。例如，若模型把演示中的「初爻动」写成「三爻动」，运行时会拦截这条答复。流派观点和预测结论不在校验范围内。

## 目录结构

项目采用 TypeScript 和 pnpm 工作区。两个 Next.js 静态站通过 HTTP 和 WebSocket 访问 Fastify API。PostgreSQL 保存业务数据，Redis 缓存排盘预览并转发流式事件。

```text
apps/
  web/             用户站
  admin/           管理站
  api/             HTTP、WebSocket、任务调度与排盘引擎
  agent-runtime/   Agent 循环、模型适配与工具调用
  landing/         独立介绍页
packages/
  contracts/       前后端共享类型、消息协议与盘面校验
  chat-ui/         对话组件与盘面渲染
  backend-shared/  术数别名与模型上下文配置
scripts/           本地启动、测试与打包
tests/             发布包、依赖和许可检查
docs/              数据库结构、运行示例与截图
```

查阅[数据库结构](docs/letfate/schema.md)，了解一轮解读如何关联消息、盘面、Skill 版本和费用。

## 常见问题

**没有短信服务，如何在本机登录？**

在管理站的[用户管理](http://127.0.0.1:3631/users/)中添加普通用户，设置测试手机号和初始密码，勾选「手机号已验证」。回到用户站用密码登录。

**能排盘，为什么不能和 Agent 对话？**

本地环境没有预置模型。在[模型管理](http://127.0.0.1:3631/system/models/)中新建模型，填写连接信息和输入、输出单价（积分 / 百万 Token）。点击「检查配置」，通过后点击「确认创建」。首个启用的模型自动成为主节点。确认「对话与计费」已开放服务，再为测试用户添加积分。

**修改源码后如何更新本地服务？**

服务运行时执行 `pnpm v2 refresh all`。只改动一端时，可将 `all` 换成 `web`、`admin` 或 `api`。再次执行 `pnpm v2 up` 会复用已有构建。

**如何打包部署？**

在仓库根目录按[环境变量模板](.env.example)配置 `.env`，将 `NEXT_PUBLIC_API_BASE` 设为对外的 API 地址。执行 `pnpm run pack` 生成用户站、管理站和后端三个包。两个静态站在构建时写入 API 地址。

解压后端运行包，在包含 `package.json` 的目录按[部署配置](SECURITY.md#部署配置)准备服务端 `.env`，然后启动 API。

```bash
pnpm install --prod --frozen-lockfile
node --env-file=.env apps/api/dist/app/index.js
```

## 贡献指南

请先阅读[贡献指南](CONTRIBUTING.md)。报告排盘问题时，请附上可复现的输入、预期盘面和实际结果。涉及私密数据或安全漏洞时，请按[安全策略](SECURITY.md)私下反馈。

## 协议与致谢

FateClaw 采用 [GPL-3.0-only](LICENSE) 协议。第三方组件的许可说明见 [NOTICE](NOTICE)。

感谢 [Pi Agent Core](https://github.com/earendil-works/pi/tree/main/packages/agent) 提供 Agent 运行时基础，以及 [tyme4ts](https://github.com/6tail/tyme4ts)、[iztro](https://github.com/SylarLong/iztro) 等开源项目提供的历法与排盘算法。
