# Database migrations

The API calls `runDatabaseMigrations()` from `initDatabase()`. The migration owner is [runner.ts](../apps/api/src/infrastructure/migrations/runner.ts); [manifest.ts](../apps/api/src/infrastructure/migrations/manifest.ts) explicitly orders the upgrade history and baseline snapshots.

## Empty databases and existing databases

An empty migration ledger is insufficient to identify an empty database. Before bootstrapping, the runner checks PostgreSQL's namespace dependencies for objects in the `public` schema, including tables, views, sequences, functions, composite types, and collations. The ledger, extension members, and their automatically or internally owned implementation objects are allowed. An untracked nonempty schema fails startup without running migration SQL; reconcile its history explicitly rather than treating it as a new installation.

A verified empty schema uses the newest registered baseline and applies subsequent migrations. An upgrade uses the installed schema and its migration ledger. Check the [manifest](../apps/api/src/infrastructure/migrations/manifest.ts) for the current snapshot boundary and [version files](../apps/api/src/infrastructure/migrations/versions/) for upgrade details.

The snapshot and all covered migration IDs are committed in one transaction. A failure rolls back the schema and those ledger entries together, allowing a later startup to retry. The empty ledger table may remain after a failed bootstrap.

Databases with recorded migration history always use [versions/](../apps/api/src/infrastructure/migrations/versions/). Each missing migration runs in its own transaction and records its original ID and description. The legacy `0001_core_schema_baseline` already represents historical migrations 0001–0067. Older ledgers may additionally contain historical 0002–0069 IDs; those records remain intact.

## Adding an upgrade

Place the new migration under `versions/` and register it in `MIGRATIONS`. Keep its data transforms self-contained so historical replay stays independent of business logic changes.

## Generating a new baseline

Build the API, start the Docker engine, then generate a new snapshot file:

```bash
pnpm run build:api
node scripts/generate-database-baseline.mjs apps/api/src/infrastructure/migrations/baselines/0080-current-schema.sql 0080_example_change
```

Replace the example ID with a migration registered in the manifest. Omitting the final argument selects the latest registered migration. The generator refuses to overwrite an existing snapshot.

The generator creates its own disposable PostgreSQL container using the image pinned in `docker-compose.yml`, replays source-controlled migrations through the selected boundary, and uses that container's `pg_dump` to capture schema and default seeds. It takes no live database connection or workspace `.env` input. It strips client meta commands and session settings, and removes its container when finished. The printed container name is the recovery handle if the process is interrupted.

Add a corresponding baseline module with `throughMigrationId` set to the captured boundary, then append it to `BASELINES`. Keep older snapshots frozen. API builds copy baseline `.sql` files into `dist`; production runtime packages include them with the compiled API.

Before registering the snapshot, compare an empty installation with the historical upgrade path on disposable PostgreSQL. Include table and column definitions, defaults, indexes, constraints, comments, extensions, and default configuration rows. Source-controlled default seeds must stay free of installation-specific user data and credentials.

## Validation

```bash
pnpm test apps/api/tests/infrastructure/migrations.test.ts
pnpm test apps/api/tests/infrastructure/migrations-postgres.integration.test.ts
```

For the second command, provide `FATECLAW_TEST_MIGRATIONS_DATABASE_URL` to the consuming test process. It must point to a disposable PostgreSQL server with `CREATE DATABASE` permission. The suite creates and drops only its own databases and never falls back to the application's `DATABASE_URL`.
