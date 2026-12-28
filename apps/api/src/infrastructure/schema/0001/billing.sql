-- Billing identities survive closure of the corresponding login.
CREATE TABLE turn_charges (
  request_id text PRIMARY KEY,
  wallet_id uuid NOT NULL REFERENCES wallets(id),
  model_config_id text NOT NULL,
  charge_state text NOT NULL DEFAULT 'pending' CHECK(charge_state IN ('pending','charged')),
  held numeric(14,2) NOT NULL DEFAULT 0 CHECK (held >= 0),
  input_rate numeric NOT NULL CHECK(input_rate>0),
  output_rate numeric NOT NULL CHECK(output_rate>0),
  max_charge_coins numeric(14,2) CHECK(max_charge_coins>0),
  input_tokens bigint CHECK(input_tokens>=0),
  output_tokens bigint CHECK(output_tokens>=0),
  waived boolean NOT NULL DEFAULT false,
  raw_charge_coins numeric(14,2) NOT NULL DEFAULT 0 CHECK(raw_charge_coins>=0),
  actual_charge_coins numeric(14,2) NOT NULL DEFAULT 0 CHECK(actual_charge_coins>=0),
  received_at timestamptz,
  charged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (charge_state <> 'charged' OR (held=0 AND received_at IS NOT NULL AND charged_at IS NOT NULL)),
  CHECK (received_at IS NULL OR (input_tokens IS NOT NULL AND output_tokens IS NOT NULL)),
  CHECK (actual_charge_coins<=raw_charge_coins AND actual_charge_coins<=coalesce(max_charge_coins,raw_charge_coins)),
  CHECK (NOT waived OR actual_charge_coins=0)
);
CREATE INDEX charges_by_wallet ON turn_charges(wallet_id,charged_at DESC);
CREATE INDEX charges_pending ON turn_charges(wallet_id,created_at) WHERE charge_state='pending';
CREATE INDEX charges_recovery ON turn_charges(received_at) WHERE charge_state='pending' AND received_at IS NOT NULL;

CREATE TABLE balance_grants (
  id text NOT NULL,
  source text NOT NULL,
  granted_by text,
  note text,
  expires_at timestamptz,
  status text DEFAULT 'active'::text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  amount_coins numeric(14,2) DEFAULT 0 NOT NULL,
  remaining_coins numeric(14,2) DEFAULT 0 NOT NULL,
  wallet_id uuid NOT NULL REFERENCES wallets(id),
  PRIMARY KEY (id),
  UNIQUE(id,wallet_id),
  CONSTRAINT chk_balance_grants_remaining_coins_range CHECK (((amount_coins > (0)::numeric) AND (remaining_coins >= (0)::numeric) AND (remaining_coins <= amount_coins))),
  CONSTRAINT chk_balance_grants_status_valid CHECK ((status = ANY (ARRAY['active'::text, 'exhausted'::text, 'expired'::text, 'revoked'::text])))
);
CREATE INDEX idx_balance_grants_expiry_scan ON balance_grants (expires_at) WHERE ((status = 'active'::text) AND (expires_at IS NOT NULL));

CREATE INDEX balance_grants_wallet ON balance_grants(wallet_id,created_at DESC);

-- Only the purchased balance is stored on a wallet. Grants expire even while
-- the user is offline, and pending charges are the only source of holds.
CREATE VIEW wallet_balances AS
SELECT w.id, w.user_id, w.purchased_coins,
       (SELECT coalesce(sum(g.remaining_coins),0) FROM balance_grants g
         WHERE g.wallet_id=w.id AND g.status='active' AND
               (g.expires_at IS NULL OR g.expires_at > now()))::numeric(14,2) AS bonus_coins,
       (SELECT coalesce(sum(c.held),0) FROM turn_charges c
         WHERE c.wallet_id=w.id AND c.charge_state='pending')::numeric(14,2) AS reserved_coins
FROM wallets w WHERE w.closed_at IS NULL;

CREATE TABLE wallet_transactions (
  id text NOT NULL,
  kind text NOT NULL,
  balance_source text,
  balance_grant_id text,
  request_id text,
  note text,
  metadata jsonb,
  created_at timestamptz DEFAULT now() NOT NULL,
  amount_coins numeric(14,2) DEFAULT 0 NOT NULL,
  wallet_id uuid NOT NULL REFERENCES wallets(id),
  PRIMARY KEY (id)
);
CREATE INDEX idx_wallet_transactions_created_at ON wallet_transactions (created_at DESC);
CREATE INDEX idx_wallet_transactions_kind_created_at ON wallet_transactions (kind, created_at DESC);
CREATE INDEX idx_wallet_transactions_request_id ON wallet_transactions (request_id) WHERE (request_id IS NOT NULL);
CREATE UNIQUE INDEX wallet_one_charge_per_request ON wallet_transactions (request_id) WHERE ((kind = 'overage_charge'::text) AND (request_id IS NOT NULL));

CREATE INDEX wallet_transactions_wallet ON wallet_transactions(wallet_id,created_at DESC);

CREATE TABLE recharge_orders (
  id text NOT NULL,
  trade_id text NOT NULL,
  provider text DEFAULT 'epay'::text NOT NULL,
  provider_trade_id text,
  pay_type text NOT NULL,
  pay_url text,
  status text DEFAULT 'pending'::text NOT NULL,
  paid_at timestamptz,
  notified_at timestamptz,
  metadata jsonb,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  amount_coins numeric(14,2) DEFAULT 0 NOT NULL,
  credit_status text DEFAULT 'pending'::text NOT NULL,
  wallet_id uuid NOT NULL REFERENCES wallets(id),
  PRIMARY KEY (id),
  CONSTRAINT recharge_orders_trade_id_key UNIQUE (trade_id),
  CONSTRAINT chk_recharge_orders_amount_coins_positive CHECK ((amount_coins > (0)::numeric)),
  CONSTRAINT chk_recharge_orders_pay_type_valid CHECK ((pay_type = ANY (ARRAY['alipay'::text, 'wechat'::text]))),
  CONSTRAINT chk_recharge_orders_status_valid CHECK ((status = ANY (ARRAY['pending'::text, 'paid'::text, 'failed'::text]))),
  CONSTRAINT recharge_orders_credit_status_check CHECK ((credit_status = ANY (ARRAY['pending'::text, 'credited'::text, 'reconciliation_required'::text])))
);
CREATE INDEX idx_recharge_orders_status_created_at ON recharge_orders (status, created_at DESC);
CREATE INDEX idx_recharge_orders_status_paid_at ON recharge_orders (status, paid_at DESC) WHERE (paid_at IS NOT NULL);

CREATE INDEX recharge_orders_wallet ON recharge_orders(wallet_id,created_at DESC);

CREATE UNIQUE INDEX single_order_credit ON wallet_transactions (request_id) WHERE kind='recharge_topup';
CREATE UNIQUE INDEX settled_channel_trade ON recharge_orders (provider,provider_trade_id)
  WHERE status='paid' AND provider_trade_id IS NOT NULL AND provider_trade_id<>'';
ALTER TABLE wallet_transactions ADD FOREIGN KEY(balance_grant_id,wallet_id) REFERENCES balance_grants(id,wallet_id);

CREATE TABLE recharge_payment_config (
  id text DEFAULT 'default'::text NOT NULL,
  enabled boolean DEFAULT false NOT NULL,
  epay_url_prefix text DEFAULT ''::text NOT NULL,
  epay_platform_id integer,
  epay_merchant_private_key text DEFAULT ''::text NOT NULL,
  epay_platform_public_key text DEFAULT ''::text NOT NULL,
  epay_merchant_key text DEFAULT ''::text NOT NULL,
  notify_url text DEFAULT ''::text NOT NULL,
  return_url text DEFAULT ''::text NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  min_coins numeric(14,2) DEFAULT 1 NOT NULL,
  max_coins numeric(14,2) DEFAULT 1000 NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT chk_recharge_payment_config_max_coins_valid CHECK ((max_coins >= min_coins)),
  CONSTRAINT chk_recharge_payment_config_min_coins_positive CHECK ((min_coins > (0)::numeric)),
  CONSTRAINT chk_recharge_payment_config_platform_id_positive CHECK (((epay_platform_id IS NULL) OR (epay_platform_id > 0)))
);

CREATE TABLE daily_usage (
  user_id text NOT NULL,
  date text NOT NULL,
  msg_count integer DEFAULT 0,
  input_tokens integer DEFAULT 0,
  output_tokens integer DEFAULT 0,
  total_tokens integer DEFAULT 0,
  PRIMARY KEY (user_id, date),
  CONSTRAINT chk_daily_usage_total_tokens_nonnegative CHECK ((total_tokens >= 0))
);
CREATE INDEX idx_daily_usage_date ON daily_usage (date);

INSERT INTO recharge_payment_config(id,enabled,epay_url_prefix,epay_merchant_private_key,epay_platform_public_key,epay_merchant_key,notify_url,return_url,min_coins,max_coins) VALUES('default',false,'','','','','','',1,1000);
