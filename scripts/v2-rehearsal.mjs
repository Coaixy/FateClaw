import { randomBytes } from 'node:crypto';
import {
  mkdtempSync,
  realpathSync,
  statSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  project,
  bin,
  run,
  initCluster,
  startCluster,
  stopPostgres,
} from './v2-local-db.mjs';
import {
  inventory,
  tableSignatures,
  compareTables,
  inspectBusinessData,
} from './v2-migration-report.mjs';
import { auditV2 } from './v2-audit.mjs';
import {
  BASELINES,
  MIGRATIONS,
} from '../apps/api/dist/infrastructure/migrations/manifest.js';
import { runDatabaseMigrations } from '../apps/api/dist/infrastructure/migrations/runner.js';
const { Client } = createRequire(join(project, 'apps/api/package.json'))('pg');

export async function readonly(db, fn) {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    return await fn(db);
  } finally {
    await db.query('ROLLBACK');
  }
}

// The only writable connection targets a newly created socket-only cluster.
export async function withScratch(work) {
  const dir = realpathSync(mkdtempSync('/tmp/letfate-copy-'));
  const role = 'letfate_copy',
    port = 55489;
  const connection = {
    user: role,
    host: dir,
    port,
    database: 'postgres',
    connectionTimeoutMillis: 5000,
  };
  let started = false;
  const client = new Client(connection);
  const args = [
    '-h',
    dir,
    '-p',
    String(port),
    '-U',
    role,
    '-w',
    '--no-owner',
    '--no-acl',
  ];
  try {
    writeFileSync(
      join(dir, 'db.pass'),
      randomBytes(24).toString('hex') + '\n',
      { mode: 0o600 },
    );
    initCluster(dir, role);
    startCluster(dir, `-h '' -p ${port} -c timezone=UTC`, join(dir, 'pg.log'));
    started = true;
    await client.connect();
    const actual = (await client.query('SHOW data_directory')).rows[0]
      .data_directory;
    if (realpathSync(actual) !== join(dir, 'db'))
      throw new Error('隔离数据库路径不符');
    return await work(client, {
      dir,
      connection,
      dump(path) {
        run(bin('pg_dump'), [...args, '-d', 'postgres', '-Fc', '-f', path]);
      },
      restore(path, database = 'postgres') {
        if (!statSync(path).isFile())
          throw new Error('请提供自定义格式的脱敏副本文件');
        run(
          bin('pg_restore'),
          [
            ...args,
            '-d',
            database,
            '--exit-on-error',
            '--single-transaction',
            realpathSync(path),
          ],
          { stdio: ['ignore', 'ignore', 'pipe'] },
        );
      },
    });
  } finally {
    try {
      await client.end();
    } finally {
      if (started) stopPostgres(dir);
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
async function seed114(db) {
  const baseline = BASELINES.at(-1);
  const through = MIGRATIONS.findIndex(
    (m) => m.id === baseline.throughMigrationId,
  );
  await db.query(
    'CREATE TABLE schema_migrations(id text PRIMARY KEY,description text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())',
  );
  await baseline.up(db);
  for (const [i, m] of MIGRATIONS.entries()) {
    if (Number(m.id.slice(0, 4)) > 114) break;
    if (i > through) await m.up(db);
    await db.query(
      'INSERT INTO schema_migrations(id,description) VALUES($1,$2)',
      [m.id, m.description],
    );
  }
  await db.query(`
  INSERT INTO users(id,purchased_coins,bonus_coins,created_at) VALUES('sample',50,8,now());
  INSERT INTO user_memberships(user_id,current_period_start,current_period_end) VALUES('sample',now()-interval '1 day',now()+interval '10 days');
  INSERT INTO balance_grants(id,user_id,source,amount_coins,remaining_coins,expires_at) VALUES('example-gift','sample','admin',8,8,now()+interval '10 days');
  INSERT INTO recharge_orders(id,user_id,trade_id,pay_type,status,credit_status,amount_coins,paid_at) VALUES('example-order','sample','test-trade','alipay','paid','credited',50,now());
  INSERT INTO wallet_transactions(id,user_id,kind,balance_source,amount_coins,request_id,balance_grant_id) VALUES
    ('example-topup','sample','recharge_topup','purchased',50,'test-trade',NULL),
    ('example-bonus','sample','bonus_grant','bonus',8,NULL,'example-gift');
  INSERT INTO chat_sessions(id,account_id,user_id,title) VALUES('session-example','web:sample','sample','隔离样例');
  INSERT INTO messages(id,account_id,session_id,user_id,sender,sender_name,content,timestamp,is_bot_message) VALUES
   ('example-question','web:sample','session-example','sample','sample','示例用户','测试问题',now(),false),
   ('example-reply','web:sample','session-example','sample','bot','守义','测试回复',now()+interval '1 second',true);
 `);
}
export async function loadCopy(db, scratch, source) {
  if (source === '--demo') await seed114(db);
  else scratch.restore(source);
  const applied = (
    await db.query('SELECT id FROM schema_migrations ORDER BY id')
  ).rows.map((r) => r.id);
  if (
    !applied.length ||
    applied.some((id, i) => id !== MIGRATIONS[i]?.id) ||
    Number(applied.at(-1).slice(0, 4)) < 114
  )
    throw new Error('迁移账本异常或版本早于 0114，请先核对源版本');
  return applied.at(-1);
}
export async function rehearseMigration(db, scratch, source) {
  const start = await loadCopy(db, scratch, source);
  const tables = (await inventory(db)).filter(
    (t) => t.name !== 'schema_migrations',
  );
  const before = await readonly(db, (c) => tableSignatures(c, tables));
  const migrationRows = (
    await db.query('SELECT count(*)::int AS n FROM schema_migrations')
  ).rows[0].n;
  await runDatabaseMigrations(db);
  const projected = await readonly(db, (c) =>
    tableSignatures(c, tables, { before119: Number(start.slice(0, 4)) < 119 }),
  );
  const altered = compareTables(before, projected);
  const updated = await inventory(db);
  const once = await readonly(db, (c) => tableSignatures(c, updated));
  await runDatabaseMigrations(db);
  const twice = await readonly(db, (c) => tableSignatures(c, updated));
  const second = compareTables(once, twice);
  const business = await readonly(db, inspectBusinessData);
  const report = {
    source: source === '--demo' ? 'synthetic' : 'copy',
    start,
    target: MIGRATIONS.at(-1).id,
    oldTables: tables.length,
    updatedTables: updated.length,
    altered,
    second,
    business,
    tables: Object.fromEntries(
      updated.map(({ name }) => [
        name,
        [
          name === 'schema_migrations'
            ? String(migrationRows)
            : (before[name]?.rows ?? null),
          twice[name].rows,
        ],
      ]),
    ),
  };
  console.log('V2 迁移演练', JSON.stringify(report));
  const audit = await readonly(db, auditV2);
  if (
    altered.length ||
    second.length ||
    !business.consistent ||
    audit.schema.pending.length ||
    audit.schema.version !== report.target
  )
    throw new Error('迁移核对存在差异或在途业务');
  console.log('两次迁移核对通过。旧权益保留，业务处理和生产切换仍需单独核准。');
  return report;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const source = process.argv[2];
  if (!source || (source !== '--demo' && source.startsWith('-')))
    throw new Error('请提供 --demo 或脱敏备份路径');
  withScratch((db, scratch) => rehearseMigration(db, scratch, source)).catch(
    (error) => {
      console.error('迁移演练中止', error.code ?? error.message);
      process.exitCode = 1;
    },
  );
}
