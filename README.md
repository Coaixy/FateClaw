# FateClaw · LetFate V2

[快速开始](#快速开始) · [使用指南](docs/letfate/README.md) · [站长手册](docs/operations.md) · [部署](docs/deployment-split.md) · [全部文档](docs/README.md) · [English](#english)

FateClaw（命枢）是一款开源术数对话助手。你可以先看盘，也可以直接提问。比如，按三个数字起一卦，拿到盘面后追问「世爻在哪」，或者选中另一张盘作比较。

本地 TypeScript 算法负责排盘，支持八字、紫微斗数、六爻纳甲、周易经占、梅花易数、奇门遁甲和大六壬。游客可以免费预览。登录后可以保存盘面、粘贴已有盘面、请 AI 解读，在历史对话中接着问。

只说「财运」也可以。系统会在已启用的解读资料中查找求财、收入、生意、回款等相关内容，守义结合对话和已有盘面自行选用。站长配置模型和全站输入、输出 Token 单价，按需发布解读资料。用户能查看每轮费用、管理记忆和分享范围。站长可以把某次回答追溯到当时的模型、技能版本和结算记录。

## 快速开始

准备 Node.js 24.x（至少 24.15）、pnpm 11.5.0 和 Docker Compose。首次下载时选择 V2 分支。

```bash
git clone --branch letfate-v2 https://github.com/Coaixy/FateClaw.git
cd FateClaw
```

在仓库根目录安装依赖并启动数据库。已有 PostgreSQL 和 Redis 时，可以跳过 Compose，直接填写开发库地址。

```bash
pnpm install --frozen-lockfile
docker compose up -d
cp -n .env.example .env
```

打开 `.env`，确认数据库地址指向开发环境。API 启动时会自动迁移数据库。运行两次 `openssl rand -hex 32`，分别把结果填入 `JWT_SECRET` 和 `MANAGER_KEY`。已有配置请沿用原密钥。

```bash
pnpm run dev
```

| 打开 | 可以检查什么 |
| --- | --- |
| [用户站](http://localhost:3001/) | 游客可点输入框左下角的「免费排盘」选择术数。登录后从「工具」进入 |
| [管理站](http://localhost:3002/) | 用 `MANAGER_KEY` 登录，查看模型和技能设置 |
| [API 就绪检查](http://localhost:3000/api/ready) | `postgres` 和 `redis` 都应为 `ok` |

在另一个终端试算六爻，无需账号、短信或模型密钥。

```bash
curl -fsS http://localhost:3000/api/paipan/preview \
  -H 'Content-Type: application/json' \
  -d '{"skill":"iching-paipan","input":{"method":"three","numbers":[38,72,19],"datetime":"2026-12-23 10:30"}}'
```

查看 `skillContextEntry.output`，应得到**比之屯，初爻动**。也可以照着[手机端示例](docs/letfate/README.md#试算一卦)操作。如果站长已关闭六爻，请先查看[本站启用的排盘目录](http://localhost:3000/api/paipan/catalog)。

## 第一次 AI 解读

1. 在管理站 `/system/models/` 配置模型节点、主节点和用量售价。按需在 `/skills/` 发布解读资料。
2. 在 `/users/` 创建一个普通测试用户，给测试账户分配积分。开放用户自行注册前，先[配置短信](docs/runtime-configuration.md#短信与支付)。
3. 回到用户站登录，预览盘面后带入对话。收到回复后刷新页面，核对原盘、回复和钱包明细。模型调用会产生供应商用量。

从旧版本升级的站点请先阅读[数据库迁移和回退](docs/database-migrations.md)。`pnpm v2 up` 用于[已有模型配置的隔离联调](docs/development.md#隔离联调)，首次安装用上面的 `pnpm run dev`。

## 部署与开发

用户站和管理站分别导出为静态文件。Fastify API 启动共享执行进程，PostgreSQL 保存请求队列、对话和账本，Redis 用于实时事件、短期缓存和限流。

```bash
NEXT_PUBLIC_API_BASE=https://api.example.com pnpm run pack
```

[部署指南](docs/deployment-split.md)介绍三个包的安装、反向代理与上线检查。[开发指南](docs/development.md)列出测试和迁移演练命令。[请求执行与恢复](docs/architecture.md)解释从发送、排盘到交付和结算的流程。

## English

FateClaw is an open-source assistant for Chinese metaphysics. LetFate V2 calculates Bazi, Ziwei Doushu, Liuyao, Zhouyi Jingzhan, Meihua Yishu, Qimen Dunjia and Da Liu Ren charts locally. Visitors can preview a chart without an account or a model provider. Signed-in users can ask follow-up questions, bring their own charts, manage memories and share selected content.

Use Node.js 24.15 or later in the 24.x line and pnpm 11.5.0. In a V2 checkout, run `pnpm install --frozen-lockfile` and `docker compose up -d`. Copy `.env.example` to `.env`. Check the development database URL before startup, as the API applies migrations automatically. Generate separate values for `JWT_SECRET` and `MANAGER_KEY` with `openssl rand -hex 32`. Run `pnpm run dev` and open the [user site](http://localhost:3001/), [admin site](http://localhost:3002/) or [readiness check](http://localhost:3000/api/ready).

For AI readings, use the owner key to set up models and token prices at `/system/models/`. Publish optional guides at `/skills/` and create a funded test account at `/users/`. Self-service registration requires SMS. The [documentation index](docs/README.md) links to the Chinese guides for deployment, API contracts, operations and upgrades.

## 参与项目

[贡献指南](CONTRIBUTING.md) · [行为准则](CODE_OF_CONDUCT.md) · [安全反馈](SECURITY.md)

术数解读仅供研究与个人探索，AI 回复可能有误。AI interpretations may be inaccurate and do not constitute professional advice.

[GPL-3.0-only](LICENSE) · [NOTICE](NOTICE) · Copyright (C) 2026 Gavriel.
