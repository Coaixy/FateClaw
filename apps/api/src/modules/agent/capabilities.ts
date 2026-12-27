import type {
  AgentCapabilities,
  OfficialSkillRef,
} from '@fateclaw/contracts/agent';
import type { DbQueryable } from '#infrastructure/db-pool';
import { listPaipanRegistry } from '#modules/chat/paipan-registry';

export async function captureCapabilities(
  db: DbQueryable,
): Promise<AgentCapabilities> {
  const {
    rows: [row],
  } = await db.query<{
    skills: OfficialSkillRef[];
    charts: string[];
  }>(`
 SELECT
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
 WHERE NOT EXISTS (SELECT FROM platform_skill_trash t WHERE t.skill_id=p.skill_id)), '[]') AS skills`);
  return {
    skills: row.skills,
    charts: listPaipanRegistry()
      .filter((x) => row.charts.includes(x.name))
      .map((x) => x.dir),
  };
}
