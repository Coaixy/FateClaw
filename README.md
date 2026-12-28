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

在仓库目录中使用 Node.js `>=24.15 <25`、pnpm `11.5.0`、PostgreSQL 17 或 18（含 `pg_trgm` 和命令行工具）、Redis 7、Bash、Python 3、`rsync` 和 `lsof`。本地启动器适用于 macOS 和 Linux。使用普通用户运行 `initdb`。

```bash
pnpm install --frozen-lockfile
pnpm v2 up
pnpm v2 status
```

[本地启动器](scripts/v2-local.mjs)在 `.fateclaw/letfate-v2/` 内创建专用 PostgreSQL 集群、Redis 目录、独立运行配置和随机密钥。它从空库开始，不加载仓库根目录的 `.env`。首次启动会构建两个静态站点和后端，耗时较长。

| 服务 | 地址和用途 |
| --- | --- |
| 用户站 | [开始排盘](http://127.0.0.1:3630/ai-chat/) |
| API | [就绪检查](http://127.0.0.1:3630/api/ready)，正常返回 PostgreSQL 和 Redis 均为 `ok` |
| 管理站 | [打开管理站](http://127.0.0.1:3631/)，登录密钥保存在 `.fateclaw/letfate-v2/owner-key.txt` |
| 数据服务 | 本机 PostgreSQL `55483` 的 `letfate_v2` 库，Redis `56483` |

更新代码后用 `pnpm v2 refresh web`、`admin`、`api` 或 `all` 重建对应部分。`pnpm v2 down` 停止服务并保留本地数据。再次运行 `up` 会沿用已构建的文件和已有库。停止或更新 API 前要等所有对话交付完成。

### 验证排盘

另开终端，按北京时间 `2026-12-23 10:30` 提交三数起卦请求。

```bash
curl -fsS http://127.0.0.1:3630/api/paipan/preview \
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

1. 初始库只有系统配置和七种排盘开关。前往管理站 `/system/models/`，选择「新建模型」，配置协议、接口地址、模型、密钥、权重和每百万 Token 的输入与输出积分单价。单价均为 1 至 1000000 的整数。
2. 选择「检查配置」查看各场景的上下文容量，再确认保存。预检只检查容量。节点连通性和回答质量需要用测试对话验证。进入「对话与计费」可修改统一价格或暂停服务。暂停后不再派发模型调用，排队和需要再次调用模型的解读也会中止。
3. 在 `/users/` 创建普通测试用户、调整余额或发放赠送积分。使用该用户登录用户站，选一张原盘提问。在 `/logs/` 核对回复和调用，在 `/billing/` 核对扣费。首次使用无需导入用户、订阅、模型或技能。

### 用户站

- 在「排盘与工具」选择盘种。预览后可以只存盘，也可以直接建立对话。「我的盘库」支持搜索、收藏和双盘对照。
- 「本轮设置」管理下一次提问的排盘方式与记忆授权。发送成功或切换会话后恢复默认。临时对话不使用个人设定和跨会话记忆。
- 从「个人」进入记忆和个人设定。钱包流水可回到仍有权限查看的回复。

## 系统架构

| 模块 | 职责 |
| --- | --- |
| [Web](apps/web/) 与 [Admin](apps/admin/) | 分别构建为静态站点。共享 [UI 组件](packages/chat-ui/src/) 和 [接口类型](packages/contracts/src/) |
| [API 入口](apps/api/src/app/index.ts) | 初始化独立库、同步排盘开关、连接 Redis、启动 HTTP、WebSocket、共享执行器和后台任务 |
| [执行器](apps/api/src/app/executor.ts) | 一个受 API 监督的子进程。并发领取 PostgreSQL 队列中的请求并调用同一个 Agent 入口 |
| [Agent](apps/agent-runtime/src/shared-turn.ts) | 构建模型上下文，调度模型和工具。通过 [host](apps/api/src/runtime/turns/host.ts) 访问本站的盘面、记忆、技能与计费 |
| PostgreSQL | 持久化盘面、会话、每轮执行、钱包和运营数据。数据库事务是受理、交付和结算的边界 |
| Redis | 预览缓存、访问限流、实时事件与短期凭证。断线后的最终结果从 PostgreSQL 获取 |

```mermaid
flowchart LR
  Web[用户站] --> API[Fastify]
  Admin[管理站] --> API
  API --> PG[(PostgreSQL)]
  API <--> Cache[(Redis)]
  API -->|启动和监督| Executor[共享执行器]
  Executor <--> PG
  Executor --> Cache
  Executor --> Agent[Agent 与工具]
  Agent --> Provider[模型服务]
  API --> Chart[排盘工作线程]
  Executor --> Chart
```

## HTTP 接口

用户请求带 `Authorization: Bearer <token>`，管理站请求带 `X-Admin-Key`。`MANAGER_KEY` 拥有站点配置权限，`USER_MANAGER_KEY` 只用于受限用户管理。JSON 请求指定 `Content-Type: application/json`。校验失败会返回 4xx 与 `error`。涉及余额、权限和版本的冲突应先刷新服务器状态。

| 入口 | 用途 |
| --- | --- |
| [`/api/auth`](apps/api/src/interfaces/http/auth-routes.ts) | 登录、注册和账号验证 |
| [`/api/profile`](apps/api/src/interfaces/http/profile-routes.ts) | 个人设定和本轮可用权限 |
| [`/api/paipan`](apps/api/src/interfaces/http/paipan-routes.ts) | 盘种目录、预览、干支反推和确认保存 |
| [`/api/chat-sessions`](apps/api/src/interfaces/http/chat-sessions-routes.ts) | 对话、消息、盘库、分享、日记和断线恢复 |
| [`/api/memory`](apps/api/src/interfaces/http/memory-routes.ts) | 记忆设置、内容、来源、排除及后台任务 |
| [`/api/billing`](apps/api/src/interfaces/http/billing-routes.ts) | 余额、流水和充值 |
| [`/api/admin`](apps/api/src/interfaces/http/admin-routes.ts) | 用户、模型、计费、技能、日志和运营 |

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
curl -fsS http://127.0.0.1:3630/api/paipan/ganzhi-reverse \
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
2. [`normalizeChartParameters`](apps/api/src/modules/chat/paipan-runtime.ts) 将日期时间分隔符 `T` 替换为空格，执行跨字段检查，再按注册表填充默认值，检查类型、范围、枚举及条件必填项。预览和对话工具都会拒绝参数表之外的字段。六爻和经占的 `coinTosses` 另行与手动爻码逐次核对。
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

预览在 Redis 保留 30 分钟。登录后将 `previewId` 和一个 `target` 提交到 `POST /api/paipan/commit`。保存成功得到 `chart_id`、`version_id` 和 `generation`。同一用户、同一目标重试会返回已保存的结果。改换目标会产生冲突。

| `target` | 效果 |
| --- | --- |
| `library` | 仅存盘。没有会话、消息或模型费用 |
| `new_session_from_preview` | 存盘并创建会话、排盘请求和盘面结果两条消息 |
| `current_session` | 另传 `sessionId`，保存到本人空闲的现有会话 |

修改参数时向 `/api/paipan/preview` 传入同一盘种、新输入和 `revisionOf: { versionId }`。临时对话还需传 `revisionOf.sessionId`。保存会建立同一张盘的下一版本，原回复继续引用原版本。参见 [盘库实现](apps/api/src/infrastructure/repositories/chart-repository.ts) 与 [预览确认事务](apps/api/src/infrastructure/repositories/direct-paipan-repository.ts)。

用本机测试用户的 `FATECLAW_TOKEN` 运行 `node docs/examples/chart-session.mjs`，验证预览、重复提交、原盘读取和 WebSocket 连通性。这个示例会新增一场对话和两条消息。

## 会话协议

### 提交消息

`POST /api/chat-sessions` 创建会话。可传 `title`、`temporary` 和客户端生成的 UUID `submission_id`。通过 `POST /api/chat-sessions/s/{sessionId}/messages` 提交问题。每次新提问生成独立的 UUID，网络中断后的重试沿用原编号和原内容。

```json
{
  "content": "比较甲乙两张盘，先列出原盘依据。",
  "submission_id": "ae5babb6-1047-449c-b758-76fb40232f94",
  "selected_version_id": "version-a",
  "comparison_version_id": "version-b",
  "chart_mode": "read",
  "max_charge_coins": 2.5
}
```

替换示例中的两个版本 ID。第一张必填才能指定第二张，两者不能相同。`chart_mode: "new"` 请求重新排盘，可另给 `new_chart_pair` 指定两个盘种。选原盘与新排互斥。`max_charge_coins` 允许 0.01 至 1000000 积分，精确到分。

自贴盘使用独立请求格式。问题只在 `pasted_board.question` 传一次。贴盘与新排、选原盘、问题卡答复和记忆编辑授权互斥。

```json
{
  "input_kind": "user_pasted_board",
  "pasted_board": {
    "category": "六爻",
    "content": "本卦水地比，初爻动，变水雷屯。",
    "question": "请按这张盘解释初爻。"
  },
  "skip_memory": true
}
```

成功受理会返回 `accepted` 和 `request_id`。同一用户重复提交相同编号会定位原请求。复用编号更改内容或会话会返回 409。完整字段见 [会话契约](packages/contracts/src/chat/index.ts)。

### 问题卡答复

收到带 `question_id` 的原生问题卡后，发送 `interactive_answer: true`、`question_id`、`content` 和 [结构化选择](packages/contracts/src/chat/branches.ts)。服务端按保存的题目和分支重算答案路径。回答过、已过期、上下文已清空或已有后续请求的卡片不可再用。填写过程不会调用模型。

### 断线恢复

下列相对路径都基于 `/api/chat-sessions/s/{sessionId}`。

| 方法和路径 | 读取内容 |
| --- | --- |
| `POST /stream-ticket` → `WS /stream?ticket=…` | 取得短期票据后连接当前会话的实时流。重连时重新申请 |
| `GET /messages/receipts/{submissionId}` | 提交响应丢失时核实是否已受理 |
| `GET /turns/{requestId}?after_seq=0&epoch=0` | 按执行代次和序号读取进度，执行代次变化时丢弃旧进度 |
| `GET /messages?limit=50` | 获取持久化消息，较早记录使用 `before_id` 游标 |
| `POST /messages/cancel` | 提交 `request_id` 请求停止。最终状态以服务端为准 |

## 原盘与分享

- `POST /api/chat-sessions/boards/search` 按盘种、日期、关键词、收藏或标签检索。`GET /api/chat-sessions/boards/{versionId}` 获取原盘和摘要。临时盘仅原会话可用，需指定 `session_id`。
- `GET /api/chat-sessions/s/{sessionId}/boards` 返回该会话使用的盘面。可重复提供 `version` 查询指定版本，每次最多 50 个。跨会话选盘只带入对应盘面，原会话问题和其他聊天内容留在原处。
- [收藏和笔记](apps/api/src/modules/chat/bookmarks.ts) 按版本保存并校验修改次数。[日记](apps/api/src/modules/chat/journal.ts) 以 `request_id` 固定解读并追加后续记录，引用顺序以最终回复的 `metadata.reading.chartVersionIds` 为准。

### 预览并确认分享

在对话路径下先 `POST /share/preview`，选择消息、有效天数（1、7 或 30）、是否包含问题和盘面、需遮盖的文本及是否跟随后续消息。核对预览后向 `/share` 提交相同范围及预览的 `digest`。分享内容变化后需重新确认。包含盘面时请单独检查结构化盘面里可见的资料。

通过 `GET /shares` 管理链接，`DELETE /shares/{id}` 撤回。临时对话不能分享。归档会话、删除相关消息或到期都会使相应分享失效。详见 [分享范围和快照](apps/api/src/modules/chat/scoped-shares.ts)。

## 共享执行器

| 状态 | 已提交的数据与下一步 |
| --- | --- |
| `queued` | [受理](apps/api/src/runtime/turns/submit.ts) 在一个事务内写入问题、请求、盘面引用、价格、费用单和授权。一个会话同时只能有一轮未完成的工作 |
| `running` | [领取](apps/api/src/runtime/turns/queue.ts) 后获得执行代次和租约，按引用读取本会话的历史与盘面。工具操作有单独的去重标识 |
| `result_ready` | 模型结果已经持久化，等待交付。结果写入前复核取消状态、截止时间、输出和盘面事实 |
| `completed` | [交付](apps/api/src/runtime/turns/deliver.ts) 将回复、问题卡、用量回执、运营日志和完成状态一次提交，再按 `request_id` 结算 |

### 故障恢复

API 监督一个执行器子进程。失去租约的旧进程不能覆盖接手者的结果。已派发模型调用却没有可靠结果时，接手者以中断结束并释放预留。已经存好的结果可以直接继续交付。回复已保存但结算暂时失败时，后台只处理已有用量回执的待结算费用单。检查方法见 [按请求排障](#按请求排障)。

## Agent 运行时

### 上下文组成

[上下文装配](apps/api/src/runtime/turns/context.ts) 读取本轮消息、原盘、近期问答和已回答的问题卡。`turns.input` 只保存输入选项、授权与表单结果。消息正文、完整会话历史和原盘结果通过引用读取。运行配置保存节点版本，实际密钥在调用前由服务端取得。

### 节点选择与故障切换

[模型调度](apps/agent-runtime/src/pi-runtime/) 从启用且已配置凭据的节点中筛选可容纳上下文的候选，考虑权重、健康状态和冷却。每次调用都先检查本轮可用预算。配置变化后旧代次的健康结果不会覆盖新配置。

## 解读技能

排盘算法由代码注册。管理站 `/skills/` 管理解读技能的 `SKILL.md`、参考资料、适用盘种、别名和优先级。编辑草稿不会覆盖已发布内容。发布指针指向不可变版本，撤回时取消当前发布授权。执行中的工具读取也需要复核发布状态。

## 跨会话记忆

初始自动学习、召回和对话编辑均关闭。用户能手工保存、修订和遗忘条目，查看来源或排除原文。启用自动学习后可选择是否召回、是否允许通过聊天编辑。关闭学习时这两项同时关闭，既有记录仍可管理。历史整理需要单独发起。

- 本轮设置读取 `GET /api/profile/turn-permissions`，只返回 `memory`、`soul` 两个开关。`skip_memory: true` 跳过当次记忆与个人设定。临时会话在服务端强制执行相同限制。
- `memory_action` 可授权本轮执行 `remember`、`update`、`forget` 或 `soul` 中的一种。授权还要满足用户设置，发出下一条消息时需重新选择。
- `GET /api/profile/soul` 获取正文与 `sha256`。`PUT /api/profile/soul` 传 `content` 和读取时的 `base_hash`。若版本不一致会返回 409。
- [记忆任务](apps/api/src/modules/memory/jobs.ts) 处理候选提取和历史整理。任务执行前复查用户、来源、清空代次和租约。来源撤销后撤回相应证据。后台调用受独立的站点日预算限制。

## 计费与结算

### 结算条件

新请求锁定受理时的输入和输出单价。按请求汇总有效用量，计算 `round((输入 Token × 输入单价 + 输出 Token × 输出单价) / 1000000, 2)`。实际扣款还受本轮上限、其他预留和可用额度约束。普通系统失败、无效输出、缺失新盘或盘面事实冲突免扣。用户主动停止时按已知的有效用量结算。

[结算事务](apps/api/src/infrastructure/repositories/model-billing-repository.ts) 先处理赠送批次，再扣购买余额。每个请求最多产生一笔用量扣款。零费用也会完成结算。充值按订单和渠道交易编号去重。注销后才收到的支付成功通知进入人工核对，不能记到复用登录标识的新账户。

用户积分与供应商成本分别核算。模型调用记录包括失败尝试和未知用量。采购费率、补录凭证和公开价格估算单列，不能据此追加用户扣费。

## 管理接口

- [模型配置](apps/api/src/interfaces/http/admin-system-routes.ts) 提供 `GET /api/admin/system-config`、`POST /api/admin/system-config/model/preflight` 和 `PUT /api/admin/system-config/model`。保存必须提供读取时的 `revision`、服务开关 `enabled`、价格和节点列表。停用或移除主节点前需先指定其他启用节点。
- `/api/admin/billing/charges` 查看每轮费用。`/api/admin/billing/wallet-transactions` 查看钱包流水，`/api/admin/billing/recharge-orders` 核查支付与入账状态。
- `/api/admin/skills/site` 管理站点解读资料，`/api/admin/skills/global` 控制可用排盘算法。模型池和站点记忆开关独立管理。

## 公告与反馈

用户站通过 `/api/announcements` 读取公告与投票，通过 `/api/issues` 提交反馈和评论。管理站提供公告发布和反馈处理。异常跟进保留负责人、备注和状态，原始调用与财务记录仍可独立核对。

## 运行监控

`GET /api/health` 检查进程，`GET /api/ready` 检查 PostgreSQL 和 Redis。`GET /api/admin/runtime-status` 用于查看执行器和队列状态。就绪并不代表已配置模型、短信或支付。

### 按请求排障

在本地管理站找到 `request_id`，对相应的专用测试库运行[只读查询](docs/examples/inspect-turn.sql)。脚本检查执行代次、盘面引用、模型尝试、交付、费用单与扣费流水。

```bash
psql -X -h "$PWD/.fateclaw/letfate-v2" -p 55483 -U letfate -d letfate_v2 \
  -v request_id="$REQUEST_ID" -f docs/examples/inspect-turn.sql
```

`LETFATE_RECOVERY=read-only` 用于已初始化的 v2 库。API 校验只读连接与结构标识，进入维护模式，暂停执行器、后台写入和正常提交。

## 环境变量

本地 `pnpm v2 up` 自动生成专有配置。手工开发可使用 [Compose](docker-compose.yml) 提供的独立 PostgreSQL 和 Redis，按 [配置样例](.env.example) 在当前进程显式提供变量。API 直接读取进程环境。样例里的数据库连接只适用于本机开发。

| 配置 | 作用 |
| --- | --- |
| `DATABASE_URL`、`REDIS_URL` | 指向专用空库与独立缓存实例。Compose 默认映射到 `55485` 和 `56485` |
| `JWT_SECRET`、`MANAGER_KEY`、`USER_MANAGER_KEY` | 令牌、站点管理、受限用户管理各用单独随机值。非测试环境密钥至少 32 个字符 |
| `API_HOST`、`API_PORT`、`PUBLIC_API_BASE_URL`、`PUBLIC_WEB_BASE_URL` | 监听地址和用户可访问的外部地址 |
| `ALLOWED_ORIGINS`、`TRUST_PROXY` | 逗号分隔的浏览器来源和受信任的反向代理范围 |
| `ALIYUN_SMS_ACCESS_KEY_ID`、`ALIYUN_SMS_ACCESS_KEY_SECRET`、`ALIYUN_SMS_ENDPOINT` | 短信验证服务 |
| `PAYMENT_CALLBACK_ALLOWED_HOSTS` | 支付回调允许的主机，实际收款配置独立保存 |
| `MAX_OVERDRAFT_COINS`、`LOW_BALANCE_CONCURRENCY_THRESHOLD_COINS` | 透支上限和低余额并发限制阈值，默认分别为 50 和 5 积分 |

## 部署

`pnpm run build:all` 构建后端和两个静态站点。`pnpm start` 从 `apps/api/dist/app/index.js` 启动服务并监督执行器。用户站与管理站分别输出到 `apps/web/out` 和 `apps/admin/out`。独立域名部署前，构建时设置用户站和管理站所用的 API 地址，并在反向代理上转发 WebSocket。

`pnpm run pack` 生成归档。后端包按 [运行时入口依赖](scripts/v2-runtime-files.mjs) 收集文件，包含 v2 初始化 SQL。运行配置、凭据和数据库需要独立提供。可先在隔离环境执行 `pnpm v2 verify` 复核包内启动与恢复过程。

## 数据库

v2 从独立的 PostgreSQL 空库开始。[初始化程序](apps/api/src/infrastructure/schema/bootstrap.ts) 使用事务级锁串行化首次安装，加载 [0001 结构](apps/api/src/infrastructure/schema/0001/) 并记录 `letfate_v2_0001` 与校验值。重复启动核对标识、校验值、必需的表、视图及触发器。未知的非空库、旧结构、校验不符或缺表会中止启动。请核对连接与运行版本，保留原库供检查。

**v1 的清洗和导入是独立工作。** v2 不连接 v1，不包含旧库升级链。参见 [两版完整表名、关系与数据取舍](docs/letfate/schema.md)。

### 数据字典

| 模块与建表定义 | 表数 | 用途 |
| --- | ---: | --- |
| [用户与钱包](apps/api/src/infrastructure/schema/0001/identity.sql) | 3 | 用户持有登录凭据、角色和个人设定。钱包 ID 独立于登录 ID，用户创建时自动开户。初始化记录只存结构标识和校验值。 |
| [盘库](apps/api/src/infrastructure/schema/0001/charts.sql) | 4 | 一张盘有多个不可变版本。收藏、标签和笔记绑定具体版本。一次预览只能确认到一个目标。 |
| [会话与日记](apps/api/src/infrastructure/schema/0001/conversations.sql) | 5 | 消息归属一个用户和一个会话，按会话内序号排序。分享保留展示快照。日记引用已交付的解读，后续记录独立追加。 |
| [单轮解读](apps/api/src/infrastructure/schema/0001/execution.sql) | 6 | 一轮保存提交标识、问题与回复引用、用量和执行状态。盘面有明确顺序，问题卡只能回答一次，工具操作可去重，运营日志可单独清理。 |
| [排盘和解读技能](apps/api/src/infrastructure/schema/0001/skills.sql) | 5 | 内置算法按盘种启停。解读技能的草稿、发布指针与内容版本分开存，索引服务于资料搜索，读取记录用于追溯。 |
| [模型与采购成本](apps/api/src/infrastructure/schema/0001/models.sql) | 8 | 服务统一定价。节点自己保存路由权重、冷却与探测状态。凭据隔离。每次调用有独立记录，费率与补录依据用于采购核对。 |
| [计费和支付](apps/api/src/infrastructure/schema/0001/billing.sql) | 6 | 一轮一张费用单。充值订单、赠送批次、钱包流水按钱包 ID 关联，交易渠道配置与用户数据隔离。按日累计供运营查询。 |
| [跨会话记忆](apps/api/src/infrastructure/schema/0001/memory.sql) | 12 | 站点、用户分别控制权限。事实和证据按主体归属，删除与遗忘由排除记录约束。任务管理租约和重试。每次后台调用在同一行预留和结算。 |
| [运营](apps/api/src/infrastructure/schema/0001/operations.sql) | 10 | 反馈、参与人、评论、审核、公告、投票、异常跟进及配置审计。 |

共 59 张表，包含结构记录表。另有 `wallet_balances`、`provider_cost_ledger` 和 `provider_public_estimates` 三个视图。执行 `pnpm v2 audit` 只读检查钱包、消息、盘面、用量与实际扣款的一致性。

| 本地维护命令 | 用途 |
| --- | --- |
| `pnpm v2 backup` | 对专用 v2 本地库做一致性快照，备份放在 `.fateclaw/letfate-v2/backups/` |
| `pnpm v2 rehearse` | 在临时 PostgreSQL 集群中恢复该快照，逐表比对行数和内容摘要，然后再次核对业务关系。结束后删除临时集群 |
| `pnpm v2 estimate 30` | 只读计算近 30 天的公开价格估算，接受 1 至 365 天 |

## 开发与测试

```bash
pnpm lint
pnpm run typecheck
pnpm v2 test
pnpm run build:all
node scripts/v2-check-charts.mjs
pnpm v2 verify
node scripts/check-markdown-links.mjs
```

- [隔离测试](scripts/v2-verify.sh) 使用临时 PostgreSQL、Redis 和测试凭据。请预留本机端口 `55484`、`56484`、`3654`。结束后停止并清理测试实例。普通 `pnpm test` 未提供测试库时无法覆盖全部集成场景。
- [业务场景](docs/letfate/scenarios.json) 由 [PostgreSQL 集成测试](apps/api/tests/runtime/v2-scenarios-postgres.integration.test.ts) 覆盖，包括重复提交、临时会话、双盘、用户授权、费用上限和中断恢复。
- [排盘检查](scripts/v2-check-charts.mjs) 对照当前进程和独立工作线程的结果。打包验证会在一次性环境中结束执行器进程并检查恢复、免扣和预留释放。
- 手工开发可运行 `docker compose up -d`，为独立开发库设置必要的环境变量后运行 `pnpm run dev`。默认 API、Web、Admin 端口依次为 3000、3001、3002。

## English

LetFate provides seven local chart calculators and an optional AI reading service. With Node.js 24.15 or later in the 24.x series, pnpm 11.5.0, PostgreSQL 17 or 18, Redis 7 and the command-line tools in [Quick start](#快速开始), run `pnpm install --frozen-lockfile` followed by `pnpm v2 up`.

Open the [user site](http://127.0.0.1:3630/ai-chat/) or the [admin site](http://127.0.0.1:3631/). The local owner key is stored in `.fateclaw/letfate-v2/owner-key.txt`. Chart previews work without an account or a model. Configure a model node and both token prices before sending a paid question.

The [database](#数据库) starts empty and uses one schema baseline. Run `pnpm v2 test` for the disposable integration suite and `pnpm v2 verify` to test a packaged executor restart. `pnpm v2 down` stops services and keeps the dedicated v2 data directory.

## 参与项目

[贡献指南](CONTRIBUTING.md) · [行为准则](CODE_OF_CONDUCT.md) · [安全反馈](SECURITY.md) · [返回目录](#目录)

术数解读仅供研究与个人探索，AI 回复可能有误。AI interpretations may be inaccurate and do not constitute professional advice.

[GPL-3.0-only](LICENSE) · [NOTICE](NOTICE) · Copyright (C) 2026 Gavriel.
