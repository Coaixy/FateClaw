# Security policy

## Reporting a vulnerability

Use the private reporting channel or contact details published by the repository maintainer on the hosting platform. Keep the report out of public issues. Include the affected commit or release, the observed impact and a reproduction using synthetic data. Redact sensitive details before sharing logs or screenshots. Test only on systems you are authorized to use.

## Data handled by V2

- User records include login details, conversations, birth information, charts, personal settings, memory evidence and sharing preferences.
- A model provider may receive the conversation context, selected chart data, relevant memories and published interpretation material needed for a request. A temporary conversation still has a transcript and billing records.
- Anyone holding an active share link can see the selected content. A live share may include future messages. Review the preview before creating a link.
- PostgreSQL stores application data, model settings and accounting records. Redis carries transient data including previews, stream events and verification state. Backups and historical records can contain retired integrations and private user data.

Keep environment files, database URLs, signing and management keys, provider credentials, SMS and payment settings, share tokens, stream tickets, raw logs, database exports and the local `.fateclaw/` directory private.

## Deployment checklist

- Use distinct random values for `JWT_SECRET`, `MANAGER_KEY` and any `USER_MANAGER_KEY`. Use the restricted manager role only for its [permitted routes](apps/api/src/interfaces/http/admin-routes.ts).
- Enforce HTTPS, limit access to the administration site, and configure the actual site origins and trusted proxy addresses. The API checks the admin key and role on the server.
- Keep PostgreSQL and Redis on private networks. The bundled Compose configuration is for local development.
- Avoid logging authorization headers, query tickets or private share URLs. Check access to application logs, configuration files and backups.
- Before changing a running site, verify that you can restore its backups. Review [schema initialization](apps/api/src/infrastructure/schema/bootstrap.ts) and [read-only recovery](apps/api/src/app/index.ts).
- [The local launcher](scripts/v2-local.mjs) creates a dedicated database, configuration and owner key in `.fateclaw/letfate-v2/`. The first start has no provider credentials. If you configure a provider, testing conversations can send data to that service.

See the [environment template](.env.example) and [server configuration](apps/api/src/infrastructure/config.ts).
