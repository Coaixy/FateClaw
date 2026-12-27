import type { DatabaseMigration } from '#infrastructure/migrations/types';

// No historical allowance, invitation, refund, or order is rewritten.
// The old functions remain available to a read-only legacy reconciliation tool.
export const independentLedgersMigration: DatabaseMigration = {
  id: '0115_independent_ledgers',
  description:
    'Retire entitlement side effects and detach surviving financial records from closed users',
  async up(db) {
    await db.query(`
      DROP TRIGGER IF EXISTS registration_invite_recharge_qualification ON recharge_orders;
      DROP TRIGGER IF EXISTS benefit_execution_boundary ON agent_requests;

      CREATE TABLE closed_billing_accounts(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        purchased_coins numeric NOT NULL,
        bonus_coins numeric NOT NULL,
        reserved_coins numeric NOT NULL,
        closed_at timestamptz NOT NULL DEFAULT clock_timestamp()
      );
      ALTER TABLE monthly_billing_state DROP CONSTRAINT monthly_billing_state_pkey,
        ADD CONSTRAINT monthly_active_owner UNIQUE(user_id,year_month);
      ALTER TABLE recharge_orders ADD COLUMN closed_account_id uuid REFERENCES closed_billing_accounts(id);
      CREATE INDEX recharge_closed_account ON recharge_orders(closed_account_id) WHERE closed_account_id IS NOT NULL;
    `);
    for (const table of [
      'wallet_transactions',
      'billing_request_reservations',
      'balance_grants',
      'monthly_billing_state',
    ]) {
      await db.query(`ALTER TABLE ${table} ALTER COLUMN user_id DROP NOT NULL,
        ADD COLUMN closed_account_id uuid REFERENCES closed_billing_accounts(id),
        ADD CONSTRAINT ${table}_one_owner CHECK ((user_id IS NULL) <> (closed_account_id IS NULL)) NOT VALID;
        CREATE INDEX ${table}_closed_account ON ${table}(closed_account_id) WHERE closed_account_id IS NOT NULL;`);
    }
    await db.query(`
      CREATE UNIQUE INDEX monthly_closed_owner ON monthly_billing_state(closed_account_id,year_month) WHERE closed_account_id IS NOT NULL;
      CREATE UNIQUE INDEX wallet_one_charge_per_request ON wallet_transactions(request_id)
        WHERE kind='overage_charge' AND request_id IS NOT NULL;
    `);
  },
};
