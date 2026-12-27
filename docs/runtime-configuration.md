# V2 配置项

[文档首页](README.md) · [开发指南](development.md) · [部署指南](deployment-split.md)

仓库有三个配置入口。API 从进程环境和根目录 `.env` 读取连接、密钥及站点地址。前端构建时写入公开地址。站长在管理站维护模型、售价、解读资料和充值通道。

## 后端连接与身份

[.env.example](../.env.example) 提供与开发用 Compose 匹配的连接地址。按行填写 `KEY=value`，保留空值的可选项可以删掉。直接运行源码时，[配置模块](../apps/api/src/infrastructure/config.ts)只读取明确列出的文件键。下表中的普通键优先采用非空进程变量，短信配置另见下节。

| 变量 | 用法 |
| --- | --- |
| `DATABASE_URL` | PostgreSQL 连接串。常规启动会在目标库执行迁移，先核对数据库名和主机 |
| `REDIS_URL` | Redis 连接串。新站单独分配实例或逻辑库，避免混用验证码、流事件和预览缓存 |
| `JWT_SECRET` | 签发和核验登录令牌。正常启动要求至少 32 字符。更换后旧令牌无法继续使用 |
| `MANAGER_KEY` | 站长密钥，拥有全部管理权限。首次配置模型需要它 |
| `USER_MANAGER_KEY` | 可选的独立密钥，允许查看用户、创建普通用户和查看消息，详见[权限清单](api-reference.md#管理权限) |
| `ALLOWED_ORIGINS` | 允许跨域访问的源，用英文逗号分隔，含协议和非默认端口。分开部署时列出用户站与管理站 |
| `PUBLIC_API_BASE_URL` | 后端对外地址，如 `https://api.example.com`，不带 `/api` |
| `PUBLIC_WEB_BASE_URL` | 用户站对外地址。会加入跨域白名单，也用于生成支付返回地址 |
| `PUBLIC_BASE_URL` | 两个站点地址共用的回退值。分域部署优先填写前两项 |
| `TRUST_PROXY` | 默认 `loopback`。直接接入时可设 `false`，跨主机反代按实际代理 IP 或 CIDR 配置。正整数会回退到 `loopback` |
| `ALERT_WEBHOOK_URL` | 可选的运行告警接收地址，留空时关闭外发 |

两种管理密钥启用时都要求至少 32 字符。每种密钥独立生成。生产环境需要声明至少一个有效的 `ALLOWED_ORIGINS` 来源或 `PUBLIC_WEB_BASE_URL`。后台登录返回的角色决定可访问范围。

## 短信与支付

- 新用户自行注册和短信找回密码使用阿里云号码认证。填写 `ALIYUN_SMS_ACCESS_KEY_ID`、`ALIYUN_SMS_ACCESS_KEY_SECRET` 和 `ALIYUN_SMS_ENDPOINT`。模板提供 `dypnsapi.aliyuncs.com`。旧文件中的 `aliyun.sms.access-key-id`、`aliyun.sms.access-key-secret`、`aliyun.sms.endpoint` 优先于大写文件键，文件键又优先于进程变量，切换配置时只留一套。
- [充值配置](operations.md#充值与对账)在管理站 `/system/rewards/`。异步通知使用 API 域名下的 `/api/billing/recharge/notify`，浏览器返回用户站的 `/wallet/recharge/result`。
- 未配置明确的公开地址时，[回调地址解析器](../apps/api/src/interfaces/http/payment-callback-urls.ts)会核对请求主机。`PAYMENT_CALLBACK_ALLOWED_HOSTS` 接受逗号分隔的主机名或主机名加端口。生产站建议显式设置两个公开地址。

## 进程变量

以下值由 Node 进程读取。使用进程管理器传入，或在已构建的后端目录用 `node --env-file=.env apps/api/dist/app/index.js` 加载整个文件。单独把它们写进根目录 `.env` 并运行 `pnpm run dev`，不会触发全量加载。

| 变量 | 默认值与作用 |
| --- | --- |
| `NODE_ENV` | 发布时传入 `production`，启用生产跨域检查和生产日志默认值 |
| `API_HOST`、`API_PORT` | `0.0.0.0`、`3000`。反代与 API 同机时可绑定 `127.0.0.1` |
| `TZ` | 未指定时沿用进程时区。运营和估算页面的统计日界以各查询定义为准 |
| `LOG_LEVEL`、`LOG_PRETTY` | 日志等级默认 `info`。`1` 开启美化，`0` 关闭，生产环境默认关闭 |
| `TRACE_RETENTION_DAYS` | 默认 7 天，用于旧跟踪数据清理，聊天消息有独立的生命周期 |
| `BILLING_RESERVATION_STALE_MS` | 默认 2400000 毫秒，用于管理端手工核对未结算记录时的缺省阈值 |
| `LOW_BALANCE_CONCURRENCY_THRESHOLD_COINS` | 默认 5 积分。低于阈值时限制同一用户的并行对话 |
| `MAX_OVERDRAFT_COINS` | 默认 50 积分。限制结算时可形成的欠费深度，负值或非有限数回退到默认值 |
| `LETFATE_RECOVERY` | 正常运行时不设置。`read-only` 进入[只读维护模式](database-migrations.md#只读维护) |

并发数、调用次数和超时由[共享执行器](architecture.md#容量与时限)控制。保存模型设置后，新请求会使用更新后的模型和单价。解读资料在[技能页](operations.md#管理解读资料和记忆)发布后生效。

## 前端构建

`NEXT_PUBLIC_API_BASE` 是两个站点发起 HTTP 和 WebSocket 请求使用的 API 源，例如 `https://api.example.com`。同源部署可以留空，交给站点服务器代理 `/api/`。

```bash
NEXT_PUBLIC_API_BASE=https://api.example.com pnpm run pack
```

[打包脚本](../scripts/pack.sh)在进程未提供非空地址时还会查找根目录 `.env` 里的 `NEXT_PUBLIC_API_BASE` 和 `PUBLIC_API_BASE_URL`。同源构建前检查这两项。变更部署域名后重新打包两个前端。浏览器可读取所有打入前端的公开值，模型凭据、登录密钥和数据库连接只供后端使用。
