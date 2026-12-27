import { it, expect } from 'vitest';
import { isolatedDatabase } from '../isolated-db.js';
import {
  compareTables,
  inspectBusinessData,
  inventory,
  tableSignatures,
} from '../../../../scripts/v2-migration-report.mjs';

isolatedDatabase('V2 copy acceptance checks', (db) => {
  it('detects equal-count ownership and value drift while suppressing private fields', async () => {
    const c = await db().connect();
    try {
      await expect(inspectBusinessData(c)).rejects.toThrow('只读');
      await c.query(`INSERT INTO users (id,created_at,purchased_coins) VALUES ('private-operator-sample',now(),10),('other',now(),10);
      INSERT INTO chat_sessions(id,user_id,account_id) VALUES('session-demo','other','web:other');
      INSERT INTO messages(id,account_id,user_id,session_id,sender,sender_name,content,timestamp)
       VALUES('demo','web:other','other','session-demo','demo','demo','private-body',now());
      INSERT INTO user_memberships(user_id,current_period_start,current_period_end)
       VALUES('other',now(),now()+interval '1 day')`);
      const tables = (await inventory(c)).filter((t: { name: string }) =>
        ['messages', 'users'].includes(t.name),
      );
      const before = await tableSignatures(c, tables);
      await c.query('BEGIN READ ONLY');
      const ok = await inspectBusinessData(c);
      expect(ok.rights.memberships).toBe(1);
      expect(ok.consistent).toBe(true);
      await c.query('ROLLBACK');
      await c.query(`UPDATE users SET bonus_coins=1 WHERE id='other';
      UPDATE messages SET user_id='private-operator-sample';
      INSERT INTO recharge_orders(id,trade_id,user_id,pay_type,status,credit_status,amount_coins,paid_at)
       VALUES('wrong','wrong-payment','other','wechat','paid','credited',10,now());
      INSERT INTO completed_recharge_refunds(id,reference,recharge_order_id,amount_cents,reason)
       VALUES('demo','demo','wrong',1100,'test')`);
      await c.query('BEGIN READ ONLY');
      const report = await inspectBusinessData(c);
      expect(report.issues).toMatchObject({
        gift_mismatches: 1,
        message_owners: 1,
        order_mismatches: 1,
        invalid_refunds: 1,
      });
      expect(report.consistent).toBe(false);
      expect(JSON.stringify(report)).not.toMatch(/private-|wrong-payment/);
      const after = await tableSignatures(c, tables);
      expect(compareTables(before, after)).toEqual(['messages', 'users']);
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  });
});
