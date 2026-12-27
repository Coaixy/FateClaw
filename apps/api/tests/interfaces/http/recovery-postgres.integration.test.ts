import { it, expect } from 'vitest';
import { isolatedDatabase } from '../../isolated-db.js';
import { createApiServer } from '#interfaces/http/server';
isolatedDatabase('read-only V2 continuity', (db) => {
  it('serves only owned visible history and ledger pages and refuses writes, including GET callbacks', async () => {
    await db()
      .query(`INSERT INTO users(id,created_at) VALUES('reader',now()),('second',now());
    INSERT INTO chat_sessions(id,account_id,user_id) VALUES('session-visible','web:reader','reader'),('session-foreign','web:second','second');
    INSERT INTO messages(id,session_id,user_id,account_id,sender,sender_name,content,timestamp)
     SELECT 'q'||i,'session-visible','reader','web:reader','demo','demo','hello '||i,now() FROM generate_series(1,31)i;
    INSERT INTO messages(id,session_id,user_id,account_id,sender,sender_name,content,timestamp,is_bot_message,metadata)
     VALUES('private','session-foreign','second','web:second','a','b','private',now(),false,null),
           ('hidden','session-visible','reader','web:reader','a','b','internal',now(),true,'{"kind":"progress"}');
    INSERT INTO wallet_transactions(id,user_id,kind,amount_coins) VALUES('w1','reader','recharge_topup',20),('w2','second','recharge_topup',50)`);
    const app = await createApiServer(true);
    try {
      await app.ready();
      const headers = {
        authorization:
          'Bearer ' + app.jwt.sign({ userId: 'reader', authTokenVersion: 0 }),
      };
      const get = async (url: string) =>
        (await app.inject({ url, headers })).json();
      expect((await app.inject({ url: '/api/recovery' })).statusCode).toBe(401);
      expect((await get('/api/recovery')).items).toHaveLength(1);
      expect(
        (await get('/api/recovery?section=messages&session=session-foreign'))
          .items,
      ).toEqual([]);
      const path = '/api/recovery?section=messages&session=session-visible';
      const page = await get(path);
      expect(page.items).toHaveLength(30);
      expect(JSON.stringify(page)).not.toContain('internal');
      expect((await get(path + '&before=' + page.next)).items).toHaveLength(1);
      expect((await get('/api/recovery?section=ledger')).items).toMatchObject([
        { id: 'w1', amount: '20.00' },
      ]);
      for (const url of [
        '/api/billing/recharge/notify',
        '/api/admin/verify',
        '/api/chat-sessions/s/session-visible/messages',
        '/api/auth/login',
      ]) {
        for (const method of ['GET', 'POST'] as const) {
          const r = await app.inject({ method, url, headers });
          expect(r.statusCode).toBe(503);
          expect(r.headers['retry-after']).toBeTruthy();
        }
      }
      await db().query(
        "UPDATE users SET auth_token_version=auth_token_version+1 WHERE id='reader'",
      );
      expect(
        (await app.inject({ url: '/api/recovery', headers })).statusCode,
      ).toBe(401);
    } finally {
      await app.close();
    }
  });
});
