import type { DatabaseMigration } from '#infrastructure/migrations/types';
export const officialAgentMigration: DatabaseMigration = {
  id: '0112_official_agent',
  description:
    'Owner-managed Agent, revision-scoped skill reads, memory switch and provider usage',
  async up(db) {
    await db.query(`
 CREATE TABLE memory_control (
   id text PRIMARY KEY CHECK(id='default'), enabled boolean NOT NULL,
   revision integer NOT NULL CHECK(revision>0), updated_at timestamptz NOT NULL DEFAULT now()
 );
 INSERT INTO memory_control(id,updated_at,enabled,revision)
 SELECT id,'epoch', COALESCE((memory_policy->>'enabled')::boolean,false), COALESCE((memory_policy->>'revision')::int,1)
 FROM runtime_config WHERE id='default';

 CREATE TABLE agent_profiles (
   revision integer PRIMARY KEY, profile jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
 );
 INSERT INTO agent_profiles(revision,profile,created_at) VALUES(1,'{}','epoch');
 CREATE TABLE skill_routing (
   skill_id text PRIMARY KEY REFERENCES user_custom_skills(id) ON DELETE CASCADE,
   scope text NOT NULL, priority int NOT NULL CHECK(priority BETWEEN 0 AND 100), revision int NOT NULL DEFAULT 1
 );
 ALTER TABLE platform_skill_releases ADD COLUMN generation uuid NOT NULL DEFAULT gen_random_uuid();
 CREATE TABLE agent_skill_reads(
   request_id text NOT NULL REFERENCES agent_requests(request_id) ON DELETE CASCADE,
   skill_id text NOT NULL, revision_id text NOT NULL, name text NOT NULL, path text NOT NULL,
   operation text NOT NULL, read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
   PRIMARY KEY(request_id,skill_id,revision_id,path,operation)
 );
 CREATE INDEX agent_skill_reads_recent ON agent_skill_reads(skill_id,read_at DESC);
 CREATE TABLE provider_rates(
   model_id text PRIMARY KEY, input_rate numeric(16,6) NOT NULL CHECK(input_rate>=0),
   output_rate numeric(16,6) NOT NULL CHECK(output_rate>=0), updated_at timestamptz NOT NULL DEFAULT now()
 );
 CREATE TABLE provider_usage(
   id text PRIMARY KEY, model_id text NOT NULL, request_id text, purpose text NOT NULL,
   input_tokens bigint NOT NULL CHECK(input_tokens>=0), output_tokens bigint NOT NULL CHECK(output_tokens>=0),
   usage_known boolean NOT NULL, input_rate numeric(16,6),output_rate numeric(16,6),
   cost numeric GENERATED ALWAYS AS (CASE WHEN usage_known THEN (input_tokens*input_rate+output_tokens*output_rate)/1000000 END) STORED,
   created_at timestamptz NOT NULL DEFAULT now()
 );
 CREATE INDEX provider_usage_date ON provider_usage(created_at);
 CREATE INDEX provider_usage_request ON provider_usage(request_id) WHERE request_id IS NOT NULL;
 CREATE FUNCTION capture_provider_rates() RETURNS trigger LANGUAGE plpgsql AS $body$
 BEGIN
 SELECT input_rate,output_rate INTO NEW.input_rate,NEW.output_rate FROM provider_rates WHERE model_id=NEW.model_id;
 RETURN NEW;
 END $body$;
 CREATE TRIGGER provider_usage_rates BEFORE INSERT ON provider_usage FOR EACH ROW EXECUTE FUNCTION capture_provider_rates();
 CREATE FUNCTION capture_memory_cost() RETURNS trigger LANGUAGE plpgsql AS $body$
 BEGIN
 INSERT INTO provider_usage(id,model_id,purpose,input_tokens,output_tokens,usage_known)
 VALUES('memory:'||NEW.id,coalesce(NEW.model_config_id,'unknown'),'memory',NEW.input_tokens,NEW.output_tokens,NEW.usage_known)
 ON CONFLICT DO NOTHING;
 RETURN NEW;
 END $body$;
 CREATE TRIGGER memory_cost AFTER INSERT ON memory_usage FOR EACH ROW EXECUTE FUNCTION capture_memory_cost();
 `);
  },
};
