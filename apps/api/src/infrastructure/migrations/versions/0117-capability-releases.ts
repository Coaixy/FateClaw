import type { DatabaseMigration } from '#infrastructure/migrations/types';
export const capabilityReleasesMigration: DatabaseMigration = {
  id: '0117_capability_releases',
  description:
    'Owner-managed interpretation routing, immutable capability manifests and durable question receipts',
  async up(db) {
    await db.query(`
    ALTER TABLE skill_routing ADD COLUMN chart text NOT NULL DEFAULT '',
      ADD COLUMN aliases text[] NOT NULL DEFAULT '{}',
      ADD COLUMN is_default boolean NOT NULL DEFAULT false,
      ADD CONSTRAINT default_requires_chart CHECK(NOT is_default OR chart<>'');
    CREATE UNIQUE INDEX unique_default_interpretation ON skill_routing(chart) WHERE is_default;
    CREATE TABLE agent_publications (
      id text PRIMARY KEY, profile_revision integer NOT NULL,
      manifest jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );
    ALTER TABLE turn_questions ADD COLUMN items jsonb NOT NULL DEFAULT '[]',
      ADD COLUMN rule jsonb, ADD COLUMN expires_at timestamptz;
    -- Settlement and recovery use the same reservation transition. Its receipt
    -- releases exposure and projects the fee even when the worker died after delivery.
    CREATE FUNCTION finish_turn_charge() RETURNS trigger LANGUAGE plpgsql AS $body$
    BEGIN
      DELETE FROM turn_commitments WHERE request_id=NEW.request_id;
      IF FOUND THEN
        UPDATE messages m SET metadata=coalesce(m.metadata,'{}')||jsonb_build_object(
          'actual_charge_coins',NEW.actual_charge_coins,'raw_charge_coins',NEW.total_overage_cost_coins,
          'billing_status',CASE WHEN m.metadata->>'billing_status'='waived' THEN 'waived' ELSE 'settled' END)
        FROM agent_result_deliveries d WHERE d.request_id=NEW.request_id AND m.id=d.final_message_id AND m.account_id=d.account_id;
      END IF;
      RETURN NEW;
    END $body$;
    CREATE TRIGGER turn_charge_receipt AFTER UPDATE OF charge_state ON billing_request_reservations
       FOR EACH ROW WHEN (NEW.charge_state='charged' AND OLD.charge_state<>'charged')
       EXECUTE FUNCTION finish_turn_charge();
    CREATE INDEX user_message_attribution ON agent_requests(session_id,user_message_id);
    CREATE INDEX turn_completed_by_session ON agent_requests(session_id,created_at DESC) WHERE state='completed';
    CREATE INDEX unsettled_turns ON billing_request_reservations(created_at) WHERE charge_state='pending';
    CREATE INDEX chat_board_origin ON messages(session_id,(metadata->>'request_id')) WHERE metadata->>'kind'='board_result';
  `);
  },
};
