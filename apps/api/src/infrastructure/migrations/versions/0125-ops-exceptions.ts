import type { DatabaseMigration } from '#infrastructure/migrations/types';
export const opsExceptionsMigration: DatabaseMigration = {
  id: '0125_ops_exceptions',
  description: 'Track exception follow-up status',
  async up(db) {
    await db.query(`
CREATE TABLE ops_exception_followups(
 kind text NOT NULL,id text NOT NULL,status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','investigating','resolved','ignored')),
 note text NOT NULL DEFAULT '',assignee text,updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_by text,
 PRIMARY KEY(kind,id)
);
CREATE INDEX ops_exception_status ON ops_exception_followups(status,updated_at DESC);
`);
  },
};
