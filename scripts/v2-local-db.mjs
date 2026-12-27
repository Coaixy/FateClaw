// All maintenance runs over private Unix sockets. Never use a caller's PG*,
// DATABASE_URL, Redis or test database settings, even for a disposable cluster.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const project = realpathSync(
  fileURLToPath(new URL('..', import.meta.url)),
);
export const home = join(project, '.fateclaw/v2-local');
export const runtime = join(home, 'runtime');
export const env = Object.fromEntries(
  ['PATH', 'HOME', 'USER', 'LANG', 'TMPDIR', 'SHELL'].map((key) => [
    key,
    process.env[key],
  ]),
);
const { Client } = createRequire(join(project, 'apps/api/package.json'))('pg');
const port = 55482;
const user = 'letfate';
const data = join(home, 'db');
export const bin = (name) => {
  const path = join(home, 'pg/bin', name);
  return existsSync(path) ? path : name;
};

export function run(cmd, args, options = {}) {
  const child = spawnSync(cmd, args, {
    cwd: project,
    env,
    stdio: 'inherit',
    ...options,
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(`${cmd} 执行失败`);
  return child.stdout?.toString().trim();
}

export function postgresRunning() {
  if (existsSync(data) && realpathSync(data) !== data)
    throw new Error('本机数据库目录不能是软链接');
  if (!existsSync(join(data, 'PG_VERSION'))) return false;
  const result = spawnSync(bin('pg_ctl'), ['-D', data, 'status'], {
    env,
    stdio: 'ignore',
  });
  if (result.error) throw result.error;
  if (![0, 3].includes(result.status))
    throw new Error('无法确认本机 PostgreSQL 状态');
  return result.status === 0;
}

export function initCluster(dir, role) {
  run(
    bin('initdb'),
    [
      '-D',
      join(dir, 'db'),
      '-U',
      role,
      '--pwfile=' + join(dir, 'db.pass'),
      '--auth-local=trust',
      '--auth-host=scram-sha-256',
      '-E',
      'UTF8',
      '--no-locale',
    ],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  );
}

export function startCluster(dir, options, logfile) {
  // pg_ctl parses -o using the shell. Quote the socket directory independently.
  const socket = "'" + dir.replaceAll("'", "'\\''") + "'";
  run(bin('pg_ctl'), [
    '-D',
    join(dir, 'db'),
    '-l',
    logfile,
    '-o',
    options + ' -k ' + socket,
    '-w',
    'start',
  ]);
}

export function startPostgres() {
  if (postgresRunning()) return;
  if (!existsSync(join(data, 'PG_VERSION'))) initCluster(home, user);
  startCluster(home, `-h 127.0.0.1 -p ${port}`, join(home, 'logs/pg.log'));
}

export function stopPostgres(dir = home) {
  run(bin('pg_ctl'), ['-D', join(dir, 'db'), '-m', 'fast', '-w', 'stop']);
}

async function withDatabase(dir, pgPort, role, work) {
  const client = new Client({
    host: dir,
    port: pgPort,
    database: 'postgres',
    user: role,
    connectionTimeoutMillis: 3000,
    options: '-c default_transaction_read_only=on',
  });
  try {
    await client.connect();
    const { rows } = await client.query('SHOW data_directory');
    if (realpathSync(rows[0].data_directory) !== join(dir, 'db'))
      throw new Error('数据库目录与本机实例不符，已中止');
    return await work(client);
  } finally {
    await client.end();
  }
}

export async function status() {
  return withDatabase(home, port, user, async (client) => {
    const { rows } = await client.query(
      "SELECT to_regclass('public.schema_migrations') AS ledger",
    );
    if (!rows[0].ledger) return { version: null };
    return (
      await client.query(`
      SELECT (SELECT max(id) FROM schema_migrations) AS version,
        (SELECT count(*) FROM chat_sessions) AS sessions,
        (SELECT count(*) FROM messages) AS messages,
        (SELECT count(*)::int FROM agent_requests WHERE state IN ('queued','dispatched','running','result_ready')) AS busy
    `)
    ).rows[0];
  });
}

// Compare contents, not just counts. A single exported snapshot keeps the check
// valid even if the developer continues testing during pg_dump.
async function fingerprints(client) {
  const result = Object.create(null);
  const tables = await client.query(`
    SELECT relname AS name,quote_ident(relname) AS identifier FROM pg_class
    WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p') AND NOT relispartition
    ORDER BY relname COLLATE "C"`);
  for (const { name: table, identifier } of tables.rows) {
    const { rows } = await client.query(`
      SELECT count(*) AS total, md5(string_agg(hash, '' ORDER BY hash COLLATE "C")) AS checksum
      FROM (SELECT md5(to_jsonb(t)::text) AS hash FROM public.${identifier} t) x
    `);
    result[table] = rows[0];
  }
  return result;
}

export async function backup(verify = false) {
  const dir = join(home, 'backups');
  mkdirSync(dir, { recursive: true });
  const path = join(
    dir,
    new Date().toISOString().replaceAll(':', '-') + '.dump',
  );
  const tmp = path + '.partial';
  try {
    const expected = await withDatabase(home, port, user, async (client) => {
      await client.query("SET TIME ZONE 'UTC'");
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const { rows } = await client.query(
        'SELECT pg_export_snapshot() AS snapshot',
      );
      run(bin('pg_dump'), [
        '-h',
        home,
        '-p',
        String(port),
        '-U',
        user,
        '-d',
        'postgres',
        '-w',
        '-Fc',
        '--no-owner',
        '--no-acl',
        '--snapshot=' + rows[0].snapshot,
        '-f',
        tmp,
      ]);
      const signatures = verify ? await fingerprints(client) : null;
      await client.query('COMMIT');
      return signatures;
    });
    run(bin('pg_restore'), ['--list', tmp], {
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    renameSync(tmp, path);
    console.log('本机 PostgreSQL 备份', path);
    return { path, expected };
  } finally {
    rmSync(tmp, { force: true });
  }
}

async function auditConnection(client) {
  const { auditV2 } = await import('./v2-audit.mjs');
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    return await auditV2(client);
  } finally {
    await client.query('ROLLBACK');
  }
}

export async function estimate(days = 30) {
  const { publicEstimates } =
    await import('../apps/api/dist/modules/billing/public-estimates.js');
  return withDatabase(home, port, user, async (client) => {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      const {
        rows: [schema],
      } = await client.query(
        "SELECT to_regclass('provider_public_estimates') IS NOT NULL AS ready",
      );
      const report = await publicEstimates(client, Number(days), !schema.ready);
      const amount = report.total;
      console.log(
        amount === null
          ? '—'
          : '¥' +
              amount.toLocaleString('zh-CN', {
                minimumFractionDigits: 2,
                maximumFractionDigits: amount > 0 && amount < 0.01 ? 8 : 2,
              }),
      );
    } finally {
      await client.query('ROLLBACK');
    }
  });
}

export function audit() {
  return withDatabase(home, port, user, auditConnection);
}

export async function rehearse() {
  const { path, expected } = await backup(true);
  const dir = realpathSync(mkdtempSync('/tmp/letfate-v2-'));
  const role = 'letfatetest';
  const pgPort = 55484;
  let running = false;
  try {
    writeFileSync(join(dir, 'db.pass'), randomBytes(24).toString('hex') + '\n');
    initCluster(dir, role);
    startCluster(
      dir,
      `-h '' -p ${pgPort} -c timezone=UTC`,
      join(dir, 'pg.log'),
    );
    running = true;
    await withDatabase(dir, pgPort, role, async (client) => {
      run(bin('pg_restore'), [
        '-h',
        dir,
        '-p',
        String(pgPort),
        '-U',
        role,
        '-d',
        'postgres',
        '-w',
        '--exit-on-error',
        '--no-owner',
        '--no-acl',
        path,
      ]);
      const restored = await fingerprints(client);
      for (const table of Object.keys(expected)) {
        if (
          restored[table].total !== expected[table].total ||
          restored[table].checksum !== expected[table].checksum
        )
          throw new Error(`备份恢复校验失败 ${table}`);
      }
      console.log(
        `已恢复并核对 ${Object.keys(expected).length} 张表，含 ${restored.chat_sessions.total} 个会话及 ${restored.messages.total} 条消息`,
      );
    });
    run(
      'pnpm',
      [
        'exec',
        'vitest',
        'run',
        '--maxWorkers=1',
        'apps/api/tests/infrastructure/migrations-postgres.integration.test.ts',
        'apps/api/tests/infrastructure/skill-bundles-postgres.integration.test.ts',
        'apps/api/tests/runtime/v2-scenarios-postgres.integration.test.ts',
        'apps/api/tests/runtime/shared-capacity-postgres.integration.test.ts',
      ],
      {
        env: {
          ...env,
          TZ: 'UTC',
          NODE_ENV: 'test',
          DATABASE_URL: 'postgresql://127.0.0.1:1/test',
          REDIS_URL: 'redis://127.0.0.1:1',
          FATECLAW_TEST_V2_RESTORED: '1',
          FATECLAW_TEST_MIGRATIONS_DATABASE_URL: `postgresql://${role}@localhost:${pgPort}/postgres?host=${encodeURIComponent(dir)}`,
        },
      },
    );
    await withDatabase(dir, pgPort, role, auditConnection);
  } finally {
    if (running) stopPostgres(dir);
    rmSync(dir, { recursive: true, force: true });
  }
}
