# Contributing to FateClaw

Start with [local setup](README.md#快速开始). Use a dedicated, empty PostgreSQL database. The API initializes the v2 schema on its first startup.

## Choosing a change

- For a chart or tool change, include a reproducible example with synthetic inputs, the expected chart facts and the affected UI or protocol.
- For conversation changes, check the [turn lifecycle](README.md#共享执行器), including interruption, retry and delivery. Keep the [shared contracts](packages/contracts/src/) aligned with both sites.
- For schema changes, review the [v2 definitions](apps/api/src/infrastructure/schema/0001/), [initialization checks](apps/api/src/infrastructure/schema/bootstrap.ts) and [data dictionary](docs/letfate/schema.md). Test on a fresh disposable database. A changed baseline cannot open a database initialized from a different checksum.
- Maintain the technical reference in [README.md](README.md#目录). Verify instructions against the running app and run `node scripts/check-markdown-links.mjs`. The [local audit](scripts/v2-audit.mjs) verifies schema identity, ownership, delivery and billing consistency.

## Verification

Choose checks that exercise the change. Typical commands include `pnpm lint`, `pnpm run typecheck`, `pnpm test` and `pnpm run build:all`. Run `pnpm v2 test` for the disposable PostgreSQL and Redis suite, or `pnpm v2 verify` for packaged startup and process recovery. The [development guide](README.md#开发与测试) lists required tools.

If a user or operator workflow changes, say which steps you verified on a running system. Include any remaining gaps, such as provider calls, payment callbacks or mobile interaction. Use synthetic data and remove private information from screenshots and logs.

## Pull requests

Use the [pull request template](.github/PULL_REQUEST_TEMPLATE.md). Describe the problem, the affected behavior, how you verified it and any impact on configuration, data or rollout. Keep unrelated formatting and refactors separate. Identify the source and license of new dependencies or assets.

Keep private settings, credentials, model keys, payment details, conversations, memory contents, shares and database exports out of the repository. Report vulnerabilities through the [security policy](SECURITY.md) and follow the [code of conduct](CODE_OF_CONDUCT.md).
