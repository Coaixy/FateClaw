import type pg from 'pg';
import {
  type SkillContent,
  type SkillContentRevision,
} from '@fateclaw/contracts/skills/content';

export async function insertSkillContentRevision(
  client: Pick<pg.PoolClient, 'query'>,
  skillId: string,
  revisionId: string,
  name: string,
  description: string,
  content: SkillContent,
): Promise<SkillContentRevision> {
  await client.query(
    `INSERT INTO skill_revisions
       (id, skill_id, format_version, checksum, files, content_length,skill_name,description)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6,$7,$8)`,
    [
      revisionId,
      skillId,
      content.formatVersion,
      content.checksum,
      JSON.stringify(content.files),
      content.contentLength,
      name,
      description,
    ],
  );
  return { ...content, skillId, revisionId };
}
