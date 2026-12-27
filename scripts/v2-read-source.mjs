import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseEnv } from 'node:util';
import { resolve } from 'node:path';
import { project } from './v2-local-db.mjs';

const { Client } = createRequire(resolve(project, 'apps/api/package.json'))(
  'pg',
);

export async function readV2Source(name, read) {
  const connectionString = parseEnv(
    readFileSync(resolve(project, '.env'), 'utf8'),
  ).DATABASE_URL;
  if (!connectionString) throw new Error('Missing model configuration source');
  const source = new Client({
    connectionString,
    application_name: 'letfate-v2-read-only-' + name,
    options: '-c default_transaction_read_only=on',
    connectionTimeoutMillis: 8000,
    statement_timeout: 8000,
    query_timeout: 10000,
  });
  try {
    await source.connect();
    await source.query('BEGIN READ ONLY');
    const mode = await source.query('SHOW transaction_read_only');
    if (mode.rows[0].transaction_read_only !== 'on')
      throw new Error('Read-only mode required');
    const result = await read(source);
    await source.query('ROLLBACK');
    return result;
  } finally {
    await source.end();
  }
}
