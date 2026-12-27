import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { beforeAll, afterAll, describe } from 'vitest';
import { initDbPool, closeDbPool, getDbPool } from '#infrastructure/db-pool';
import { runDatabaseMigrations } from '#infrastructure/migrations/runner';

/** A fresh database per integration suite on the local disposable test cluster. */
export function isolatedDatabase(
  title: string,
  tests: (db: () => pg.Pool) => void,
) {
  const root = process.env.FATECLAW_TEST_MIGRATIONS_DATABASE_URL;
  describe.skipIf(!root)(title, () => {
    let control: pg.Pool | undefined;
    const name = 'letfate_test_' + randomUUID().replaceAll('-', '');
    beforeAll(async () => {
      const url = new URL(root!);
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
        throw Error('Local disposable test database required');
      control = new pg.Pool({
        connectionString: root,
        connectionTimeoutMillis: 5000,
      });
      await control.query('CREATE DATABASE "' + name + '"');
      url.pathname = '/' + name;
      const db = await initDbPool(url.href).connect();
      try {
        await runDatabaseMigrations(db);
      } finally {
        db.release();
      }
    }, 30000);
    afterAll(async () => {
      if (!control) return;
      try {
        await closeDbPool();
        await control.query('DROP DATABASE IF EXISTS "' + name + '"');
      } finally {
        await control.end();
      }
    }, 15000);
    tests(getDbPool);
  });
}
