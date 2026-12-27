# Local development

Run commands from the repository root. Script names and package-manager requirements are defined in [package.json](../package.json).

For an existing LetFate V2 workspace with a separate local database and provider configuration source, use the [isolated V2 runbook](letfate/implementation.md). The general development commands below require a local `DATABASE_URL` and `REDIS_URL`.

## Prerequisites

- Node.js 24.15 or later in the 24.x series, matching `.nvmrc` and the repository's engine declaration.
- The package-manager version pinned in `package.json` (currently pnpm 11.5.0).
- PostgreSQL and Redis, either provided locally or through Docker Compose.
- A model provider account for AI interpretation. Deterministic chart calculation does not require one.

## Setup

Install dependencies and start the local infrastructure:

```bash
pnpm install
docker compose up -d
```

[docker-compose.yml](../docker-compose.yml) starts only PostgreSQL and Redis, on ports 5432 and 6379. It creates the `fateclaw` database and persists data in named volumes.

For a new checkout without an existing `.env`, create a local configuration from `.env.example`. Keep existing configuration when revisiting a checkout. Set these fields locally:

| Field | Purpose |
| --- | --- |
| `DATABASE_URL` | Connection to the development PostgreSQL database |
| `REDIS_URL` | Connection to the development Redis instance |
| `JWT_SECRET` | Strong random signing secret, at least 32 characters |
| `MANAGER_KEY` | Strong random full-access admin key, at least 32 characters |
| `USER_MANAGER_KEY` | Optional restricted admin key for user and message management |
| `ALLOWED_ORIGINS` | Include `http://localhost:3001,http://localhost:3002` for local browser access |

Configuration validation is owned by [config.ts](../apps/api/src/infrastructure/config.ts). Keep credentials local and out of commits or diagnostic output.

Start all three apps:

```bash
pnpm run dev
```

| App | Default address |
| --- | --- |
| API | http://localhost:3000 |
| User site | http://localhost:3001 |
| Admin site | http://localhost:3002 |

API startup runs database migrations through `initDatabase()` in [db.ts](../apps/api/src/infrastructure/db.ts). Verified empty databases use the latest baseline; existing databases apply only missing migration IDs. See [Database migrations](database-migrations.md) for the initialization and upgrade contract. Use a development database: startup can change its schema and data.

## First AI request

1. Open the admin site and authenticate with the configured `MANAGER_KEY`.
2. Configure the official model pool in admin system settings: common public prices and thinking level, then one retained primary node and optional child nodes with their own protocol, endpoint, key and routing weight.
3. In `/system/agent/`, set the assistant's role and instructions. Check chart availability and publish the desired interpretation guides at `/skills/`.
4. Check the user site's service status. Sign in, send a question and verify the response and charge in the same conversation. All new conversations use the site’s metered service.
5. Enter the supplier's actual rates at `/billing/costs/` to track new calls. Missing supplier prices leave the margin unknown.

Registration and password recovery use SMS verification; configure that integration if those flows are needed. See the authentication endpoints in the [API reference](api-reference.md).

## Commands

| Command | Purpose |
| --- | --- |
| `pnpm run dev` | Full API, user site, and admin site |
| `pnpm run dev:api` | Full API only |
| `pnpm run dev:www` | User site only |
| `pnpm run dev:admin` | Admin site only |
| `pnpm run dev:light` | Lightweight API plus both sites |
| `pnpm run dev:api-only` | Lightweight API only |
| `pnpm test <test-file>` | Focused Vitest run; builds shared contracts first |
| `pnpm test` | Full Vitest suite |
| `pnpm run typecheck` | Workspace type checks |
| `pnpm run lint` | Workspace lint checks |
| `node scripts/check-markdown-links.mjs` | Local documentation links and anchors |
| `pnpm --filter fateclaw-web lint` | Next.js and React Hooks lint checks for the user site |
| `pnpm --filter fateclaw-admin lint` | Next.js and React Hooks lint checks for the admin site |
| `pnpm run build:all` | Build shared contracts, API, runtime, and both sites |

The lightweight entry initializes the database, Redis, and HTTP server but skips IPC worker and background startup. Use full development mode to validate the complete AI Chat lifecycle.

## Dependency security

Use the pinned pnpm version to update dependencies and commit `pnpm-lock.yaml`
together with the package manifests and workspace overrides. Check both
`pnpm audit` and `pnpm audit --prod`; the latter excludes development tools.

The `@next/eslint-plugin-next` dependency chain currently uses `braces@3.0.3`, which has no
published upstream fix for
[GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm).
The exact-version patch in `patches/braces@3.0.3.patch` limits the recursive
compile, expand, and stringify walkers to 128 AST levels. Its regression tests
also exercise ordinary Next.js lint globs. pnpm applies this patch through
`patchedDependencies`; keep the patch file with the workspace configuration in
source and runtime archives. Replace it with an upstream release once that
release passes the same regression tests.

Version-based advisory checks may flag the patched package because it retains
its upstream version. Review those results alongside the patch and its tests.

Use TypeScript 6.0 across the workspace while typescript-eslint requires the
JavaScript compiler API. Keep `@types/node` on the Node 24 release line.

## Running a backend source entry

Pass `--conditions=development` when invoking a backend TypeScript entry directly so Node resolves package imports to source.

```bash
pnpm exec tsx --conditions=development apps/api/src/app/dev-api.ts
```

Compiled entry points run with ordinary Node.js and require the app's `package.json` alongside `dist`. The backend runtime package includes both.

## Verify a local run

- `GET /api/health` checks that HTTP is serving; `GET /api/ready` checks database and Redis connectivity.
- For AI Chat, verify that a final assistant message is persisted and displayed. An HTTP acceptance response alone does not establish success.
- The opt-in Soul and durable admission integration suites create and drop tables. Use separate disposable databases for `FATECLAW_TEST_DATABASE_URL` and `FATECLAW_TEST_DURABLE_DATABASE_URL`.

For production packaging and deployment, use the [deployment guide](deployment-split.md).

The public `/status` page reads shared upstream network observations. Full API startup runs HTTP HEAD probes every six hours. API-only mode serves existing results. See [Public service status](service-status.md) for the probe budget and stale-state behavior.
