import type { PoolClient } from 'pg';
import { getDbPool } from '#infrastructure/db-pool';

// Short database operations only. No external calls or waiting for a worker.
export async function transaction<T>(
  fn: (db: PoolClient) => Promise<T>,
): Promise<T> {
  const db = await getDbPool().connect();
  let discard = false;
  try {
    await db.query('BEGIN');
    await db.query("SET LOCAL lock_timeout='3s'");
    const result = await fn(db);
    await db.query('COMMIT');
    return result;
  } catch (e) {
    try {
      await db.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw e;
  } finally {
    db.release(discard);
  }
}
