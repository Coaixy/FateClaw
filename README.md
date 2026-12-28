# FateClaw · LetFate V2

FateClaw（命枢）是一个可自托管的开源术数对话系统。用户可以用自然语言提问，围绕同一张盘连续追问，或指定两张盘进行对照。

内置 **Agent** [守义](packages/contracts/src/agent/prompt.ts)根据问题决定何时补问、查阅哪些资料、调用哪些工具。**Skill** 用 Markdown 描述流派的解读方法与案例，**Tool** 用 TypeScript 实现排盘、历法换算、记忆读写和可视化。解读方法与排盘算法独立更新，同一张盘可以对照不同流派的解释。

![Agent 在推理过程中查阅 Skills，调用 Tools，并根据返回结果决定下一步](docs/letfate/figures/agent-skills.webp)

## Agent 运行时

一次用户请求对应一个 `Turn`，可以包含多次模型推理和工具调用。[执行器](apps/api/src/runtime/turns/worker.ts)通过 [`runSharedTurn(turn, host)`](apps/agent-runtime/src/shared-turn.ts) 启动本轮解读。运行时基于 Pi Agent Core 的 `runAgentLoop` 实现上下文组装、工具授权和输出校验。

| 接口 | 职责 |
| --- | --- |
| [`TurnRequest`](packages/contracts/src/agent/turn.ts) | 携带本轮问题、历史问答、盘面、模型配置、Skill 版本和记忆授权 |
| [`TurnHost`](apps/api/src/runtime/turns/host.ts) | 提供资料读取、排盘、记忆和图形服务，登记模型调用与用量，发布执行进度 |
| [`TurnResult`](packages/contracts/src/agent/events.ts) | 返回答复、问题卡或错误，可附带用量、盘面版本与记忆来源 |

```mermaid
flowchart TB
    R["TurnRequest"] --> C["组装上下文与可用工具"]
    S["Skill 目录与候选章节"] --> C
    C --> A["Pi Agent 循环"]
    A <-->|推理| M["模型池"]
    A -->|依次调用| T["本轮工具"]
    T -->|工具结果| A
    T <-->|宿主调用| H["TurnHost"]
    A -->|生成答复| F["盘面事实校验"]
    F --> O["TurnResult"]
    A -->|提交问题卡| O
```

### 上下文与工具权限

运行时先为系统指令、工具定义、当前问题和模型输出预留空间，再按[剩余预算](apps/agent-runtime/src/pi-runtime/turn-history.ts)成对选取历史问答。[历史筛选](apps/api/src/runtime/turns/context.ts)优先保留正在回答的问题卡和同一盘面的历史对话，入选的问答按时间顺序送入模型。

[工具集](apps/agent-runtime/src/pi-runtime/tools.ts)按请求构建。用户选定原盘后，Agent 可用 `get_session_board` 读取指定版本，本轮不再提供 `create_paipan` 和 `ask_user`。跨会话记忆默认关闭。开启后，[记忆模块](apps/agent-runtime/src/pi-runtime/memory-context.ts)按授权范围向模型提供带来源的摘录。新增、修改、遗忘分别需要本轮对应的授权。

### 推理循环与终止条件

模型可以直接回答，也可以请求工具。运行时依次执行调用，将结果送回模型。[模型池](apps/agent-runtime/src/pi-runtime/model-pool.ts)优先沿用上一步响应的节点。首段内容返回前，遇到可重试的服务故障可以切换节点。输出开始后若连接中断，系统终止该次调用。

缺少必要输入时，`ask_user` 可以提交结构化问题卡并结束本轮。用户回答后，[下一轮](apps/api/src/runtime/turns/admit.ts)校验问题与答案的对应关系，直接使用已确认的表单参数。

为限制重复查阅，运行时按路径、偏移量、查询词或盘面版本等参数[识别重复读取](apps/agent-runtime/src/pi-runtime/turn-reads.ts)。连续两步只重复读取，或连续五步没有新结果时，运行时关闭工具，将本轮取得的有效材料与原问题交给模型[生成最终答复](apps/agent-runtime/src/pi-runtime/answer.ts)。

## Skill 系统

一项 Skill 以 `SKILL.md` 为入口，其他 Markdown 文件按主题组织规则、案例与术语。[管理站](apps/admin/components/skills/skill-draft-editor.tsx)支持直接编辑或导入整个目录。作者可在入口文件的 `description` 中说明适用场景，并用章节标题标明各篇讨论的问题。

每轮开始时，Agent 先看到按盘种分组的[目录](packages/contracts/src/agent/routing.ts)，包括简介、流派别名和阅读路径。优先级决定组内排序。站点默认项和上轮解读同一张盘时读过的 Skill 会带有标记，供 Agent 选择或交叉查阅。工具权限由运行时控制，Skill 正文无法扩大授权。

### 从问题到原文

模型首次推理前，[检索器](apps/agent-runtime/src/pi-runtime/tools/skill-search.ts)用领域词表扩展提问，按标题、章节、正文的命中情况和当前盘种打分。每份 Skill 最多选取一个文件，总计最多 12 个。检索器在 1,800 个字符的预算内将候选路径和摘录加入上下文，供 Agent 按需调阅原文。

在[检索测试](apps/agent-runtime/tests/official-knowledge.test.ts)的两份资料中，下面两个问题各命中 27 个文件。`K2/money.md` 均排在首位，检索器选取的段落随问题变化。

| 用户提问 | 扩展词示例 | 首个命中章节 |
| --- | --- | --- |
| 对方欠的钱怎么追回来 | 欠款、回款、讨债 | 求财 → 占讨债 |
| 我能借钱吗 | 借财、借贷、贷款 | 求财 → 占借财 |

`K2` 指向本轮能力快照中的第二项 Skill，按盘种分组后编号保持不变。Agent 可以用 `read({ path: "K2/money.md" })` 直接打开候选文件，或用 `grep({ query: "欠款" })` 跨资料分页检索。若要查阅候选列表之外的文件，须先读取所属 Skill 的入口，如 `K2/SKILL.md`。[阅读工具](apps/agent-runtime/src/pi-runtime/tools/official-knowledge.ts)只解析本轮目录内的路径。

### 发布、试读与追溯

[草稿与发布版本](apps/api/src/infrastructure/schema/0001/skills.sql)分别管理。[快速试读](apps/api/src/modules/agent/owner-service.ts)让模型直接阅读入口和一份可选资料。[对话回放](apps/api/src/modules/agent/replay.ts)把草稿临时加入目录，用独立的 `TurnHost` 运行同一个 `runSharedTurn`，记录实际查阅的文件、排盘次数和模型用量，不写入用户的盘库或记忆。

[请求受理](apps/api/src/modules/agent/capabilities.ts)时固定已发布 Skill 的版本、内容校验值和发布代次。发布新版或回滚只影响后续请求，[撤回发布](apps/api/src/infrastructure/repositories/platform-skills-repository.ts)会使旧代次的读取授权失效。[宿主](apps/api/src/runtime/turns/host.ts)将 `read` 和指定 Skill 的 `grep` 命中写入 `skill_reads`，按请求、版本和文件路径追溯。自动推荐与跨资料搜索的候选项不计入该表。

## 排盘工具与事实校验

[排盘注册表](apps/api/src/modules/chat/paipan-registry.ts)定义八字、紫微斗数、六爻纳甲、周易经占、梅花易数、奇门遁甲和大六壬的参数与计算入口。算法在 Node.js 工作线程中独立运行，无需调用模型。每个[盘面版本](apps/api/src/infrastructure/schema/0001/charts.sql)保存输入、结构化结果和[计算凭据](apps/api/src/modules/chat/chart-receipt.ts)，供前端绘图、[Agent 解读](docs/letfate/figures/overview.webp)和事实校验共同引用。

<a id="用户站"></a>

### 六爻起卦的对照实验

固定北京时间 `2026-12-23 10:30` 和报数 `[38, 72, 19]`，仅改变[起卦方法](apps/api/src/modules/chat/paipan-runners/iching.ts)。三数法得水地比，初爻动。数组法得水火既济，三爻动。两者都变为水雷屯。图中自下而上读爻，朱红色标记动爻。

![左侧水地比 688878，初爻由阴变阳。右侧水火既济 789878，三爻由阳变阴。两者均变为中间的水雷屯 788878。](docs/letfate/figures/cast-comparison.webp)

**同一变卦对应不同的原盘。** 如果用户指定[左侧原盘](docs/letfate/screens/iching-result.png)，模型却回答「三爻动」，[事实校验器](packages/contracts/src/chat/fact-check.ts)会识别冲突。运行时在向用户发送这段文字前拦截答复，返回 `fact_conflict`。校验范围限于能从盘面核实的字段，如卦名、动爻和四柱，无法判定流派解释或预测是否成立。

## 系统架构

项目采用 TypeScript。[用户站](apps/web/)与[管理站](apps/admin/)由 Next.js 构建为静态站点，通过 HTTP 和 WebSocket 连接 [Fastify API](apps/api/src/app/index.ts)。API 监督独立的[执行器进程](apps/api/src/app/executor.ts)。[PostgreSQL](docs/letfate/schema.md) 保存对话、盘面版本、Skill 和任务状态，Redis 缓存排盘预览并转发流式事件。

### 对话执行与故障恢复

每轮解读以 `request_id` 关联[任务状态](apps/api/src/runtime/turns/queue.ts)、模型调用和工具记录。同一会话最多有一轮未完成的解读。执行器取得租约后运行 Agent，先持久化结果，再[交付消息](apps/api/src/runtime/turns/deliver.ts)。交付中断时复用已保存的结果。如果执行器在登记模型调用后、保存结果前退出，接管者将该轮标记为中断，避免重复调用外部模型。

## 开发与测试

本地启动需要 Node.js `>=24.15 <25`、pnpm 11.5.0、PostgreSQL 17 或 18（含 `pg_trgm` 和命令行工具）、Redis 7。启动器适用于 macOS 和 Linux，另需 Bash、Python 3、`rsync` 和 `lsof`。

```bash
pnpm install --frozen-lockfile
pnpm v2 up
```

[用户站](http://127.0.0.1:3630/ai-chat/)支持匿名排盘。启用 Agent 需在管理站[配置模型节点和单价](http://127.0.0.1:3631/system/models/)。如需提供自己的解读方法，可在[技能管理](http://127.0.0.1:3631/skills/#reading)创建、试读和发布 Skill。[本地启动器](scripts/v2-local.mjs)将管理密钥写入 `.fateclaw/letfate-v2/owner-key.txt`。执行 `pnpm v2 down` 停止服务并保留数据。

| 验证目标 | 命令 |
| --- | --- |
| Agent 循环、Skill 检索与[版本撤回](apps/api/tests/infrastructure/skill-bundles-postgres.integration.test.ts) | `pnpm v2 test agent-runtime skill-bundles` |
| [六爻对照实验](docs/examples/verify-cast.mjs)与计算摘要，需先启动用户站 | `node docs/examples/verify-cast.mjs` |
| 后端发布包与执行器异常恢复 | `pnpm v2 verify` |

主分支 `main` 维护 V2，V1 归档于 [`legacy`](https://github.com/Coaixy/FateClaw/tree/legacy)。按[环境模板](.env.example)配置根目录 `.env` 后，运行 `pnpm run pack` 构建 API 运行包和两个静态站。静态站在构建时写入 API 地址。后端解包后运行 `pnpm install --prod --frozen-lockfile`，通过 `node --env-file=.env apps/api/dist/app/index.js` 启动。

[贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md) · [GPL-3.0-only](LICENSE) · [NOTICE](NOTICE)
