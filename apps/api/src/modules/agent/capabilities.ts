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
 'id',s.id,'revision',r.id,'name',r.skill_name,'generation',s.generation,
 'checksum',r.checksum,'priority',s.priority,'routingRevision',s.routing_revision,'chart',s.chart,
 'aliases',s.aliases,'isDefault',s.is_default,'scope',left(coalesce(nullif(s.scope,''),r.description),350))
 ORDER BY s.priority DESC,s.id)
 FROM site_skills s JOIN skill_revisions r ON r.id=s.released_revision_id AND r.skill_id=s.id
 WHERE s.trashed_at IS NULL),'[]') AS skills`);
  return {
    skills: row.skills,
    charts: listPaipanRegistry()
      .filter((x) => row.charts.includes(x.name))
      .map((x) => x.dir),
  };
}
