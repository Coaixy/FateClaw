CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE letfate_schema (
  id text PRIMARY KEY,
  checksum text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id text NOT NULL,
  phone text,
  phone_verified boolean DEFAULT true NOT NULL,
  password_hash text,
  auth_token_version integer DEFAULT 0 NOT NULL,
  role text DEFAULT 'consumer'::text NOT NULL,
  soul_edit_enabled boolean DEFAULT true NOT NULL,
  created_at timestamptz NOT NULL,
  soul_content text DEFAULT ''::text NOT NULL,
  CHECK (role IN ('consumer','admin')),
  PRIMARY KEY (id),
  CONSTRAINT chk_users_auth_token_version_nonnegative CHECK ((auth_token_version >= 0))
);
CREATE INDEX idx_users_created_at ON users (created_at DESC);
CREATE INDEX idx_users_id_trgm ON users USING gin (id gin_trgm_ops);
CREATE INDEX idx_users_phone_trgm ON users USING gin (phone gin_trgm_ops);
CREATE UNIQUE INDEX idx_users_phone_unique ON users (phone) WHERE (phone IS NOT NULL);

CREATE TABLE wallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  purchased_coins numeric(14,2) NOT NULL DEFAULT 0,
  closed_at timestamptz,
  CHECK ((user_id IS NULL) = (closed_at IS NOT NULL))
);

CREATE FUNCTION open_wallet() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO wallets(user_id) VALUES(NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER user_wallet AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION open_wallet();
