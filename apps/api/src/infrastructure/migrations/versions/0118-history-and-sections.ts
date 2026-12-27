import type { DatabaseMigration } from '#infrastructure/migrations/types';

export const historyAndSectionsMigration: DatabaseMigration = {
  id: '0118_history_and_sections',
  description:
    'Deterministic history positions, skill section references, explicit operation receipts',
  async up(db) {
    await db.query(`
    ALTER TABLE messages ADD COLUMN session_sequence bigint;
    WITH ranked AS (
     SELECT id,account_id,row_number() OVER (PARTITION BY session_id ORDER BY "timestamp",id,account_id) AS pos
     FROM messages WHERE session_id IS NOT NULL
    )
    UPDATE messages m SET session_sequence=r.pos FROM ranked r WHERE r.id=m.id AND r.account_id=m.account_id;
    CREATE UNIQUE INDEX chat_message_sequence ON messages(session_id,session_sequence) WHERE session_id IS NOT NULL;
    CREATE TABLE chat_sequence_counters (
      session_id text PRIMARY KEY REFERENCES chat_sessions(id) ON DELETE CASCADE,
      position bigint NOT NULL CHECK (position>0)
    );
    INSERT INTO chat_sequence_counters(session_id,position)
      SELECT s.id,max(m.session_sequence) FROM chat_sessions s JOIN messages m ON m.session_id=s.id GROUP BY s.id;
    CREATE FUNCTION assign_chat_message_position() RETURNS trigger LANGUAGE plpgsql AS $body$
    BEGIN
     IF NEW.session_id IS NULL THEN RETURN NEW; END IF;
     INSERT INTO chat_sequence_counters(session_id,position) VALUES(NEW.session_id,1)
      ON CONFLICT(session_id) DO UPDATE SET position=chat_sequence_counters.position+1
      RETURNING position INTO NEW.session_sequence;
     RETURN NEW;
    END $body$;
    CREATE TRIGGER chat_message_position BEFORE INSERT ON messages
      FOR EACH ROW WHEN (NEW.session_id IS NOT NULL) EXECUTE FUNCTION assign_chat_message_position();

    CREATE TABLE skill_reference_index(
      revision_id text NOT NULL REFERENCES skill_content_revisions(id) ON DELETE CASCADE,
      path text NOT NULL, title text NOT NULL, headings text NOT NULL, characters integer NOT NULL,
      PRIMARY KEY(revision_id,path)
    );
    CREATE FUNCTION index_skill_revision(revision text) RETURNS void LANGUAGE sql AS $body$
      INSERT INTO skill_reference_index(revision_id,path,title,headings,characters)
      SELECT r.id, f->>'path',left(trim(leading '# ' from split_part(f->>'content',chr(10),1)),160),
        coalesce((SELECT left(string_agg(left(btrim(h.line,'# '),120),' '),2400)
          FROM unnest(string_to_array(f->>'content',chr(10))) AS h(line) WHERE h.line LIKE '#%'),''),
        length(f->>'content')
      FROM skill_content_revisions r CROSS JOIN LATERAL jsonb_array_elements(r.files) f
      WHERE r.id=revision AND lower(f->>'path') LIKE '%.md'
      ON CONFLICT DO NOTHING
    $body$;
    SELECT index_skill_revision(revision_id) FROM platform_skill_releases;
    CREATE INDEX turn_chart_results ON agent_requests((decision->>'chart'),created_at DESC) WHERE engine='shared';
    CREATE INDEX recent_chat_attempts ON provider_usage(request_id,execution_epoch,created_at) WHERE purpose='chat';
    CREATE INDEX shared_turn_history ON agent_requests(owner_user_id,created_at DESC) WHERE engine='shared';
    CREATE INDEX turn_route_matches ON agent_requests USING gin((decision->'matched')) WHERE engine='shared';
    CREATE INDEX delivery_owner_lookup ON agent_result_deliveries(account_id);
  `);
  },
};
