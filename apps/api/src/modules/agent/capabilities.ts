import {
  DEFAULT_AGENT_PROFILE,
  type AgentCapabilities,
  type AgentProfile,
  type OfficialSkillRef,
} from '@fateclaw/contracts/agent';
import { getDbPool, type DbQueryable } from '#infrastructure/db-pool';
import { listPaipanRegistry } from '#modules/chat/paipan-registry';
export function agentProfile(row: {
  revision: number;
  profile: Partial<AgentProfile>;
}): AgentProfile {
  return { ...DEFAULT_AGENT_PROFILE, ...row.profile, revision: row.revision };
}
export async function readProfile(db: DbQueryable = getDbPool()) {
  const { rows } = await db.query(
    'SELECT revision,profile FROM agent_profiles ORDER BY revision DESC LIMIT 1',
  );
  return agentProfile(rows[0]);
}
export async function captureCapabilities(
  db: DbQueryable,
): Promise<AgentCapabilities> {
  // One MVCC snapshot. No skill files, provider keys or user subscriptions here.
  const {
    rows: [row],
  } = await db.query<{
    revision: number;
    profile: Partial<AgentProfile>;
    skills: OfficialSkillRef[];
    charts: string[];
  }>(`
 SELECT a.revision,a.profile,
 ARRAY(SELECT skill_name FROM skill_global_config WHERE globally_enabled) AS charts,
 COALESCE((SELECT jsonb_agg(jsonb_build_object(
 'id',p.skill_id,'revision',p.revision_id,'name',p.skill_name,'generation',p.generation,
 'checksum',r.checksum,'priority',coalesce(c.priority,50),
 'routingRevision',coalesce(c.revision,0),'chart',coalesce(c.chart,''),'aliases',coalesce(c.aliases,'{}'),'isDefault',coalesce(c.is_default,false),
 'scope',left(coalesce(nullif(c.scope,''),p.description),350))
 ORDER BY coalesce(c.priority,50) DESC,p.dir_name)
 FROM platform_skill_releases p JOIN skill_content_revisions r ON r.id=p.revision_id AND r.skill_id=p.skill_id
 JOIN user_custom_skills s ON s.id=p.skill_id AND s.deleted_at IS NULL AND s.install_status='installed'
 LEFT JOIN skill_routing c ON c.skill_id=p.skill_id
 WHERE NOT EXISTS (SELECT FROM platform_skill_trash t WHERE t.skill_id=p.skill_id)), '[]') AS skills
 FROM agent_profiles a ORDER BY a.revision DESC LIMIT 1`);
  return {
    profile: agentProfile(row),
    skills: row.skills,
    charts: listPaipanRegistry()
      .filter((x) => row.charts.includes(x.name))
      .map((x) => x.dir),
  };
}
