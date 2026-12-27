import type { DatabaseMigration } from '#infrastructure/migrations/types';
export const memoryAttemptsMigration: DatabaseMigration = {
  id: '0119_memory_attempts',
  description:
    'Unify memory attempt receipts and preserve unknown historical costs without repricing them',
  async up(db) {
    await db.query(`
   -- Use a pre-registered dispatch when present. Older jobs may only have
   -- a reservation settlement. In both cases the settlement id is stable.
   CREATE OR REPLACE FUNCTION capture_memory_cost() RETURNS trigger LANGUAGE plpgsql AS $body$
   BEGIN
     INSERT INTO provider_usage(id,model_id,purpose,input_tokens,output_tokens,usage_known,attempt_status,finished_at)
     VALUES('memory:'||NEW.id,coalesce(NEW.model_config_id,'unknown'),'memory',
       CASE WHEN NEW.usage_known THEN NEW.input_tokens ELSE 0 END,CASE WHEN NEW.usage_known THEN NEW.output_tokens ELSE 0 END,NEW.usage_known,
       CASE WHEN NEW.usage_known THEN 'success' ELSE 'unknown' END,NEW.created_at)
     ON CONFLICT(id) DO UPDATE SET input_tokens=excluded.input_tokens, output_tokens=excluded.output_tokens,
       usage_known=excluded.usage_known,finished_at=excluded.finished_at,attempt_status=excluded.attempt_status
     WHERE provider_usage.attempt_status IN ('dispatching','unknown');
     RETURN NEW;
   END $body$;
   WITH historical AS (
     INSERT INTO provider_usage(id,model_id,purpose,input_tokens,output_tokens,usage_known,attempt_status,created_at,finished_at)
     SELECT 'memory:'||id,coalesce(model_config_id,'unknown'),'memory',
       CASE WHEN usage_known THEN input_tokens ELSE 0 END,CASE WHEN usage_known THEN output_tokens ELSE 0 END,usage_known,
       'historical',created_at,created_at FROM memory_usage ON CONFLICT DO NOTHING RETURNING id
   ) SELECT count(*) FROM historical;
   UPDATE provider_usage SET input_rate=NULL,output_rate=NULL WHERE attempt_status='historical';
   CREATE INDEX conversation_actions_category ON conversation_actions(kind,created_at DESC);
   CREATE INDEX conversation_charge_status ON billing_request_reservations(charge_state,created_at DESC);
   CREATE INDEX provider_ledger_status ON provider_usage(attempt_status,created_at DESC);
   CREATE INDEX recent_shared_requests ON agent_requests(created_at DESC) WHERE engine='shared';
   CREATE INDEX agent_skill_usage ON agent_skill_reads(skill_id,read_at DESC,request_id);
   CREATE INDEX pending_user_ledger ON billing_request_reservations(user_id,request_id) WHERE charge_state='pending';
   -- Memory projections cannot outlive their underlying context.
   CREATE FUNCTION expire_derived_summaries() RETURNS trigger LANGUAGE plpgsql AS $body$
   BEGIN
    DELETE FROM conversation_summaries WHERE session_id=OLD.session_id;
    RETURN NULL;
   END $body$;
   CREATE TRIGGER clear_derived_summaries_on_edit AFTER UPDATE OF content,deleted_at ON messages
     FOR EACH ROW WHEN (OLD.content IS DISTINCT FROM NEW.content OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
     EXECUTE FUNCTION expire_derived_summaries();
   CREATE FUNCTION expire_session_summaries() RETURNS trigger LANGUAGE plpgsql AS $body$
    BEGIN DELETE FROM conversation_summaries WHERE session_id=OLD.id; RETURN NULL; END $body$;
   CREATE TRIGGER clear_derived_summaries_on_reset AFTER UPDATE OF memory_context_generation ON chat_sessions
     FOR EACH ROW WHEN (OLD.memory_context_generation IS DISTINCT FROM NEW.memory_context_generation)
     EXECUTE FUNCTION expire_session_summaries();
  `);
  },
};
