# 安全策略

## 报告漏洞

请通过[维护者主页](https://github.com/Coaixy)列出的联系方式私下报告，避免在公开 Issue 或 PR 中披露漏洞细节。注明受影响的提交或发行版、影响范围和使用合成数据的复现步骤。仅在获授权的环境中验证。

## 数据边界

- AI 解读会将本轮所需的对话、盘面、Skill 资料和获准使用的记忆发送给已配置的模型服务。临时会话跳过跨会话记忆，仍保留消息与计费记录。
- 持有有效分享链接的人可以查看分享内容。开启持续分享后，后续消息也可能可见。创建前请检查预览。
- PostgreSQL 保存业务数据、模型凭据和支付配置。Redis 存放排盘预览、流式事件和验证状态。请限制数据库、日志和备份的访问权限。
- 请勿上传 `.env`、`.fateclaw/`、数据库导出、管理密钥、授权头、分享链接或 WebSocket 票据。

## 部署配置

1. 按[环境模板](.env.example)配置服务。`JWT_SECRET`、`MANAGER_KEY` 和可选的 `USER_MANAGER_KEY` 分别使用独立的随机值，每个至少 32 个字符。受限管理员的权限见[路由定义](apps/api/src/interfaces/http/admin-routes.ts)。
2. 对外使用 HTTPS，限制管理站访问范围。按[服务端配置](apps/api/src/infrastructure/config.ts)填写站点来源 `ALLOWED_ORIGINS` 和可信反向代理 `TRUST_PROXY`。
3. 将 PostgreSQL 和 Redis 放在私有网络。[Compose 文件](docker-compose.yml)仅供本地开发，包含固定的数据库账号和密码。
4. 更新服务前验证备份可恢复，核对[数据库初始化与校验规则](docs/letfate/schema.md#初始化与校验)。上线后检查 `GET /api/ready` 返回的数据库和 Redis 状态。
