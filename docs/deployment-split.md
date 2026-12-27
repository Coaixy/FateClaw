# 部署用户站、管理站和 API

[文档首页](README.md) · [环境配置](runtime-configuration.md) · [迁移与回退](database-migrations.md) · [站长手册](operations.md)

本文使用三个独立域名。两个前端都是静态站。API 启动时监督共享执行进程，并连接 PostgreSQL 和 Redis。

| 地址示例 | 部署内容 |
| --- | --- |
| `https://www.example.com` | 用户站静态文件 |
| `https://admin.example.com` | 管理站静态文件，另在入口限制访问范围 |
| `https://api.example.com` | HTTP 与 WebSocket 反向代理，转发到本机 `127.0.0.1:3000` |

## 构建与拆包

从同一份 V2 源码构建。Node.js 使用 `>=24.15 <25`，pnpm 使用 11.5.0。把示例中的地址替换为浏览器能访问的 API 源，末尾省略 `/api`。

```bash
pnpm install --frozen-lockfile
NEXT_PUBLIC_API_BASE=https://api.example.com pnpm run pack
```

[打包脚本](../scripts/pack.sh)默认同时构建三个目标。内存紧张时加 `--jobs 1`。单独生成运行包用 `pnpm run pack backend-runtime`，前端分别用 `www`、`admin`。`backend` 和 `source` 生成的是后端源码包。

以下命令在存放同一版本三个压缩包的目录执行。请为每次发布新建空目录，避免混用旧的依赖和静态入口。LetFate V2 指产品版本，压缩包名中的 `version` 取自构建时的根 `package.json`。

```bash
version=1.2.21
mkdir -p release/api release/www release/admin
tar -xzf "fateclaw-backend-v$version-runtime.tar.gz" --strip-components=1 -C release/api
tar -xzf "fateclaw-www-v$version-static.tar.gz" -C release/www
tar -xzf "fateclaw-admin-v$version-static.tar.gz" -C release/admin
```

后端包最外层是构建目录名，静态包根部直接包含 `index.html`。保留每个包里的 `LICENSE`、`NOTICE` 和 `THIRD_PARTY_NOTICES.txt`，同时保留对应源码版本和构建脚本。运行包不包含 `.env`、`node_modules` 或本机联调数据。

## 安装并启动后端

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

[流式解析兼容脚本](../scripts/apply-openai-sse-patch.mjs)也会在运行包 `postinstall` 和 `npm start` 时执行。出现版本不匹配时先检查实际安装的 SDK 与补丁版本。检查安装器报告的依赖构建脚本限制，按站点需要验证短信等可选集成。

### 生产配置

在应用目录之外创建仅供服务账户读取的配置文件，如 `/etc/fateclaw/api.env`。按[配置表](runtime-configuration.md)填写以下项目。

- 设置 `NODE_ENV=production`、`API_HOST=127.0.0.1`、`API_PORT=3000`。反向代理在其他主机时，按实际网络配置监听地址和 `TRUST_PROXY`。
- 填写 `DATABASE_URL`、`REDIS_URL`，分别保管 `JWT_SECRET` 和 `MANAGER_KEY`。升级前请确认目标库和[备份](database-migrations.md#从旧站升级)。
- 设置 `PUBLIC_API_BASE_URL=https://api.example.com`、`PUBLIC_WEB_BASE_URL=https://www.example.com`、`ALLOWED_ORIGINS=https://www.example.com,https://admin.example.com`。
- 自助注册需要阿里云号码认证配置。模型、售价、技能和支付网关在管理站设置。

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

按站点的进程管理方式设置工作目录、日志和退出等待时间。收到终止信号后，API 会通知执行器收尾，再关闭后台任务和数据连接。升级前先等排队、执行、交付和未结算记录处理完毕。

## 反向代理与静态站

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

## 上线验收

1. 先完成[迁移演练](database-migrations.md#在临时库演练)。上线时先启动新后端，检查 `/api/ready`。打开管理站 `/status/`，确认执行服务在线。
2. 打开用户站并直接刷新 `/ai-chat/` 和 `/history/`，检查静态资源、字体和路由数据。用未登录窗口执行[三数起卦](letfate/README.md#试算一卦)。
3. 验证管理站角色、模型预检和已发布资料。用测试用户发送一轮，核对 WebSocket 握手、刷新后的最终消息、请求编号与钱包流水。用撤销后的分享链接确认公开内容已不可见。
4. 启用短信和支付前，使用站点批准的测试环境核对验证码、网关通知与浏览器返回地址。API 就绪检查不覆盖这些外部服务。
5. 分别留存应用包、数据库、配置与需要恢复的运行数据。切换后若已有新写入，按[只读维护流程](database-migrations.md#只读维护)保留最新记录。
