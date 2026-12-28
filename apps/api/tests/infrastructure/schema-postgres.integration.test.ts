import { it, expect } from 'vitest';
import { isolatedDatabase } from '../isolated-db.js';
import { initializeSchema, SCHEMA_ID } from '#infrastructure/schema/bootstrap';
isolatedDatabase(
  'fresh v2 database bootstrap',
  (db) => {
    const start = async () => {
      const client = await db().connect();
      try {
        await initializeSchema(client);
      } finally {
        client.release();
      }
    };
    it('rejects an occupied database without taking ownership or touching its data', async () => {
      await db().query(`create table schema_migrations (version int);
   create table users (marker text); insert into users values ('untouched')`);
      await expect(start()).rejects.toThrow('独立库');
      expect((await db().query('select * from users')).rows).toEqual([
        { marker: 'untouched' },
      ]);
      expect(
        (await db().query("select to_regclass('wallets') as wallets")).rows[0]
          .wallets,
      ).toBeNull();
      await db().query('drop table schema_migrations,users');
    });
    it('serializes concurrent startups and never repairs a mismatched or incomplete installation in place', async () => {
      await Promise.all(Array.from({ length: 4 }, start));
      const { rows } = await db().query('select * from letfate_schema');
      expect(rows).toMatchObject([
        { id: SCHEMA_ID, checksum: expect.stringMatching(/^[a-f0-9]{64}$/) },
      ]);
      expect((await db().query('select * from users')).rowCount).toBe(0);
      await db().query("UPDATE letfate_schema SET checksum='unknown'");
      await expect(start()).rejects.toThrow('独立库');
      await db().query("UPDATE letfate_schema SET checksum=$1,id='other'", [
        rows[0].checksum,
      ]);
      await expect(start()).rejects.toThrow('独立库');
      await db().query('UPDATE letfate_schema SET id=$1', [SCHEMA_ID]);
      await db().query(
        'ALTER TABLE chart_versions DISABLE TRIGGER immutable_chart',
      );
      await expect(start()).rejects.toThrow('独立库');
      await db().query(
        'ALTER TABLE chart_versions ENABLE TRIGGER immutable_chart',
      );
      await db().query('ALTER VIEW wallet_balances RENAME TO missing_balances');
      await expect(start()).rejects.toThrow('独立库');
      await db().query('ALTER VIEW missing_balances RENAME TO wallet_balances');
      await db().query('DROP TABLE chart_bookmarks');
      await expect(start()).rejects.toThrow('独立库');
      expect(
        (await db().query("select to_regclass('chart_bookmarks') as bookmarks"))
          .rows[0].bookmarks,
      ).toBeNull();
    });
  },
  { empty: true },
);
