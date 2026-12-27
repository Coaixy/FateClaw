// Disposable PostgreSQL experiment. Does not use app credentials, Redis or any existing database.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const root = fileURLToPath(new URL('../../../', import.meta.url));
const { Pool } = createRequire(join(root, 'apps/api/package.json'))('pg');
const tmp = mkdtempSync('/tmp/lf-turn-probe-');
const dbPath = join(tmp, 'db');
const exec = (name, args) => {
  const bin = join(root, '.fateclaw/v2-local/pg/bin', name);
  return execFileSync(existsSync(bin) ? bin : name, args, {
    cwd: tmp,
    env: { PATH: process.env.PATH, HOME: tmp, LC_ALL: 'C' },
    encoding: 'utf8',
  });
};
const pool = new Pool({
  host: tmp,
  port: 55491,
  user: 'probe',
  database: 'postgres',
  max: 16,
  connectionTimeoutMillis: 4000,
  statement_timeout: 5000,
});
const sql = (s, values = []) => pool.query(s, values);
const one = async (s, values) => (await sql(s, values)).rows[0];
try {
  exec('initdb', [
    '-D',
    dbPath,
    '-U',
    'probe',
    '--auth-local=trust',
    '--auth-host=reject',
    '-E',
    'UTF8',
    '--no-locale',
  ]);
  exec('pg_ctl', [
    '-D',
    dbPath,
    '-l',
    join(tmp, 'pg.log'),
    '-o',
    `-h '' -p 55491 -k '${tmp}'`,
    '-w',
    'start',
  ]);
  assert.equal(
    realpathSync((await one('SHOW data_directory')).data_directory),
    realpathSync(dbPath),
  );
  console.log((await one('SHOW server_version')).server_version);
  if (process.argv.includes('--check-0114')) {
    const { runDatabaseMigrations } =
      await import('../../../apps/api/dist/infrastructure/migrations/runner.js');
    const db = await pool.connect();
    try {
      await runDatabaseMigrations(db);
      const ledger = await db.query(
        'SELECT id FROM schema_migrations ORDER BY id DESC LIMIT 1',
      );
      assert.equal(
        ledger.rows[0].id,
        '0114_agent_initial_profile',
        'This comparison must run on 0114.',
      );
      await db.query('BEGIN');
      await db.query(
        "INSERT INTO users(id,created_at) VALUES('probe-user',now())",
      );
      const qualification = async () =>
        (
          await db.query(
            "SELECT count(*)::int n FROM registration_invite_accounts WHERE user_id='probe-user'",
          )
        ).rows[0].n;
      assert.equal(await qualification(), 0);
      // Only in the new socket-only cluster. Both comparisons roll back.
      await db.query(`CREATE TEMP TABLE hits(val int);
      CREATE FUNCTION pg_temp.seen_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO hits VALUES(1); RETURN NULL; END $$;
      CREATE TRIGGER probe_observer AFTER UPDATE ON benefit_requests FOR EACH STATEMENT EXECUTE FUNCTION pg_temp.seen_update();`);
      for (const retired of [false, true]) {
        await db.query('SAVEPOINT trial');
        if (retired)
          await db.query(`DROP TRIGGER registration_invite_recharge_qualification ON recharge_orders;
          DROP TRIGGER benefit_execution_boundary ON agent_requests`);
        await db.query(
          "INSERT INTO recharge_orders(id,user_id,trade_id,pay_type,amount_coins) VALUES('probe-order','probe-user','probe-trade','alipay',1)",
        );
        await db.query(`INSERT INTO agent_requests(request_id,execution_id,account_id,session_id,owner_user_id,state,input,runtime,deadline_at)
          VALUES ('probe','p','web:probe-user','s','probe-user','queued','{}','{"poolKey":"official"}',now()+interval '1 minute');
          UPDATE agent_requests SET state='running' WHERE request_id='probe';`);
        const accounts = await qualification();
        const updates = (await db.query('SELECT * FROM hits')).rowCount;
        assert.equal(accounts, retired ? 0 : 1);
        assert.equal(updates, retired ? 0 : 1);
        assert.equal(
          (
            await db.query(
              "SELECT id FROM recharge_orders WHERE id='probe-order' AND status='pending'",
            )
          ).rowCount,
          1,
        );
        assert.equal(
          (
            await db.query(
              "SELECT request_id FROM agent_requests WHERE request_id='probe' AND state='running'",
            )
          ).rowCount,
          1,
        );
        console.log(retired ? 'proposed retirement' : '0114', {
          accounts,
          updates,
        });
        await db.query('ROLLBACK TO SAVEPOINT trial');
      }
    } finally {
      await db.query('ROLLBACK');
      db.release();
    }
  }
  await sql(`CREATE TABLE turns(id bigint generated always as identity primary key,session_key int not null,
 submit_key int not null unique, status text not null default 'queued', epoch int not null default 0,
 expires timestamptz, cancelled boolean not null default false);
 CREATE UNIQUE INDEX active_writer ON turns(session_key) WHERE status IN ('queued','running','result_ready');
 CREATE INDEX queue_order ON turns(id) WHERE status='queued';
 CREATE TABLE attempts(turn_id bigint primary key references turns, status text not null);
 CREATE TABLE receipt(turn_id bigint primary key references turns);
 CREATE TABLE debit(turn_id bigint primary key references receipt);`);
  const contenders = async (n, fn) =>
    Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
  const admit = (key, sess) =>
    one(
      `INSERT INTO turns(session_key,submit_key) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id`,
      [sess, key],
    );
  const winners = (await contenders(32, (i) => admit(i, 1))).filter(Boolean);
  assert.equal(winners.length, 1);
  assert.equal(
    (await contenders(32, () => admit(101, 2))).filter(Boolean).length,
    1,
  );
  await sql(
    'INSERT INTO turns(session_key,submit_key) SELECT i,i+200 FROM generate_series(3,64) i',
  );
  const claim = () =>
    one(`WITH ready AS (SELECT id FROM turns WHERE status='queued' AND NOT cancelled
 ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
 UPDATE turns t SET status='running',epoch=epoch+1,expires=clock_timestamp()+interval '60 seconds'
 FROM ready WHERE t.id=ready.id RETURNING t.id,t.epoch`);
  const held = await pool.connect();
  let head;
  try {
    await held.query('BEGIN');
    head = (
      await held.query('SELECT id FROM turns ORDER BY id LIMIT 1 FOR UPDATE')
    ).rows[0].id;
    const claimed = [];
    await contenders(12, async () => {
      for (;;) {
        const row = await claim();
        if (!row) return;
        claimed.push(row.id);
      }
    });
    assert.equal(claimed.length, 63);
    assert.equal(new Set(claimed).size, 63);
    assert(!claimed.includes(head));
    console.log(
      'OK 32 same session, 32 repeated submits, 12 consumers, 63 unique claims while first locked',
    );
  } finally {
    await held.query('ROLLBACK');
    held.release();
  }
  const first = await claim();
  assert.equal(first.id, head);
  const finish = (t) =>
    sql(
      `UPDATE turns SET status='result_ready' WHERE id=$1 AND epoch=$2 AND status='running'
 AND NOT cancelled AND expires>clock_timestamp()`,
      [t.id, t.epoch],
    );
  const expire = async (t) => {
    await sql(
      "UPDATE turns SET expires=now()-interval '1 second' WHERE id=$1",
      [t.id],
    );
    return one(
      `UPDATE turns SET status=CASE WHEN EXISTS(SELECT FROM attempts WHERE turn_id=turns.id)
     THEN 'interrupted' ELSE 'queued' END, epoch=epoch+1
     WHERE id=$1 AND expires<clock_timestamp() AND status='running' RETURNING status`,
      [t.id],
    );
  };
  assert.equal((await expire(first)).status, 'queued');
  const replacement = await claim();
  assert.equal((await finish(first)).rowCount, 0);
  assert.equal((await finish(replacement)).rowCount, 1);
  const settle = () =>
    sql(
      `WITH won AS (
    UPDATE turns SET status='completed' WHERE id=$1 AND status='result_ready' RETURNING id
  ), delivered AS (
    INSERT INTO receipt SELECT id FROM won RETURNING turn_id
  ) INSERT INTO debit SELECT turn_id FROM delivered`,
      [head],
    );
  assert.equal(
    (await contenders(32, settle)).reduce((sum, r) => sum + r.rowCount, 0),
    1,
  );
  assert.equal((await one('SELECT count(*)::int n FROM receipt')).n, 1);
  assert.equal((await one('SELECT count(*)::int n FROM debit')).n, 1);
  const unknown = await one('SELECT id,epoch FROM turns WHERE session_key=2');
  await sql("INSERT INTO attempts VALUES($1,'dispatching')", [unknown.id]);
  assert.equal((await expire(unknown)).status, 'interrupted');
  assert.equal(await claim(), undefined);
  const stopped = await one(
    'UPDATE turns SET cancelled=true WHERE session_key=3 RETURNING id,epoch',
  );
  assert.equal((await finish(stopped)).rowCount, 0);
  console.log(
    'OK stale writer fenced, 32 settlements => one receipt and debit, uncertain attempt not replayed, late success after cancel blocked',
  );
} finally {
  await pool.end();
  if (existsSync(join(dbPath, 'postmaster.pid')))
    exec('pg_ctl', ['-D', dbPath, '-m', 'fast', '-w', 'stop']);
  rmSync(tmp, { recursive: true, force: true });
}
