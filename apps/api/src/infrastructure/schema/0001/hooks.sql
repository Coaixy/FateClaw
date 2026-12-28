CREATE FUNCTION reject_skill_content_revision_update()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
        BEGIN
          RAISE EXCEPTION 'Skill content revisions are immutable' USING ERRCODE = '23514';
        END;
        $function$
;

CREATE FUNCTION snapshot_provider_model()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
    BEGIN
      SELECT lower(trim(m.model_name)),coalesce(lower(m.base_url) ~ '^https://api[.]deepseek[.]com(:443)?(/|$)',false)
      INTO NEW.estimated_model,NEW.direct_deepseek FROM model_nodes m
        WHERE m.id=NEW.model_id AND (NEW.model_revision IS NULL OR NEW.model_revision=m.revision);
      NEW.direct_deepseek=coalesce(NEW.direct_deepseek,false);
      IF NEW.estimated_input IS NOT NULL THEN NEW.estimate_method='dispatch'; END IF;
      RETURN NEW;
    END $function$
;

CREATE FUNCTION index_skill_revision(revision text)
 RETURNS void
 LANGUAGE sql
AS $function$
      INSERT INTO skill_reference_index(revision_id,path,title,headings,characters)
      SELECT r.id, f->>'path',left(trim(leading '# ' from split_part(f->>'content',chr(10),1)),160),
        coalesce((SELECT left(string_agg(left(btrim(h.line,'# '),120),' '),2400)
          FROM unnest(string_to_array(f->>'content',chr(10))) AS h(line) WHERE h.line LIKE '#%'),''),
        length(f->>'content')
      FROM skill_revisions r CROSS JOIN LATERAL jsonb_array_elements(r.files) f
      WHERE r.id=revision AND lower(f->>'path') LIKE '%.md'
      ON CONFLICT DO NOTHING
    $function$
;

CREATE FUNCTION memory_revoke_source_dependencies()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
      DECLARE affected_ids text[];
      BEGIN
        IF current_setting('fateclaw.memory_bulk',true)='on'
          OR NOT EXISTS(SELECT 1 FROM users WHERE id=OLD.owner_user_id) THEN
          IF TG_OP='DELETE' THEN RETURN OLD; END IF;
          RETURN NEW;
        END IF;
        SELECT array_agg(item_id) INTO affected_ids FROM memory_evidence WHERE source_id=OLD.id AND revoked_at IS NULL;
        UPDATE memory_evidence SET revoked_at=clock_timestamp(),quote='' WHERE source_id=OLD.id AND revoked_at IS NULL;
        UPDATE memory_items i SET status='forgotten',content='[来源已撤销]',updated_at=clock_timestamp()
          WHERE i.id=ANY(COALESCE(affected_ids,ARRAY[]::text[]))
            AND NOT EXISTS(SELECT 1 FROM memory_evidence e WHERE e.item_id=i.id AND e.revoked_at IS NULL);
        DELETE FROM memory_index_entries x WHERE (x.object_kind='source' AND x.object_id=OLD.id)
          OR (x.object_kind='item' AND x.object_id=ANY(COALESCE(affected_ids,ARRAY[]::text[]))
            AND EXISTS(SELECT 1 FROM memory_items i WHERE i.id=x.object_id AND i.status='forgotten'));
        UPDATE memory_jobs SET state='cancelled',lease_token=NULL,lease_until=NULL,error_code='SOURCE_REVOKED',updated_at=clock_timestamp()
          WHERE source_id=OLD.id AND state IN ('pending','running','paused');
        IF TG_OP='DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
      END $function$
;

CREATE FUNCTION memory_message_source_changed()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
      BEGIN
        IF current_setting('fateclaw.memory_bulk',true)='on' THEN RETURN NEW; END IF;
        UPDATE memory_sources SET excluded_at=clock_timestamp()
          WHERE message_id=OLD.id AND excluded_at IS NULL;
        RETURN NEW;
      END $function$
;

CREATE FUNCTION capture_provider_rates()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
 BEGIN
 SELECT input_rate,output_rate INTO NEW.input_rate,NEW.output_rate FROM provider_rates WHERE model_id=NEW.model_id;
 RETURN NEW;
 END $function$
;

CREATE FUNCTION drop_archived_shares()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
 DELETE FROM chat_shares WHERE session_id=NEW.id;

 RETURN NEW;
END $function$
;

CREATE FUNCTION drop_removed_shares()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
 DELETE FROM chat_shares WHERE session_id=OLD.session_id AND OLD.id=ANY(message_ids);
 RETURN NULL;
END $function$
;

CREATE FUNCTION drop_removed_matters()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
 DELETE FROM reading_matters j USING turns t
 WHERE j.request_id=t.request_id AND t.session_id=OLD.session_id
   AND (t.final_message_id=OLD.id OR t.user_message_id=OLD.id);
 RETURN NULL;
END $function$
;

CREATE TRIGGER chat_archive_shares BEFORE UPDATE OF deleted_at ON chat_sessions FOR EACH ROW WHEN ((new.deleted_at IS NOT NULL)) EXECUTE FUNCTION drop_archived_shares();

CREATE TRIGGER memory_source_excluded AFTER UPDATE OF excluded_at ON memory_sources FOR EACH ROW WHEN (((old.excluded_at IS NULL) AND (new.excluded_at IS NOT NULL))) EXECUTE FUNCTION memory_revoke_source_dependencies();

CREATE TRIGGER memory_source_removed BEFORE DELETE ON memory_sources FOR EACH ROW EXECUTE FUNCTION memory_revoke_source_dependencies();


CREATE TRIGGER chat_deleted_shares AFTER DELETE ON messages FOR EACH ROW EXECUTE FUNCTION drop_removed_shares();

CREATE TRIGGER chat_removed_shares AFTER UPDATE OF deleted_at ON messages FOR EACH ROW WHEN ((new.deleted_at IS NOT NULL)) EXECUTE FUNCTION drop_removed_shares();

CREATE TRIGGER matter_message_deleted AFTER DELETE ON messages FOR EACH ROW EXECUTE FUNCTION drop_removed_matters();

CREATE TRIGGER matter_message_removed AFTER UPDATE OF deleted_at ON messages FOR EACH ROW WHEN ((new.deleted_at IS NOT NULL)) EXECUTE FUNCTION drop_removed_matters();

CREATE TRIGGER memory_message_changed AFTER UPDATE OF content, deleted_at ON messages FOR EACH ROW WHEN (((old.content IS DISTINCT FROM new.content) OR ((old.deleted_at IS NULL) AND (new.deleted_at IS NOT NULL)))) EXECUTE FUNCTION memory_message_source_changed();

CREATE TRIGGER model_calls_rates BEFORE INSERT ON model_calls FOR EACH ROW EXECUTE FUNCTION capture_provider_rates();

CREATE TRIGGER snapshot_provider_model BEFORE INSERT ON model_calls FOR EACH ROW EXECUTE FUNCTION snapshot_provider_model();

CREATE TRIGGER skill_content_revision_immutable BEFORE UPDATE ON skill_revisions FOR EACH ROW EXECUTE FUNCTION reject_skill_content_revision_update();

-- A temporary draw may only be attached to the conversation that owns it.
CREATE FUNCTION enforce_chart_visibility() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  version_key text;
  source_session text;
  target_session text;
BEGIN
  IF TG_TABLE_NAME='messages' THEN
    version_key:=NEW.chart_version_id;
    target_session:=NEW.session_id;
  ELSE
    version_key:=NEW.version_id;
    IF TG_TABLE_NAME='turn_charts' THEN
      SELECT session_id INTO target_session FROM turns WHERE request_id=NEW.request_id;
    ELSIF TG_TABLE_NAME='chart_saves' THEN
      target_session:=NEW.session_id;
    END IF;
  END IF;
  SELECT c.temporary_session_id INTO source_session
    FROM chart_versions v JOIN charts c ON c.id=v.chart_id WHERE v.id=version_key;
  IF source_session IS NOT NULL AND source_session IS DISTINCT FROM target_session THEN
    RAISE EXCEPTION 'Temporary chart belongs to a different conversation' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER visible_message_chart BEFORE INSERT OR UPDATE OF chart_version_id,session_id ON messages
  FOR EACH ROW WHEN (NEW.chart_version_id IS NOT NULL) EXECUTE FUNCTION enforce_chart_visibility();
CREATE TRIGGER visible_turn_chart BEFORE INSERT OR UPDATE OF version_id,request_id ON turn_charts
  FOR EACH ROW EXECUTE FUNCTION enforce_chart_visibility();
CREATE TRIGGER visible_bookmark BEFORE INSERT OR UPDATE OF version_id ON chart_bookmarks
  FOR EACH ROW EXECUTE FUNCTION enforce_chart_visibility();
CREATE TRIGGER visible_save BEFORE INSERT OR UPDATE OF version_id,session_id ON chart_saves
  FOR EACH ROW WHEN (NEW.version_id IS NOT NULL) EXECUTE FUNCTION enforce_chart_visibility();
