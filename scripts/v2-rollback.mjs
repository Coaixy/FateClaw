// Drill a post-cutover fallback on an isolated copy. The old backup is
// deliberately never used as the restore point after business writes.
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { project } from './v2-local-db.mjs';
import { withScratch, readonly, rehearseMigration } from './v2-rehearsal.mjs';
import {
  inventory,
  tableSignatures,
  compareTables,
  inspectBusinessData,
} from './v2-migration-report.mjs';
import { auditV2 } from './v2-audit.mjs';
const { Client } = createRequire(join(project, 'apps/api/package.json'))('pg');

async function simulateWrites(db) {
  const user = 'drill-' + randomUUID();
  await db.query('BEGIN');
  try {
    await db.query(
      'INSERT INTO users(id,purchased_coins,created_at) VALUES($1,19.97,now())',
      [user],
    );
    await db.query(
      `INSERT INTO chat_sessions(id,user_id,account_id,title)
    VALUES('session-'||$1,$1,'web:'||$1,'升级后样例')`,
      [user],
    );
    await db.query(
      `INSERT INTO messages(id,session_id,account_id,user_id,sender,sender_name,content,timestamp,is_bot_message,metadata)
    VALUES('q-'||$1,'session-'||$1,'web:'||$1,$1,$1,'用户','新问题',now(),false,null),
          ('r-'||$1,'session-'||$1,'web:'||$1,$1,'bot','守义','新回复',now()+interval '1 second',true,'{"kind":"final"}')`,
      [user],
    );
    await db.query(
      `INSERT INTO recharge_orders(id,user_id,trade_id,pay_type,status,credit_status,amount_coins,paid_at)
    VALUES('order-'||$1,$1,'topup-'||$1,'alipay','paid','credited',20,now())`,
      [user],
    );
    await db.query(
      `INSERT INTO billing_request_reservations
    (request_id,user_id,year_month,actual_charge_coins,total_overage_cost_coins,charge_state,charged_at)
    VALUES('charge-'||$1,$1,to_char(now(),'YYYY-MM'),0.03,0.03,'charged',now())`,
      [user],
    );
    await db.query(
      `INSERT INTO wallet_transactions(id,user_id,kind,balance_source,amount_coins,request_id)
   VALUES('paid-'||$1,$1,'recharge_topup','purchased',20,'topup-'||$1),
         ('debit-'||$1,$1,'overage_charge','purchased',-0.03,'charge-'||$1)`,
      [user],
    );
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
  return user;
}

export async function rollbackDrill(db, scratch, source) {
  const initial = await rehearseMigration(db, scratch, source);
  const user = await simulateWrites(db);
  const tables = await inventory(db);
  const latest = await readonly(db, (c) => tableSignatures(c, tables));
  if (
    Number(latest.messages.rows) !==
      Number(initial.business.counts.messages) + 2 ||
    Number(latest.wallet_transactions.rows) !==
      Number(initial.business.counts.postings) + 2
  )
    throw Error('未产生预期的升级后写入');
  const archive = join(scratch.dir, 'after-writes.dump');
  scratch.dump(archive);
  await db.query('CREATE DATABASE recovery_copy');
  scratch.restore(archive, 'recovery_copy');
  const reader = new Client({
    ...scratch.connection,
    database: 'recovery_copy',
    options: '-c default_transaction_read_only=on',
  });
  await reader.connect();
  try {
    const {
      rows: [result],
    } = await reader.query(
      `SELECT
    (SELECT count(*)::int FROM messages WHERE user_id=$1) AS messages,
    (SELECT count(*)::int FROM wallet_transactions WHERE user_id=$1) AS postings,
    (SELECT sum(amount_coins) FROM wallet_transactions WHERE user_id=$1) AS amount,
    (SELECT purchased_coins FROM users WHERE id=$1) AS purchased,
    (SELECT count(*)::int FROM billing_request_reservations WHERE user_id=$1 AND charge_state='charged') AS settlements,
    (SELECT count(*)::int FROM recharge_orders WHERE user_id=$1 AND credit_status='credited') AS orders`,
      [user],
    );
    let blocked = false;
    try {
      await reader.query('UPDATE users SET purchased_coins=0 WHERE false');
    } catch (e) {
      if (e.code !== '25006') throw e;
      blocked = true;
    }
    const restored = await readonly(reader, (c) => tableSignatures(c, tables));
    const drift = compareTables(latest, restored);
    const business = await readonly(reader, inspectBusinessData);
    await readonly(reader, auditV2);
    if (
      !blocked ||
      drift.length ||
      !business.consistent ||
      result.messages !== 2 ||
      result.postings !== 2 ||
      Number(result.amount) !== 19.97 ||
      result.amount !== result.purchased ||
      result.settlements !== 1 ||
      result.orders !== 1
    )
      throw Error('回退核对失败，请保留最新停写快照');
    console.log(
      'V2 写入后回退演练',
      JSON.stringify({ blocked, drift, tables: tables.length, added: result }),
    );
  } finally {
    await reader.end();
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const source = process.argv[2];
  if (!source || (source !== '--demo' && source.startsWith('-')))
    throw new Error('请提供 --demo 或脱敏备份路径');
  withScratch((db, scratch) => rollbackDrill(db, scratch, source)).catch(
    (error) => {
      console.error('回退演练中止', error.code ?? error.message);
      process.exitCode = 1;
    },
  );
}
