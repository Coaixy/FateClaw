# FateClaw · LetFate V2

FateClaw（命枢）是一个可自托管的开源排盘与对话系统。支持八字、紫微斗数、六爻纳甲、周易经占、梅花易数、奇门遁甲和大六壬。排盘算法在本地 Node.js 工作线程运行，匿名预览不依赖模型服务。

Fastify 提供 HTTP 和 WebSocket 接口。PostgreSQL 存储原盘、消息、模型用量与账本，Redis 缓存预览并转发实时事件。用户站和管理站分别构建为 Next.js 静态站点。

[English](#english) · [贡献指南](CONTRIBUTING.md) · [安全反馈](SECURITY.md)

## 目录

| 范围 | 章节 |
| --- | --- |
| 本地运行 | [快速开始](#快速开始) · [验证排盘](#验证排盘) · [启用解读](#启用-ai-解读) · [用户站](#用户站) |
| 客户端 | [鉴权与错误](#http-接口) · [排盘参数](#排盘引擎) · [会话提交](#会话协议) · [问题卡](#问题卡答复) · [WebSocket 与恢复](#断线恢复) · [原盘与分享](#原盘与分享) |
| 后端 | [进程与存储](#系统架构) · [请求状态机](#共享执行器) · [Agent 运行时](#agent-运行时) · [解读技能](#解读技能) · [跨会话记忆](#跨会话记忆) |
| 站点管理 | [计费与结算](#计费与结算) · [管理接口](#管理接口) · [公告与反馈](#公告与反馈) · [运行监控](#运行监控) · [按请求排障](#按请求排障) |
| 环境与维护 | [环境变量](#环境变量) · [部署](#部署) · [数据库](#数据库) · [数据字典](#数据字典) · [开发与测试](#开发与测试) |

## 快速开始

[运行环境](package.json)要求 Node.js `>=24.15 <25` 和 pnpm `11.5.0`。[Docker Compose](docker-compose.yml) 启动 PostgreSQL 18 和 Redis 7。若已有独立开发库和 Redis，可跳过 `docker compose up -d`。

```bash
git clone --branch letfate-v2 https://github.com/Coaixy/FateClaw.git
cd FateClaw
pnpm install --frozen-lockfile
docker compose up -d
cp -n .env.example .env
```

检查根目录 [`.env` 配置](.env.example)中的 `DATABASE_URL` 和 `REDIS_URL`。API 启动时会在目标库[初始化表结构](#数据库)。首次配置时运行两次 `openssl rand -hex 32`，分别将结果写入 `JWT_SECRET` 和 `MANAGER_KEY`。已有部署保留原密钥。

```bash
pnpm run dev
```

| 进程 | 本地地址 | 就绪条件 |
| --- | --- | --- |
| Fastify | [localhost:3000/api/ready](http://localhost:3000/api/ready) | HTTP 200，`checks.postgres` 和 `checks.redis` 均为 `ok` |
| 用户站 | [localhost:3001](http://localhost:3001/) | 首页「免费排盘」可读取已启用的盘种 |
| 管理站 | [localhost:3002](http://localhost:3002/) | 使用 `MANAGER_KEY` 登录后进入 `/overview/` |

### 验证排盘

另开终端，按北京时间 `2026-12-23 10:30` 提交三数起卦请求。

```bash
curl -fsS http://localhost:3000/api/paipan/preview \
  -H 'Content-Type: application/json' \
  -d '{"skill":"iching-paipan","input":{"method":"three","numbers":[38,72,19],"datetime":"2026-12-23 10:30"}}'
```

响应节选自 `skillContextEntry.artifactData`。

```json
{
  "yaoString": "688878",
  "benGua": { "guaName": "比" },
  "zhiGua": { "guaName": "屯" },
  "dongYaoCount": 1
}
```

`method=three` 用三个数分别确定上卦、下卦和动爻，得到水地比，初爻动，变水雷屯。相同数字改用 `method=array` 后，爻码为 `789878`，变卦仍为屯。[计算过程](#六爻参数与计算)给出了两种取数公式。运行[验证脚本](docs/examples/verify-cast.mjs)核对本卦、动爻、变卦和计算摘要。

```bash
node docs/examples/verify-cast.mjs
```

### 启用 AI 解读

1. 在管理站 `/system/models/` 新建节点，填写协议、模型名称、服务地址、凭据和上下文窗口。[模型预检](#配置模型与预检)只估算窗口容量，实际解读才会访问供应商。
2. 在「对话与计费」设置每百万输入、输出 Token 的积分单价。在 `/users/` 创建普通测试用户并发放积分。自助注册和短信找回密码另需[短信配置](#环境变量)。
3. 用测试用户登录用户站，保存预览后选择原盘并提问。在管理站 `/logs/` 按 `request_id` 核对模型调用和最终回复，在 `/billing/` 核对[本轮费用](#计费与结算)。

### 用户站

登录后从「工具」选择排盘、粘贴盘文或指定原盘。每张已保存的原盘对应一条 `board_result` 消息。追问引用消息 ID，修订生成新消息并保留父盘 ID。即使模型解读中断，也能按原 ID 读取已经提交的随机卦。

<details>
<summary>用户站操作与截图</summary>

| 入口 | 操作 |
| --- | --- |
| `/ai-chat/` | 游客点击「免费排盘」。登录用户在「工具」中选择盘种，或粘贴第三方盘文和问题 |
| `/history/` | 按术数、日期、关键词和标签查找原盘。日期按消息保存时的北京时间筛选 |
| `/memory/`、`/persona/` | 分别维护[跨会话记忆](#跨会话记忆)和个人设定。临时会话不读取二者 |
| `/wallet/` | 查询余额和扣款流水，设置单次提问上限 |

**六爻预览**

首次访问显示「用前须知与隐私说明」。进入首页后，点击输入框左下角的「免费排盘」，在[排盘与工具](docs/letfate/screens/tools.png)中选择「六爻」。

| 首页 | 三数起卦 | 盘面 |
| --- | --- | --- |
| ![首页的免费排盘入口](docs/letfate/screens/iching-start.png) | ![三个报数与指定时间](docs/letfate/screens/iching-input.png) | ![本卦水地比，初爻动，变卦水雷屯](docs/letfate/screens/iching-result.png) |

1. 起卦方式选「三数起卦」，按顺序填写 `38`、`72`、`19`。输入框支持粘贴 `38、72、19`。
2. 选择「指定时间」，填写 `2026-12-23 10:30`。点击「免费起卦」，登录后的按钮为「起卦」。
3. 结果为水地比变水雷屯，爻码 `688878`。爻位自下向上编号，三爻持世，上爻为应。点击「初爻动」定位到对应爻位和爻辞。

预览有效期为 30 分钟。点「修改信息」返回参数表单。「回放」使用已生成的盘面，不重新计算。过期后仍能复制当前页面的盘文，再次保存需重新排盘。随机起卦的结果可用原始六位爻码手动复现。

「登录后带入对话」在登录后保存原盘。取消登录时，在同一标签页选择「返回盘面」。预览、保存和回放均不扣积分。

用户站按浏览器和账号保存盘式、起卦方式和高级设置。生辰、性别、报数和卦象不随偏好保存。临时会话不读写排盘偏好。

**原盘修订与双盘对照**

修订只适用于系统生成的盘面。粘贴的盘文不含可重新计算的参数。

以八字的子时换日规则为例，输入公历 `1990-05-15 23:30`，性别为男，其他选项保留默认值。

| 操作 | 结果 |
| --- | --- |
| 「高级设置 → 子时换日规则」选「子时按次日」，排盘后带入对话 | 日柱辛巳 |
| 打开原盘，点「修改参数」，改为「子时按当日」，预览后点「保存为新版」 | 日柱庚辰 |
| 展开新版中的「参数变化」 | 显示本次修改项。「查看上一版」打开父版本 |
| 「工具 → 选择盘面 → 两盘对照」，依次选甲盘、乙盘 | 在「原盘对照」中核对两份参数，点「用两张盘提问」将选择带入输入框 |

「两盘对照」要求当前会话中至少有两张可用原盘。单盘追问使用「用此盘追问」。输入框上方的「已选」或「对照」标记显示本轮引用对象，点 × 取消选择。

**问题卡与历史记录**

问题卡仅可提交一次，有效期为 24 小时。同一会话受理后续请求后，未提交的卡片也会失效。页面显示「正在确认」时，等待回执或点击「同步进度」。网络断开不会取消任务。「停止」提交取消请求，已经确认的模型用量按[结算规则](#结算条件)处理。

- 原盘中的「收藏与笔记」支持最多 12 个标签，每项最多 24 个字符，多个标签用逗号分隔。笔记最多 2,000 个字符。取消收藏会同时删除笔记。
- 归档需等待当前请求完成。归档后，该会话的分享链接失效。从「已归档」恢复会话不会恢复原链接。
- 「余额与账单 → 明细 → 查看对应回复」按扣款记录定位消息。会话已归档时需先恢复。
- 「余额与账单 → 解读费用」设置单次提问上限。上限按账号保存在当前标签页的会话存储中。清空并保存即取消限制。

**分享范围**

「分享范围与管理」默认只选最近一条非盘面回复并开启常见信息遮盖。公开前检查[分享预览](#预览并确认分享)。撤销链接不影响已经复制的内容。

</details>

## 系统架构

```mermaid
flowchart LR
  Client[用户站] <-->|HTTP / WebSocket| API
  Admin[管理站] -->|HTTP| API
  subgraph Service[Node.js 服务]
    API[Fastify] -->|fork| Worker[executor]
    API -->|预览| P1[排盘 worker_threads]
    Worker --> Loop[runSharedTurn]
    Loop -->|TurnHost| P2[排盘 worker_threads]
  end
  API <-->|受理 / 历史| DB[(PostgreSQL)]
  Worker <-->|LISTEN / 领取 / 交付| DB
  Worker -->|事件 / 正文快照| Cache[(Redis)]
  Cache -->|Pub/Sub| API
  API -->|预览 / 票据| Cache
  Loop -->|模型流| Provider[模型节点]
```

[API 入口](apps/api/src/app/index.ts)初始化数据库、同步排盘开关、连接 Redis，并创建进程内的排盘线程池。[监督程序](apps/api/src/app/executor-supervisor.ts)通过 `fork` 启动一个 [executor](apps/api/src/app/executor.ts)。子进程建立独立的数据库和 Redis 连接，加载 `runSharedTurn`，拥有自己的排盘线程池。子进程就绪后，API 才启动后台任务和 HTTP 监听。

执行器使用单独的 PostgreSQL 连接监听 `letfate_turns`。通知只携带请求编号或 `stop:<request_id>`，任务内容始终从数据库读取。监听连接断开后 3 秒重连，每 2.5 秒另行扫描队列。Redis 事件缺失影响客户端进度显示，已提交的请求仍在 PostgreSQL 中。

| 工作区 | 职责与入口 |
| --- | --- |
| [`apps/api`](apps/api/src/app/index.ts) | Fastify [路由注册](apps/api/src/interfaces/http/server.ts)、[排盘注册表](apps/api/src/modules/chat/paipan-registry.ts)、[执行器](apps/api/src/app/executor.ts)、[数据库访问](apps/api/src/infrastructure/repositories/) |
| [`apps/agent-runtime`](apps/agent-runtime/src/shared-turn.ts) | Pi Agent Loop、模型池、上下文装配、工具执行和输出校验 |
| [`apps/web`](apps/web/) · [`apps/admin`](apps/admin/) | 用户站与管理站，分别构建为 Next.js 静态站点 |
| [`packages/contracts`](packages/contracts/src/) | HTTP 消息、事件类型、输入校验和上下文预算 |
| [`packages/chat-ui`](packages/chat-ui/src/components/ui/README.md) · [`packages/backend-shared`](packages/backend-shared/) | 前端组件与国际化资源、模型窗口规则和分类数据 |

## HTTP 接口

用户站和管理站共用 `/api` 前缀。请求体使用 `Content-Type: application/json`，路径参数按单个路径段编码。除特别注明外，成功响应为 HTTP 200。错误响应含 `error`，部分模块还返回 `code`。支付通知使用纯文本响应。

| 前缀或路径 | 鉴权 | 主要资源 |
| --- | --- | --- |
| `/api/health`、`/api/ready`、`/api/service-status` | 公开 | [存活、就绪与上游状态](#运行监控) |
| `/api/auth`、`/api/account` | 登录前接口公开，其余用 Bearer | [验证码、授权与个人设定](#登录与账户) |
| `/api/paipan` | 普通预览、目录、反推可匿名，保存和修订需登录 | [盘种与参数](#排盘引擎) |
| `/api/chat-sessions` | `Authorization: Bearer <token>`，公开分享按链接令牌读取 | [会话](#会话协议)、[事件](#断线恢复)、[原盘和分享](#原盘与分享) |
| `/api/memory`、`/api/billing`、`/api/model-settings` | Bearer，支付网关通知单独校验 | [记忆](#跨会话记忆)、[模型、余额与订单](#模型与钱包) |
| `/api/announcements`、`/api/issues` | 公开内容可匿名读取，写入需登录 | [公告与反馈](#公告与反馈) |
| `/api/admin` | `x-admin-key: <key>` | [站长与用户管理员权限](#管理接口) |

<a id="登录与账户"></a>

<details>
<summary>验证码、注册、登录、个人设定及 HTTP 错误</summary>

**用户鉴权**

下表使用 `/api/auth` 前缀。手机号按中国大陆手机号校验，注册及重设时密码至少 8 位。字段大小写以[认证路由](apps/api/src/interfaces/http/auth-routes.ts)为准。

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

- **已有密码。** 先请求图形验证码并展示返回的 `svg`，再提交下方的登录请求。图形验证码约两分钟有效，校验成功后消费。若获取与提交时的客户端 IP 变化，重新获取验证码。
- **注册。** 图形验证用于发送注册短信，请求 `type` 为数字 `1`。用户收到短信后再把验证码作为 `smsCaptchaCode` 交给注册接口。已登录用户修改密码可使用当前密码，忘记密码走短信重设。
- **重设密码。** 未登录时用 `type: 0` 发送找回短信。已登录时两个 `/me/` 接口使用当前账号的已验证手机号。两种短信重设都返回新的 `{ token, user }`。当前密码修改成功返回 `{"success":true}`。

`POST /api/auth/login` 的请求示例，尖括号表示待替换的值。

```json
{
  "phone": "<测试用户手机号>",
  "password": "<测试用户密码>",
  "captcha_token": "<本次图形验证码的 token>",
  "captcha_answer": "<用户填写的图形验证码>"
}
```

`/captcha` 的 `token` 只用于图形验证。`/login` 或 `/register` 返回的 `token` 才用于后续 Bearer 鉴权，签发有效期为 30 天。服务端还会核对用户和授权版本。登录成功可用 `GET /api/auth/me` 读取 `id`、`phone_masked`、`phone_verified`、`has_password`、`role` 和余额字段。注册短信与注册提交共用[注册频率限制](apps/api/src/interfaces/http/registration-limit.ts)。

**账户和个人设定**

[账户路由](apps/api/src/interfaces/http/account-routes.ts)在 `/api/account`。`GET /api/account` 列出本人账户，`GET /api/account/:id` 读取详情。`DELETE /api/account/:id` 会删除该账户，不能用来退出登录。`GET /api/messages/:accountId` 读取本人账户消息，`limit` 默认 50、最多 200，可传 `before`。网页会话消息使用 [`GET /api/chat-sessions/s/:sid/messages`](#会话协议)。

个人设定用 `GET /api/account/me/soul`，返回 `content`、`edit_enabled`、`sha256`。用 `PUT` 写回完整的 `content`（最多 50,000 字符），建议把上次读取的 `sha256` 传给 `base_hash`，可同时附 `edit_enabled`。成功返回 `success` 和新的 `sha256`。409 表示资料已变化，此时应保留本地草稿并重新读取。单独改权限用 `PUT /api/account/me/soul/edit-enabled`，传布尔值字段 `edit_enabled`。按账户读写的路径为 `/api/account/:id/soul`。

**常见错误**

| HTTP 状态 | 处理要点 |
| --- | --- |
| 400 | 先读 `error`，核对 JSON 字段、枚举、图形验证和配置版本。模型配置过期也可能返回 400 |
| 401、403 | 先核对登录态、管理角色、盘种开关和资源归属。WebSocket 握手失败时重新申请单次票据 |
| 402 | 对话余额不足或欠费，核对用户账单 |
| 404 | 会话、消息或链接不可用。提交回执的 404 还可能表示暂未收到消息 |
| 409 | 版本或状态冲突。重新读取当前值，保留未保存的输入。涉及计费变更时需用户确认 |
| 410 | 未保存预览过期或目标不匹配。先查目标会话是否已有结果，再决定是否重排 |
| 413、422 | 分别核对请求体体积和试读服务的模型与资料 |
| 429 | 按 `Retry-After` 提示退避。多个用户同时遇限时检查代理来源设置 |
| 502、503 | 核对上游服务、依赖、维护模式和站点是否启用对应功能。消息受理或下单结果不明时，先查[回执](#断线恢复)或原订单 |

错误格式见[HTTP 错误处理](apps/api/src/interfaces/http/http-error.ts)。HTTP 受理成功后仍可能出现模型执行错误，最终判断以 `outcome`、已交付消息和钱包记录为准。

</details>

## 排盘引擎

`POST /api/paipan/preview` 接受 `{ skill, input }`，返回 `{ previewId, expiresAt, skillContextEntry }`。`GET /api/paipan/catalog` 返回已启用的盘种及其 `parameters`。表单生成器应同时处理 `properties`、`required`、`conditionalRequired`、`atLeastOneOf` 和 `allOrNoneOf`。[注册表](apps/api/src/modules/chat/paipan-registry.ts)定义了每种盘的计算入口和参数。

| 盘种 | `skill` 与计算入口 | `skillContextEntry.artifactData` 的主要字段 |
| --- | --- | --- |
| 八字 | [`bazi-paipan`](apps/api/src/modules/chat/paipan-runners/bazi.ts) | `bazi.pillars` · `fortune.decades` · `fortune.annuals` |
| 紫微斗数 | [`ziwei-paipan`](apps/api/src/modules/chat/paipan-runners/ziwei.ts) | `palaces` · `natalMutagens` · `horoscope` |
| 六爻纳甲 | [`iching-paipan`](apps/api/src/modules/chat/paipan-runners/iching.ts) | `yaoString` · `benGua.yaoList` · `zhiGua` |
| 周易经占 | [`jingzhan-paipan`](apps/api/src/modules/chat/paipan-runners/jingzhan.ts) | `dongYaoCount` · `explanation` |
| 梅花易数 | [`meihua-paipan`](apps/api/src/modules/chat/paipan-runners/meihua.ts) | `mainHexagram` · `movingLine` · `elementRelation` |
| 奇门遁甲 | [`qimen-paipan`](apps/api/src/modules/chat/paipan-runners/qimen.ts) | `排局` · `值符值使` · `门` · `星` · `神` |
| 大六壬 | [`liuren-paipan`](apps/api/src/modules/chat/paipan-runners/liuren.ts) | `tianDiPan` · `siKe` · `sanChuan` |

`skillContextEntry` 中的 `chartInput` 是规范化输入，`output` 是格式化盘文，`receipt` 包含引擎版本与[计算摘要](#结果校验与计算摘要)。`previewId` 用于[保存预览](#保存结果与修改参数)。预览和干支反推共用每 IP 每分钟 60 次的访问额度。

- `solarDate` 写公历 `YYYY-MM-DD`。`hour` 和 `minute` 用整数，分别为 0–23 和 0–59。`datetime` 合并为 `YYYY-MM-DD HH:mm`，也接受日期和时间之间用 `T` 分隔。
- 支持当前时间的盘种在省略时间时使用[请求受理时的北京时间](packages/contracts/src/chat/chart-clock.ts)。复现结果需固定时间和排法，随机起卦还需保留爻码。

<details>
<summary>八字与紫微斗数的时间参数、换日规则和运限</summary>

**八字**

```json
{
  "skill": "bazi-paipan",
  "input": { "solarDate": "1990-05-15", "hour": 10, "minute": 30, "gender": "男" }
}
```

`bazi.baziString` 应为 `庚午 辛巳 庚辰 辛巳`。逐柱明细在 `bazi.pillars`，大运和流年分别看 `fortune.decades`、`fortune.annuals`，格局看 `pattern`。

| 输入 | 规则 |
| --- | --- |
| `solarDate`、`hour`、`gender` | 必填。性别可传 `男`、`女`、`male` 或 `female`。`minute` 默认 0 |
| `zishiMode` | `early`（默认）把 23 点这一小时算作次日，`late` 算作当日 |
| `childLimitMode` | 起运算法可选 `default`、`china95`、`lunar_sect1`、`lunar_sect2` |
| `decadeCount` | 大运步数取 1–15，默认 11 |
| `include` | 可传由 `bazi`、`fortune`、`pattern` 组成的数组，省略时返回全部 |

[八字计算入口](apps/api/src/modules/chat/paipan-runners/bazi.ts)先计算四柱，再用 `solarToLunar` 返回的 `yearGanZhi.gz` 核对年柱。年柱不一致时，用该年柱和原有月、日、时柱重算，并保留 `birthTime`。同一出生日期改为 `23:30` 时，`zishiMode=early` 的日柱为辛巳，`zishiMode=late` 为庚辰。

`fortune.decades` 在第一步大运之前插入一项小运。按 `index` 判断类型，不能把数组下标当作大运编号。本例 `decadeCount` 默认为 11，数组共 12 项。

| 位置 | `index` | 年份 | 说明 |
| --- | ---: | --- | --- |
| `decades[0]` | −1 | 1990–1996 | `label = "小运"`，`sixtyCycle` 为空字符串 |
| `decades[1]` | 0 | 1997–2006 | 第一步大运，`sixtyCycle = "壬午"` |

`annualStartYear` 与 `annualEndYear` 分别取出生年和末步大运的结束年，本例为 1990 和 2106。只需四柱时指定 `include: ["bazi"]`，响应不含 `fortune` 和 `pattern`。

**紫微斗数**

```json
{
  "skill": "ziwei-paipan",
  "input": {
    "solarDate": "1990-05-15", "hour": 10, "minute": 30, "gender": "男",
    "horoscope": { "date": "2026-12-23", "scopes": ["decadal", "yearly"] }
  }
}
```

应得到十二个 `palaces`，命宫在子，身宫在戌，`fiveElementsClass` 为火六局。`horoscope.decadal` 和 `horoscope.yearly` 是目标日期的大限与流年。只看本命盘时省略整个 `horoscope`。

| 输入 | 规则 |
| --- | --- |
| 出生资料 | 必填项和性别写法同八字。出生日期填 `solarDate`，运盘日期另填 `horoscope.date` |
| `fixLeap` | 默认 `true`，启用闰月修正 |
| `dayDivide` | 晚子时按次日用 `forward`（默认），按当日用 `current` |
| `yearDivide`、`horoscopeDivide` | 年干支和运限分别设置。`normal` 按农历新年，`exact` 按立春，默认均为 `normal` |
| `ageDivide` | 小限分界默认 `normal`，按生日分界用 `birthday` |
| `horoscope.scopes` | 大限、小限、流年、流月、流日、流时依次为 `decadal`、`age`、`yearly`、`monthly`、`daily`、`hourly` |

[`hourToTimeIndex`](apps/api/src/modules/chat/paipan-runners/ziwei.ts) 将 0 时和 23 时分别映射到 0 和 12。其他小时取 `floor((hour + 1) / 2)`，分钟不参与取值。`dayDivide` 控制晚子时的归日方式。

- 命宫、身宫地支分别在 `earthlyBranchOfSoulPalace` 和 `earthlyBranchOfBodyPalace`。`palaces[]` 中的 `isBodyPalace` 标记身宫。星曜分为 `majorStars`、`minorStars` 和 `adjectiveStars`。
- `natalMutagens` 列出本命四化。本例第一项为太阳化禄，`palace = "兄弟"`，`palaceBranch = "亥"`。`palaceMutagenFlights` 记录各宫的飞化关系。
- `annualMutagens` 从出生年开始逐年计算，每年取 6 月 15 日的流年数据，`nominalAge = year − 出生年 + 1`。本例范围为 1990–2114。指定日期的运盘另取 `horoscope`，省略 `scopes` 时默认返回 `decadal` 和 `yearly`。

</details>

<a id="六爻参数与计算"></a>

<details>
<summary>六爻纳甲与周易经占的起卦公式、爻码和取辞</summary>

**六爻纳甲**

```json
{
  "skill": "iching-paipan",
  "input": { "method": "three", "numbers": [38, 72, 19], "datetime": "2026-12-23 10:30" }
}
```

`benGua.guaName` 为比，`zhiGua.guaName` 为屯，`huGua.guaName` 为剥。`yaoString` 为 `688878`。按 `benGua.yaoList` 的 `position` 从 1 数到 6，第 1 项 `isMoving` 为真，第 3 项 `shiYing` 为「世」，第 6 项为「应」。

六爻和经占共用以下起卦方式。建议显式传 `method`，手动预览省略时默认 `dayan`。

| `method` | 配套参数 | 如何复核 |
| --- | --- | --- |
| `three` | `numbers` 恰好三个正整数 | 三个报数按原顺序给出 |
| `array` | `numbers` 至少两个正整数 | 算法还会用到时辰。即使给三个数，也要和 `three` 区分 |
| `manual` | `yao` 为六位字符串或六个整数的数组，从初爻到上爻 | 6 老阴动、7 少阳、8 少阴、9 老阳动。首位对应盘面最下方 |
| `time` | 可指定 `datetime` | 复盘时填写原时间 |
| `dayan`、`lueshifa` | 大衍筮法、略筮法 | 两种都含随机步骤。重新预览可能换卦，重现已有结果用 `manual` |

手工录入时可附 `coinTosses` 记录摇卦过程。它必须是 6 行、每行 3 个整数的数组，每项取 2 或 3，第 `i` 行之和必须等于 `yao[i]`。如 `688878` 的首行只能为 `[2, 2, 2]`。不一致时预览返回 400。校验通过后 `artifactData.method` 仍为 `manual`，`artifactData.castSource` 标为 `coins`。

**三数起卦与数组起卦**

[`generateYao`](apps/api/src/modules/chat/paipan-runners/iching.ts) 按 `method` 选择 `iching-shifa` 的起卦函数。令 `r(x, k) = 1 + ((x − 1) mod k)`，整除时取 `k`。八卦序号 1–8 依次对应乾、兑、离、震、巽、坎、艮、坤。记上卦为 `U`，下卦为 `L`，动爻为 `M`。

- `three` 输入 `[a, b, c]`。`U = r(a, 8)`，`L = r(b, 8)`，`M = r(c, 6)`。起卦时间参与干支计算，不参与取爻。
- `array` 将长度为 `n` 的数组在 `floor(n / 2)` 处切分。前段之和取 `r(sum, 8)` 得 `U`，后段同法得 `L`。`M = r(U + L + h, 6)`。`h` 为时支序号，23 点和 0 点取 1，其余小时取 `floor((hour + 1) / 2) + 1`。

固定 `numbers = [38, 72, 19]`，`datetime = "2026-12-23 10:30"`。10 时属巳，`h = 6`。数组长度为奇数，后段含两个数。

| 方法 | 上卦 | 下卦 | 动爻 | `yaoString` | 本卦 → 变卦 |
| --- | --- | --- | --- | --- | --- |
| `three` | `r(38, 8) = 6` 坎 | `r(72, 8) = 8` 坤 | `r(19, 6) = 1` | `688878` | 比 → 屯 |
| `array` | `r(38, 8) = 6` 坎 | `r(72 + 19, 8) = 3` 离 | `r(6 + 3 + 6, 6) = 3` | `789878` | 既济 → 屯 |
| `manual`，传 `yao = "688878"` | 坎 | 坤 | 初爻 | `688878` | 比 → 屯 |

三例的变卦爻码均为 `788878`。将 `zhiGua.yaoList` 按 `position` 升序排列并拼接 `yaoValue` 即可复核。使用 `method=manual` 重现随机卦时还要保留原时间，具体断言见 [`verify-cast.mjs`](docs/examples/verify-cast.mjs)。

**周易经占**

```json
{
  "skill": "jingzhan-paipan",
  "input": { "method": "manual", "yao": "688878", "datetime": "2026-12-23 10:30" }
}
```

`yaoString` 与六爻示例相同，均为 `688878`。本卦比，变卦屯，`dongYaoCount` 为 1。`explanation` 返回取辞规则和对应爻辞，本例取比卦初六。[经占计算入口](apps/api/src/modules/chat/paipan-runners/jingzhan.ts)复用六爻的起卦和解码结果。仅一爻动时，爻辞取 `benGua.yaoCi[moving.position - 1]`。`method=lueshifa` 时另有 `gaoDaoYiDuan`，其他方法下该字段缺省。

</details>

<details>
<summary>梅花易数、奇门遁甲与大六壬的输入和结果</summary>

**梅花易数**

```json
{
  "skill": "meihua-paipan",
  "input": { "method": "time", "datetime": "2026-12-23 10:30" }
}
```

按时间起卦应得到天山遁，三爻动，互卦天风姤，变卦天地否。读取 `mainHexagram.fullName`、`movingLine`、`mutualHexagram.fullName` 和 `changedHexagram.fullName`。体卦、用卦和五行关系在 `body`、`use`、`elementRelation`。

**数值起卦与指定上下卦**

```json
{
  "skill": "meihua-paipan",
  "input": { "method": "counts", "upper": 9, "lower": 10, "moving": 10, "datetime": "2026-12-23 10:30" }
}
```

```json
{
  "skill": "meihua-paipan",
  "input": { "method": "trigrams", "upperTrigram": "乾", "lowerTrigram": "兑", "movingLine": 4, "datetime": "2026-12-23 10:30" }
}
```

两例均为天泽履，四爻动，变风泽中孚。`counts` 的 `moving` 是取数，省略时用 `upper + lower`。`trigrams` 的 `movingLine` 直接指定爻位，只能填 1–6。`countMethod` 可标记 `number`、`word`、`sound`、`object`、`direction` 或 `external`，用于记录取数来源。

两例的 `body.position` 均为 `lower`，`body.trigram.key` 为兑。`use.position` 为 `upper`，`use.trigram.key` 为乾。体、用皆属金，`elementRelation.kind = "same"`。数值输入的原始取数保存在 `source.numbers`。[数值和指定卦象两条分支](apps/api/src/modules/chat/paipan-runners/meihua.ts)均会补齐 `time`，不能据此将起卦方式推断为 `time`。

**奇门遁甲**

```json
{
  "skill": "qimen-paipan",
  "input": { "panType": "转盘", "solarDate": "2026-12-23", "hour": 10, "minute": 30 }
}
```

示例输出的 `排盘方式` 为拆补，`节气` 为冬至，`排局` 为阳七局中。值符星为天英，值使门为景门。结构化字段沿用中文名称，如 `artifactData["值符值使"]`。

[九宫数据](apps/api/src/modules/chat/paipan-runners/qimen.ts)以宫名作键。`值符星宫` 和 `值使门宫` 的两个元素依次为简称和落宫。上例中 `值符星宫 = ["英","震"]`，与 `星["震"] = "英"` 对应。`值使门宫 = ["景","离"]`，与 `门["离"] = "景"` 对应。渲染时按宫名关联，不能依赖两个对象的键顺序。

- `panType` 默认 `转盘`。改为 `鸣法` 后，例中排局仍为阳七局中。
- 指定时刻同时给 `solarDate` 和 `hour`，分钟可省略。按当前时刻起局时，三项都省略，保留 `"input": {}` 即可。

**大六壬**

```json
{
  "skill": "liuren-paipan",
  "input": { "method": "time", "timeMode": "custom", "solarDate": "2026-12-23", "hour": 10, "minute": 30 }
}
```

`dateInfo.yuejiang` 为丑。四课看 `siKe`，三传看 `sanChuan`。本例初、中、末传为卯、亥、未。按当前时间起课可传空对象。随机时辰用 `timeMode: "random"`，可给整数 `randomNumber` 和公历日期以便复现。

`siKe.ke1` 至 `ke4` 各返回课式和天将。`sanChuan.chuChuan`、`zhongChuan`、`moChuan` 是四元组，依次为地支、天将、六亲、遁干。本例初传为 `["卯","六合","妻财","丁"]`，中传末项为空字符串，仍保留第四个位置。

[随机时辰选择](apps/api/src/modules/chat/paipan-runners/liuren.ts)在没有显式 `hour` 时按 `abs(randomNumber) mod 12` 取下标，依次对应 `[23, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21]`。不传 `randomNumber` 时随机选取下标。例如 `{"timeMode":"random","randomNumber":38,"solarDate":"2026-12-23"}` 的下标为 2，实际 `artifactData.input.hour` 为 3，三传为巳、辰、卯。

**月将起课**

```json
{
  "skill": "liuren-paipan",
  "input": { "method": "yuejiang", "yueJiang": "亥", "shiChen": "未", "riGanZhi": "丁巳" }
}
```

本例三传为酉、丑、巳，`sanChuan.keTi` 为「重审·从革」。`yueLing` 可选。月将起课时不要同时传 `solarDate`、`hour`、`minute`、`timeMode` 或 `randomNumber`。注意 `method` 值为全小写的 `yuejiang`，参数名为 `yueJiang`。

</details>

<details>
<summary>三柱与四柱反推示例</summary>

`POST /api/paipan/ganzhi-reverse` 接受三柱或四柱。三柱返回候选日期，四柱返回候选时刻。用户站八字表单的「干支反推」要求四柱齐全。

```bash
curl -fsS http://localhost:3000/api/paipan/ganzhi-reverse \
  -H 'Content-Type: application/json' \
  -d '{"year":"庚午","month":"辛巳","day":"庚辰","hour":"辛巳","startYear":1989,"endYear":1991}'
```

- 四柱返回 `mode: "eight_char"`。本例 `total` 为 1，候选为 `1990-05-15 10:00`。前面八字例子的出生时间是 10:30，同一时柱可能对应多个分钟值，回填前仍要核对原始记录。
- 省略 `hour` 返回 `mode: "three_pillars"`，`matches` 只含日期。`startYear` 不能大于 `endYear`，两者之差最多 240。
- `limit` 默认 50，上限 200。`total` 表示完整匹配数。若 `truncated` 为真，可缩小年份范围分批查找。

</details>

<a id="结果校验与计算摘要"></a>

<details>
<summary>参数规范化、工作线程与结果校验</summary>

1. [`applyChartClock`](apps/api/src/modules/chat/chart-input.ts) 补齐允许省略的时间，规范化性别及手工爻码。对话工具使用请求的 `created_at`。排队跨过时辰边界时，计算仍采用受理时间。
2. [`normalizeChartParameters`](apps/api/src/modules/chat/paipan-runtime.ts) 将日期时间分隔符 `T` 替换为空格，执行跨字段检查，再按注册表填充默认值，检查类型、范围、枚举及条件必填项。普通预览会删除参数表外的字段。对话工具在 `chartToolInput` 中提前拒绝未知字段。
3. API 与执行器各自维护一个 [`worker_threads` 线程池](apps/api/src/modules/chat/chart-pool.ts)。线程按需创建，每个进程最多并行计算 2 项，另有 16 个 FIFO 等待位。提交任务时记录 `until = Date.now() + 8000`。出队时若已过期则拒绝，开始计算后只剩 `until − Date.now()` 毫秒。超时会终止占用该任务的线程。
4. [工作线程](apps/api/src/modules/chat/chart-thread.ts) 在 `TZ=Asia/Shanghai` 下按 `skill` 调用注册表的 `runner`。发起调用的进程保留参数副本，接收结构化计算结果，再执行[结果校验与格式化](#结果校验与计算摘要)。

[`chartReceipt`](apps/api/src/modules/chat/chart-receipt.ts) 逐盘种检查结构化结果，再调用[盘文格式化器](apps/api/src/modules/chat/paipan-formatters.ts)。例如八字要求 `include` 指定的各段存在，大六壬要求天盘十二位互异、四课齐全、三传均为数组。结果不完整时抛出 `PAIPAN.EXECUTION_FAILED`，预览接口返回 500。

六爻和经占共用 [`readHexagram`](packages/contracts/src/chat/hexagram.ts)。本卦按 `position` 排序后必须恰好覆盖 1–6，每一爻的 `yaoValue` 与 `yaoString` 对应。仅 6、9 为动爻，动爻总数必须等于 `dongYaoCount`。有动爻时逐位校验变卦，6 变 7，9 变 8，静爻保持原值。本卦中世、应各有一处。随后核对输入方法、时间、手工爻码、报数和铜钱记录。

```text
receipt.engine = chartEngine
receipt.digest = hex(SHA-256(stableJSON([chartEngine, skill, chartInput, artifactData])))
```

`stableJSON` 递归按键名排序对象，保留数组顺序，拒绝非有限数值。摘要覆盖规范化输入和计算结果。格式化盘文 `output`、展示标题、预览编号和修订关系均在摘要之外。上例 `three` 与 `manual` 得到相同爻码，`chartInput.method` 不同，摘要也不同。

| 状态或现象 | 原因与处理 |
| --- | --- |
| 403 | 排盘技能未启用。`GET /api/paipan/catalog` 只返回可用盘种 |
| 400 | `error` 返回字段、日期、枚举或条件必填项的校验错误。`method=three` 要求三个正整数 |
| 429、503 | 预览和干支反推共用每 IP 每分钟 60 次的窗口。按 `Retry-After` 等待。限流服务不可用时返回 503 |

</details>

### 保存结果与修改参数

`POST /api/paipan/commit` 需要登录。保存后返回 `session`、`requestMessage` 和 `resultMessage`。用 `resultMessage.id` 引用原盘。用 `previewId` 保存时，超时重试要保留原编号和目标，避免重新计算随机卦。

<a id="对话排盘的写入与去重"></a>

<details>
<summary>保存与修订请求体、预览回执和工具去重</summary>

游客预览可在登录后确认。已登录用户创建的预览只能由本人提交。

| 目的 | 请求体示例 |
| --- | --- |
| 从预览创建会话 | `{"target":"new_session_from_preview","previewId":"<预览编号>"}` |
| 把预览插入当前会话 | `{"target":"current_session","sessionId":"<会话编号>","previewId":"<预览编号>"}` |
| 在当前会话重新计算并保存 | `{"target":"current_session","sessionId":"<会话编号>","skill":"qimen-paipan","input":{"panType":"转盘"}}` |

保存写入 `board_request` 和 `board_result` 两条消息，不发起模型调用。最后一种写法会再次计算，不能用来重试随机预览。

修订原盘时，登录后提交新的 `POST /api/paipan/preview`。顶层附 `revisionOf`，`input` 传完整的新参数。例如给已有的 23:30 八字盘更换子时换日规则。

```json
{
  "skill": "bazi-paipan",
  "revisionOf": { "sessionId": "<会话编号>", "messageId": "<原盘结果消息编号>" },
  "input": {
    "solarDate": "1990-05-15", "hour": 23, "minute": 30,
    "gender": "男", "zishiMode": "late"
  }
}
```

核对 `skillContextEntry.revision` 中的 `parentId`、`rootId`、`generation` 和 `changed`。用新 `previewId` 和 `current_session` 保存到原会话。原参数没有变化时返回 400，找不到同一盘种的原盘时返回 404，修订保存到其他位置时返回 409。过期或不可再用的预览返回 410。详见[预览服务](apps/api/src/modules/chat/paipan-service.ts)和[保存回执](apps/api/src/infrastructure/repositories/direct-paipan-repository.ts)。

**预览与对话工具的去重键**

| 操作 | 去重依据 | 已提交后的重试行为 |
| --- | --- | --- |
| 提交预览 | `direct_paipan_commits.preview_id` | 同一用户、同一目标且消息仍可读时，返回原会话和两条原消息 |
| 对话单盘与异种双盘 | `(request_id, "chart:<skill>")` | 同一盘种只保存一张。参数哈希相同则返回已有结果 |
| 同种双盘 | `(request_id, "chart:<skill>:<inputHash>")` | 两组不同参数各一张，第三组返回 `PAIPAN.CALL_CONFLICT` |

**提交预览**

[`commitStoredPreview`](apps/api/src/modules/chat/paipan-service.ts) 先按 `previewId` 查询 `direct_paipan_commits`。已提交且用户、目标和消息可见性匹配时直接返回原会话和两条消息。未提交时读取 Redis 中的预览，核对摘要、归属和修订来源。缓存缺失时再查一次数据库，以覆盖查询期间另一请求刚完成提交的情况。

[写入事务](apps/api/src/infrastructure/repositories/direct-paipan-repository.ts) 使用 `INSERT ... ON CONFLICT (preview_id) DO NOTHING` 取得提交权。成功者在同一事务中写入 `board_request`、`board_result` 及会话变更，冲突者读取已提交的结果。30 分钟有效期限制首次保存。若首次响应丢失，即使缓存已过期，仍可用原目标和原编号取回可见的提交结果。

**对话工具调用**

[`executeConversationPaipan`](apps/api/src/modules/chat/conversation-paipan-service.ts) 在[活动请求事务](apps/api/src/infrastructure/repositories/conversation-tool-repository.ts)内运行。事务以 `FOR UPDATE OF r` 锁定请求，校验账号、会话、执行编号、记忆绑定和可用盘种。指定原盘、只读解读或粘贴盘文的请求不能另起新盘。已绑定表单时使用服务端保存的输入。

```text
inputHash = hex(SHA-256(JSON.stringify([skill, canonicalInput(proposed)])))
```

`proposed` 是表单参数或工具校验后的参数。`canonicalInput` 递归按键名排序，保留数组顺序。此处在客户资料补全和算法执行之前计算哈希，因此它与 `receipt.digest` 的用途不同。

`conversation_actions` 的主键为 `(request_id, action_id)`。消息编号由 `accountId`、`requestId` 和盘种确定，同种双盘还纳入 `inputHash`。`toolCallId` 仅记录调用来源。重试命中相同消息且输入哈希一致时读取原盘，参数冲突或超出数量限制时返回 `PAIPAN.CALL_CONFLICT`。

新盘消息、操作记录和 `agent_requests.decision.boards` 一起提交。提交前再次检查 `execution_id`、运行状态、租约、截止时间及取消标记，检查失败回滚整个工具事务。之后的模型调用即使失败，也不会撤销已经提交的原盘。

</details>

## 会话协议

会话接口以 `/api/chat-sessions` 为前缀。`:sid` 取自保存原盘时返回的 `session.id` 或新建会话返回的 `id`。

客户端为创建会话和发送消息分别生成 UUID v4 作为 `submission_id`。重试同一次提交时保留原编号、原会话和全部请求参数。HTTP 受理响应包含 `request_id`，WebSocket 事件中的同一字段为 `requestId`。

<details>
<summary>会话接口、历史分页与请求时序</summary>

下表使用 `/api/chat-sessions` 前缀，需要用户登录。`:sid` 表示本人的会话 ID。完整结构见[聊天契约](packages/contracts/src/chat/index.ts)和[会话路由](apps/api/src/interfaces/http/chat-sessions-routes.ts)。

| 方法与相对路径 | 用途 |
| --- | --- |
| `GET /`、`GET /archived`、`GET /by-client/:clientId` | 未归档列表、已归档列表和按 `client_id` 过滤的会话列表 |
| `POST /` | 创建会话。可传 `title`、`temporary`、`submission_id` |
| `GET /created/:id` | 按建会话时的提交编号找回会话。临时会话带 `?temporary=true` |
| `GET /s/:sid`、`PATCH /s/:sid` | 读取会话或用 `title` 重命名 |
| `DELETE /s/:sid`、`POST /s/:sid/restore` | 归档或恢复。正在执行的会话先等本轮结束 |
| `GET /s/:sid/messages` | 默认 50 条，最多 200 条。向前分页用 `before` 和 `before_id` |
| `POST /s/:sid/messages` | 提交消息，成功受理后保存 `request_id` |
| `GET /s/:sid/messages/receipts/:id` | 按发送时的 `submission_id` 查找受理回执，暂未查到时为 404 |
| `GET /s/:sid/turns/:id` | 按 `request_id` 查状态、结果消息、计费状态和事件。可传 `after_seq`、`epoch` |
| `POST /s/:sid/messages/cancel` | 可传 `request_id`，建议指定目标轮次 |
| `GET /s/:sid/messages/:messageId/query-process` | 查询这条消息保存的处理过程 |

`GET /s/:sid/messages?limit=50` 返回 `messages`、`processing`、`processing_request_id` 和 `continuation_blocked` 等字段。`messages` 按会话序号**从新到旧**排列，渲染成聊天列表前反转一次。请求更早消息时取原始响应数组的最后一项，将其 `timestamp` 和 `id` 分别作为 `before`、`before_id`。两个字段一起传，才能按会话序号准确定位同一时刻保存的消息。

`GET /s/:sid/messages/:messageId/query-process` 返回 `available`、`request_id` 和 `timeline`。`available: false` 表示没有可显示的处理过程，不能据此断定这轮没有执行。请求进度见[断线恢复](#断线恢复)。

**标识符与时序**

| 字段 | 来源 | 用途 |
| --- | --- | --- |
| `previewId` | `POST /api/paipan/preview` | 提交同一份预览，保留随机起卦的原始结果 |
| `session.id` | 保存盘面或创建会话的返回值 | 下文路径里的 `:sid` |
| `resultMessage.id` | `POST /api/paipan/commit` | 指定要解读或修订的盘。也可取原盘列表的 `source_message_id` |
| `submission_id` | 客户端在提交前生成 UUID v4 | 发送超时后查回执。同一次提交重试沿用，建会话与发消息各用一个 |
| `request_id` | 发送受理响应或回执 | 查询本轮快照、取消、对账。WebSocket 事件中写作 `requestId` |
| `message.id` | 历史消息或已交付的快照 | 读取处理过程、选择分享范围和定位最终回复 |

```mermaid
sequenceDiagram
    participant C as 用户站
    participant A as API
    participant E as 执行器
    C->>A: 预览并保存
    A-->>C: session.id 和 resultMessage.id
    C->>A: 申请单次票据，连接 WebSocket
    A-->>C: connected
    C->>A: 发送 submission_id 与选中的原盘
    A-->>C: accepted 和 request_id
    E->>E: 领取请求并执行
    E-->>A: 工具事件和正文快照
    A-->>C: WebSocket 进度
    opt 网络中断
        C->>A: 按 submission_id 查回执，重新申请票据
        C->>A: 按 request_id、epoch 和 after_seq 同步
        A-->>C: 当前状态、可恢复事件或已交付消息
    end
    E-->>A: 最终结果与交付记录
    A-->>C: final 或 error
    C->>A: 读取消息历史，核对费用
```

**创建空会话**

`POST /api/chat-sessions`

```json
{
  "title": "读盘练习",
  "temporary": false,
  "submission_id": "6ffd435d-b785-4c8f-a10a-47114418d971"
}
```

响应为会话对象，`id` 位于顶层。客户端通过 `GET /api/chat-sessions/created/:submission_id` 恢复创建结果。临时会话须在查询中保留 `?temporary=true`。

</details>

### 提交消息

`POST /api/chat-sessions/s/:sid/messages` 提交问题。以下请求引用一张已保存的原盘，并将单轮扣款上限设为 2 积分。

```json
{
  "submission_id": "520be90d-eb25-4573-b8de-d95060486a22",
  "content": "请指出世爻、应爻和动爻。",
  "chart_mode": "read",
  "selected_board_message_id": "<resultMessage.id>",
  "max_charge_coins": 2
}
```

受理响应的 `text` 为空字符串，首次提交还可能返回 `session_title`。最终回复通过 WebSocket 事件或请求快照读取。

```json
{
  "accepted": true,
  "text": "",
  "request_id": "aichat-16c1dac1-63b6-4b16-bb7e-b7a24df0040e"
}
```

<details>
<summary>单盘、双盘、粘贴盘文与重复提交</summary>

| 请求类型 | 字段约束 |
| --- | --- |
| 普通提问 | `content` 是非空文字。建议同时带 `submission_id`，以便网络异常时找回 |
| 读取原盘 | `selected_board_message_id` 填当前会话可见的原盘消息编号。`chart_mode: "read"` 表示只读盘 |
| 对照已有盘 | 另传 `comparison_board_message_id`，两张盘的编号必须不同，顺序对应甲、乙 |
| 新排两张盘 | `chart_mode: "new"` 与 `new_chart_pair: ["bazi-paipan","ziwei-paipan"]`。不要同时指定已有盘，附上起盘所需资料 |
| 粘贴盘面 | `input_kind: "user_pasted_board"`，同时传 `pasted_board` 对象。类别、原文和问题分别是 `category`、`content`、`question`，三者都要非空 |
| 记忆授权 | `skip_memory: true` 跳过本轮记忆。`memory_action` 为 `remember`、`update`、`forget` 或 `soul`，只能在允许编辑的场景显式授权，不能与跳过记忆、粘贴盘面或答题卡混用 |
| 费用上限 | `max_charge_coins` 可省略，合法值是 0.01–1,000,000 的数字，最多两位小数。请保留原提交时的上限用于重试 |

**同一提交的重试结果**

`submission_id` 的作用域是用户。服务端保存[规范化请求体](apps/api/src/modules/chat/pasted-board-input.ts)的摘要，并单独比较会话编号。客户端应保存提交时的参数。重新读取当前表单可能带入已变更的费用上限或盘面编号。

| 请求 | HTTP | 结果 |
| --- | ---: | --- |
| 两个并发的 `POST /messages` 使用相同编号和正文 | 200、200 | 两次均返回同一 `request_id`。只受理一轮 |
| `GET /messages/receipts/:submission_id` | 200 | `accepted = true`、`text = ""` 和原 `request_id`，不含解读正文 |
| 复用原编号，仅将 `max_charge_coins` 从 2 改为 1 | 409 | `{"error":"本次提交的内容或对话已改变"}` |
| 使用新编号向仍在处理的同一会话发消息 | 409 | 触发会话互斥。等待前一轮交付 |

受理成功后的一轮仍可能产生多次模型调用，例如查阅资料后继续生成回复。去重只约束请求受理次数。[并发约束](#受理与调度)与[模型尝试](#单次调用的预算)分别记录。

**粘贴盘面请求体**

`pasted_board.content` 保存原文，`pasted_board.question` 作为本轮问题。

```json
{
  "input_kind": "user_pasted_board",
  "pasted_board": {
    "category": "六爻",
    "content": "本卦水地比，变卦水雷屯。自下而上爻码 688878。",
    "question": "按原文，哪一爻动？"
  }
}
```

</details>

### 问题卡答复

`question_id` 取发卡请求的编号，答复作为新一轮提交。只提交当前分支可见的题，题号沿用原编号。仅第 1、3 题可见时，数组中的 `question` 仍为 1 和 3。

<details>
<summary>问题卡的字段约束与分支答复示例</summary>

消息 `metadata` 中的 `questions`、`question_id`、`question_state` 和 `question_expires_at` 描述问题卡。只有 `open` 状态接受答复。提交后状态为 `answered`。超过 24 小时或同一会话出现更新轮次时，未提交的卡片状态为 `expired`。

`POST /messages` 使用新的 `submission_id` 和上轮返回的 `question_id`。以下示例回答一项自由填写题，补充第三个报数。

```json
{
  "submission_id": "50911d78-56dd-4af6-9aed-ac33e4a21248",
  "interactive_answer": true,
  "question_id": "aichat-16c1dac1-63b6-4b16-bb7e-b7a24df0040e",
  "question_answers": [{ "question": 1, "options": [], "text": "19" }],
  "content": "19"
}
```

题号和选项号都从 **1** 开始。多题按原题号递增，只提交当前分支可见的题。纯选项回答也要带 `text: ""`。单选题提交一个选项或一段自由文字。`content` 要与所选答案组合后的文本完全一致，多题和排盘表单优先使用共享的 [`resolveQuestionAnswers`](packages/contracts/src/chat/branches.ts) 组装。若卡片要求的是 `numbers` 整组三数，应答 `38 72 19`。字段条件见[输入校验](apps/api/src/modules/chat/pasted-board-input.ts)和[受理检查](apps/api/src/runtime/turns/admit.ts)。

[问题卡](packages/contracts/src/chat/questions.ts)包含 1–3 题。选择题每题 2–5 项，选项标签互异。`when.question` 指向前面的题，`when.options` 给出触发该分支的选项编号。`question_answers[].text` 最多 500 个字符，不接受回车或换行。

| `field` | `text` 格式 |
| --- | --- |
| `number`、`year` | `number` 为 1–9 位十进制数字，值大于零。`year` 要求四位 |
| `numbers`、`yao` | `numbers` 为三个用单个空格分隔的正整数，如 `38 72 19`。`yao` 为六个连续的 `6`、`7`、`8` 或 `9` |
| `date`、`time`、`datetime` | 日期范围为 1900-01-01 至 2100-12-31，时间采用 24 小时制 `HH:mm`。合并字段如 `2026-12-23 10:30` |
| `gender` | `男` 或 `女` |
| [盘种标识](packages/contracts/src/chat/form-fields.ts) | `text` 传序列化后的 JSON 参数对象。每张卡最多一道排盘表单题，`content` 使用 `formatChartAnswer` 格式化后的文本 |

例如 `metadata.questions` 返回三题。第 1 题选择输入方式，第 2、3 题互斥。

```json
[
  { "title": "使用哪种起卦方式？", "options": [{ "label": "三数起卦" }, { "label": "手动录入" }] },
  { "title": "请填写三个数？", "when": { "question": 1, "options": [1] }, "field": "numbers", "options": [] },
  { "title": "请填写爻码？", "when": { "question": 1, "options": [2] }, "field": "yao", "options": [] }
]
```

选第 2 项后只提交第 1、3 题。`resolveQuestionAnswers` 返回的内部索引 `path = [0, 2]` 从 0 起算，HTTP 请求仍使用 1 和 3。多题的 `content` 每行由原题标题、一个空格和答案组成，行间使用换行符。

```json
{
  "submission_id": "6a6e1084-8660-4644-8b15-bc5c12608e36",
  "interactive_answer": true,
  "question_id": "aichat-16c1dac1-63b6-4b16-bb7e-b7a24df0040e",
  "question_answers": [
    { "question": 1, "options": [2], "text": "" },
    { "question": 3, "options": [], "text": "688878" }
  ],
  "content": "使用哪种起卦方式？ 手动录入\n请填写爻码？ 688878"
}
```

答复和受理共用一次事务。`question_id` 指向发卡请求，服务器把新请求编号写入 `turn_questions.answered_by`。校验失败时事务回滚，问题卡仍可答复。重试用本次答复的 `submission_id` 查回执。

</details>

### 断线恢复

`POST /api/chat-sessions/s/:sid/stream-ticket` 签发有效期 60 秒的单次票据。连接 `wss://<API 主机>/api/chat-sessions/s/:sid/stream?ticket=<编码后的票据>`，本机 HTTP 环境使用 `ws://`。`connected` 表示订阅已建立。下表的消息和快照路径相对于 `/api/chat-sessions/s/:sid`。

| 已知信息 | 恢复操作 |
| --- | --- |
| 仅有会话创建编号 | `GET /api/chat-sessions/created/:submission_id`。通过预览建会话时，按原目标和 `previewId` 重试保存 |
| 提交响应丢失 | `GET /messages/receipts/:submission_id` 查回 `request_id`。404 表示暂未查到，重试须保留原编号和请求体 |
| 已有 `request_id` | 申请新票据并重连，暂存实时事件。同时按上次的 `epoch`、`after_seq` 读取 `GET /turns/:request_id`。无进度时两项传 0 |
| 收到 `final`、`error` 或快照为 `completed` | 刷新 `GET /messages` 读取最终消息。`billing` 仍可能为 `pending`，按[结算条件](#结算条件)核对 |

<details>
<summary>WebSocket 握手、事件字段与快照游标</summary>

[`chart-session.mjs`](docs/examples/chart-session.mjs) 依赖 Node.js 24。环境变量 `FATECLAW_TOKEN` 取自普通测试用户的 [`POST /api/auth/login`](#登录与账户) 响应。命令行参数为 API 源，默认 `http://localhost:3000`。

```bash
node docs/examples/chart-session.mjs http://localhost:3000
```

脚本匿名预览六爻盘，以同一个 `previewId` 连续提交两次，断言两次返回的会话、请求消息、结果消息编号完全相同。随后读取 `boards`，断言列表中只有一张盘，用新票据建立 WebSocket 并等待对应会话的 `connected` 事件。

每次运行新增一条会话和两条排盘消息，不调用模型。成功时输出 `connected <session.id> <resultMessage.id>` 后断开连接。只验证预览可运行 [`verify-cast.mjs`](docs/examples/verify-cast.mjs)。

| WebSocket 事件 | 客户端如何处理 |
| --- | --- |
| `connected` | 订阅已建立。受理结果单独查询提交回执 |
| `agent_start`、`turn_start`、`agent_end` | 运行时生命周期事件。`agent_end` 出现在数据库交付前，不能据此停止同步 |
| `assistant_message` | 本次模型输出的完整文字。可能与已渲染的增量重复 |
| `message` | 盘面或图形等工具结果通知，按 `metadata.kind` 识别，完整内容从历史读取 |
| `assistant_delta` | `delta` 是本段增量，`snapshot` 是已有正文。断线补发可能只有快照，直接替换临时正文，避免拼接两遍 |
| `tool_start`、`tool_update`、`tool_end` | 用 `toolCallId` 关联同一次工具操作，核对 `toolName` 和 `isError` |
| `final` | 读取 `text` 及可选 `usage`、`metadata`，再同步历史 |
| `error` | 读取 `publicReasonCode`、`publicErrorText` 或 `error`，核对原盘是否保留和本轮费用 |

`GET /turns/:request_id` 返回 `request_id`、`epoch`、`state`、`outcome`、`billing`、`stopping`、`message`、`events`。`after_seq` 为 0 至 2147483647 的整数，`epoch` 为非负安全整数。实时事件用驼峰名 `requestId`、`sessionId`，可能带 `epoch`、`sequence` 和 `eventId`。

| `state` | 处理方式 |
| --- | --- |
| `queued` | 已经受理，等待领取。此时 `message` 可以为空 |
| `running` | 执行中。快照按游标返回工具事件和可用的最新正文。正文缓存仅保留 120 秒，`events` 为空也可能仍在工作 |
| `result_ready` | 结果已保存，等待交付。继续查询原请求 |
| `completed` | 本轮已结束。看 `outcome` 判断结果，再读 `message` 和历史。`billing` 是结算状态，实扣金额见[钱包](#计费与结算) |

**事件游标与持久化范围**

[`TurnHost.publish`](apps/api/src/runtime/turns/host.ts) 为同一 `(requestId, epoch)` 的普通事件从 1 开始分配 `sequence`，生成 `eventId = requestId + ":" + epoch + ":" + sequence`。`connected` 只确认订阅，不占用请求序号。交付后的 [`final` 或 `error`](apps/api/src/runtime/turns/deliver.ts) 使用固定序号 `2147483647` 和 `eventId = requestId + ":final"`。客户端无需等待序号连续。

| 字段 | 范围 | 用途 |
| --- | --- | --- |
| 流式事件 `sequence` | 一次执行 | `after_seq` 游标。重新领取后 `epoch` 递增，序号从头开始 |
| `turn_steps.step_no` | 一次执行的工具步骤 | 数据库主键的一部分。只给工具步骤计数，快照优先读取 `event.sequence` |
| `message.sequence` | 同一会话 | 持久化的 `messages.session_sequence`。用于消息历史排序，不传给 `after_seq` |

[`readTurn`](apps/api/src/runtime/turns/snapshot.ts) 只在 `state = 'running'` 且没有取消请求时填充 `events`。若显式传入的 `epoch` 与当前代次不同，服务端将本次游标重置为 0。若省略 `epoch`，则对当前代次直接使用 `after_seq`。

- 工具步骤从 PostgreSQL 的 `turn_steps` 恢复为 `tool_start` 或 `tool_end`。正文从 Redis 取最近一次可用的 `assistant_delta`，`delta = ""`，`snapshot` 为当时的全文。两类事件只保留序号大于游标的项，按序号升序返回。
- 正文缓存写入间隔至少 350 毫秒，TTL 为 120 秒。超过 60,000 个 UTF-16 码元的快照跳过写入。`agent_start`、`turn_start`、中间每一段增量和 `agent_end` 均无逐条重放保证。
- [浏览器游标](apps/web/features/chat/utils/turn-replay.ts)在请求快照期间最多暂存 512 个事件。合并时只接受目标请求的最高代次，按序处理大于已接收序号的事件。快照已经 `completed` 时直接结束合并并刷新历史。旧代次的终态也必须丢弃，见[乱序与重连测试](apps/web/tests/features/chat/turn-replay.test.ts)。

</details>

<details>
<summary>重连与取消的实际报文及错误码</summary>

**重连记录**

下例来自本地 API、PostgreSQL、Redis 与模拟流式模型。两次连接订阅同一会话，在 `agent_start` 后关闭第一次连接。用 `R` 替换请求编号，省略会话、时间戳和其他无关字段。

```text
连接    epoch  sequence    type                eventId
  1       —       —        connected             —
  1       1       1        agent_start         R:1:1
  2       —       —        connected             —
  2       1       2        turn_start          R:1:2
  2       1       3        assistant_delta     R:1:3
  2       1       4        assistant_message   R:1:4
  2       1       5        agent_end           R:1:5
  2       1   2147483647   final               R:final
```

第一次连接关闭前，`GET /turns/R` 返回如下快照。此时执行器已经发布了 `agent_start`，尚无可恢复的正文或工具步骤。

```json
{
  "request_id": "R", "epoch": 1, "state": "running", "outcome": null,
  "billing": "pending", "stopping": false, "message": null, "events": []
}
```

第二次连接收到的第一段正文如下。带盘请求会在[原盘校验](#工具与盘面校验)后才发布正文，因此 `delta` 可能已经包含完整回答。

```json
{
  "type": "assistant_delta", "requestId": "R", "epoch": 1,
  "sequence": 3, "eventId": "R:1:3", "turnIndex": 1,
  "delta": "本卦三爻持世、上爻为应。爻码 688878，初爻动。",
  "snapshot": "本卦三爻持世、上爻为应。爻码 688878，初爻动。"
}
```

交付并结算完成后读取同一路径。该会话已保存两条排盘消息和一条提问，最终回复的会话序号为 4。此处 `message.sequence` 与前表中 `assistant_message` 的序号恰好相同，两者之间没有映射关系。

```json
{
  "request_id": "R", "epoch": 1, "state": "completed", "outcome": "success",
  "billing": "charged", "stopping": false, "events": [],
  "message": {
    "sequence": 4,
    "content": "本卦三爻持世、上爻为应。爻码 688878，初爻动。",
    "metadata": {
      "kind": "final", "turn_complete": true, "request_id": "R",
      "usage": { "promptTokens": 20000, "completionTokens": 2000, "totalTokens": 22000 },
      "metered_rates": { "input": 10, "output": 20 },
      "billing_status": "settled", "raw_charge_coins": 0.24, "actual_charge_coins": 0.24
    }
  }
}
```

`completed` 与 `billing = "pending"` 也能同时出现。[按请求检查持久化结果](#按请求排障)给出了结算等待期间和完成后的数据库记录。

另一次普通请求在第一段输出后暂停。当前代次为 1，Redis 中最后一条正文快照的序号为 3。暂停期间多次读取相同请求，结果如下。

| 查询参数 | `events` |
| --- | --- |
| `after_seq=0&epoch=1` | 一条 `assistant_delta`，`sequence = 3`，`delta = ""`，`snapshot` 包含第一段文字 |
| `after_seq=3&epoch=1` | 空数组 |
| `after_seq=3&epoch=0` | 再次返回序号 3 的正文快照，服务端已重置游标 |

**取消请求**

`POST /messages/cancel` 接受 `{"request_id":"<目标请求编号>"}`。建议总是指定目标请求。省略时按当前会话查找在途请求，延迟到达的取消操作可能命中下一轮。关闭网页或断开 WebSocket 不会提交取消请求。

[`cancelTurn`](apps/api/src/runtime/turns/queue.ts) 只更新 `queued` 或 `running` 的请求，设置 `cancel_requested_at` 并通过 `pg_notify` 通知执行器。已进入 `result_ready` 的结果继续交付。`{"success":true}` 只表示取消接口成功返回。

`stopping` 由 `cancel_requested_at IS NOT NULL` 投影得到，完成后仍可能为 `true`。在本地模拟模型已输出首段、尚未返回用量时提交取消，最终快照包含以下字段。

```json
{
  "state": "completed", "outcome": "user_stop", "stopping": true,
  "billing": "charged", "message": {
    "metadata": { "billing_status": "settled", "actual_charge_coins": 0 }
  }
}
```

若取消前已有成功调用，或中止的调用返回了确认用量，仍可能产生[实际扣费](#结算条件)。

**执行错误**

| 状态或原因码 | 处理方式 |
| --- | --- |
| 409，原盘、问题卡或提交内容已变化 | 重新加载原会话。先查上次回执，待用户确认新内容再分配新编号 |
| 402 或 `insufficient_balance` | 查余额和在途费用。若已欠费，先补足再发下一轮 |
| `charge_limit` 或 `context_limit` | 分别核对单轮费用上限和模型上下文窗口 |
| `withdrawn` | 原先选用的资料、权限或模型已变化。刷新后重新确认可用内容 |
| `invalid_chart`、`invalid_output`、`fact_conflict` | 检查原始输入和历史中已保存的盘面。有原盘时优先沿用，避免重新随机起卦 |
| `model_parameters`、`model_config` | 分别检查请求参数，以及节点配置、上游权限和额度 |
| `model_filter` | 上游内容过滤。核对原始问题和请求材料 |
| `interrupted`、`timeout`、`model_busy`、`model_network`、`unavailable` | 读取快照和最终消息。持续失败时按请求编号查询[运行状态](#按请求排障) |

实现可对照[提交回执](apps/api/src/modules/chat/chat-submission.ts)、[流式事件](packages/contracts/src/chat/stream.ts)、[快照](apps/api/src/runtime/turns/snapshot.ts)、[浏览器合并逻辑](apps/web/features/chat/utils/turn-replay.ts)和[失败原因](apps/api/src/runtime/turns/failures.ts)。

</details>

## 原盘与分享

本节路径使用 `/api/chat-sessions` 前缀。`GET /s/:sid/boards` 列出会话中的原盘。跨会话检索使用 `POST /boards/search`，将响应的 `next` 原样作为下一页的 `before`。

<details>
<summary>原盘查询、收藏、事项与分享接口</summary>

除持有分享链接的公开读取外，以下接口均需登录。

| 方法与相对路径 | 用途 |
| --- | --- |
| `GET /s/:sid/boards`、`GET /s/:sid/boards/:messageId` | 本会话的原盘列表与单张原盘 |
| `POST /boards/search` | [按条件搜索](apps/api/src/modules/chat/board-search.ts)本人可见的原盘 |
| `GET /s/:sid/boards/:id/bookmark`、`PUT /s/:sid/boards/:id/bookmark` | 读取和更新盘面书签 |
| `GET /matters`、`GET /matters/:id`、`POST /matters/:id` | [事项记录](apps/api/src/modules/chat/journal.ts)的列表、详情与更新 |
| `POST /s/:sid/share/preview` | 发送 `ShareScopeDto`，返回 `view` 和 `digest` |
| `POST /s/:sid/share` | 发送 `{ scope, digest }`，使用预览时的范围和摘要，获取 `share_url_path` |
| `GET /s/:sid/shares`、`DELETE /s/:sid/shares/:id` | 列出或撤销本人创建的链接 |

**搜索和收藏**

`GET /s/:sid/boards` 返回 `{ boards }`。用其中的 `source_message_id` 请求单张原盘，响应含 `summary`、`entry` 和可选的 `parent_input`。跨会话查找用 `POST /boards/search`，以下条件都可省略。

```json
{
  "skill": "bazi-paipan",
  "query": "庚辰",
  "bookmarked": true,
  "tag": "子时",
  "from": "2026-12-01",
  "to": "2026-12-31"
}
```

- `skill` 填七种标识之一，查粘贴盘用 `pasted`。日期按北京时间的消息保存日期，两端包含在内。`query` 最多 128 字，按空白分成的各词都需命中。`tag` 最多 24 字。
- 返回 `items` 和可选的 `next`。每批最多扫描 80 条候选，返回最多 20 个匹配。只要有 `next`，即使本页为空也能继续。把整个 `next` 原样作为下一页的 `before`，保留 `at` 的微秒精度及 `id`。
- 收藏前先 `GET /s/:sid/boards/:id/bookmark`，`bookmark` 为 `null` 时用 `PUT` 提交 `{"revision":0,"tags":["子时"],"note":"换日规则"}`。最多 12 个标签、每个 24 字，笔记最多 2,000 字。更新时带最新版本和完整内容。取消时只传 `{"revision":1,"remove":true}`，用实际版本替换 1。临时会话不能收藏。

**事项记录**

`:id` 在 `/matters/:id` 表示一轮成功解读的 `request_id`。普通网页会话中已交付且仍可访问的问答可作为事项。列表仅返回已固定的事项，`page` 从 0 开始，每页 20 条。以下为 `POST /matters/:id` 的三种请求体，限于本人可操作的记录。

| 意图 | 请求体 |
| --- | --- |
| 固定或改名 | `{"action":"pin","title":"复试记录"}`，标题 1–80 字 |
| 追加后续记录 | `{"action":"append","id":"7f02efb5-117a-4a62-b5f9-d98f3eac07ca","content":"已收到通知"}`，先固定，再追加 1–3,000 字。每条更新用独立 UUID，重试保持编号和内容一致 |
| 移除事项 | `{"action":"remove"}`，会移除该事项记录 |

</details>

### 预览并确认分享

先向 `POST /s/:sid/share/preview` 提交范围并检查 `view.messages`。确认后向 `POST /s/:sid/share` 提交 `{ scope, digest }`。`scope` 保持原消息编号和顺序。`follow=true` 时，新增消息会改变预览边界。

<details>
<summary>分享请求体、遮盖规则与快照边界</summary>

以下范围公开一条回答，遮盖常见个人信息，并额外隐藏指定文字。

```json
{
  "message_ids": ["<已交付回复的消息编号>"],
  "include_questions": false,
  "include_charts": false,
  "hide_personal": true,
  "mask_terms": ["示例姓名"],
  "follow": false,
  "days": 7
}
```

1. `message_ids` 选 1–100 条不重复的消息。`mask_terms` 最多 20 个非空词，每个最多 80 字。带隐藏词或开启 `hide_personal` 时不能设置 `include_charts: true`。过滤后至少保留一条消息。
2. 把响应 `view.messages` 作为公开预览交给用户检查。`follow: false` 固定当前内容。`true` 会自动公开后续符合范围的消息，这部分不能提前预览。`days` 只能是数字 1、7 或 30。
3. 用户确认后，向 `POST /s/:sid/share` 传 `{ scope, digest }`。`scope` 是原请求对象，`digest` 由服务端预览返回。不要用公开预览里的 `part-1` 等替代原消息编号。若收到 409，重新预览并再次确认。
4. 成功返回 `link_id`、`share_token`、`share_url_path`、`expires_at` 和 `session`。用**用户站域名**拼接 `share_url_path`。`GET /s/:sid/shares` 管理有效链接，撤销时传链接编号，公开读取才用 `share_token`。
5. 撤销、过期或归档后，`GET /api/chat-sessions/shared/:token` 返回 404。恢复会话不会恢复分享。详见[范围和遮盖实现](apps/api/src/modules/chat/scoped-shares.ts)。

**序号边界**

[`build`](apps/api/src/modules/chat/scoped-shares.ts) 在事务内读取会话的最大 `session_sequence` 作为 `boundary`，按会话序号读取选中消息，再应用提问、盘面和文字遮盖规则。响应中的 `part-1`、`part-2` 等编号按过滤后的顺序分配。确认时服务端重建视图并核对摘要。原始 `message_ids` 的数组顺序参与摘要，重试时也要保留。

| 设置 | 预览和确认之间新增消息 | 公开链接读取范围 |
| --- | --- | --- |
| `follow: false` | 所选内容和范围不变时可继续确认 | 只读确认时的 `snapshot` |
| `follow: true` | `boundary` 变化导致 409，需重做预览 | 读取 `snapshot`，再按相同策略追加 `session_sequence > through_sequence` 的可见消息 |

例如会话已有序号 1–6，只选择第 4 条开启持续分享。保存的边界是 6。第 5、6 条未入选，后续也不会自动补入。第 7 条及之后的新增消息才按策略追加。

每次确认成功都会创建独立链接。`digest` 用于校验预览内容。若确认响应丢失，先查 `GET /s/:sid/shares` 核对有效链接，避免重复创建。该列表只提供管理所需的链接编号、期限和范围等信息。

</details>

[返回目录](#目录)

## 共享执行器

[`agent_requests`](apps/api/src/infrastructure/repositories/agent-requests-repository.ts) 的 `state` 记录执行进度，`outcome` 记录结果。取消、超时和进程中断也需要交付终态消息。结算在交付后执行，`state=completed`、`outcome=success` 和 `charge_state=pending` 可以同时出现。

```mermaid
stateDiagram-v2
    [*] --> queued: admitAgentRequest
    queued --> running: claimTurn
    running --> running: 租约到期后重新领取，epoch 加一
    running --> result_ready: commitResult
    result_ready --> result_ready: 交付租约到期，重新领取结果
    result_ready --> completed: withAgentResultDelivery
    completed --> [*]
```

| 范围 | 限制 | 源码 |
| --- | --- | --- |
| 用户准入 | 最多 2 轮，低余额最多 1 轮，同会话 1 轮 | [admit.ts](apps/api/src/runtime/turns/admit.ts) |
| 请求截止时间 | 自受理起 480 秒，包含排队时间 | [resident-agent.ts](apps/api/src/runtime/resident-agent.ts) |
| 执行与交付 | 执行租约 60 秒，续期 10 秒，交付租约 30 秒 | [queue.ts](apps/api/src/runtime/turns/queue.ts) |
| 单次模型调用 | 首次有效内容 45 秒，流停顿 60 秒，总时限 180 秒 | [model-pool.ts](apps/agent-runtime/src/pi-runtime/model-pool.ts) |
| 排盘线程池 | 每进程最多 2 个计算线程，最多 16 项等待，排队与计算合计 8 秒 | [chart-pool.ts](apps/api/src/modules/chat/chart-pool.ts) |

<a id="受理与调度"></a>

<details>
<summary>受理事务、行锁、唯一约束与队列优先级</summary>

| 提交点 | 事务提交后可见的数据 | 可重复执行的操作 |
| --- | --- | --- |
| 受理 | 请求、用户消息、费用登记、初始占用、可选提交回执 | 按同一个 `submission_id` 查回 `request_id` |
| 领取 | 当前 `execution_id`、`execution_epoch`、`lease_until` | 只有租约失效后允许其他执行器接管 |
| 模型调用登记 | `provider_usage.attempt_status = 'dispatching'`、预算占用、首次尝试时间 | 执行器接管时按首次尝试时间决定是否继续推理 |
| 保存结果 | `result`、`outcome`、`metrics`，状态变为 `result_ready` | 重试交付，复用已保存的结果 |
| 交付 | 最终消息、交付回执、`usageReceipt`，状态变为 `completed` | 重复交付返回已保存的最终消息编号 |
| 结算 | 实扣金额、月度汇总、非零扣款流水、消息计费元数据 | 已结算请求不重复扣款 |

**受理事务**

`POST /api/chat-sessions/s/:sid/messages` 先经 [`normalizeChatSessionMessageBody`](apps/api/src/modules/chat/pasted-board-input.ts) 规范化。提供 `submission_id` 时，[`submitTurnOnce`](apps/api/src/modules/chat/chat-submission.ts) 计算 `SHA-256(JSON.stringify(normalizedInput))`，按 `(user_id, submission_id)` 查询已有提交。相同编号用于不同会话、盘面、问题或费用上限时返回 409。省略编号的提交无法按此键去重。

[`admitAgentRequest`](apps/api/src/infrastructure/repositories/agent-requests-repository.ts) 在同一数据库事务内依次执行以下操作。

1. 设置本事务的 `lock_timeout = '3s'`，锁定用户行。重新取得记忆作用域，校验用户、受众、主体、绑定修订和上下文代次与准备阶段一致。
2. 锁定会话行，确认归属、归档状态、计费模式及在途请求。对模型池设置执行 `FOR SHARE`，核对 `poolRevision`。保存的运行配置排除节点凭据。
3. 取得本轮技能和算法清单。[`freezeTurn`](apps/api/src/runtime/turns/admit.ts) 检查并发与余额，登记提交编号。问题卡答复在这里有条件更新 `turn_questions.answered_by`，校验失败时与本次提交一同回滚。
4. 写入 `agent_requests`，设置 `engine = 'shared'`、`state = 'queued'`，插入 `held = 0` 的 `turn_commitments` 记录并调用 `pg_notify`。登记待结算请求，保存用户消息和符合条件的记忆来源。
5. 提交事务。两个相同编号的并发请求都未命中第一次查询时，由主键约束裁决。未成功受理的一方会再次查询已提交的回执。

会话互斥与提交去重分别由不同的唯一约束实现。 同一用户可以并行使用两个会话。在同一会话内，两个不同的提交编号也不能同时成为在途请求。

| 约束 | 键或谓词 | 作用 |
| --- | --- | --- |
| [`chat_submissions` 主键](apps/api/src/infrastructure/migrations/versions/0108-submissions.ts) | `(user_id, submission_id)` | 用户范围内的提交幂等性 |
| [`shared_session_writer`](apps/api/src/infrastructure/migrations/versions/0116-shared-turns.ts) | `UNIQUE (session_id)`，限定 `engine='shared'` 且状态为 `queued / dispatched / running / result_ready` | 同一会话最多一条在途请求。索引覆盖 `dispatched`，共享执行器直接从 `queued` 领取 |
| [`chat_message_sequence`](apps/api/src/infrastructure/migrations/versions/0118-history-and-sections.ts) | `UNIQUE (session_id, session_sequence)`，限定会话编号非空 | 会话内排序，允许多条消息的时间戳相同 |
| `agent_result_deliveries` 主键 | `request_id` | 同一请求复用一份交付回执 |
| `wallet_one_charge_per_request` | `UNIQUE (request_id)`，限定 `kind='overage_charge'` 且请求编号非空 | 每个请求最多一笔对话扣款 |

**队列调度**

[`claimTurn`](apps/api/src/runtime/turns/queue.ts) 用 `pg_try_advisory_xact_lock(hashtext('letfate:claim'))` 串行化本次容量统计和领取。未取得锁的执行器直接返回。候选行通过 `FOR UPDATE SKIP LOCKED LIMIT 1` 锁定，随后在同一条 SQL 中更新执行编号和租约。事务结束即释放调度锁，模型推理不占用这把锁。

调度涉及三种计数，不能用管理站的单个 `running` 数值代替。

- `live` 为执行租约尚未到期的 `running` 请求数。`heavy` 为其中 `decision.workClass = 'complex'` 的子集。
- `background` 为最近 8 分钟仍在 `dispatching` 的非聊天模型尝试数。
- 用户级准入统计 `turn_commitments` 的行数。已交付、待结算的请求可能仍占用用户并发名额，此时它已经不计入 `live`。

一般请求要求该用户的有效运行数小于 2、`live + background < 8`。复杂请求还要求 `heavy + background < 6`。当前盘面、表单排盘、双盘请求、显式新排盘、粘贴盘文或正文长度超过 1,200 均可触发复杂分类。

取消、超时和已有模型尝试的待接管请求优先处理，仍受单用户有效运行数和 `live < 8` 限制。其后优先选择已等待至少 15 秒的任务。未满 15 秒的候选先按该用户的运行数升序，再将普通任务排在复杂任务之前，最后按 `created_at, request_id` 排序。

[执行器调度循环](apps/api/src/runtime/turns/worker.ts) 优先执行 `takeResult`。每个进程跟踪的执行与交付任务合计最多 10 个，其中活跃执行最多 8 个。交付任务与模型调用使用不同的计数。

</details>

### 故障恢复

执行器接管租约过期的请求时，只有 `first_attempt_at IS NULL` 且未取消、未超时才会重新推理。[`beginAttempt`](apps/api/src/runtime/turns/gateway.ts) 在请求发往模型节点前，将调用登记、预算和首次尝试时间写入同一事务。即使进程恰好在登记后、发送前退出，接管者也会终止本轮，避免向上游重复发送结果未知的请求。

<details>
<summary>租约续期、接管条件与交付事务</summary>

| 故障点 | 持久化证据 | 恢复行为 |
| --- | --- | --- |
| HTTP 受理响应丢失 | `chat_submissions` 已有回执 | 用原提交编号查回执，或原样重试该提交 |
| 执行器退出，尚未登记模型调用 | `running` 租约过期，`first_attempt_at IS NULL` | 如未取消且未超时，重新领取并执行 |
| 执行器退出，已登记模型调用 | `running` 租约过期，`first_attempt_at IS NOT NULL` | 重新领取后结束本轮，无其他终止原因时记为 `interrupted` |
| 交付事务中断 | `result_ready` 且交付租约到期 | 用已提交的 `result` 重新交付 |
| 交付后结算失败 | `completed`、`delivered=true`、`charge_state='pending'` | 按 `usageReceipt` [补结算](#补结算) |
| 浏览器断线或事件丢失 | `request_id`、`execution_epoch`、最终消息 | 获取新票据，按[事件游标](#断线恢复)补读 |

**租约与结果提交**

领取请求时生成新的 `execution_id`，递增 `execution_epoch`，设置 60 秒租约。每 10 秒续期一次。`renewTurn` 还要求没有取消信号且未超过截止时间。续租失败时触发 `AbortController`。

`commitResult` 使用下列条件锁定请求行。条件不成立时返回 `false`，该执行者的结果不会写入。

```sql
WHERE request_id = $1 AND execution_id = $2 AND execution_epoch = $3
  AND state = 'running' AND lease_until > clock_timestamp()
FOR UPDATE
```

取消和截止时间在取得行锁后判定，以便写入明确的终止原因。判定顺序为取消（`user_stop` 或 `withdrawn`）、`timeout`、`invalid_output`、`fact_conflict`、成功、排盘失败及其他执行错误。未结束的调用从 `dispatching` 变为 `unknown`，随后聚合确认的 Token 用量，保存 `result` 并清空执行租约。

**交付事务**

`takeResult` 对 `result_ready` 请求分配 30 秒交付租约。执行者在 [`withAgentResultDelivery`](apps/api/src/infrastructure/repositories/agent-requests-repository.ts) 中锁定请求和交付回执。若已交付，直接复用 `final_message_id`。首次交付调用 [`persistAiChatFinalResult`](apps/api/src/runtime/ai-chat-result-delivery.ts)，写入计费用量回执、日志、用量、最终消息和可选的问题卡。

事务提交时，`delivered=true`、`state='completed'`，同时清空 `agent_requests.input` 和 `agent_requests.result`。完成后读取正文应使用 `agent_result_deliveries.account_id` 与 `final_message_id` 关联 `messages`。`result IS NULL` 在该状态下是正常值。

[`deliverTurn`](apps/api/src/runtime/turns/deliver.ts) 在交付事务之后尝试结算，再发布终态事件。结算异常保留待结算记录，发布失败保留最终消息。两种情况下均可通过数据库恢复已有结果。

</details>

## Agent 运行时

`apps/api` 负责领取请求、管理执行权和持久化结果。`apps/agent-runtime` 在执行器进程内调用 `@earendil-works/pi-agent-core` 的 `runAgentLoop`。两者通过 [`RunSharedTurn`](packages/contracts/src/agent/turn.ts) 连接。

一次提交对应一个 `request_id`。执行器每次领取请求时生成 `execution_id` 并递增 `execution_epoch`。同一次执行可多次请求模型，每次尝试有独立的 `attemptId`。节点切换只更换 `attemptId`，执行器接管则更换 `execution_id`。

<details>
<summary>runSharedTurn 与 TurnHost 的调用时序</summary>

```ts
type RunSharedTurn = (
  turn: TurnRequest,
  host: TurnHost,
) => Promise<ResponseIpcPayload>
```

```mermaid
sequenceDiagram
    participant W as executeTurn
    participant A as runSharedTurn
    participant P as 模型池
    participant H as TurnHost
    participant U as 上游节点
    W->>W: loadRuntime + loadTurnHistory
    W->>A: TurnRequest, TurnHost
    A->>A: 组装工具、固定指令、盘面和历史
    loop 每次模型请求
        A->>P: streamSimple(context)
        P->>P: 估算窗口、选择候选节点
        P->>H: beforeModel(attemptId, node, budget)
        alt 容量不足
            H-->>P: busy
            P->>P: 释放当前节点，尝试下一个
        else 准入成功
            H-->>P: 允许调用，可下调 maxOutput
            P->>U: 流式请求
            U-->>P: 内容、工具调用、用量
            P->>H: afterModel(attemptId, outcome, usage)
            P-->>A: 本次模型响应
        end
        opt 模型请求工具
            A->>H: 按顺序执行已授权操作
            H-->>A: 工具结果
        end
    end
    A-->>W: ResponseIpcPayload
    W->>W: flush → commitResult
```

[`executeTurn`](apps/api/src/runtime/turns/worker.ts) 并行加载运行配置和会话历史。`loadRuntime` 将受理时的节点快照与当前配置逐项匹配，检查节点 ID、修订、模型名、协议、认证方式和地址。只给仍匹配的节点补充凭据。所有节点均失配时，本轮以 `withdrawn` 终止。已受理请求不会自动使用新增节点及其费率。

[`createHost`](apps/api/src/runtime/turns/host.ts) 绑定请求、账号、执行编号和代次。`beforeModel` 负责容量、授权和费用检查，`afterModel` 登记回执。`publish` 发送实时事件，`progress` 将工具状态串行写入 `turn_steps`。`flush` 等待这些步骤写入任务执行完毕，Redis 发布和快照缓存不在这条等待链上。

</details>

### 上下文组成

数据库先按受众、记忆代次和绑定修订筛选已交付的问答，最多查询 64 对，优先保留问题卡与关联原盘。运行时组装指令和工具后，按候选节点的剩余窗口再次裁剪。`estimatedInput` 用于窗口检查，`reserveInput` 用于[费用预算](#单次调用的预算)。

<details>
<summary>历史裁剪、上下文预算公式与验算脚本</summary>

[`runSharedTurn`](apps/agent-runtime/src/shared-turn.ts) 并行准备[原盘与个人设定](apps/agent-runtime/src/pi-runtime/context-layer.ts)和[解读资料候选](#目录和检索)。[`turnInstructions`](apps/agent-runtime/src/pi-runtime/turn-prompt.ts) 拼装固定指令、可用工具、技能目录、请求受理时间和本轮材料。当前用户输入单独作为 `user` 消息传入。问题卡答复编码为 `JSON.stringify({ answers: turn.questionReply })`。

**数据库历史裁剪**

[`loadTurnHistory` 与 `projectHistory`](apps/api/src/runtime/turns/context.ts) 从已交付的问答对重建历史。查询要求请求、用户消息、交付回执和最终消息的归属一致。受众、上下文代次和绑定修订必须与本轮匹配。检索上限为 64 对，顺序如下。

1. 当前请求所回答的问题卡，优先级 2。
2. 与本轮选定或当前盘面关联的问答，优先级 1。
3. 其他问答，优先级 0。同级按请求创建时间倒序取数。

应用层按 JavaScript 字符串长度分配预算 `B = min(16000, floor(contextWindowTokens × 0.3))`。这一阶段的计量单位为 UTF-16 码元。至多保留 16 对完整角色关系的消息。单对目标长度最多为 `max(800, floor(B × 0.42))`，并受剩余预算限制。超长文本按约 65% 头部、35% 尾部截取，最终恢复为时间正序。

剩余候选最多取 10 对生成摘录，每个问题取前 140 个字符，回答取前 160 个字符，合并后最多保留 `min(3000, floor(B × 0.2))` 个字符。摘录由字符串裁剪生成，不发起模型请求。非临时会话按 `(session_id, audience, generation)` 更新 `conversation_summaries`。

**按模型窗口裁剪**

[`fitTurnHistory`](apps/agent-runtime/src/pi-runtime/turn-history.ts) 先计入系统指令、完整工具定义和当前用户输入。对每个候选节点计算剩余空间，选择剩余空间最大的节点作为历史装配的估算基准。

```text
room = contextWindowTokens − maxOutputTokens − estimatedInput − 384
```

候选问答按优先级及新近程度排列。每次加入完整的 `user / assistant` 对，放不下的问答跳过。剩余预算大于 160 时再尝试追加摘录，空间不足时从最早的摘录开始删除。实际出站前模型池会按每个节点的协议重新计算窗口，包括工具返回的新内容。

**估算输入与费用预留**

[`measureContext` 和 `contextBudget`](packages/contracts/src/model-settings/context-size.ts) 使用两种输入量。`estimatedInput` 用于上下文窗口，`reserveInput` 用于费用预算。两者都属于调用前估算。最终计费取自已确认的模型用量。

```text
estimatedInput = ceil(units × factor) + base + messages × perMessage
               + tools × perTool + images

reserveInput   = max(estimatedInput,
                     bytes + images + 256 + 16 × messages + 32 × tools)
```

`bytes` 是计入上下文的文本及序列化参数的 UTF-8 字节数。`units` 按码点类型加权，例如 ASCII 字母为 0.3，数字为 0.4，U+3400 到 U+9FFF 为 1.12。工具定义、工具调用参数和返回内容也参与估算。

| 协议 | `base` | `perMessage` | `perTool` | `factor` |
| --- | ---: | ---: | ---: | ---: |
| `openai-completions` | 80 | 8 | 14 | 1.13 |
| `openai-responses` | 96 | 12 | 18 | 1.15 |
| `anthropic-messages` | 208 | 12 | 22 | 1.22 |
| `google-generative-ai` | 112 | 10 | 16 | 1.20 |

在仓库根目录执行以下最小示例。输入只包含一条消息，不含系统指令和工具，因此结果仅用于验证计算方法。

```bash
pnpm run build:contracts
node --input-type=module <<'NODE'
import { measureContext, contextBudget } from './packages/contracts/dist/model-settings/index.js'
const size = measureContext({ messages: [{ role: 'user', content: '世爻在哪？' }] })
for (const api of ['openai-completions', 'anthropic-messages']) {
  console.log(api, contextBudget(size, api))
}
NODE
```

```text
openai-completions { estimatedInput: 95, reserveInput: 287 }
anthropic-messages { estimatedInput: 228, reserveInput: 287 }
```

示例的 `units` 为 5.98，`bytes` 为 15。两个协议的估算输入不同，但费用预留均由 `15 + 256 + 16 = 287` 决定。

</details>

### 节点选择与故障切换

[`installModelPool`](apps/agent-runtime/src/pi-runtime/model-pool.ts) 在每次模型请求前生成候选顺序。当前解读已有成功节点时，后续工具调用优先复用该节点。其他节点按调整后的权重无放回抽样。对当前历史需要关闭推理模式的备选节点排在其余备选之后。

模型池将首个有效内容交给 Agent 循环后，停止自动切换节点。此时浏览器可能还没有收到正文。带盘请求通常要等到本轮输出通过盘面校验后，才会发布 `assistant_delta`。

<details>
<summary>节点权重、并发上限与冷却时间</summary>

**路由权重**

[健康统计](apps/agent-runtime/src/model-pool-health.ts)从近 30 分钟最新的 2,000 条聊天调用记录中，按节点 ID 和修订聚合。样本排除 `invalid_request`、`context` 和 `content_filter`。单节点配置跳过多节点统计。同一轮内复用首次取得的统计结果。

```text
reliability = (samples − failures + 4) / (samples + 4 + 2 × throttled)
latency     = 1 / (1 + max(0, firstMs − 1000) / 3500 × min(1, samples / 5))
pressure    = 1 / (1 + 0.25 × pending + 0.5 × consecutive)
factor      = clamp(reliability × latency × pressure, 0.05, 1)
weight      = configuredWeight × factor × windowFactor
```

`samples` 仅统计成功和失败，`throttled` 统计限流及过载失败。`firstMs` 是成功尝试首段内容耗时的离散 P75，缺失时 `latency = 1`。`pending` 为近 8 分钟仍在调用的次数，`consecutive` 取该节点的连续失败数。没有统计样本对象时 `factor = 1`。预计输入与预留输出之和超过窗口的 90% 时，`windowFactor = 0.65`，否则为 1。超过完整窗口的节点会在申请调用前跳过。

**节点容量与冷却**

[`checkCapacity`](apps/api/src/modules/billing/model-attempts.ts) 在数据库事务中持有 `letfate:provider-capacity` 对应的 advisory lock，统计最近 8 分钟的 `dispatching` 记录。模型配置 ID、非空凭据引用、上游地址主机段三者中任一相同，均计入该节点的占用。未配置自定义地址时，主机段回退到协议名。

- 前台调用在节点占用达到 8 时返回 `busy`。
- 后台任务还要求节点占用小于 6、全站后台调用少于 2，且前台排队与有效运行数加后台占用小于 6。
- 进入冷却的节点暂不接收调用。计入节点故障的连续失败依次触发 30、60、120、240、300 秒冷却，之后保持 300 秒。冷却结束时的探测占用最长 200 秒。健康状态更新校验配置修订、健康代次和探测标识。

**自动重试的截止点**

模型池先缓冲尚未产生有效内容的事件。首次非空增量、`toolcall_end` 或含内容的 `text_end / thinking_end` 会使内部 `published` 变为真。Agent 循环此时已经收到内容，浏览器可能仍在等待盘面校验。

只有已登记尝试、仍处于供应商调用阶段、未被取消、错误可重试且 `published=false` 时，才继续尝试其他节点。已发布内容后发生的错误直接结束本次模型请求，避免把不同节点的输出拼接成同一条消息。

首段内容时限 45 秒，进入发布阶段后的空闲时限 60 秒，单次调用总时限 180 秒。每次读取流事件时取总截止时间与当前阶段截止时间中较早者。整轮仍受请求受理时设置的 480 秒限制。

</details>

<a id="工具与盘面校验"></a>

<details>
<summary>工具权限、原盘分页、图形消息与输出校验</summary>

`runAgentLoop` 使用 `toolExecution: 'sequential'`。每次调用前，运行时检查取消信号和本轮是否已提交问题卡。[`createPiCustomTools`](apps/agent-runtime/src/pi-runtime/tools.ts) 创建普通工具，`createQuestionTool` 单独创建 `ask_user`。两者都经 [`allowTurnTool`](apps/agent-runtime/src/shared-turn.ts) 过滤。

| 条件 | 运行时行为 |
| --- | --- |
| `chartMode = 'read'`、用户已选原盘或输入为粘贴盘文 | 不暴露 `create_paipan`。服务端在写入前独立校验原盘约束 |
| 已有 `formChart` | 创建时使用已校验的表单参数，模型无法通过重新传参改变盘面 |
| 已选原盘、粘贴盘文或已填写完整排盘表单 | 不暴露 `ask_user`。本轮已起盘后也拒绝再次补问 |
| `memoryAction` 为 `remember / update / forget` | 对相应写工具逐项授权，仍受记忆作用域和访问策略约束 |
| 资料已被撤下或访问代次变化 | 检索、读取和下一次模型调用前重新核验，防止继续发送失效资料 |

**读取原盘**

[`get_session_board`](apps/agent-runtime/src/pi-runtime/tools/session-board-tool.ts) 面向当前请求可见的盘面集合。`mode = "list"` 每页返回 12 张盘的摘要。`mode = "detail"` 依次按 `index`、`sourceMessageId`、`skill` 选择单张盘。只指定盘种时优先使用该盘种的当前盘。`page` 和 `index` 均从 1 起算。

长盘面的 `promptText` 每页最多 4,000 个 UTF-16 码元，序列化后的 `artifactData` 每页最多 3,000 个码元。总页数取两者页数的较大值。出现 `artifactData.jsonPage` 时，必须按 `nextPage` 收集并拼接片段后再解析 JSON。工具分页与 [HTTP 原盘详情](#原盘与分享)的响应格式不同。

**图形消息**

[`render_visualization`](apps/agent-runtime/src/pi-runtime/tools/visualization-tool.ts) 输入为 `{ type, title, summary, spec }`。标题和说明分别限制为 120、1,200 个字符。`spec` 按 [`type` 对应的契约](packages/contracts/src/visualization/index.ts)校验。

| `type` | `spec` | 服务端检查 |
| --- | --- | --- |
| `mermaid` | 最多 16,000 字符的源码 | 限制图类型与指令，通过[独立线程](apps/api/src/modules/chat/visualization-parser.ts)解析，限时 4 秒 |
| `svg` | 静态 SVG 字符串 | [解析器](packages/contracts/src/visualization/svg.ts)检查元素、属性、尺寸及图内引用 |
| `vega-lite` | JSON 对象，内联数据最多 1,000 行，最多 12 个图层 | 执行 Schema 校验，编译为 Vega 后再次解析 |

[写入服务](apps/api/src/modules/chat/conversation-visualization-service.ts) 在活动请求事务中保存 `kind = 'visualization_result'` 的消息，并写入 `conversation_actions`。工具返回 `id`、`summary` 和 `reference`，模型在正文独立段落插入 `reference`。读取时只解析同账号、同会话且未删除的图形消息。示例见[图形持久化测试](apps/api/tests/modules/chat/conversation-visualization-postgres.integration.test.ts)。

**重复读取与终止条件**

[`turnReads`](apps/agent-runtime/src/pi-runtime/turn-reads.ts) 在单次执行内记录成功读取的键。重复读取只返回 `reused` 标记和提示，减少同一正文反复进入上下文。键不跨请求复用。

| 工具 | 去重键中的主要字段 |
| --- | --- |
| `read` | `path`、`offset`，偏移默认 1 |
| `grep` | `path`、`query`、`page`，页码默认 1 |
| `create_paipan` 的 `catalog` 操作 | 盘种标识 |
| `get_session_board` | 本轮已生成盘的消息编号列表、模式、页码、索引、目标消息编号和盘种。新盘加入后列表键随之变化 |

一批非空工具结果全部为 `reused`，连续两批后结束检索。连续五批没有 `new` 结果也会结束检索。正常收尾时移除工具，[`answerMessages`](apps/agent-runtime/src/pi-runtime/answer.ts) 保留历史问答，把本轮新增工具结果与用户输入组合成最后一次回答请求。已成功提交问题卡时直接结束该轮。

**正文发布与盘面校验**

[`turnEvents`](apps/agent-runtime/src/shared-turn.ts) 将模型事件转换为站内事件。`thinking_delta` 仅驱动 `consider_answer` 的开始和结束状态。模型返回的内部工具标记由 [`publicTextStream`](packages/contracts/src/chat/model-output.ts) 检查。

有结构化原盘，或本轮要求创建的盘面尚未齐备时，运行时暂存正文至 `turn_end`。若该轮仍含工具调用、缺少所需盘面或检测出事实冲突，则不发布该段文字。这解释了带盘请求中 `first_content_ms` 很短而 `firstAnswerMs` 较长的情况。

[`checkChartClaims`](packages/contracts/src/chat/fact-check.ts) 仅核对能识别并绑定到系统原盘的断言。单盘按 `boardMessageId` 关联，双盘按 `boardMessageIds` 与句首的「甲盘」「乙盘」关联。规则覆盖部分卦名、动爻、世应、宫位、干支及三传表述。未绑定的文本、粘贴盘文、假设句和部分引用内容不会参与校验。该检查不判断解释性结论。

| 结果码 | 触发条件 |
| --- | --- |
| `invalid_output` | 公开正文含内部协议标记或流式输出校验失败 |
| `fact_conflict` | 已识别的盘面事实与关联原盘冲突 |
| `invalid_chart` | 请求要求新建盘面但结果缺失，或创建失败且没有可交付的问题卡 |

</details>

## 解读技能

管理站 `/skills/` 区分排盘技能和解读技能。排盘技能对应内置 TypeScript 算法，开关控制手动排盘和对话排盘的可用范围。解读技能是按修订存储的文本文件集合，发布后进入对话执行器的资料目录。

[草稿和发布](apps/api/src/infrastructure/repositories/platform-skills-repository.ts)使用两个独立的内容修订指针。`storage.current_revision_id` 指向最新草稿，`released_revision_id` 指向新请求可以读取的修订。管理站「调用与版本」分别标为「当前草稿」和「使用中」。

<details>
<summary>技能文件、管理接口、试读与发布</summary>

**文件与目录**

| 项目 | 约束 |
| --- | --- |
| 名称 | 去除首尾空白后 1–80 个字符 |
| 入口 | 根目录包含非空的 `SKILL.md` |
| 文件 | 最多 50 个，单文件最多 100,000 字符，合计最多 500,000 字符 |
| 路径 | UTF-8 相对路径，以 `/` 分隔。禁止绝对路径、反斜线、隐藏路径段、重复路径和指定的构建目录 |
| 正文 | UTF-8 文本，不含 NUL。用于主题检索的正文采用 Markdown |

文件限制见 [`SKILL_LIMITS`](apps/api/src/modules/system/runtime-policy.ts) 和[上传校验](apps/api/src/modules/skills/validate-files.ts)。[内容规范化](packages/contracts/src/skills/content.ts)校验扩展名、规范化根目录文件名，按路径排序后计算校验值。

**目录示例**

```text
liuyao-reading/
├── SKILL.md
└── notes/
    └── lines.md
```

`SKILL.md`

```markdown
# 六爻读盘

适用于六爻原盘的世应定位和动爻识别。
按[读盘顺序](notes/lines.md)核对本卦标记和爻码。
```

`notes/lines.md`

```markdown
# 读盘顺序

## 世应
按本卦「世」「应」标记定位。自下向上编号，初爻为 1，上爻为 6。

## 动爻
按初爻到上爻读取六位爻码。6 为老阴，9 为老阳，两者均动。
爻码 688878 的第一位为 6，表示初爻动。
```

单文件技能可直接编辑 `SKILL.md`。多文件技能在「解读技能 → 新建解读技能 → 导入文件夹」中选择 `liuyao-reading/`。导入替换编辑区内的全部文件，点击「保存草稿」后写入 PostgreSQL。

**技能管理接口**

前缀为 `/api/admin/skills`。创建草稿使用 `POST /drafts`，请求体示例为以下两个文件。

```json
{
  "name": "六爻读盘",
  "files": [
    { "path": "SKILL.md", "content": "# 六爻读盘\n\n核对世应和动爻。见 [读盘顺序](notes/lines.md)。" },
    { "path": "notes/lines.md", "content": "# 读盘顺序\n\n先看本卦，再从初爻向上数。6 和 9 为动爻。" }
  ]
}
```

| 方法与路径 | 参数和返回值 |
| --- | --- |
| `GET /custom/:id` | 读取技能详情、文件列表、修订列表和在用版本 |
| `POST /drafts` | 创建或更新草稿。更新提交完整的 `name`、`files` 和 `existing: { id, baseRevision }`。`baseRevision` 取当前草稿编号 |
| `GET /custom/:id/activity` | 读取目录版本、`files`、`opened`、`fileReads` 和最近 25 条 `reads` |
| `PUT /custom/:id/routing` | 采用[目录字段](#目录和检索)。`revision` 为目录整数版本 |
| `POST /custom/:id/preview` | `revision` 为内容修订编号，其余字段见试读参数表 |
| `PUT /custom/:id/release` | `revision_id` 取当前草稿编号，传 `null` 停用 |
| `POST /custom/:id/rollback` | `revision` 为目标修订编号，`expected` 为操作前的 `released_revision_id` |
| `DELETE /custom/:id` | 请求体中携带当前草稿的 `revision_id`，移入回收站 |
| `GET /trash`、`POST /custom/:id/restore` | 查询或恢复回收站内的技能，恢复后需单独启用 |

HTTP 400 表示文件、路径或字段校验失败。409 表示修订冲突、目录设置已更新或存在同目录名的在用技能。试读时找不到修订或参考文件返回 404，模型调用未完成返回 422。路由实现见[草稿与发布](apps/api/src/interfaces/http/admin-skills-routes.ts)及[试读与目录](apps/api/src/interfaces/http/admin-agent-routes.ts)。

**试读**

`POST /api/admin/skills/custom/:id/preview` 由站长调用。`revision` 填已保存的内容修订编号，`question` 为试读问题。试读的供应商用量计入站点，不写入个人会话、记忆或钱包。

| `mode` | 输入范围 | 响应与限制 |
| --- | --- | --- |
| [`quick`](apps/api/src/modules/agent/owner-service.ts)（默认） | 主节点读取 `SKILL.md` 和 `reference` 指定的一个可选文件，不调用排盘工具 | `text`、`usage`、`truncated`、`revision`。资料最多截取 40,000 字符，受上下文窗口限制。调用时限 75 秒 |
| [`replay`](apps/api/src/modules/agent/replay.ts) | 将草稿加入独立对话的候选目录，执行实际工具选择与排盘 | 记录模型调用和查阅文件。资料可能未被选中。路由传入 180 秒超时信号 |

文件编辑区的「预览」仅渲染文档。发起模型调用的入口为「试读草稿 → 快速试读」和「试读草稿 → 对话回放」。

| 操作 | 当前草稿 | 使用中 |
| --- | --- | --- |
| 新建并保存 A | A | 无 |
| 启用 A | A | A |
| 保存 B | B | A |
| 应用新版 | B | B |
| 对 A 执行「使用此版」 | B | A |
| 停用或移入回收站 | B | 无 |
| 从回收站恢复 | B | 无 |

回退使用 `WHERE p.revision_id = expected` 检查并发更新。成功后保留当前草稿。上表从 B 回退到 A 后，再次执行「应用新版」会发布 B。

**在途请求的版本选择**

[请求受理](#受理与调度)将 `id`、`revision`、`checksum` 和 `generation` 写入 `agent_requests.input.capabilities.skills`。[`skillDocuments`](apps/api/src/runtime/turns/host.ts) 用 `generation` 核对当前发布授权，再按请求中的 `revision`、`checksum` 读取文件。

- 更新在用修订或回退会保留同一 `generation`。请求在 A 发布期间受理，即使执行前已发布 B，仍按 A 的校验值读取。新请求使用 B。
- 停用或移入回收站会删除发布记录。`withdrawRelease` 为已选择该资料或有读取记录的相关排队、运行中请求写入取消时间并发送停止通知。后续[模型调用前的检查](apps/api/src/runtime/turns/gateway.ts)也会核对已使用资料的授权。
- 重新启用会创建新的 `generation`。即使内容修订号和校验值相同，原有请求也不能凭此前授权继续读取。

</details>

<a id="目录和检索"></a>

<details>
<summary>目录配置、检索权重、分页与读取权限</summary>

目录设置与正文修订分别保存。`GET /api/admin/skills/custom/:id/activity` 返回目录配置、索引文件数、查阅次数与最近的读取记录。

| 字段 | 类型及约束 | 含义 |
| --- | --- | --- |
| `scope` | string，最多 350 字符 | 目录简介。为空时使用技能描述 |
| `chart` | string，可选 | 盘种标识，如 `iching-paipan` |
| `aliases` | string[]，最多 12 项，每项 2–48 字符 | 流派别名 |
| `isDefault` | boolean，可选 | 同一盘种的默认标记。为真时须指定 `chart`，原默认项会取消标记 |
| `priority` | integer，0–100 | 同盘种内按数值降序排列 |
| `revision` | integer | 目录设置的并发控制版本，首次为 0 |

[`runSharedTurn`](apps/agent-runtime/src/shared-turn.ts) 根据本轮技能清单分配 `K1`、`K2` 等目录编号。`K2/notes/lines.md` 指向本轮清单第 2 项的文件。跨请求记录引用时应使用 `skill_id`、`revision_id` 和 `path`，目录编号会随候选顺序变化。

**主题匹配与排序**

[`createSkillSearch`](apps/agent-runtime/src/pi-runtime/tools/skill-search.ts) 在首次模型调用前执行 `suggest`。查询和正文先做 Unicode NFKC 规范化并转成小写。只搜索清单中可读的 `.md` 文件，跳过文件开头的 YAML front matter。候选词按子串匹配，同一个词由多条规则引入时保留最高权重。

| 命中来源 | 权重 | 示例 |
| --- | ---: | --- |
| 跨资料 `grep` 显式传入的词 | 8 | `query="回款 尾款"` 中的两个词 |
| 问题中的细分主题词 | 7 | 「什么时候回款」中的「回款」 |
| 同一细分主题的扩展词 | 5 | 「回款」扩展出的「货款」「尾款」 |
| 问题中的大类主题词及其同组词 | 6 / 3 | 「财运」权重 6，同组「求财」权重 3 |
| 大类与细分主题之间的扩展词 | 1 | 「财运」扩展出的「收入」「回款」 |

自动检索没有可扩展词时直接返回，不加载正文。对命中的文件，记 `T` 为一级标题的最高词权重，`H` 为其余标题的最高词权重。每个非一级标题的命中行计算行分，取最大值 `L`。相同词在同一行出现多次只计一次。

```text
行分 = 5 × 行内最高权重 + min(行内权重之和, 14) + 标题加分 + 首段加分
文件分 = (T > 0 ? 35 + 12 × T : 0) + 11 × H + L
       + min(命中行数, 12) + min(命中词数, 10)
       + 盘种加分 − 目录扣分
```

二级及以下标题加 5 分。前八行中长度超过 20 的非标题行加 9 分。资料配置的 `chart` 与已选或当前盘面一致时加 200 分。文件名为 `SKILL.md`、`index.md` 或 `glossary.md` 时扣 35 分。先按文件分降序，再按目录路径 `localeCompare` 排序。

例如只有一行 `# 回款` 的普通文件，自动检索「什么时候回款」时，`T = 7`、`H = L = 0`，基础分为 `35 + 12 × 7 + 1 + 1 = 121`。命中同盘种时得 321 分，若该行位于同盘种的 `SKILL.md` 则为 286 分。

**检索、片段与正文读取**

| 操作 | 返回范围 |
| --- | --- |
| 自动 `suggest` | 每份资料取最高分文件，最多 12 份。上下文预算 1,800 个 UTF-16 码元，其中 48 个留给末尾提示。仅一级标题命中或 `H ≥ 3` 时附正文片段 |
| `grep({query, page})` | 跨资料检索，按文件分页，每页 24 项，`page` 从 1 开始。`query` 为 1–100 个字符 |
| `grep({query, path: "K1/SKILL.md"})` | 已读入口后，在该份资料内按原文查找，忽略大小写。按路径返回至多 12 个文件，每个文件最多 240 个字符 |
| `read({path, offset})` | 从 1 开始，每次最多读取 16,000 个 UTF-16 码元。长文件返回下一段的 `offset` |

[`officialKnowledgeTools`](apps/agent-runtime/src/pi-runtime/tools/official-knowledge.ts) 允许直接读取检索结果中已展示的精确文件路径。要读取同目录下未展示的文件，先打开该份资料的 `SKILL.md`。跨资料检索展示过的技能会加入本轮依赖集合，实际打开的文件另记入 `agent_skill_reads`。两者的统计口径不同。相关用例见[资料查阅测试](apps/agent-runtime/tests/official-knowledge.test.ts)。

</details>

## 跨会话记忆

自动记忆默认关闭。启用后，后台整理符合条件的用户原话。会话历史、手动维护的个人设定和跨会话记忆分别存储。`skip_memory: true` 仅跳过当前请求，临时会话不读写长期记忆或个人设定。

<details>
<summary>记忆管理接口与引用失效示例</summary>

**HTTP 请求与字段**

[用户记忆路由](apps/api/src/interfaces/http/memory-routes.ts)使用 `/api/memory` 前缀，要求登录。更新时携带最近读取的 `revision`。遇到 409，重新加载后核对变化。

| 方法与相对路径 | 关键字段 |
| --- | --- |
| `GET /settings`、`PATCH /settings` | `revision` 及要更新的 `learning_enabled`、`recall_enabled`、`chat_editing_enabled` |
| `GET /`、`POST /` | 列表可按 `q`、`subject_id`、`scope_id`、`kind`、`status`、`cursor`、`limit` 查询。手动新建传 `content`，可附 `kind` 和 `subject_id` |
| `PATCH /:id`、`DELETE /:id?revision=…` | 修改传 `content` 和 `revision`。遗忘使用查询参数传版本 |
| `GET /:id/evidence`、`POST /sources/:id/exclude` | 查证据或排除指定的来源 ID |
| `GET /turns/:id` | 查指定轮次的记忆记录 |
| `GET /sessions`、`PATCH /sessions/:id` | 读取或更新会话的 `learning_enabled` 和 `revision` |
| `GET /scopes`、`PATCH /scopes/:id/binding` | 核对主体、资料共享和绑定版本。约束见[范围管理](apps/api/src/modules/memory/scope-management.ts) |
| `GET /status`、`POST /backfill` | 查看进度或提交历史整理范围。可指定 `session_ids`、`scope_ids`、`client_id`、`from` 和 `to` |
| `POST /jobs/:id/pause`、`POST /jobs/:id/resume` | 暂停或继续可管理的任务 |
| `POST /clear` | 默认 `reset_context: false`。传 `true` 还会重置会话上下文代次并请求取消在途任务 |

[站长接口](apps/api/src/interfaces/http/admin-memory-routes.ts)提供 `GET /api/admin/memory`、`PUT /api/admin/memory/policy` 和 `POST /api/admin/memory/jobs/:id/retry`。处理记忆问题时用请求编号、任务状态、错误码和匿名统计定位，不在工单中粘贴用户原文。

**字段约束**

| 字段 | 取值 |
| --- | --- |
| `kind` | `fact`、`preference`、`event`、`plan`、`decision` |
| `status` | `active`、`superseded`、`disputed`、`forgotten`、`all` |
| `q`、`content` | 搜索词最多 2,000 字符，条目正文 1–12,000 字符 |
| `limit`、`cursor` | 条目列表每页最多 100 条，会话列表最多 200 条。游标长度不超过 2,048 字符 |
| `revision` | 正整数。条目、个人设置、会话设置和绑定关系分别维护版本 |
| `session_ids`、`scope_ids` | 历史整理的可选筛选条件。每组 1–1,000 个不重复的标识符 |
| `from`、`to` | 带时区的日期时间，起点不得晚于终点 |

`GET /api/memory/settings` 返回三个开关、`revision` 和 `epoch`。`PATCH` 请求必须携带当前 `revision` 和至少一个开关。以下示例仅在读取到 `revision=3` 时适用。

```json
{
  "revision": 3,
  "learning_enabled": false,
  "recall_enabled": false,
  "chat_editing_enabled": false
}
```

参数无效返回 400 和 `code: "MEMORY.INVALID"`。并发更新冲突返回 409，客户端需重新读取相应资源。`GET /api/memory/status` 提供 `pending_jobs`、`failed_jobs`、`active_items`、`indexed_items` 和 `recent_jobs`。

**关闭、遗忘和清空**

会话上下文来自当前会话中已交付的消息和原盘。跨会话记忆、用户手工维护的个人设定和会话历史分别存储，使用独立的权限与生命周期。

| 数据 | 配置入口 | 生效范围 |
| --- | --- | --- |
| 自动记忆 | `/memory/` | 用户默认关闭。启用后，后台任务整理符合条件的普通对话，模型按授权召回相关条目 |
| 手工记忆 | `/memory/` | 支持添加、修改、查看来源和遗忘。修改条目不改写消息原文 |
| 个人设定 | `/persona/` | 用户维护的固定资料和表达偏好，适用于后续普通对话 |
| 临时会话 | 新建「临时对话」 | 禁用跨会话召回、自动整理、记忆工具和个人设定。仍保留会话历史和费用记录 |

- **关闭自动记忆**会停止后续整理和自动引用，同时关闭聊天中的记忆编辑权限，取消个人尚未完成的整理任务。已保存内容仍可以查看。再次开启不会自动导入关闭期间的全部历史。
- **排除来源**会阻止该来源继续提供记忆依据。查看来源时只展示仍可访问、修订一致的原文。已有其他有效证据的条目可能继续保留。
- **遗忘条目**会撤销相关证据和检索记录。原对话里已经说过的内容仍可能出现在当前会话上下文里。需要脱离这段上下文时，新开一条临时对话。
- **清空记忆**会推进记忆代次，停止旧任务，移除索引并撤销引用。记忆页面使用 `reset_context: false`，保留个人设定和聊天记录。`/api/billing/reset` 属于范围更大的数据重置操作，其中 `memories` 还会清除 Soul。

已经发送给模型的上下文无法通过后续设置收回。手动分享前请再次检查[公开范围](#预览并确认分享)。

**按请求验证引用失效**

下表记录隔离环境中同一测试账号的请求结果。初始 `revision = 1`，三个开关均为 `false`。两次提问分别使用新建的普通会话和相同问题，模型使用本地模拟服务。

| 操作 | 观察结果 |
| --- | --- |
| `PATCH /settings` 传 `{"revision":1,"learning_enabled":true,"chat_editing_enabled":false}` | `revision = 2`，省略的 `recall_enabled` 随本次 `learning_enabled` 变为 `true` |
| 仍用 `revision = 1` 修改设置 | 409，`code = "MEMORY.CONFLICT"` |
| `POST /` 写入一条 `preference`，再发送普通问题 | `GET /turns/:request_id` 返回一个 `item` 摘录，编号与手工创建的条目相同 |
| 第二轮传 `skip_memory: true` | 该轮返回 `{"excerpts":[]}` |
| 用条目自己的 `revision` 遗忘该条目，重新查询第一轮引用 | 第一轮也返回 `{"excerpts":[]}`。已交付消息保持原文 |

[数据库集成测试](apps/api/tests/modules/memory/memory-postgres.integration.test.ts)另覆盖多条证据、同一来源部分遗忘、主体隔离和临时会话。[后台任务测试](apps/api/tests/modules/memory/memory-worker-postgres.integration.test.ts)覆盖工作进程与数据库之间的状态变更。

</details>

<details>
<summary>召回排序、证据校验、上下文预算与后台任务</summary>

[`installManagedMemoryProjection`](apps/agent-runtime/src/pi-runtime/memory-context.ts) 在模型请求前读取记忆。运行时从工具结果中提取至多 100 个引用，连同当前问题的前 2,000 个字符发送给 API。引用标识对象及其修订，正文由 API 在读取时解析。

**权限快照**

[`activeRequest`](apps/api/src/modules/memory/service.ts) 要求请求仍在运行，执行编号及租约有效，所属会话未归档且为普通会话。读取结果还需通过三组互相独立的版本检查。

| 值 | 核对对象 | 失效条件 |
| --- | --- | --- |
| `epoch` | 根作用域、条目、来源和任务 | 清空记忆后根作用域代次递增 |
| `contextAudience`、`contextGeneration` | 当前会话的 `pi_session_contexts` 和 `chat_sessions.memory_context_generation` | 受众改变或上下文被重置 |
| `bindingRevision`、`revision` | 说话人和资料共享的绑定、被引用的具体对象 | 绑定变更或对象被修改。两项分别检查 |

[`authorizeMemoryRecall`](apps/api/src/modules/memory/retrieval.ts) 核对站点开关、个人召回开关、当前主体和可读空间。`skip_memory: true` 跳过本轮召回，不修改用户设置。发送下一次模型请求前，[`beginAttempt`](apps/api/src/runtime/turns/gateway.ts) 再次检查根代次、当前绑定、会话上下文，以及启用召回时记录的个人设置和站点控制版本。

**关键词与候选排序**

1. [`memoryQueryTerms`](apps/api/src/modules/memory/domain.ts) 对查询做 NFKC 规范化、转小写，使用 `Intl.Segmenter('zh')` 分词。对连续三个及以上的汉字补充相邻二字组合。去除停用词后最多保留 24 项，再与[主题扩展词](apps/api/src/modules/memory/search-terms.ts)合并去重。
2. `keywordRecall` 在授权范围内对 `memory_index_entries.search_text` 做 `ILIKE ANY` 匹配。按命中的查询词数量降序、索引更新时间降序取前 120 个片段，排除当前会话的原文来源。
3. 应用层对每个命中词加 `1 + min(词长, 8) / 8` 分。若长度至少为 2 的完整查询也命中，另加 4 分。相同 `(object_kind, object_id, object_revision)` 只保留最高分的片段，最后按得分降序截取。

`recall_max_results` 限制一次关键词检索的结果数。它同时决定自动准备时各组候选的大小。按默认值 12，`prepareMemory` 依次尝试前 12 条核心记忆、关键词命中、最多 6 条其他会话尚未整理的近期原话、最近 36 个显式引用（从新到旧）及剩余核心记忆。核心候选共取至多 48 条，优先保留固定事实键，再依次考虑事实、偏好、决定、计划和事件。

**引用解析与上下文预算**

- `item` 必须仍为 `active`，满足归属、主体、修订、代次和排除条件，且 `assertion_type` 不能是 `inferred`。自动条目还需至少一条未撤销的证据，其来源修订和内容摘要与当前来源一致，引用文字仍存在。
- `source` 重新读取当前来源，跳过助手消息。只能读取受限证据时，仅保留已授权且起止位置与原文一致的引文。一个片段最多 400 个 UTF-16 码元，续读位置见 `nextReference`。
- `hydrateCandidates` 按对象类型、编号、修订、偏移和长度去重。对序列化后的每条摘录，用 `非 ASCII 码点数 + ceil(ASCII 码点数 / 3)` 估算开销。不可读取的条目跳过，下一条将超过总预算时停止装配。两种情况均可得到 `partial`。

运行时接受 `ready` 和 `partial` 结果。自动摘录放在最近一条用户输入之前，有对应读取工具的摘录放回该工具的结果中。`disabled` 或 `unavailable` 不提供本次摘录。成功交付时 `metadata.memory_references` 最多记录 100 个引用。[按请求查看来源](apps/api/src/modules/memory/references.ts)会重新鉴权，并按保存的修订读取仍可见的摘录。

**写入与后台整理**

在对话中写入记忆需要显式授权 `memory_action`。`remember` 只能引用本轮用户消息。执行器将操作参数规范化后生成调用键。[`executeMemoryOperation`](apps/api/src/modules/memory/service.ts) 在事务中锁定记忆根和活动请求，按 `(request_id, tool_call_id)` 查询 `memory_tool_results`。相同操作重试复用回执，同一请求再次执行不同的写操作返回 `MEMORY.ACTION_USED`。

管理站 `/system/memory/` 的总开关和用户个人开关分别生效。站长可以暂停全站整理和召回，查看来源统计、近期变更、供应商确认的用量及失败任务。站点恢复后仍按个人设置处理。今日整理用量按 UTC 统计。召回次数只能说明资料曾被取出。

[普通对话的权限范围](apps/api/src/modules/memory/repository.ts)在受理时确定。自动整理以用户原话为依据，过滤临时选项、单纯的排盘参数、第三方信息和缺少依据的推断。历史整理需要显式发起。使用完整后端启动记忆工作进程，`dev:light` 不会持续处理这些任务。

[默认策略](packages/contracts/src/memory/index.ts)中的资源限制如下。实际可返回的记忆内容还受本轮上下文预算约束。

| 字段 | 默认值 |
| --- | ---: |
| `worker_concurrency` | 2 |
| `job_timeout_ms` | 45,000 |
| `max_attempts` | 3 |
| `extraction_input_tokens` / `extraction_output_tokens` | 8,000 / 2,000 |
| `recall_max_results` | 12 |
| `recall_token_budget` | 6,000 |
| `recall_timeout_ms` | 2,000 |
| `recent_source_limit` | 6 |
| `daily_token_budget` | 1,000,000 |
| `backfill_batch_size` | 40 |

[`claimMemoryJobs`](apps/api/src/modules/memory/jobs.ts) 先按各账号上次领取时间选择候选，再按每个账号的任务顺序交错领取。新增来源提取优先于历史回填提取，其后为其他任务。领取使用 `SKIP LOCKED`，生成 `lease_token` 并递增尝试次数。租约长度为 `job_timeout_ms + 15000`，默认 60 秒。

任务写回前在同一事务内检查租约、站点开关、作用域代次、来源修订和绑定。清空记忆会取消待处理、运行中、暂停及失败的任务并清除租约。即使模型已经返回，失去租约的任务也无法提交条目。[后台模型预算](apps/api/src/modules/memory/budget.ts)按 UTC 日期和用途登记，独立于[用户对话结算](#计费与结算)。

</details>

## 计费与结算

用户计费以 `request_id` 为单位。一次请求可包含多次模型调用。`provider_usage` 逐次记录上游调用，`billing_request_reservations` 记录请求结算状态，`wallet_transactions` 记录实际余额变化。

手动预览、提交预览、读取和回放原盘不调用模型。普通消息、粘贴盘文解读和问题卡答复分别提交独立请求。技能试读和记忆整理记录供应商用量，不计入用户对话扣款。

输入与输出分别按每百万 Token 定价。`max_charge_coins` 可将单轮费用限制在 0.01–1,000,000 积分，最多两位小数。调用前的费用占用以单次尝试为单位，向上取整至 0.01 积分。结算时按整轮有效用量计费。

### 结算条件

| 执行结果 | 纳入用户计费的调用 |
| --- | --- |
| `success` | `purpose=chat`、`usage_known=true`、`attempt_status=success` |
| `user_stop` | `purpose=chat`、`usage_known=true`，状态为 `success` 或 `cancelled` |
| 系统中断、超时、模型错误、输出校验失败 | 用户免扣，供应商调用记录保留 |

[请求汇总](apps/api/src/runtime/turns/queue.ts)分别求和输入和输出 Token 数。[费率计算](apps/api/src/modules/billing/plans.ts)合并两项费用后四舍五入至 0.01 积分。

```text
原价 = round((输入 Token × 输入单价 + 输出 Token × 输出单价) / 1,000,000, 2)
实扣 = min(原价, 单轮上限, 当前可扣额度)
```

<a id="单次调用的预算"></a>

<details>
<summary>单次调用的费用预算与最大输出量</summary>

| 字段 | 单位 | 来源 |
| --- | --- | --- |
| `input_token_price_per_million_coins` | 积分 / 百万输入 Token | `GET /api/model-settings` 的 `model` |
| `output_token_price_per_million_coins` | 积分 / 百万输出 Token | 同上 |
| `max_charge_coins` | 积分 / 请求 | 发消息时可选，0.01–1,000,000，最多两位小数 |
| `metered_rates.input`、`metered_rates.output` | 积分 / 百万 Token | 本轮消息元数据，使用受理时的费率 |

网页端通过「余额与账单 → 解读费用」设置上限。[`useTurnLimit`](apps/web/features/chat/hooks/use-turn-draft.ts) 使用按用户隔离的 [`sessionStorage`](apps/web/features/chat/hooks/use-chat-draft.ts)。清空并保存后，后续请求省略 `max_charge_coins`。该设置不在账号各设备间同步，也不更改已受理的请求。

[受理事务](#受理与调度)写入 `billing_request_reservations`，初值为 `reserved_coins = 0`、`hold_state = 'none'`、`charge_state = 'pending'`。执行器另写一条 `turn_commitments`，将 `held` 初始化为 0。前者保存费率和结算状态，后者统计本轮在途费用。钱包中的 `reserved_coins` 无法单独反映请求占用。

同一会话同时只允许一个在途请求。单个用户最多并发两轮。可用余额低于 `LOW_BALANCE_CONCURRENCY_THRESHOLD_COINS`（默认 5 积分）时最多一轮。结算允许形成有限欠费，欠费状态下拒绝新的对话请求。具体条件见[准入检查](apps/api/src/runtime/turns/admit.ts)和[钱包实现](apps/api/src/infrastructure/repositories/wallet-repository.ts)。

**调用前**

[`beginAttempt`](apps/api/src/runtime/turns/gateway.ts) 先检查 `estimatedInput + maxOutput` 是否超出节点窗口。费用预算使用较保守的[输入上界估算](#上下文组成)。令 `I = max(estimatedInput, reserveInput)`，`p`、`q` 分别为每百万输入、输出 Token 的单价。

用户设置上限时，先把剩余额度 `R` 换算为 0.01 积分的整数倍。每 0.01 积分对应 10,000 个百万分之一积分。`q > 0` 时按下式下调输出上限。

```text
R = round(100 × maxChargeCoins) − round(100 × held)
A = 10000 × R − I × p
O = min(maxOutput, floor(A / q))
cap = ceil((I × p + O × q) / 10000) / 100
```

`q = 0` 时保留 `O = maxOutput`。`R ≤ 0`、`A < 0`、`O < 1` 或 `cap` 超出剩余额度时返回 `charge_limit`。未设上限时直接用节点的 `maxOutput` 计算 `cap`。仍需通过节点容量和钱包检查。若该用户全部在途占用加本次 `cap` 超过 `availableCoins + MAX_OVERDRAFT_COINS`，则返回 `insufficient_balance`。

例如上限 0.20 积分，已占用 0.06，`I = 10000`，`p = 10`，`q = 20`，`maxOutput = 4096`。此时 `R = 14`，扣除输入预算后 `A = 40000`，最多允许输出 2,000 Token。执行器按 0.14 积分登记本次占用。

容量与预算通过后，同一个事务将 `cap` 加入 `held`，插入 `provider_usage`（`attempt_status = 'dispatching'`、`max_cost = cap`）并首次设置 `agent_requests.first_attempt_at`。调用前被预算拒绝的请求没有对应的模型调用记录。

**收到用量回执**

[模型池](apps/agent-runtime/src/pi-runtime/model-pool.ts)将 `usage.input + usage.cacheRead + usage.cacheWrite` 记为输入，`usage.output` 记为输出，`Boolean(usage.totalTokens)` 写入 `usage_known`。`cache_read_tokens` 是输入的分项，对账时再加一次会重复计量。

`finishAttempt` 按 `id`、`request_id`、`execution_epoch` 更新状态仍为 `dispatching` 或 `unknown` 的记录。只有更新成功时，才用同一 SQL 的 `RETURNING max_cost` 调整本轮占用。

```text
actual = ceil((input × p + output × q) / 10000) / 100
held   = max(0, held − max_cost + actual)
```

上式的 `actual` 只用于已知用量且调用结果非 `failure` 的情况，其余取 0。`max_cost` 保留最初的预算。单次调用按 0.01 积分**向上取整**，请求结算对合并后的费用**四舍五入**。两处金额不必相等。

</details>

<a id="补结算"></a>

<details>
<summary>钱包结算、舍入示例、补结算与对账</summary>

**结算事务**

[`settleUserModelChargeCoins`](apps/api/src/infrastructure/repositories/model-billing-repository.ts) 通过 `SELECT ... FOR UPDATE` 锁定该请求的计费登记。已结算时直接读取现有结果。首次结算依次取得 `billing:settle:<user_id>` 对应的事务级 advisory lock 和用户行锁，再更新月度记录。结算月份取自受理时记录的 UTC 年月 `year_month`。

对于带 `usageReceipt` 的请求，先清除过期赠送积分，汇总该用户**其他请求**的 `held`。未设置单轮上限时，实扣公式中忽略该项。

```text
保护金额 = max(0, reserved_coins) + sum(other_held)
可扣额度 = max(0, purchased_coins + bonus_coins − 保护金额 + MAX_OVERDRAFT_COINS)
```

扣款先消耗即将过期的赠送批次，无到期时间的批次排在最后。余款从充值积分扣除。计费登记中的 `total_overage_cost_coins` 保存原价，`actual_charge_coins` 保存实扣。月度金额累计实扣值。

`charge_state` 变为 `charged` 时，[`turn_charge_receipt` 触发器](apps/api/src/infrastructure/migrations/versions/0117-capability-releases.ts)删除本轮占用行。若删除成功，同一事务回写最终消息的 `raw_charge_coins`、`actual_charge_coins` 和 `billing_status`。免扣保留 `waived`，其他结果标记为 `settled`。仅当实扣大于 0 时写入负数流水。[部分唯一索引](apps/api/src/infrastructure/migrations/versions/0115-independent-ledgers.ts)限制每个请求最多一条 `overage_charge`。

**计算示例**

以输入单价 10、输出单价 20 为例。假设两次调用均成功且已收到用量回执，未触及单轮上限及钱包限制。

| 调用 | 输入 Token | 输出 Token |
| --- | ---: | ---: |
| 第一次 | 8,000 | 500 |
| 第二次 | 12,000 | 1,500 |
| 合计 | 20,000 | 2,000 |

本轮原价为 `(20000 × 10 + 2000 × 20) / 1000000 = 0.24` 积分。钱包只写入一笔 `kind=overage_charge`、`amount_coins=-0.24` 的流水。模型输入可能含历史消息、盘面、工具定义和资料正文。

另一次调用收到 160 输入、30 输出 Token，精确费用为 `0.0022`。该次回执对应的占用为 `0.01`，单独结算时原价和实扣均为 `0.00`。此时 `charge_state = 'charged'`、`billing_status = 'settled'`、`usageReceipt.waived = false`，钱包中没有该请求的扣款流水。

**补结算与对账**

[`deliverTurn`](apps/api/src/runtime/turns/deliver.ts) 在交付事务提交后调用结算函数。此时用户已经可以读到最终消息。若钱包事务失败，`charge_state` 仍为 `pending`，已提交的 `metadata.usageReceipt` 保留在计费登记中。

完整模式启动时立即运行一次[后台巡检](apps/api/src/runtime/billing-sweeper.ts)，之后每 10 分钟运行一次。每批按 `created_at` 升序选取至多 100 条创建超过 5 分钟且符合条件的待结算记录。

| 可用证据 | 处理 |
| --- | --- |
| `metadata.usageReceipt.input` 和 `output` 均为非负安全整数 | 使用回执和受理时保存的费率补结算。免扣回执的两项用量已置零 |
| 回执不可用，存在 `conversation_logs` | 规范化日志用量，`charge_waived` 为真时按零用量处理 |
| 无有效回执及日志，仍有共享请求记录 | 保留待结算状态，检查请求和交付进度 |
| 回执、日志和请求均缺失 | 创建超过 2 小时后按零关账，触发 `billing_reservation_lost` 运维告警 |

管理站「手动对账」对应 [`POST /api/admin/billing/reconcile`](apps/api/src/interfaces/http/admin-billing-routes.ts)。该接口按 `updated_at` 释放 `hold_state = 'held'` 且 `charge_state = 'pending'` 的余额预留，默认阈值为 40 分钟，最小 1 分钟。普通对话使用 `hold_state = 'none'`，此接口不会按其用量补扣。`BILLING_RESERVATION_STALE_MS` 只影响手动释放的默认阈值。

1. 通过 `GET /api/admin/logs/by-request/:requestId` 获取本轮 `outcome`、模型调用、`charge_state` 和 `charged_coins`。
2. 按本轮 `metered_rates` 和有效用量复算原价，核对消息元数据中的 `billing_status`、`raw_charge_coins` 和 `actual_charge_coins`。
3. 按用户查询 `/api/admin/billing/reservations` 与 `/api/admin/billing/wallet-transactions`，在结果中匹配 `request_id`。`charge_state=charged` 表示结算完成。零元结算也使用该状态，只有正实扣才写入扣款流水。
4. 对已交付仍未结算的请求检查 `/api/admin/runtime-status` 的 `unsettled`、后台巡检日志及 [`usageReceipt`](#补结算)。使用 [`inspect-turn.sql`](docs/examples/inspect-turn.sql) 在同一数据库快照核对请求、调用、占用和流水。[查询示例](#按请求排障)给出同一请求在结算前后的输出。

用户实扣、供应商采购凭证和 DeepSeek 人民币估算使用不同数据源。估算与采购核对不会修改用户余额。

| 页面 | 数据口径 |
| --- | --- |
| `/system/rewards/` | 易支付网关、商户参数、单笔限额、通知和返回地址 |
| `/billing/` | 充值订单、钱包流水、计费预留。支付状态与入账状态分开记录 |
| `/billing/costs/` | DeepSeek 人民币估算。按北京时间汇总今日、近 7、30 或 90 天的调用、用途和趋势 |
| `/billing/costs/review/` | 供应商采购核对。按节点版本维护输入和输出采购价，记录缺失用量和人工凭证 |

用户实扣按请求结算，供应商用量按调用记录。技能试读、记忆整理和失败调用也可能产生供应商成本。人民币估算和采购凭证均不修改用户余额。

</details>

<a id="模型与钱包"></a>

<details>
<summary>模型与钱包接口、充值订单及支付回调</summary>

`GET /api/model-settings` 返回当前用户的对话服务和计价参数。`PUT /api/model-settings/confirm-metered` 在用户确认按量计费后接收 `{"session_id":"<会话 ID>"}`。仅更新指定会话，有在途请求时返回 409。

[钱包路由](apps/api/src/interfaces/http/billing-routes.ts)使用 `/api/billing` 前缀。除支付网关通知外都需登录。

| 方法与相对路径 | 用途 |
| --- | --- |
| `GET /`、`GET /usage`、`GET /usage/daily` | 余额与计费概览、用量、每日用量 |
| `GET /transactions` | 流水每页 20 条，用 `before` 继续读取 |
| `GET /recharge/orders`、`GET /recharge/stats` | 充值订单与统计 |
| `POST /recharge/orders` | `amount_coins` 和 `pay_type`，创建订单 |
| `POST /recharge/orders/:tradeId/sync` | 同步指定订单的支付状态 |
| `GET /recharge/notify`、`POST /recharge/notify` | 网关通知，响应 `success` 或 `fail` |
| `POST /reset` | 清除用户数据。`scope` 为 `messages`、`memories` 或 `all`，省略默认 `all`。`memories` 同时清除个人设定 |

| 读取内容 | 关键字段 |
| --- | --- |
| `GET /api/model-settings` | `model` 可能为 `null`。可用时读取 `input_token_price_per_million_coins` 和 `output_token_price_per_million_coins` |
| `GET /api/billing` | `purchased_coins`、`bonus_coins`、`reserved_coins`、`available_coins`、`monthly_tokens_used`、`monthly_charged_coins` |
| `GET /api/billing/usage` | `total_messages`、`total_tokens`、`monthly_messages`，以及累计和今日的输入输出量 |
| `GET /api/billing/usage/daily` | 每日数组。按 `date` 核对 `msg_count`、`input_tokens`、`output_tokens`、`total_tokens` 和 `official_model_charge_coins` |
| `GET /api/billing/transactions` | 返回数组。下一页的 `before` 取末项 `id`。`amount_coins` 带正负号，扣款通过 `request_id` 关联本轮，`reply_session_id` 和 `reply_message_id` 可用于跳转 |
| `GET /api/billing/recharge/orders` | 最近 20 条订单。`trade_id` 是本站订单号，`provider_trade_id` 是渠道订单号。`status` 跟踪支付，`credit_status` 跟踪到账 |
| `GET /api/billing/recharge/stats` | `total_paid_orders`、`total_recharge_coins`、`last_paid_at` |

创建订单会调用站点的支付网关。请求体如 `{"amount_coins":10,"pay_type":"alipay"}`，金额为正数，最多两位小数并符合站点限额。支付方式为 `alipay` 或 `wechat`，输入 `wxpay` 也会归一成 `wechat`。成功返回 `{ order, pay_url }`。未开放支付时为 503。

| 字段 | 含义 |
| --- | --- |
| `balance_source` | `bonus` 赠送、`purchased` 充值、`mixed` 混合。部分流水为空 |
| `request_id` | 对话扣费对应的请求编号 |
| `reply_session_id`、`reply_message_id` | 有可访问的最终回复时，用户站据此生成「查看对应回复」链接 |
| `reply_archived` | 对应会话已归档。恢复会话后可重新定位回复 |

**充值订单**

[充值接口](apps/api/src/modules/billing/recharge-service.ts)分开记录渠道支付状态 `status` 和钱包入账状态 `credit_status`。创建订单返回 `order` 和 `pay_url`。客户端用本站 `trade_id` 查询订单，`provider_trade_id` 用于关联支付渠道。

| `status` | `credit_status` | 含义 |
| --- | --- | --- |
| `pending` | `pending` | 尚未确认付款。用户站「刷新到账」查询原订单 |
| `paid` | `credited` | 支付已确认，积分已入账 |
| `paid` | `reconciliation_required` | 需要人工核对支付回执、账号和流水 |
| `failed` | 以订单记录为准 | 订单失败。有付款凭证时先查原订单 |

`POST /api/billing/recharge/orders/:tradeId/sync` 返回订单当前状态。上游查询失败时可能返回原记录，HTTP 200 不能单独作为入账凭证。异步通知地址和浏览器返回地址见[短信与支付](#环境变量)。

</details>

[返回目录](#目录)

## 管理接口

管理接口使用 `/api/admin` 前缀，所有操作都要求 `x-admin-key`。调用 `POST /verify` 读取 `role`、`scopes`、`home_path`。未配置任何管理密钥时返回 503。

- `owner` 可以访问全部管理模块。
- `user_manager` 可用 `GET /users`、`POST /users`、`GET /users/:id`、`GET /users/:id/transactions`、`GET /users/:id/balance/grants`、`GET /messages` 和 `GET /chat-sessions`。创建用户仅限 `consumer`。

| 配置 | 角色 | 默认入口 |
| --- | --- | --- |
| `MANAGER_KEY` | `owner` | `/overview/` |
| `USER_MANAGER_KEY` | `user_manager` | `/users/` |

管理站开发地址为 [localhost:3002](http://localhost:3002/)。登录状态默认只在当前浏览器会话有效，勾选「记住此设备」后持久保存。管理权限由[路由授权表](apps/api/src/interfaces/http/admin-routes.ts)控制，独立于普通用户账号的角色。

<details>
<summary>管理路由与源码索引</summary>

路径相对于 `/api/admin`。模块名链接到对应路由和输入校验器。

| 模块 | 主要接口 |
| --- | --- |
| [服务与模型](apps/api/src/interfaces/http/admin-system-routes.ts) | `GET /stats`、`GET /status`、`GET /runtime-status`、`GET /system-config`。模型用 `POST /system-config/model/preflight`、`PUT /system-config/model` |
| [目录简介与试读](apps/api/src/interfaces/http/admin-agent-routes.ts) | 在 `/skills/custom/:id` 下用 `GET /activity`、`PUT /routing`、`POST /preview`、`POST /rollback` |
| [排盘和解读资料](apps/api/src/interfaces/http/admin-skills-routes.ts) | `GET /skills/global`、`POST /skills/global/:name/enable` 或 `disable`。`GET /skills/custom` 返回目录简介 `catalogue_description` 和原始描述 `description`。`POST /skills/drafts`、`GET /skills/trash`。对 `/skills/custom/:id` 读取、删除，或在其下 `PUT /release`、`POST /restore` |
| [长期记忆](apps/api/src/interfaces/http/admin-memory-routes.ts) | `GET /memory`、`PUT /memory/policy`、`POST /memory/jobs/:id/retry` |
| [用户](apps/api/src/interfaces/http/admin-users-routes.ts) | `GET /users`、`POST /users`。在 `/users/:id` 下用 `POST /password`、`POST /balance/grant`、`POST /balance/adjust`，查询 `GET /transactions` 和 `GET /balance/grants`。`DELETE /users/:id` 删除用户，`DELETE /users/:id/logs` 清除该用户对话日志 |
| [消息与日志](apps/api/src/interfaces/http/admin-conversation-routes.ts) | `GET /messages`、`GET /chat-sessions`、`GET /chat-sessions/:sessionId`、`GET /logs`、`GET /logs/:logId`、`GET /logs/by-request/:requestId` |
| [计费](apps/api/src/interfaces/http/admin-billing-routes.ts) | `GET /billing/recharge-orders`、`GET /billing/wallet-transactions`、`GET /billing/reservations`、`POST /billing/reconcile`。充值配置用 `GET`、`PUT /recharge-config` |
| [成本](apps/api/src/interfaces/http/admin-agent-routes.ts) | `GET /provider-costs/estimate` 获取人民币估算。`GET /provider-costs`、`GET /provider-costs/review`、`PUT /provider-costs/:id`、`POST /provider-costs/evidence` 和 `POST /provider-costs/withdraw` 用于独立的采购核对 |
| [运营](apps/api/src/interfaces/http/admin-routes.ts) | `GET /operations/metrics`、`GET` 和 `PATCH /operations/exceptions` |

</details>

### 配置模型与预检

管理站 `/system/models/` 维护连接节点和模型池。每个节点保存协议、地址、凭据、模型标识和窗口大小。模型池设置对外名称、思考强度和输入输出单价。站点最多配置 20 个节点，至少启用一个。删除主节点前需先切换主节点。

<details>
<summary>节点配置、凭据类型与预检请求</summary>

| 字段 | 约束与作用 |
| --- | --- |
| 显示名称 | 管理站用于区分节点，最多 120 字符 |
| 模型标识 | 供应商接受的模型名称，最多 120 字符 |
| 连接协议 | OpenAI Completions、OpenAI Responses、Anthropic Messages、Google Generative AI。凭据类型见下表 |
| 服务地址 | 留空使用供应商默认地址。自定义地址不能包含用户名、密码、查询参数或片段 |
| 凭据 | 启用节点时必需。更换协议、地址或认证方式时重新填写 |
| 上下文窗口 | 手动值为 8,192–2,000,000 Token。自动识别按[模型名称规则](packages/backend-shared/assets/model-context-windows.json)匹配，未匹配时使用 128,000 |
| 分配权重 | 1–1,000 的整数。界面按启用节点计算分配占比，实际流量还受容量、上下文和冷却状态影响 |

**上下文预检**

点击「检查配置」执行本地预检。预检通过后点击「确认创建」或「确认保存」。[预检实现](apps/agent-runtime/src/model-preflight.ts)按当前工具定义、指令、可用资料目录和样例历史估算输入长度。

| 场景 | 检查内容 |
| --- | --- |
| 日常问候 | 基础系统指令、工具定义和短消息 |
| 带盘解读 | 指定盘面的只读上下文 |
| 结构化补问 | 历史问答、问题卡和答复 |
| 长对话 | 分配输入预算后还能保留的完整问答对 |

单节点满足 `estimated + output <= window` 时，该节点的 `fits` 为真。每个场景至少要有一个匹配节点，含历史的场景还需保留问答对。不同场景允许由不同节点满足。预检不访问上游，不验证凭据、配额和工具调用能力。

`GET /system-config` 返回 `revision`、`enabled`、`model`、`thinking_level` 和 `nodes`。节点摘要有 `is_primary`、`has_secret`、`failure_count`、`cooldown_until` 等字段。编辑节点所用的 `GET /system-config/model/:id/key` 仅向站长返回该节点的凭据。配置检查、调试截图和问题反馈使用摘要即可。

`POST /system-config/model/preflight` 仅估算上下文容量，不保存配置、不请求上游。请求体示例使用虚构节点。

```json
{
  "display_name": "站内解读",
  "thinking_level": "medium",
  "input_token_price_per_million_coins": 10,
  "output_token_price_per_million_coins": 20,
  "nodes": [
    {
      "display_name": "预检节点",
      "model_name": "example-model",
      "pi_api": "openai-completions",
      "base_url": "https://model.example.com",
      "enabled": true,
      "weight": 1,
      "context_window_tokens": 128000
    }
  ]
}
```

响应为 `{ ok, checks }`。HTTP 200 表示检查已执行，`ok` 表示所有场景是否通过。各场景包含 `label`、`pairs`、`retained`、`ok` 和 `nodes`。节点返回 `window`、`output`、`estimated`、`fits`。空资料目录下，上例的四项检查均通过。将窗口改为 `8192` 时，响应为 `ok: false`。

| `pi_api` | 适用的 `auth_mode` |
| --- | --- |
| `openai-completions` 或 `openai-responses` | `openai_api_key` |
| `anthropic-messages` | `anthropic_api_key` 或 `claude_code_oauth_token` |
| `google-generative-ai` | `gemini_api_key` |

保存用 `PUT /system-config/model`，参考[管理端编辑器](apps/admin/components/models/model-editor.tsx)与[配置写入逻辑](apps/api/src/infrastructure/repositories/config-repository.ts)。

- `nodes` 是完整列表，1–20 项，至少启用一个。保留已有节点时带上其 `id`。新节点省略 `id`，首次创建单节点时会选为主节点。切换主节点传已启用节点的 `primary_node_id`。漏掉原有节点可能将其移出模型池。
- 读取最新 `revision` 再提交。若模型配置在其他窗口更新，会返回 **400** 和刷新提示。不要把 `GET` 响应原样作为 `PUT` 请求体，两个接口的字段层级不同。
- 新启用的节点需要可用凭据。更换协议、地址或认证方式时重新填写 `api_key`。`base_url` 可为 `null`，自定义地址使用 HTTP(S)，不带用户名、密码、查询参数或片段。
- `weight` 为 1–1,000 的整数。`context_window_tokens` 传 `null` 或 0 自动识别，手动指定为 8,192–2,000,000 的整数。`thinking_level` 可选 `off`、`minimal`、`low`、`medium`、`high`、`xhigh`。输入输出价格按每百万 Token 设定，接口接受 0–1,000,000 的整数，按量服务上线前核对两项有效售价。
- 全站排盘开关读取 `GET /skills/global`。启停路径中的 `:name` 填返回的 `skill_name`（例如「六爻排盘」）并编码。`iching-paipan` 是用户侧预览用的 `skill` 标识。解读资料另有[草稿、试读与修订接口](#解读技能)。

</details>

<a id="管理端查询与写入"></a>

<details>
<summary>用户、日志、账单、采购凭证和运营接口</summary>

下列路径相对于 `/api/admin`。涉及余额调整、配置修改和人工核对的操作仅允许站长执行。

**用户与会话**

| 操作 | 参数和响应 |
| --- | --- |
| `GET /users` | `page` 从 1 开始，`page_size` 默认 50、最大 100，`q` 最多 120 字。返回 `items`、`total`、`page`、`page_size` |
| `POST /users` | `phone`、`password`（8–128 字符），可选 `role`（默认 `consumer`）、`phone_verified`（默认 `true`）。成功返回 201 和 `{ success, id }` |
| `POST /users/:id/password` | `password` 为新密码，8–128 字符。只用于站长重置用户密码 |
| `POST /users/:id/balance/grant` | `amount_coins` 为正数，`source` 默认 `admin_grant`。可传 `note` 和带时区的 `expires_at`。成功返回 `grant_id` 及余额 |
| `POST /users/:id/balance/adjust` | `amount_coins` 为非零的带符号金额，另可传 `note`。修改充值余额。两种余额操作金额绝对值最多 1,000,000，最多两位小数 |
| `GET /users/:id/transactions`、`GET /users/:id/balance/grants` | 前者取最近 50 笔，后者支持 `include_exhausted=true` 和 `limit`。写入结果不明时先查流水和批次，避免重复赠送 |
| `GET /messages`、`GET /chat-sessions` | 两者可传 `account_id`、`user_id`、`limit`、`offset`，消息可再按 `session_id` 筛选。分别返回 `{ messages, total }`、`{ sessions, total }` |

**运行状态与日志**

- `GET /stats` 汇总用户、充值、余额和用量。`recharge_range` 可选 `today`、`7d`、`30d`、`month`、`custom`、`all`。自定义日期成对传 `recharge_start_date` 和 `recharge_end_date`，格式 `YYYY-MM-DD`。
- `GET /status` 返回当日消息、注册人数、处理中的会话和 Token 序列。`GET /runtime-status` 另有 `queued`、`running`、`delivering`、`unsettled`、`nodes`、`firstAnswerP95`、`totalTimeP95` 等字段。用户站的 `/api/service-status` 是独立的[上游探测记录](#运行监控)。
- `GET /logs` 返回日志摘要数组。`limit` 默认 20、最多 100，`offset` 从 0 起。可按 `accountId`、`q`、`chart`、`minMs`、`since`、`before` 查询，时间带时区。`source` 可选 `tools`、`text`、`waived`，`result` 可选 `success`、`interrupted`、`user_stop`、`failed`，`charge` 可选 `charged`、`pending`、`review`。
- 已知请求编号时直接读 `GET /logs/by-request/:requestId`，已知日志编号读 `GET /logs/:logId`。核对 `outcome`、`attempts`、`reads`、`boards`、`charge_state` 和 `charged_coins`。日志详情可能含用户原文，不要直接贴进公开反馈。

**账单与采购**

| 相对路径 | 过滤与返回 |
| --- | --- |
| `GET /billing/recharge-orders` | `user_id`、`status`（`pending`、`paid`、`failed`）、`pay_type`（`alipay`、`wechat`），返回 `{ orders, total }` |
| `GET /billing/wallet-transactions` | `user_id`、`kind`，返回 `{ transactions, total }` |
| `GET /billing/reservations` | `user_id`、`hold_state`（`none`、`held`、`released`）、`charge_state`（`pending`、`charged`）。默认返回数组，`include_total=true` 返回 `{ reservations, total }` |
| `POST /billing/reconcile` | 释放 `updated_at` 早于阈值的 `held / pending` 余额预留。`stale_ms` 默认 2,400,000，最小 60,000，`limit` 默认 100，范围 1–200。返回 `released` 和 `requestIds`。对话[补结算](#补结算)由后台任务执行 |
| `GET /provider-costs/estimate` | `days` 可取 1、7、30、90，默认 30。`amount`、`calls`、`daily`、`hourly`、`models`、`purposes` 等用于人民币估算 |
| `GET /provider-costs/review` | `gap` 可取 `all`、`usage`、`rate`，另可传 `model` 和 `page`。查看缺用量或采购价的调用 |
| `PUT /provider-costs/:id` | 提交节点采购价 `input`、`output`、`revision`。和对话模型中面向用户的售价分开维护 |

前三个列表均支持 `limit`（1–200）与非负 `offset`。充值配置 `PUT /recharge-config` 使用 `enabled`、字符串金额 `min_coins`、`max_coins` 及易支付连接字段。通知与返回地址由[回调解析器](apps/api/src/interfaces/http/payment-callback-urls.ts)确定。

补录采购凭证先向 `POST /provider-costs/evidence` 提交 `model`、`revision`、`reference`、`kind`（`usage` 或 `rate`）、`input` 和 `output`。单笔指定 `attempt`，历史价格区间用 `from`、`until` 及明确的节点版本。核对首次返回的 `preview` 和 `count`，确认后原样重发并把摘要填入 `confirm`，成功返回 `batch`、`count`。撤销用 `POST /provider-costs/withdraw`，提交 `batch` 和 2–160 字的 `reason`。字段限制见[凭证校验](apps/api/src/modules/billing/cost-evidence.ts)。

**运营、记忆和社区**

- `GET /operations/metrics` 的 `days` 为 1–365，默认 30。`GET /operations/exceptions` 可按 `status`、`kind`、`q`、`page`、`limit` 查询，默认开放状态、每页 25 条，返回 `{ items, total, page, limit }`。
- `PATCH /operations/exceptions` 传 `kind`、`id`、`status` 和读取时的 `version`。状态从 `open` 更新为 `investigating`、`resolved` 或 `ignored` 时，还要填 `assignee` 和 `note`。若异常已消失或他人已更新记录会返回 409。详见[异常中心](apps/api/src/modules/admin/ops-exceptions.ts)。
- `PUT /memory/policy` 传 `enabled` 和最新正整数 `revision`。`POST /memory/jobs/:id/retry` 无需额外业务字段。参见[记忆接口](#跨会话记忆)、[公告管理](#公告与反馈)和[反馈管理](#公告与反馈)。

</details>

## 公告与反馈

用户站和管理站均有 `/announcements/` 和 `/issues/`，两套站点分别部署。公开读取和管理写入有独立的鉴权与版本约束。

<details>
<summary>公告版本、选票约束与接口示例</summary>

**发布状态与约束**

1. 先保存为草稿。标题最多 120 字，Markdown 正文最多 20,000 字。投票可省略。
2. 如需投票，填写一个问题（最多 200 字）和 2 至 10 个不同选项（每项最多 120 字）。选择单选或多选，按需设截止时间。
3. 发布后，使用新浏览器会话检查公告列表和弹窗。用户关闭弹窗的记录保存在浏览器里。修改已发布内容会产生新版本，旧的关闭记录只对原版本有效。
4. 归档后，公告从用户列表移除，已投选票仍保留。需要再次展示时可重新发布。

有投票记录后，题目、单选或多选模式、选项 ID、文字和顺序都会锁定。公告正文、截止时间和手动关闭状态仍可修改。重新开放过期的投票时，还需要移除或延后截止时间。

**投票统计**

登录用户每人一张选票。投票截止前再次提交时，会用这次的全部选择替换原选择。选项顺序变化不会增加票数。管理员可以提前关闭投票，截止时间以数据库时钟为准。

`total_votes` 统计参与人数。每个选项的 `vote_count` 是选中它的人数，多选结果的百分比之和可能超过 100%。未登录者可看汇总。`selected_option_ids` 只返回当前用户的选择。投票不会更新公告版本或重新触发弹窗。

**公告接口**

| 请求 | 参数或结果 |
| --- | --- |
| `GET /api/announcements` | 返回已发布公告 `items`。附用户令牌时可见自己的选择 |
| `PUT /api/announcements/:id/vote` | 登录后传 `expected_revision` 和非空、无重复的 `option_ids` |
| `GET /api/admin/announcements` | 站长按 `page` 和可选 `status` 查看列表 |
| `PUT /api/admin/announcements/:id` | 站长传 `title`、`body_markdown`、`status`、`expected_revision` 和可选 `poll` |

客户端为新公告分配 UUID，首次写入版本用 `0`。`status` 为 `draft`、`published` 或 `archived`。投票字段包括 `question`、`allow_multiple`、`options`、`closes_at` 和 `is_closed`。选项使用稳定的 `{ id, label }`。省略 `poll` 保留现有设置，传 `null` 可移除尚无人投票的投票。

修改前读取当前版本。遇到 409 先刷新公告，核对内容，再决定是否重试。保存响应丢失时，用相同的 ID 和原内容重试可避免重复发布。

**创建草稿**

`PUT /api/admin/announcements/ce521679-6686-4b91-87bf-dda389cd8e9c`

```json
{
  "title": "排盘显示选项",
  "body_markdown": "请选择常用的默认显示方式。",
  "status": "draft",
  "expected_revision": 0,
  "poll": {
    "question": "默认展开哪部分内容？",
    "allow_multiple": false,
    "options": [
      { "id": "be671d6f-efe3-44b6-a105-09eec0973604", "label": "盘面" },
      { "id": "a82e3596-bf17-4207-8728-1150373543a9", "label": "文字摘要" }
    ],
    "closes_at": null,
    "is_closed": false
  }
}
```

公告和选项的 ID 都使用 UUID。`closes_at` 为带时区的 ISO 8601 时间或 `null`。保存成功返回公告对象。发布时沿用同一资源路径，提交当前 `revision` 作为 `expected_revision`，将 `status` 设为 `published`。

**提交选票**

`PUT /api/announcements/ce521679-6686-4b91-87bf-dda389cd8e9c/vote`

```json
{
  "expected_revision": 2,
  "option_ids": ["be671d6f-efe3-44b6-a105-09eec0973604"]
}
```

示例假定公告发布后版本为 2。实际请求使用用户端最近一次读取的公告版本，`option_ids` 传选项 UUID，单选时只能提交一项。

[公告路由与参数校验](apps/api/src/interfaces/http/announcements-routes.ts)

</details>

<details>
<summary>问题反馈的分页、未读位置与管理权限</summary>

用户站列表在 `/issues/`，详情地址形如 `/issues/detail/?id=123`。访客可以浏览公开讨论。登录后可报告故障、提出建议、评论或编辑本人内容。正文支持部分 Markdown 语法和 HTTP(S) 链接。发布前删去联系方式、私密对话和密钥。涉及安全问题时，请走[私下报告渠道](SECURITY.md)。

**处理反馈**

站长在管理站 `/issues/` 查看待回复条目。公开页面使用参与者编号，私有账户信息仅供站长处理反馈。官方回复或状态变化会影响参与者的站内未读提示，打开最新讨论后更新已读位置。

- 关闭问题时选择已解决、暂不计划或重复，保留讨论记录。锁定会阻止新评论和编辑。
- 隐藏问题或单条评论会将它从公开视图移除。禁言针对该账号在整个反馈区的发帖与编辑权限。
- 「待回复」用于筛选需要公开官方回应的可见开放问题。处理后检查用户站能看到的结果。

**反馈用户接口**

前缀为 `/api/issues`。公开读取可选带登录令牌，传入失效令牌会被拒绝。写操作、个人筛选和未读计数需要登录。新建问题和评论使用 UUID 作为 `request_key`，同一次提交重试沿用原编号。

| 方法与相对路径 | 字段与用途 |
| --- | --- |
| `GET /` | `q`、`state`、`kind`、`label`、`mine=true`、`unread=true`、`page`、`page_size`。`unread_ids` 为本页未读问题编号 |
| `GET /unread-count` | 返回当前用户的 `unread_count` |
| `POST /` | `title` 最多 120 字，`body` 最多 10,000 字，`kind` 为 `bug` 或 `feature`，另传 `request_key`。成功返回 201 |
| `GET /:id`、`PATCH /:id` | 详情返回最近 50 条记录，`before` 用于翻页。作者编辑时同时传 `title` 和 `body` |
| `POST /:id/comments`、`PATCH /:id/comments/:entryId` | 评论正文 `body` 最多 2,000 字。新建时另传 `request_key`，成功返回 201 |

**筛选和分页**

- 列表 `page` 从 1 开始，最大 10,000。`page_size` 默认 20，最大 50。`q` 最多 100 字符。
- `state` 可选 `open`、`closed`。`label` 可选 `needs_info`、`confirmed`、`planned`、`in_progress`。
- `mine` 和 `unread` 仅接受字符串 `true`。不启用筛选时省略对应参数。
- 详情默认 `before=0`。登录用户读取最新页时，服务端将最新条目 ID 写入已读位置。查询更早条目不会更新已读位置。

**反馈管理接口**

前缀为 `/api/admin/issues`，需要站长密钥。

| 方法与相对路径 | 字段与用途 |
| --- | --- |
| `GET /`、`GET /summary` | 列表含隐藏条目，可按 `awaiting=true` 筛选。摘要返回 `awaiting_reply_count` |
| `GET /:id`、`PATCH /:id` | 查看私有详情。按需提交 `state`、`close_reason`、`labels`、`locked`、`hidden` |
| `POST /:id/comments`、`PATCH /:id/comments/:entryId` | 发布官方回复，或修改指定条目的 `hidden` |
| `PATCH /:id/participants/:participant` | 更新参与账号的 `muted` 状态 |

关闭原因 `close_reason` 使用 `resolved`、`not_planned` 或 `duplicate`。`labels` 最多包含 4 项。管理端修改评论提交 `hidden`，发布官方回复需携带 `request_key`。

遇到 429 时按 `Retry-After` 等待。多用户同时被限流时，先核对代理地址和 [TRUST_PROXY 配置](#环境变量)。

[反馈路由](apps/api/src/interfaces/http/issues-routes.ts) · [状态与标签](packages/contracts/src/issues/index.ts)

</details>

## 运行监控

| 接口或页面 | 检查范围 |
| --- | --- |
| `GET /api/health` | API 进程存活状态 |
| `GET /api/ready` | 常规模式下 PostgreSQL 和 Redis 的连接状态 |
| 用户站 `/status/` | 上游 HTTP 探测结果及七日用量 |
| 管理站 `/status/` | 执行器状态、排队、执行、待交付和待结算数量 |
| 管理站 `/logs/` | 按请求查看模型节点、执行耗时、交付和结算记录 |

`GET /api/health` 正常返回 `{"status":"ok"}`。常规模式下，`GET /api/ready` 检查 PostgreSQL 与 Redis，依赖不可用时返回 503。只读模式有[独立的就绪条件](#只读维护)。

<details>
<summary>就绪响应、探测周期与用量字段</summary>

```json
{ "status": "ready", "checks": { "postgres": "ok", "redis": "ok" } }
```

完整后端在共享调度下每六小时至多探测一次同一模型池。用户站访问 `GET /api/service-status` 读取已保存的结果。刷新页面不会立即发起新探测。轻量模式只读取已有采样。

- `operational` 表示至少一个上游返回了 HTTP 响应头。鉴权、推理和工具调用仍需用实际对话单独验证。
- `unavailable` 表示所有受测地址均连接失败或超时。
- `unknown` 可能是没有合适的探测目标、缺少结果、任务中断或最近一次采样已超过十二小时。

`latency_ms` 是服务端从请求开始到收到响应头的耗时。用户等待首段正文的时长还包含排队、模型处理与工具执行，可在管理站查看。

**响应字段**

[公开接口](apps/api/src/interfaces/http/service-status-routes.ts)按 IP 限制每分钟 60 次请求。超限返回 429，限流服务不可用返回 503，均附 `Retry-After`。进程缓存成功结果 60 秒，`Cache-Control` 中的 `max-age` 为剩余缓存秒数。

[响应内容](apps/api/src/modules/system/service-status.ts)包括 `probe_kind: "http_head"`、`status`、`checked_at`、`latency_ms`、`check_interval_seconds`、`stale_after_seconds` 和 `history`。`services` 列出 `official` 对话服务。历史最多 28 个采样窗口。

`token_usage` 包括 `total_tokens`、`today_tokens`、`updated_at` 和按 UTC 日期排列的七个 `daily` 数据点。没有用量的日期记零。总量汇总仍保留的每日记录，清理旧记录后可能减少。公开页面不会列出账号、模型凭据或单个用户的余额。

</details>

### 按请求排障

[`inspect-turn.sql`](docs/examples/inspect-turn.sql) 通过 `psql` 的 `request_id` 变量定位一条请求。三个查询在同一个只读、可重复读事务中执行，分别返回执行和交付状态、逐次模型调用、结算与钱包流水。查询不选择问题正文、回复正文或模型凭据。

```bash
psql -X -d "$DATABASE_URL" -v request_id="$REQUEST_ID" \
  -f docs/examples/inspect-turn.sql
```

`DATABASE_URL` 为已授权的 PostgreSQL 连接，`REQUEST_ID` 取自消息受理响应或管理站日志。调用记录和扣款流水分别聚合。两次模型调用关联同一笔扣款时，直接按 `request_id` 连接再求和会把实扣算两次。

<details>
<summary>运行指标、响应耗时与 SQL 查询结果</summary>

**请求状态与核账**

管理站 `/status/` 的数据来自 `GET /api/admin/runtime-status`。用户站同名路径只展示上游探测和公开用量。

| 观测值 | 含义 | 定位方法 |
| --- | --- | --- |
| `queued` 增加，`running` 很低 | 请求未及时领取 | 检查执行器在线状态、数据库连接和节点容量 |
| `running` 较高，`firstAnswerP95` 上升 | 首段正文等待时间增加 | 在 `/logs/` 比较排队耗时、节点、调用次数和首段耗时 |
| `delivering` 持续增加 | 已保存结果等待交付 | 按请求编号检查 `result_ready`、交付回执和最终消息 |
| `unsettled` 持续增加 | 结算未完成 | 对照计费预留和钱包流水，核对巡检任务是否运行 |
| 已有最终消息，网页仍显示处理中 | 实时事件缺失或页面尚未同步 | 读取本轮快照并重新加载消息，无需重新发送 |

`/logs/` 支持按请求编号、模型调用结果、盘种、耗时和计费状态检索。`/operations/` 记录异常类别、状态、跟进人和说明。`/operations/metrics/` 汇总请求、追问、复用、留存和成本指标。字段与筛选条件见[管理端查询](#管理端查询与写入)。

以下结果来自隔离环境中的 Fastify 运行包、PostgreSQL、Redis 和本地模拟的流式模型。费率为输入 10、输出 20 积分 / 百万 Token。前两行来自同一请求，在两个时间点分别执行脚本。`∅` 表示没有对应的占用行。

| 采样条件 | `state / outcome` | epoch | `charge_state` | `held` | `ledger_check` | 余额变化 |
| --- | --- | ---: | --- | ---: | --- | ---: |
| 交付完成，结算事务等待用户级锁 | `completed / success` | 1 | `pending` | 0.24 | `pending` | 0 |
| 释放锁，结算完成 | `completed / success` | 1 | `charged` | ∅ | `matched` | −0.24 |
| 供应商返回 160 输入、30 输出 Token | `completed / success` | 1 | `charged` | ∅ | `zero` | 0 |
| 用户在用量回执到达前取消 | `completed / user_stop` | 1 | `charged` | ∅ | `zero` | 0 |
| 预算检查拒绝首次调用 | `completed / charge_limit` | 1 | `charged` | ∅ | `zero` | 0 |
| 模型调用中执行器退出，强制测试租约过期 | `completed / interrupted` | 2 | `charged` | ∅ | `zero` | 0 |

`zero` 只表示零元结算且没有扣款流水。区分免扣、舍入为零和缺少用量时，需同时检查 `usage_receipt.waived`、`usage_known` 与 `outcome`。`commitment_present` 表示已结算但占用行仍存在，`check_ledger` 表示实扣金额与流水笔数或符号不匹配。

**运行指标的统计范围**

[`collectRuntimeStatus`](apps/api/src/runtime/runtime-status.ts) 统计最近 24 小时创建的共享请求，以及更早创建但仍在排队、执行或等待交付的请求。耗时分位数由 PostgreSQL `percentile_cont` 计算，单位为毫秒。缺少采样值时对应字段为 `null`。

| 字段 | 查询口径 |
| --- | --- |
| `queued`、`running`、`delivering` | 分别统计 `queued`、`running`、`result_ready` 行数。`running` 包含租约过期但尚未接管的行，[调度器](#受理与调度)只把租约有效的运行请求计入 `live` |
| `completed`、`interrupted` | 前者统计已交付且 `outcome = 'success'` 的请求，后者统计近一天创建且 `outcome = 'interrupted'` 的请求 |
| `unsettled` | 已完成且仍有 `turn_commitments` 记录的请求数，独立查询，无 24 小时限制 |
| `limit`、`oldest`、`uptime` | 执行并发上限、最早排队请求的等待秒数、当前执行器就绪后的秒数。无排队时 `oldest = 0`，执行器未就绪时 `uptime = null` |
| `queueTime` | 有 `queueMs` 记录的请求排队耗时中位数，包括失败请求 |
| `firstAnswer`、`firstAnswerP95` | 成功请求的首段正文耗时 P50、P95 |
| `totalTime`、`totalTimeP95` | 成功请求截至结果提交阶段的耗时 P50、P95，不包含后续交付和钱包事务 |
| `nodes[].active`、`calls`、`failed`、`limited` | 当前池节点近一天的执行中、全部、失败、限流调用次数。按节点 ID 汇总，含后台调用 |
| `nodes[].pending`、`firstResponse` | 前者统计已离开 `dispatching` 且用量未知的尝试数，后者取 `first_content_ms` 中位数 |

**首段响应耗时**

[`inspect-turn.sql`](docs/examples/inspect-turn.sql) 第一组结果取自请求，第二组结果逐次列出模型调用。下表摘自[断线重连示例](#断线恢复)中同一条带盘请求。模拟服务把回答分两段返回，时间仅用于说明计时起点。

| 字段 | 实测值 | 起止点 |
| --- | ---: | --- |
| `queue_ms` | 9 ms | 请求创建至首次领取 |
| `prepare_ms` | 88 ms | 创建 `TurnHost` 至第一次通过模型调用准入 |
| `first_content_ms` | 17 ms | 模型池开始单次尝试至收到首个有效内容事件，包含该次 `beforeModel` 的等待 |
| `first_answer_ms` | 761 ms | 请求创建至执行器首次发布 `assistant_delta` |
| `duration_ms` | 766 ms | 请求创建至 `commitResult` 写入结果 |

这些计时区间有重叠，不能相加。该例中模型池 17 ms 后已有内容，运行时仍须等这一轮结束并执行[原盘校验](#工具与盘面校验)。若 `first_content_ms` 较短而 `first_answer_ms` 较长，按顺序核对 `queue_ms`、调用次数、工具步骤和输出校验条件。浏览器接收及渲染时间没有计入 `first_answer_ms`。

</details>

[返回目录](#目录)

## 环境变量

从项目根目录复制 [`.env.example`](.env.example) 到 `.env`，按行填写 `KEY=value`。直接启动源码时，[配置模块](apps/api/src/infrastructure/config.ts)只读取指定文件键。下表变量优先取非空进程值。短信配置有独立的优先级。

前端的 `NEXT_PUBLIC_API_BASE` 在构建时写入静态文件。模型节点、单价和资料版本由管理站维护。

| 变量 | 用法 |
| --- | --- |
| `DATABASE_URL` | PostgreSQL 连接串。常规启动会在目标库执行迁移，先核对数据库名和主机 |
| `REDIS_URL` | Redis 连接串。新站单独分配实例或逻辑库，避免混用验证码、流事件和预览缓存 |
| `JWT_SECRET` | 签发和核验登录令牌。正常启动要求至少 32 字符。更换后旧令牌无法继续使用 |
| `MANAGER_KEY` | 站长密钥，拥有全部管理权限。首次配置模型需要它 |
| `USER_MANAGER_KEY` | 可选的独立密钥，允许查看用户、创建普通用户和查看消息，详见[权限清单](#管理接口) |
| `ALLOWED_ORIGINS` | 允许跨域访问的源，用英文逗号分隔，含协议和非默认端口。分开部署时列出用户站与管理站 |
| `PUBLIC_API_BASE_URL` | 后端对外地址，如 `https://api.example.com`，不带 `/api` |
| `PUBLIC_WEB_BASE_URL` | 用户站对外地址。会加入跨域白名单，也用于生成支付返回地址 |
| `PUBLIC_BASE_URL` | 两个站点地址共用的回退值。分域部署优先填写前两项 |
| `TRUST_PROXY` | 默认 `loopback`。直接接入时可设 `false`，跨主机反代按实际代理 IP 或 CIDR 配置。正整数会回退到 `loopback` |
| `ALERT_WEBHOOK_URL` | 可选的运行告警接收地址，留空时关闭外发 |

两种管理密钥启用时都要求至少 32 字符。每种密钥独立生成。生产环境需要声明至少一个有效的 `ALLOWED_ORIGINS` 来源或 `PUBLIC_WEB_BASE_URL`。后台登录返回的角色决定可访问范围。

<details>
<summary>进程变量、短信配置与支付回调</summary>

以下值由 Node 进程读取。使用进程管理器传入，或在已构建的后端目录用 `node --env-file=.env apps/api/dist/app/index.js` 加载整个文件。单独把它们写进根目录 `.env` 并运行 `pnpm run dev`，不会触发全量加载。

| 变量 | 默认值与作用 |
| --- | --- |
| `NODE_ENV` | 发布时传入 `production`，启用生产跨域检查和生产日志默认值 |
| `API_HOST`、`API_PORT` | `0.0.0.0`、`3000`。反代与 API 同机时可绑定 `127.0.0.1` |
| `TZ` | 未指定时沿用进程时区。运营和估算页面的统计日界以各查询定义为准 |
| `LOG_LEVEL`、`LOG_PRETTY` | 日志等级默认 `info`。`1` 开启美化，`0` 关闭，生产环境默认关闭 |
| `TRACE_RETENTION_DAYS` | 默认 7 天，用于过期跟踪数据清理，聊天消息有独立的生命周期 |
| `BILLING_RESERVATION_STALE_MS` | 默认 2400000 毫秒，管理端手动释放 `held / pending` 预留的阈值。[对话补结算](#补结算)使用独立的巡检周期 |
| `LOW_BALANCE_CONCURRENCY_THRESHOLD_COINS` | 默认 5 积分。低于阈值时限制同一用户的并行对话 |
| `MAX_OVERDRAFT_COINS` | 默认 50 积分。限制结算时可形成的欠费深度，负值或非有限数回退到默认值 |
| `LETFATE_RECOVERY` | 正常运行时不设置。`read-only` 进入[只读维护模式](#只读维护) |

并发数、调用次数和超时由[共享执行器](#受理与调度)控制。保存模型设置后，新请求会使用更新后的模型和单价。解读资料在[技能页](#解读技能)发布后生效。

**短信与支付**

- 新用户自行注册和短信找回密码使用阿里云号码认证。填写 `ALIYUN_SMS_ACCESS_KEY_ID`、`ALIYUN_SMS_ACCESS_KEY_SECRET` 和 `ALIYUN_SMS_ENDPOINT`。模板提供 `dypnsapi.aliyuncs.com`。配置文件中的 `aliyun.sms.access-key-id`、`aliyun.sms.access-key-secret`、`aliyun.sms.endpoint` 优先于大写文件键，文件键又优先于进程变量，切换配置时只留一套。
- [充值配置](#计费与结算)在管理站 `/system/rewards/`。异步通知使用 API 域名下的 `/api/billing/recharge/notify`，浏览器返回用户站的 `/wallet/recharge/result`。
- 未配置明确的公开地址时，[回调地址解析器](apps/api/src/interfaces/http/payment-callback-urls.ts)会核对请求主机。`PAYMENT_CALLBACK_ALLOWED_HOSTS` 接受逗号分隔的主机名或主机名加端口。生产站建议显式设置两个公开地址。

</details>

## 部署

用户站与管理站为独立静态站点。API 负责 HTTP、WebSocket 及共享执行器的进程管理，依赖 PostgreSQL 与 Redis。

| 地址示例 | 部署内容 |
| --- | --- |
| `https://www.example.com` | 用户站静态文件 |
| `https://admin.example.com` | 管理站静态文件，另在入口限制访问范围 |
| `https://api.example.com` | HTTP 与 WebSocket 反向代理，转发到本机 `127.0.0.1:3000` |

```bash
pnpm install --frozen-lockfile
NEXT_PUBLIC_API_BASE=https://api.example.com pnpm run pack
```

[打包脚本](scripts/pack.sh)默认同时构建三个目标。内存紧张时加 `--jobs 1`。单独生成运行包用 `pnpm run pack backend-runtime`，前端分别用 `www`、`admin`。`backend` 和 `source` 生成的是后端源码包。

`NEXT_PUBLIC_API_BASE` 填浏览器可访问的 API 源，不含 `/api`。未传入非空地址时，脚本还会从根目录 `.env` 查找 `NEXT_PUBLIC_API_BASE` 和 `PUBLIC_API_BASE_URL`。同源部署时检查这两项，域名变更后重新打包前端。

<details>
<summary>发布包校验、生产依赖和启动配置</summary>

**构建产物**

| 部署方式 | 构建两个静态站 | API 和代理 |
| --- | --- | --- |
| 独立 API 域名 | `NEXT_PUBLIC_API_BASE=https://api.example.com` | API 在 `ALLOWED_ORIGINS` 声明两个前端源，API 域名同时转发普通请求和 WebSocket |
| 两个前端各自同源代理 | 构建时留空，并检查根 `.env` 的回退值 | 两个前端域名都转发 `/api/`。对外支付通知仍需一个网关可达的明确 API 地址 |

用户站与管理站均包含 `/status/` 等同名路由，需分别配置静态根目录。浏览器能读取写入静态文件的配置，模型凭据、登录密钥和数据库连接只供后端使用。

构建标识取自 Git 提交号和根 `package.json` 的 `version`。以下命令记录提交并生成校验文件。

```bash
git rev-parse HEAD
VERSION=$(node -p "require('./package.json').version")
printf 'VERSION=%s\n' "$VERSION"
shasum -a 256 \
  "fateclaw-backend-v$VERSION-runtime.tar.gz" \
  "fateclaw-www-v$VERSION-static.tar.gz" \
  "fateclaw-admin-v$VERSION-static.tar.gz" > SHA256SUMS
```

在目标主机的发布目录执行解包，目录内应有三个压缩包和 `SHA256SUMS`，`VERSION` 取构建时记录的版本号。

```bash
(
  set -e
  : "${VERSION:?请设置构建版本号 VERSION}"
  shasum -a 256 -c SHA256SUMS
  mkdir release
  mkdir release/api release/www release/admin
  tar -xzf "fateclaw-backend-v$VERSION-runtime.tar.gz" --strip-components=1 -C release/api
  tar -xzf "fateclaw-www-v$VERSION-static.tar.gz" -C release/www
  tar -xzf "fateclaw-admin-v$VERSION-static.tar.gz" -C release/admin
)
```

后端包最外层是构建目录名，静态包根部直接包含 `index.html`。保留每个包里的 `LICENSE`、`NOTICE` 和 `THIRD_PARTY_NOTICES.txt`，同时保留对应源码版本和构建脚本。运行包不包含 `.env`、`node_modules` 或本机联调数据。

解包后的文件检查如下。静态站需保留 `_next/`、各路由的 `index.txt` 和 `__next.*.txt`。

```bash
for file in api/apps/api/dist/app/index.js api/apps/api/dist/app/executor.js \
  api/apps/agent-runtime/dist/shared-turn.js api/scripts/apply-openai-sse-patch.mjs \
  www/index.html www/ai-chat/index.html www/ai-chat/index.txt www/history/index.html \
  admin/index.html admin/skills/index.txt admin/system/models/index.html
do
  test -s "release/$file" || printf '缺少 %s\n' "release/$file"
done
```

**安装后端**

进入 `release/api`，选择一种方式安装生产依赖。运行包把共享契约从 `workspace:*` 转成 `file:../../packages/contracts`。源码仓库的冻结锁文件命令不能直接用于这个目录。首装成功后保存最终依赖清单和安装产物，先在预发布环境验证。

```bash
cd release/api
npm install --omit=dev --prefer-online
node scripts/apply-openai-sse-patch.mjs
```

也可在全新的解包目录里使用下面的 pnpm 命令。平铺安装使运行包根目录的兼容脚本能加载 OpenAI SDK。

```bash
pnpm install --prod --no-frozen-lockfile --config.node-linker=hoisted
node scripts/apply-openai-sse-patch.mjs
```

[流式解析兼容脚本](scripts/apply-openai-sse-patch.mjs)也会在运行包 `postinstall` 和 `npm start` 时执行。出现版本不匹配时先检查实际安装的 SDK 与补丁版本。检查安装器报告的依赖构建脚本限制，按站点需要验证短信等可选集成。

**生产配置**

在应用目录之外创建仅供服务账户读取的配置文件，如 `/etc/fateclaw/api.env`。按[配置表](#环境变量)填写以下项目。

- 设置 `NODE_ENV=production`、`API_HOST=127.0.0.1`、`API_PORT=3000`。反向代理在其他主机时，按实际网络配置监听地址和 `TRUST_PROXY`。
- 填写 `DATABASE_URL`、`REDIS_URL`、`JWT_SECRET` 和 `MANAGER_KEY`。API 启动时执行[数据库初始化](#数据库)。
- 设置 `PUBLIC_API_BASE_URL=https://api.example.com`、`PUBLIC_WEB_BASE_URL=https://www.example.com`、`ALLOWED_ORIGINS=https://www.example.com,https://admin.example.com`。
- 自助注册需要阿里云号码认证配置。模型、售价、技能和支付网关在管理站设置。

以下模板对应部署示例的三个域名，需替换数据库连接、域名和密钥。两个空白密钥各用一次 `openssl rand -hex 32` 的结果填入。已有站点使用原密钥。使用 `node --env-file` 启动时，检查进程管理器是否还注入了同名旧变量，已有进程变量会优先。

```dotenv
NODE_ENV=production
API_HOST=127.0.0.1
API_PORT=3000
TRUST_PROXY=loopback
DATABASE_URL=postgresql://db_user:db_password@127.0.0.1:5432/fateclaw
REDIS_URL=redis://127.0.0.1:6379/0
JWT_SECRET=
MANAGER_KEY=
ALLOWED_ORIGINS=https://www.example.com,https://admin.example.com
PUBLIC_API_BASE_URL=https://api.example.com
PUBLIC_WEB_BASE_URL=https://www.example.com
```

在解包后的后端根目录启动服务。若进程管理器已经注入全部变量，可直接运行 `npm start`。只启动一个入口，API 会拉起 `apps/api/dist/app/executor.js`。

```bash
node --env-file=/etc/fateclaw/api.env apps/api/dist/app/index.js
```

另开终端核对进程、依赖和排盘目录。

```bash
curl -fsS http://127.0.0.1:3000/api/health
curl -fsS http://127.0.0.1:3000/api/ready
curl -fsS http://127.0.0.1:3000/api/paipan/catalog
```

**进程管理**

以下配置使用 `/srv/fateclaw/release` 作为解包目录。进程管理器接管前应停止手动启动的 API 实例。

| 设置 | 建议值 |
| --- | --- |
| 工作目录 | `/srv/fateclaw/release/api`，进入后能看到 `apps/`、`packages/` 和 `scripts/` |
| 启动命令 | `node --env-file=/etc/fateclaw/api.env apps/api/dist/app/index.js`。服务环境中的 `node` 也要符合版本要求，必要时用绝对路径 |
| 启动实例 | 先启动一个 API。它负责启动共享执行器和后台任务。排盘线程和执行器由代码管理 |
| 停止 | 向主进程发 `SIGTERM`。可沿用仓库示例的 45 秒退出等待时间。[执行器监督程序](apps/api/src/app/executor-supervisor.ts)会给子进程最多 30 秒收尾 |
| 启动判断 | 日志出现「共享对话执行器已就绪」，`GET /api/ready` 的两项依赖正常，再查看管理站执行状态 |

源码根目录有 [PM2 示例](ecosystem.config.cjs)，后端运行包不包含该文件。若复制到运行包根目录，核对工作目录、日志目录和环境变量的实际加载方式。正常停机前应先停止新提交并排空在途请求，45 秒是进程退出等待时间，单轮对话的[执行时限](#受理与调度)更长。

</details>

<details>
<summary>Nginx 配置、跨域检查与上线验收</summary>

**代理配置**

以下片段用于已有 HTTPS 配置的 Nginx。`map` 和 `log_format` 放在 `http` 中，`location /api/` 放在 API 域名的 `server` 中。保持原始 `/api/` 前缀，转发 WebSocket 升级头。示例访问日志仅记录方法、响应码、字节数和耗时，避免写入票据或分享链接。

```nginx
map $http_upgrade $fateclaw_connection {
    default upgrade;
    ''      close;
}
log_format fateclaw '$time_iso8601 $request_method $status $body_bytes_sent $request_time';
```

```nginx
location /api/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $fateclaw_connection;
    proxy_read_timeout 600s;
    proxy_buffering off;
    access_log /var/log/nginx/fateclaw-api.log fateclaw;
}
```

把每个静态站的 `root` 指向相应解包目录。在这两个 `server` 中分别使用下方规则。`.txt` 是 Next.js 导航所需的路由数据，和 HTML 一起更新。只给带版本的静态资源设置长缓存。

```nginx
index index.html;
location ^~ /_next/static/ {
    try_files $uri =404;
    add_header Cache-Control "public, max-age=31536000, immutable";
}
location ~ ^/(.+)\.txt$ {
    try_files $uri /$1/index.txt =404;
    add_header Cache-Control "no-cache";
}
location / {
    try_files $uri $uri/ $uri/index.html =404;
    add_header Cache-Control "no-cache";
}
```

配置同源代理时，构建前把 `NEXT_PUBLIC_API_BASE` 和根 `.env` 中打包脚本会读取的公开 API 地址都留空，在两个静态站各自添加 API 代理规则。若使用预压缩的 `.br`、`.gz` 文件，按客户端支持的编码选择响应，保留原始文件。

**从外部检查域名和代理**

把下面的域名换成实际地址，在能访问管理站的网络里执行。`-L` 会跟随静态目录的尾斜杠跳转。检查响应类型时，HTML 页面和路由文本要分别核对。

```bash
curl -fsS https://api.example.com/api/ready
curl -fsSIL https://www.example.com/ai-chat/
curl -fsSIL https://www.example.com/ai-chat/index.txt
curl -fsSIL https://admin.example.com/system/models/
curl -fsSIL https://admin.example.com/skills/index.txt
```

分域部署时，再分别模拟用户站与管理站的跨域预检。两次请求都不带真实登录信息，分别核对响应中的 `Access-Control-Allow-Origin` 是否为发起请求的站点，以及允许的请求头是否包含所需字段。

```bash
curl -isS -X OPTIONS https://api.example.com/api/chat-sessions \
  -H 'Origin: https://www.example.com' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: authorization,content-type'
curl -isS -X OPTIONS https://api.example.com/api/admin/verify \
  -H 'Origin: https://admin.example.com' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: x-admin-key,content-type'
```

同源代理可分别检查 `https://www.example.com/api/ready` 和 `https://admin.example.com/api/ready`。响应应为 JSON。返回 HTML 首页通常是静态站回退规则覆盖了 API 路由。

WebSocket 验收需使用已登录的测试账号。浏览器网络面板中 `stream-ticket` 应返回 200，`stream` 握手应返回 101，建立连接后收到 `connected`。独立的[握手示例](#断线恢复)不覆盖浏览器的跨域检查。

**上线验收**

1. 检查 `/api/ready` 的 PostgreSQL 和 Redis 状态。管理站 `/status/` 应显示执行服务在线。
2. 打开用户站并直接刷新 `/ai-chat/` 和 `/history/`，检查静态资源、字体和路由数据。用未登录窗口执行[三数起卦](#用户站)。
3. 验证管理站角色、模型预检和已发布资料。用测试用户发送一轮，核对 WebSocket 握手、刷新后的最终消息、请求编号与钱包流水。用撤销后的分享链接确认公开内容已不可见。
4. 启用短信和支付前，使用站点批准的测试环境核对验证码、网关通知与浏览器返回地址。API 就绪检查不覆盖这些外部服务。

**故障定位**

| 现象 | 检查项 | 处理方式 |
| --- | --- | --- |
| 刚启动就退出 | 启动日志、实际工作目录、Node 版本、环境文件 | 检查是否多解或少解一层目录，核对连接串、密钥和生产允许来源。运行包换版本后在新目录重装依赖 |
| `health` 正常，`ready` 为 503 | `checks.postgres`、`checks.redis` | 核对依赖服务和应用看到的目标库。若有 `mode: "read-only"`，按维护流程单独判断 |
| 主页能开，刷新子页面或站内跳转失败 | 路由目录的 `index.html`、`index.txt` 和相邻 `__next.*.txt` | 确认路由数据请求返回文本，刷新 HTML 和路由缓存 |
| 命令行能预览，浏览器报错 | 实际请求域名、`Origin` 和预检响应 | 若请求仍指向旧域名，修正构建变量并重新构建两个前端。修改允许来源后重启 API |
| 有历史回复却看不到实时进度 | 票据响应、升级头、连接关闭时间 | 核对 `/api/` 前缀、WebSocket 转发和超时，再按[回执和快照](#断线恢复)同步 |
| 排盘可用，AI 不可用 | 执行服务、节点状态、余额、单轮上限 | [站长按请求排查](#按请求排障)。就绪检查和模型窗口预检都不会发起实际解读 |
| 页面显示支付完成，积分没变 | 同一订单的 `status` 和 `credit_status` | 核对通知域名、网关回执及[到账流水](#模型与钱包)，不要重复建单 |

</details>

## 数据库

[`runDatabaseMigrations`](apps/api/src/infrastructure/migrations/runner.ts) 在常规服务启动时取得 PostgreSQL advisory lock，按[清单](apps/api/src/infrastructure/migrations/manifest.ts)及 `schema_migrations` 账本初始化 Schema。空库从基线快照初始化，已有账本时逐项应用未登记的变更。

<a id="只读维护"></a>

<details>
<summary>数据库初始化、Schema 变更与只读维护</summary>

**初始化流程**

| 数据库状态 | 处理方式 |
| --- | --- |
| 账本为空，`public` 无未跟踪业务对象 | 在同一事务中建立最新基线快照，并登记快照已覆盖的迁移。随后执行其余迁移 |
| 账本为空，`public` 存在非扩展、非账本的业务对象 | 中止初始化，避免在未知结构上直接创建快照 |
| 账本非空 | 按清单顺序执行未登记的迁移。每项迁移及其账本写入使用独立事务 |
| `LETFATE_RECOVERY=read-only` | 跳过初始化，启动只读路由 |

基线定义在 [`BASELINES`](apps/api/src/infrastructure/migrations/manifest.ts)，当前快照边界为 [`0077_drop_bazi_cases`](apps/api/src/infrastructure/migrations/baselines/0077-current-schema.ts)。启动时以 `MIGRATIONS` 的完整编号判定已应用的迁移。可通过以下查询读取实际记录。

```sql
SELECT id, description, applied_at
FROM schema_migrations
ORDER BY id DESC
LIMIT 10;
```

**新增迁移**

1. 在 [`versions/`](apps/api/src/infrastructure/migrations/versions/) 新增独立模块，实现 `DatabaseMigration`。`id` 必须唯一并按字符串升序排列。
2. 在 [`manifest.ts`](apps/api/src/infrastructure/migrations/manifest.ts) 中导入模块，追加到 `MIGRATIONS`。已发布迁移和快照保持不变。
3. 分别检查空库初始化、已有账本上的增量执行和重复启动。重复执行不应再次登记已完成的迁移。

```bash
node scripts/check-published-migrations.mjs HEAD
pnpm v2 test apps/api/tests/infrastructure/migrations.test.ts apps/api/tests/infrastructure/migrations-postgres.integration.test.ts
```

[检查脚本](scripts/check-published-migrations.mjs)将工作区与指定提交比较。`HEAD` 用于未提交改动，检查已提交的变更时传入对应的基准提交。PostgreSQL 集成测试使用[独立临时库](#开发与测试)。

**基线快照**

[快照生成器](scripts/generate-database-baseline.mjs)依赖 Docker。它在临时容器中重放清单，导出数据库结构与默认种子数据。第一个参数为尚不存在的输出路径，第二个可选参数为迁移编号，默认取清单末项。

```bash
pnpm run build:backend
node scripts/generate-database-baseline.mjs apps/api/src/infrastructure/migrations/baselines/0128-current-schema.sql
```

快照读取模块声明 `throughMigrationId`，并在 `BASELINES` 中按边界顺序注册。边界必须对应 `MIGRATIONS` 内的有效编号。验证时比较快照初始化与逐项执行得到的表、列、默认值、约束、触发器、索引和默认配置。

**只读维护模式**

[启动入口](apps/api/src/app/index.ts)在 `LETFATE_RECOVERY=read-only` 时仅连接 PostgreSQL，校验 `default_transaction_read_only`，跳过 Redis、排盘线程、共享执行器和后台任务。只读实例使用独立环境配置，其 `JWT_SECRET` 需与签发用户令牌的服务一致。

```bash
LETFATE_RECOVERY=read-only node --env-file=/etc/fateclaw/recovery.env apps/api/dist/app/index.js
```

反向代理将用户站根路径、`/recovery.js` 和 `/api/` 转发至只读实例。[只读路由](apps/api/src/interfaces/http/recovery-routes.ts)在响应头设置 `X-LetFate-Mode: read-only`。

| 接口 | 行为 |
| --- | --- |
| `GET /api/health` | 返回 `status: "ok"`、`mode: "read-only"` |
| `GET /api/ready` | 检查事务只读状态、消息表、会话序号字段和钱包流水表。成功返回 `status: "ready"`，失败返回 503 |
| `GET /api/recovery?section=sessions` | 当前用户的会话列表。省略 `section` 时默认返回此列表 |
| `GET /api/recovery?section=messages&session=<id>` | 指定会话的消息，`session` 必填 |
| `GET /api/recovery?section=ledger` | 当前用户的非零钱包流水 |
| 其他业务 API | 返回 503 |

`/api/recovery` 要求有效的用户令牌。每页最多 30 条，响应为 `{ items, next? }`，下一页将 `next` 作为 `before` 传入。常规运行时不设置 `LETFATE_RECOVERY`。

</details>

### 数据字典

当前 `public` 下有 101 张顶级表，视图和分区子表另计。消息的主键是 `(id, account_id)`，按 `session_sequence` 在会话内排序。一个 `request_id` 可关联多次模型尝试，但最多只有一条交付回执和一笔对话扣款流水。

<details>
<summary>请求实体关系、主键与唯一约束</summary>

下图描述普通网页对话从受理到结算的逻辑关联。线条表示通过字段关联的记录，实际外键和删除行为以 [Schema](apps/api/src/infrastructure/migrations/manifest.ts) 为准。`provider_usage` 仅统计 `purpose = 'chat'`，`wallet_transactions` 仅统计 `kind = 'overage_charge'`。

```mermaid
erDiagram
    chat_sessions ||--o{ messages : session_id
    chat_sessions ||--o{ agent_requests : session_id
    agent_requests ||--o| chat_submissions : request_id
    agent_requests ||--o{ turn_steps : request_id
    agent_requests ||--o{ conversation_actions : request_id
    agent_requests ||--o{ provider_usage : request_id
    agent_requests ||--o| agent_result_deliveries : request_id
    agent_requests ||--o| turn_commitments : request_id
    agent_requests ||--|| billing_request_reservations : request_id
    billing_request_reservations ||--o| wallet_transactions : request_id
```

`messages` 的主键是 `(id, account_id)`。从请求查提问时，取 `agent_requests.user_message_id`。查最终回复时，取 `agent_result_deliveries.final_message_id`。两种查询都要匹配 `account_id` 和 `session_id`。[`inspect-turn.sql`](docs/examples/inspect-turn.sql) 提供一次请求的只读查询，[实测结果](#按请求排障)覆盖待结算、零元结算、正常扣费和中断接管。

**唯一约束**

| 表 | 键 | 写入语义 |
| --- | --- | --- |
| `chat_submissions` | `PRIMARY KEY (user_id, submission_id)`，`UNIQUE (request_id)` | 相同提交编号复用受理回执 |
| `direct_paipan_commits` | `PRIMARY KEY (preview_id)` | [预览提交](#对话排盘的写入与去重)只能指向一组已保存的消息 |
| `turn_questions` | `PRIMARY KEY (request_id)`，`UNIQUE (answered_by)` | 发卡请求和答题请求分别定位同一张问题卡。未答时 `answered_by` 为空 |
| `turn_steps` | `PRIMARY KEY (request_id, execution_epoch, step_no)` | 同一请求重新领取后，新增的工具步骤使用新的执行代次 |
| `conversation_actions` | `PRIMARY KEY (request_id, action_id)` | [对话排盘](#对话排盘的写入与去重)按操作键去重 |
| `memory_items` | `UNIQUE (family_id, revision)` | 同一记忆的内容修订唯一 |
| `memory_evidence` | `UNIQUE NULLS NOT DISTINCT (item_id, source_id, source_revision, quote_start, quote_end)` | 同条目与来源修订的相同引文位置只登记一次，包括空位置 |
| `platform_skill_releases` | `PRIMARY KEY (skill_id)`，`UNIQUE (dir_name)` | 发布目录唯一，内容修订指针可在[发布和回退](#解读技能)时变更 |

同一会话在途请求数、消息顺序及对话扣款次数另受[部分唯一索引](#受理与调度)约束。

| 查询 | 关联方式 |
| --- | --- |
| 按会话读取消息 | `chat_sessions.id = messages.session_id` 且 `account_id` 一致。按 `session_sequence` 排序 |
| 按提交定位请求 | `chat_submissions` 的用户、会话及 `submission_id` 定位 `request_id` |
| 请求与最终回复 | `agent_requests.request_id = agent_result_deliveries.request_id`，通过 `final_message_id` 和 `account_id` 读取消息 |
| 用量与结算 | 同一 `request_id` 可以对应多条 `provider_usage`，结算状态见 `billing_request_reservations`，实扣见 `wallet_transactions` |
| 技能与版本 | `user_custom_skills.current_revision_id` 和 `platform_skill_releases.revision_id` 分别指向草稿与发布修订 |

</details>

<details>
<summary>PostgreSQL 数据表清单</summary>

「在线」表示参与请求或后台处理，「辅助」表示用于关联、导入或对账，「保留」表示数据库中存在且没有独立用户入口的记录。[`pnpm v2 audit`](scripts/v2-audit.mjs) 从此处读取 89 个基线条目，按 Schema 编号增减对象，并跳过「本机」标记的可选表。报告中的 `unlisted`、`missing`、`pending` 分别列出未登记、缺失和待应用的表。

<!-- v2-audit:tables:start -->

**用户与账户表**

| 表名 | 用途 | 核对内容 |
| --- | --- | --- |
| users | 在线 | 用户身份、授权版本、个人偏好和余额 |
| accounts | 辅助 | 账户归属和按账户查询的消息 |
| wechat_chat_session_links | 保留 | 会话与绑定账号的关联 |
| user_oauth_identities | 保留 | 外部登录身份映射 |
| user_api_keys | 保留 | 访问凭据的关联记录 |
| open_sessions | 保留 | 开放渠道会话，排除在站内个人历史以外 |
| client_profiles | 辅助 | 已关联的人物和原盘资料 |
| client_follow_ups | 保留 | 跟进记录 |

**会话与执行**

| 表名 | 用途 | 核对内容 |
| --- | --- | --- |
| chat_sessions | 在线 | 会话归属、计费确认、记忆代次和归档状态 |
| messages | 在线 | 按会话序号核对用户消息、盘面和已交付的回复 |
| chat_submissions | 在线 | 客户端提交编号与受理回执 |
| agent_requests | 在线 | 请求状态、执行代次、期限、结果与配置依据 |
| agent_result_deliveries | 在线 | 最终交付回执与消息的关联 |
| direct_paipan_commits | 在线 | 手动排盘预览的提交记录 |
| pi_session_contexts | 辅助 | 会话上下文及受众 |
| pi_session_frames | 辅助 | Pi 会话帧与增量链，核对归属和工具配对 |
| pi_session_cleanup_cursors | 保留 | 会话清理位置 |
| conversation_logs | 在线 | 对话日志和请求索引 |
| conversation_log_payloads | 辅助 | 历史跟踪详情及清理对象 |
| daily_usage | 在线 | 每日用量 |
| runtime_ipc_receipts | 保留 | 进程通信回执 |
| runtime_upgrade_tasks | 在线 | 启动升级记录 |
| runtime_config | 辅助 | 历史运行配置，当前并发限制见共享执行器 |
| schema_migrations | 在线 | 迁移账本与应用顺序 |

**模型和技能**

| 表名 | 用途 | 核对内容 |
| --- | --- | --- |
| agent_profiles | 已移除 | `0128` 删除，助手身份和风格写在系统提示词里 |
| skill_global_config | 在线 | 全站排盘开关 |
| user_custom_skills | 在线 | 站点草稿、资料归属和作者 |
| skill_content_revisions | 在线 | 内容文件、修订和校验值 |
| skill_content_imports | 辅助 | 文件导入记录 |
| platform_skill_releases | 在线 | 站点当前发布的解读资料版本 |
| platform_skill_trash | 在线 | 已移入回收站的资料 |
| skill_routing | 在线 | 适用范围、优先级、别名和默认流派 |
| agent_skill_reads | 在线 | 按请求核对实际查阅的文件 |
| skill_access_invites | 保留 | 资料访问邀请 |
| skill_bundles | 保留 | 资料包 |
| skill_bundle_items | 保留 | 资料包组成关系 |
| skill_comments | 保留 | 历史评论 |
| user_skill_subscriptions | 保留 | 历史订阅关系 |
| user_skill_subscription_bundle_sources | 保留 | 历史订阅来源 |
| official_model_configs | 在线 | 模型配置和连接信息 |
| official_model_pool_nodes | 在线 | 模型池成员、版本和权重 |
| official_model_pool_settings | 在线 | 启用状态、主节点和输入输出售价 |
| user_model_configs | 保留 | 用户模型配置 |
| user_model_preferences | 保留 | 用户模型偏好 |
| user_model_selections | 保留 | 用户节点选择 |
| model_billing_config | 辅助 | 计费配置 |
| system_secrets | 在线 | 敏感服务配置 |
| ai_service_status_schedule | 在线 | 服务探测调度 |
| ai_service_status_checks | 在线 | 连通性采样历史 |
| v2_local_model_controls | 本机 | 本机联调节点覆盖设置，正式库可省略 |

**钱包与订单**

| 表名 | 用途 | 核对内容 |
| --- | --- | --- |
| billing_request_reservations | 在线 | 按请求核对计费状态和扣费金额 |
| wallet_transactions | 在线 | 钱包实扣、入账和调整流水 |
| balance_grants | 在线 | 赠送余额、剩余额度和有效期 |
| monthly_billing_state | 在线 | 按月用量及费用汇总 |
| recharge_orders | 在线 | 支付订单、上游编号与入账状态 |
| completed_recharge_refunds | 辅助 | 已完成退款及原订单 |
| recharge_payment_config | 在线 | 充值开关、上下限与支付网关 |
| provider_rates | 在线 | 供应节点的采购单价 |
| provider_usage | 在线 | 按调用核对尝试、用量、价格和估算依据 |
| benefit_requests | 保留 | 额度请求 |
| benefit_daily_usage | 保留 | 额度每日消耗 |
| benefit_model_attempts | 保留 | 模型调用尝试记录 |
| membership_config | 保留 | 周期权益配置 |
| user_memberships | 保留 | 用户权益有效期 |
| registration_invite_policy | 保留 | 邀请规则 |
| registration_invite_accounts | 保留 | 邀请额度归属 |
| registration_invites | 保留 | 邀请记录 |

**记忆表**

| 表名 | 用途 | 核对内容 |
| --- | --- | --- |
| memory_control | 在线 | 全站记忆开关与策略版本 |
| memory_scopes | 在线 | 记忆归属、访问范围和授权 |
| memory_entities | 在线 | 记忆主体 |
| memory_items | 在线 | 条目、修订、状态和召回时间 |
| memory_sources | 在线 | 记忆来源及其有效状态 |
| memory_evidence | 在线 | 来源引用和原文范围 |
| memory_exclusions | 在线 | 排除记录 |
| memory_index_entries | 在线 | 可检索索引 |
| memory_jobs | 在线 | 自动整理、历史整理与重试状态 |
| memory_tool_results | 在线 | 记忆工具操作回执 |
| memory_usage | 在线 | 整理用量与供应商调用的对应关系 |
| memory_budget_reservations | 在线 | 记忆任务预算占用和结算 |
| memory_daily_budgets | 在线 | 每日预算与已用量 |

**站点运营**

| 表名 | 用途 | 核对内容 |
| --- | --- | --- |
| config_audit_logs | 在线 | 配置变更审计 |
| popup_announcements | 在线 | 公告、发布状态和版本 |
| announcement_polls | 在线 | 投票题目、模式与截止时间 |
| announcement_poll_options | 在线 | 投票选项及顺序 |
| announcement_poll_votes | 在线 | 按账号保存的选票 |
| issues | 在线 | 问题状态和内容 |
| issue_entries | 在线 | 讨论及状态变更记录 |
| issue_participants | 在线 | 参与者与阅读位置 |
| issue_user_moderation | 在线 | 反馈治理记录 |

<!-- v2-audit:tables:end -->

**执行器与业务扩展表**

以下表由[核对脚本](scripts/v2-audit.mjs)按 Schema 编号登记。

| 表名 | 数据用途 |
| --- | --- |
| `closed_billing_accounts` | 注销账号的财务归属 |
| `turn_commitments` | 请求执行中的费用占用 |
| `conversation_summaries` | 会话摘要 |
| `turn_questions` | 问题卡、有效期和答复请求 |
| `turn_steps` | 按执行代次记录工具步骤和事件序号 |
| `conversation_actions` | 记录排盘等操作的执行结果，供重试去重 |
| `chat_sequence_counters` | 会话内消息序号分配 |
| `skill_reference_index` | 已发布资料的索引 |
| `chat_shares` | 分享令牌摘要、消息范围、快照、有效期 |
| `reading_matters`、`reading_updates` | 按请求固定的事项和后续记录 |
| `chart_bookmarks` | 原盘收藏、标签、笔记及修订版本 |
| `provider_cost_evidence` | 采购成本与用量凭证 |
| `ops_exception_followups` | 异常状态、跟进人及备注 |

`provider_cost_ledger` 和 `provider_public_estimates` 是视图，分别汇总采购依据与 DeepSeek 人民币估算。

</details>

## 开发与测试

从仓库根目录执行命令。共享包导出指向 `dist`。首次单独运行 Vitest 或导入共享类型前，先执行 `pnpm run build:contracts`。以 `pnpm exec tsx --conditions=development` 运行后端 TypeScript 文件时，`#modules/*` 等别名指向源码。

| 目的 | 命令 |
| --- | --- |
| 类型、Lint、API 格式 | `pnpm run typecheck`、`pnpm lint`、`pnpm run format:check` |
| 只检查改动的模块 | 给 Vitest 传测试文件或目录，例如 `pnpm exec vitest run apps/agent-runtime/tests/shared-turn.test.ts` |
| 默认测试 | `pnpm test`。依赖专用数据库变量的集成用例会跳过 |
| 浏览器环境下的组件测试 | `pnpm exec vitest run --project dom`。需要 DOM 的文件在 [Vitest 配置](vitest.config.ts)中登记 |
| 构建后端与两个静态站 | `pnpm run build:all` |
| 对照主线程和工作线程的排盘结果 | `pnpm run build:backend` 后执行 `node scripts/v2-check-charts.mjs` |
| 文档链接、已发布的迁移 | `node scripts/check-markdown-links.mjs`、`node scripts/check-published-migrations.mjs HEAD` |

[排盘一致性测试](scripts/v2-check-charts.mjs)对七种盘各取 20 组时间输入，比较主线程和工作线程生成的结构化结果、盘文和计算摘要。会话回归使用 [30 个集成场景](docs/letfate/scenarios.json)及[对应的 PostgreSQL 测试](apps/api/tests/runtime/v2-scenarios-postgres.integration.test.ts)。

<details>
<summary>开发服务、临时数据库与测试命令</summary>

**开发进程**

| 命令 | 启动内容 |
| --- | --- |
| `pnpm run dev` | 构建共享类型，启动 API、共享执行器、后台任务、用户站与管理站 |
| `pnpm run dev:light` | 仍可运行对话和排盘，跳过日常清理、结算巡检、服务探测和记忆后台任务 |
| `pnpm run dev:api` / `pnpm run dev:api-only` | 分别单独启动完整或轻量后端 |
| `pnpm run dev:web` / `pnpm run dev:admin` | 单独启动用户站或管理站，需要已有 API |

用户站 [3001](http://localhost:3001/) 和管理站 [3002](http://localhost:3002/) 默认把 `/api/*` 代理给 `localhost:3000`。若自行更改 API 端口，同时给两个前端进程设置 `NEXT_PUBLIC_API_BASE`。在本机调试可用 `API_HOST=127.0.0.1 pnpm run dev` 限制 API 监听地址。

```bash
curl -fsS http://localhost:3000/api/ready
curl -fsS http://localhost:3001/api/ready
curl -fsS http://localhost:3002/api/ready
curl -fsS http://localhost:3000/api/paipan/catalog
```

停止开发进程用 `Ctrl+C`。使用 Compose 的开发环境可以另行执行 `docker compose stop`，下次用 `docker compose start` 启动。

**临时数据库与运行包验证**

[验证脚本](scripts/v2-verify.sh)需要 Bash、`lsof`、PostgreSQL 工具（含 `initdb`、`pg_ctl`、`createdb`、`psql`）和 `redis-server`。以能运行 `initdb` 的普通用户执行。可执行文件可以在 `PATH`，也可以放在 `.fateclaw/v2-local/pg/bin/` 和 `.fateclaw/v2-local/redis-server`。只安装 Docker 容器内的数据库，宿主机上仍会缺这些命令。

| 需要验证的范围 | 命令 |
| --- | --- |
| 对话场景 | `pnpm v2 test apps/api/tests/runtime/v2-scenarios-postgres.integration.test.ts` |
| 只跑集成测试，范围与 [CI](.github/workflows/ci.yml) 一致 | `pnpm v2 test .integration.test.ts` |
| 全量回归，包含上述两项 | `pnpm v2 test` |
| 打包后启动、排盘和执行器恢复 | `pnpm v2 verify` |

按需选择命令，同一时间运行一条。脚本创建临时 PostgreSQL 和 Redis，使用 55484、56484 端口，另预留 3654 给打包验证。测试结束会关闭并清理临时服务。`verify` 解包后复用工作区依赖，检查就绪、排盘、共享执行器异常退出后的接管和单次交付。生产机器的依赖安装仍要按[部署指南](#部署)单独验证。

```bash
pnpm v2 test apps/api/tests/runtime/shared-capacity-postgres.integration.test.ts \
  apps/api/tests/runtime/v2-scenarios-postgres.integration.test.ts
pnpm v2 verify
```

[共享容量测试](apps/api/tests/runtime/shared-capacity-postgres.integration.test.ts)覆盖低余额并发与同会话互斥。[场景测试](apps/api/tests/runtime/v2-scenarios-postgres.integration.test.ts)覆盖重复提交、接管、单次交付和按量结算。[运行包验证](scripts/v2-verify.sh)在独立数据库建立一条已登记调用的请求，终止执行器并将测试租约置为过期，断言代次递增、终态消息只有一条且没有扣款。

**Agent 运行时单元测试**

```bash
pnpm run build:contracts
pnpm exec vitest run \
  apps/api/tests/runtime/turn-context.test.ts \
  apps/agent-runtime/tests/pi-runtime/turn-history.test.ts \
  apps/agent-runtime/tests/pi-runtime/model-pool.test.ts \
  apps/agent-runtime/tests/shared-turn.test.ts
```

[历史投影](apps/api/tests/runtime/turn-context.test.ts)与[窗口裁剪](apps/agent-runtime/tests/pi-runtime/turn-history.test.ts)分别测试问答顺序、优先级和超长输入。[模型池测试](apps/agent-runtime/tests/pi-runtime/model-pool.test.ts)覆盖首段内容前后的故障切换、节点容量及取消。[单轮测试](apps/agent-runtime/tests/shared-turn.test.ts)覆盖重复读取、工具事件、问题卡和盘面冲突。

</details>

<a id="隔离联调"></a>

<details>
<summary>隔离联调的配置来源、端口与备份</summary>

[本地管理脚本](scripts/v2-local.mjs)为已有站点维护一套独立数据库与静态站。除测试环境所需的 PostgreSQL 和 Redis 工具外，另需 `rsync`、Python 3、`pg_dump` 和 `pg_restore`。

**启动前先确认配置来源。** [启动器](scripts/start-local-v2.mjs)通过[只读连接](scripts/v2-read-source.mjs)访问根目录 `.env` 的 `DATABASE_URL` 指向的数据库。它需要已启用的模型池、可用的主节点和对应凭据。自定义上游地址必须使用 HTTPS。空库无法完成此步骤。

模型窗口预检在本地完成。联调时的对话、试读和记忆整理会访问配置的供应商，可能产生费用。联调前核对配置源授权，使用虚构测试资料。

```bash
pnpm v2 up
pnpm v2 status
```

| 项目 | 地址或文件 |
| --- | --- |
| 用户站与 API | [127.0.0.1:3620](http://127.0.0.1:3620/) |
| 管理站 | [127.0.0.1:3621](http://127.0.0.1:3621/) |
| 本地 PostgreSQL 与 Redis | `127.0.0.1:55482` 和 `127.0.0.1:56482` |
| 测试用户与管理密钥 | `.fateclaw/v2-local/local-login.txt`，仅首次初始化时生成 |
| 运行文件与日志 | `.fateclaw/v2-local/runtime/`、`.fateclaw/v2-local/logs/` |

- 改动前端后执行 `pnpm v2 refresh web` 或 `pnpm v2 refresh admin`。改动后端用 `pnpm v2 refresh api`。涉及协议时用 `pnpm v2 refresh all`。更新后端会检查在途请求并先备份本机库。
- `pnpm v2 import-skills public` 会备份联调库，再从配置源导入符合条件的公开资料。名称和内容校验值都与[技能目录](scripts/v2-skill-catalogue.json)一致时，自动补齐缺失的目录记录，保留已有设置。核对草稿和内容后，在管理站单独发布。
- `pnpm v2 audit` 只读核对本机表清单、发布目录、历史会话链及账本。`pnpm v2 backup` 保存数据库快照，`pnpm v2 rehearse` 在临时库还原并校验。
- `pnpm v2 down` 停止服务。若提示仍有排队或执行中的请求，等它们结束后重试。重启沿用原数据，保管好整个 `.fateclaw/v2-local/` 目录。

</details>

[返回目录](#目录)

## English

FateClaw is a self-hosted, open-source application for Chinese divination charts and AI-assisted interpretation. The Fastify API exposes seven TypeScript chart engines. The user and admin sites are separate Next.js static exports. PostgreSQL stores requests, chart messages and billing records. Redis carries live events and caches previews.

<details>
<summary>Quickstart, model configuration and deployment</summary>

Requirements are Node.js `>=24.15 <25`, pnpm `11.5.0`, PostgreSQL and Redis. The Compose file starts PostgreSQL 18 and Redis 7.

```bash
git clone --branch letfate-v2 https://github.com/Coaixy/FateClaw.git
cd FateClaw
pnpm install --frozen-lockfile
docker compose up -d
cp -n .env.example .env
```

Check `DATABASE_URL` and `REDIS_URL` in `.env`. The API initializes the database schema at startup. Use a dedicated development database. Generate separate values for `JWT_SECRET` and `MANAGER_KEY` by running `openssl rand -hex 32` twice. Keep both local frontend origins in `ALLOWED_ORIGINS`.

```bash
pnpm run dev
```

The [user site](http://localhost:3001/) runs on port 3001 and the [admin site](http://localhost:3002/) on 3002. Run the following checks in a second terminal. Chart previews require neither a login nor a model provider.

```bash
curl -fsS http://localhost:3000/api/ready
curl -fsS http://localhost:3000/api/paipan/preview \
  -H 'Content-Type: application/json' \
  -d '{"skill":"iching-paipan","input":{"method":"three","numbers":[38,72,19],"datetime":"2026-12-23 10:30"}}'
```

The readiness response should report `ready`. The Liuyao example returns `688878` in `skillContextEntry.artifactData.yaoString`. Changing the bottom line of Bi (比) yields Tun (屯). The [chart reference](#排盘引擎) also covers Bazi, Ziwei Doushu, Zhouyi Jingzhan, Meihua Yishu, Qimen Dunjia and Da Liu Ren.

**Configuration and deployment**

Sign in with `MANAGER_KEY` at the admin site. Configure a model node and token prices at `/system/models/`. Create a regular account at `/users/` and grant test credits. Self-service registration and SMS password recovery require Aliyun Dypnsapi. Saving a preview to a conversation is free. AI requests are billed by token usage.

Build the deployment archives with `NEXT_PUBLIC_API_BASE=https://api.example.com pnpm run pack`. Deploy the two static sites separately. The API starts its own executor. See [deployment](#部署), [HTTP endpoints](#http-接口) and [configuration](#环境变量) for details in Chinese.

</details>

## 参与项目

[贡献指南](CONTRIBUTING.md) · [行为准则](CODE_OF_CONDUCT.md) · [安全反馈](SECURITY.md) · [返回目录](#目录)

术数解读仅供研究与个人探索，AI 回复可能有误。AI interpretations may be inaccurate and do not constitute professional advice.

[GPL-3.0-only](LICENSE) · [NOTICE](NOTICE) · Copyright (C) 2026 Gavriel.
