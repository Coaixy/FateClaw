# Contributing to FateClaw

Start with [local setup](README.md#快速开始). Use a dedicated development database. The API applies migrations on startup.

## Choosing a change

- For a chart or tool change, include a reproducible example with synthetic inputs, the expected chart facts and the affected UI or protocol.
- For conversation changes, check the [turn lifecycle](README.md#共享执行器), including interruption, retry and delivery. Keep the [shared contracts](packages/contracts/src/) aligned with both sites.
- For schema changes, add a migration and register it in the [manifest](apps/api/src/infrastructure/migrations/manifest.ts). Keep published migrations and baselines unchanged. See [database initialization](README.md#数据库).
- Maintain the technical reference in [README.md](README.md#目录). Verify instructions against the running app and run `node scripts/check-markdown-links.mjs`. The [schema audit](scripts/v2-audit.mjs) reads the table names between the `v2-audit:tables` markers in the [data dictionary](README.md#数据字典).

## Verification

Choose checks that exercise the change. Typical commands include `pnpm lint`, `pnpm run typecheck`, `pnpm test` and `pnpm run build:all`. Run `pnpm v2 test` for the disposable PostgreSQL and Redis suite, or `pnpm v2 verify` for packaged startup and process recovery. The [development guide](README.md#开发与测试) lists required tools.

If a user or operator workflow changes, say which steps you verified on a running system. Include any remaining gaps, such as provider calls, payment callbacks or mobile interaction. Use synthetic data and remove private information from screenshots and logs.

## Pull requests

Use the [pull request template](.github/PULL_REQUEST_TEMPLATE.md). Describe the problem, the affected behavior, how you verified it and any impact on configuration, data or rollout. Keep unrelated formatting and refactors separate. Identify the source and license of new dependencies or assets.

Keep private settings, credentials, model keys, payment details, conversations, memory contents, shares and database exports out of the repository. Report vulnerabilities through the [security policy](SECURITY.md) and follow the [code of conduct](CODE_OF_CONDUCT.md).
