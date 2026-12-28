ALTER TABLE chat_shares ADD FOREIGN KEY (session_id,owner_id) REFERENCES chat_sessions(id,user_id) ON DELETE CASCADE;
ALTER TABLE reading_matters ADD FOREIGN KEY (request_id,owner_id) REFERENCES turns(request_id,owner_user_id) ON DELETE CASCADE;
ALTER TABLE reading_updates ADD FOREIGN KEY (request_id) REFERENCES reading_matters(request_id) ON DELETE CASCADE;

ALTER TABLE turn_steps ADD CONSTRAINT turn_steps_request_id_fkey FOREIGN KEY (request_id) REFERENCES turns(request_id) ON DELETE CASCADE;

ALTER TABLE turn_actions ADD CONSTRAINT turn_actions_request_id_fkey FOREIGN KEY (request_id) REFERENCES turns(request_id) ON DELETE CASCADE;

ALTER TABLE skill_revisions ADD CONSTRAINT skill_revisions_skill_id_fkey FOREIGN KEY (skill_id) REFERENCES site_skills(id) ON DELETE CASCADE;

ALTER TABLE site_skills ADD FOREIGN KEY(id,current_revision_id) REFERENCES skill_revisions(skill_id,id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE site_skills ADD FOREIGN KEY(id,released_revision_id) REFERENCES skill_revisions(skill_id,id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE skill_reference_index ADD CONSTRAINT skill_reference_index_revision_id_fkey FOREIGN KEY (revision_id) REFERENCES skill_revisions(id) ON DELETE CASCADE;

ALTER TABLE skill_reads ADD CONSTRAINT skill_reads_request_id_fkey FOREIGN KEY (request_id) REFERENCES turns(request_id) ON DELETE CASCADE;

ALTER TABLE model_service ADD FOREIGN KEY(primary_node_id) REFERENCES model_nodes(id) ON DELETE RESTRICT;

ALTER TABLE provider_cost_evidence ADD CONSTRAINT provider_cost_evidence_usage_id_fkey FOREIGN KEY (usage_id) REFERENCES model_calls(id);


ALTER TABLE daily_usage ADD CONSTRAINT daily_usage_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id);

ALTER TABLE memory_items
  ADD FOREIGN KEY (subject_id,owner_user_id) REFERENCES subjects(id,owner_user_id) ON DELETE CASCADE,
  ADD FOREIGN KEY (merged_into_id,owner_user_id) REFERENCES memory_items(id,owner_user_id) ON DELETE SET NULL (merged_into_id),
  ADD FOREIGN KEY (supersedes_id,owner_user_id) REFERENCES memory_items(id,owner_user_id) ON DELETE SET NULL (supersedes_id);

ALTER TABLE memory_evidence
  ADD FOREIGN KEY (item_id,owner_user_id) REFERENCES memory_items(id,owner_user_id) ON DELETE CASCADE,
  ADD FOREIGN KEY (source_id,owner_user_id) REFERENCES memory_sources(id,owner_user_id) ON DELETE CASCADE;

ALTER TABLE memory_exclusions
  ADD FOREIGN KEY (owner_user_id) REFERENCES memory_settings(owner_user_id) ON DELETE CASCADE,
  ADD FOREIGN KEY (source_id,owner_user_id) REFERENCES memory_sources(id,owner_user_id) ON DELETE SET NULL (source_id),
  ADD FOREIGN KEY (subject_id,owner_user_id) REFERENCES subjects(id,owner_user_id) ON DELETE CASCADE;

ALTER TABLE memory_jobs
  ADD FOREIGN KEY (owner_user_id) REFERENCES memory_settings(owner_user_id) ON DELETE CASCADE,
  ADD FOREIGN KEY (source_id,owner_user_id) REFERENCES memory_sources(id,owner_user_id) ON DELETE SET NULL (source_id),
  ADD FOREIGN KEY (subject_id,owner_user_id) REFERENCES subjects(id,owner_user_id) ON DELETE CASCADE;

ALTER TABLE memory_index_entries
  ADD FOREIGN KEY (subject_id,owner_user_id) REFERENCES subjects(id,owner_user_id) ON DELETE CASCADE;

ALTER TABLE memory_tool_results
  ADD FOREIGN KEY (request_id,owner_user_id) REFERENCES turns(request_id,owner_user_id) ON DELETE CASCADE;

ALTER TABLE issues ADD CONSTRAINT issues_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE issue_participants ADD CONSTRAINT issue_participants_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES issues(id) ON DELETE CASCADE;

ALTER TABLE issue_participants ADD CONSTRAINT issue_participants_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;


ALTER TABLE issue_entries ADD CONSTRAINT issue_entries_issue_id_actor_user_id_fkey FOREIGN KEY (issue_id, actor_user_id) REFERENCES issue_participants(issue_id, user_id) ON DELETE CASCADE;

ALTER TABLE issue_entries ADD CONSTRAINT issue_entries_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES issues(id) ON DELETE CASCADE;

ALTER TABLE issue_user_moderation ADD CONSTRAINT issue_user_moderation_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE announcement_polls ADD CONSTRAINT announcement_polls_announcement_id_fkey FOREIGN KEY (announcement_id) REFERENCES popup_announcements(id) ON DELETE CASCADE;

ALTER TABLE announcement_poll_options ADD CONSTRAINT announcement_poll_options_announcement_id_fkey FOREIGN KEY (announcement_id) REFERENCES announcement_polls(announcement_id) ON DELETE CASCADE;

ALTER TABLE announcement_poll_votes ADD CONSTRAINT announcement_poll_votes_announcement_id_option_id_fkey FOREIGN KEY (announcement_id, option_id) REFERENCES announcement_poll_options(announcement_id, id) ON DELETE CASCADE;

ALTER TABLE announcement_poll_votes ADD CONSTRAINT announcement_poll_votes_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
