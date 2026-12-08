import type { DatabaseMigration } from '#infrastructure/migrations/types';

export const failedModelChargeMigration: DatabaseMigration = {
  id: '0104_failed_model_charge',
  description:
    'Keep failed model usage observable and exempt it from wallet settlement',
  async up(client) {
    await client.query(`
      ALTER TABLE conversation_logs
        ADD COLUMN charge_waived boolean NOT NULL DEFAULT false;

      UPDATE conversation_logs l SET charge_waived = true
      FROM billing_request_reservations r
      JOIN agent_result_deliveries d ON d.request_id = r.request_id AND d.delivered
      JOIN messages m ON m.account_id = d.account_id AND m.id = d.final_message_id
      LEFT JOIN agent_requests a ON a.request_id = r.request_id
      WHERE l.request_id = r.request_id AND l.account_id = d.account_id
        AND r.charge_state = 'pending' AND m.metadata->>'kind' = 'error'
        AND a.cancel_requested_at IS NULL;
    `);
  },
};
