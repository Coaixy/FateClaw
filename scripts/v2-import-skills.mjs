import { randomUUID, createHash } from 'node:crypto';
import { readV2Source } from './v2-read-source.mjs';
import { prepareSkillContent } from '../packages/contracts/dist/skills/content.js';
import catalogue from './v2-skill-catalogue.json' with { type: 'json' };

export async function importSkills(db, scope) {
  if (scope !== 'public') throw new Error('Unknown import scope');
  const skills = await readV2Source(
    'skills',
    async (source) =>
      (
        await source.query(`
    SELECT s.id,s.skill_name,s.description,s.category,s.updated_at,r.format_version,r.checksum,r.files
    FROM user_custom_skills s JOIN skill_content_revisions r ON r.skill_id=s.id AND r.id=s.current_revision_id
    WHERE s.deleted_at IS NULL AND s.install_status='installed' AND s.visibility='shared'
    ORDER BY s.id`)
      ).rows,
  );
  const local = await db.connect();
  let inserted = 0,
    updated = 0,
    edited = 0,
    unchanged = 0,
    files = 0;
  try {
    await local.query('BEGIN');
    for (const row of skills) {
      const content = prepareSkillContent(row.files, row.format_version);
      if (content.checksum !== row.checksum)
        throw new Error('Skill checksum mismatch');
      const slug = createHash('sha256')
        .update(row.id)
        .digest('hex')
        .slice(0, 32);
      const id = 'import-' + slug;
      const {
        rows: [previous],
      } = await local.query(
        `
        SELECT current_revision_id,audit_metadata,deleted_at,user_id FROM user_custom_skills WHERE id=$1 FOR UPDATE`,
        [id],
      );
      if (previous) {
        if (
          previous.user_id !== null ||
          previous.deleted_at ||
          (
            await local.query(
              'SELECT 1 FROM platform_skill_trash WHERE skill_id=$1',
              [id],
            )
          ).rowCount ||
          previous.current_revision_id !==
            previous.audit_metadata.import_revision
        ) {
          edited++;
          continue;
        }
      } else {
        await local.query(
          `INSERT INTO user_custom_skills(id,user_id,skill_name,dir_name,install_status,enabled,visibility)
        VALUES($1,NULL,$2,$3,'installed',false,'private')`,
          [id, row.skill_name, 'site-import-' + slug],
        );
        inserted++;
      }
      const entry = catalogue[row.skill_name];
      if (entry?.checksum === content.checksum) {
        await local.query(
          `INSERT INTO skill_routing(skill_id,scope,priority,chart,aliases)
           VALUES ($1,$2,50,$3,$4) ON CONFLICT (skill_id) DO NOTHING`,
          [id, entry.scope, entry.chart, entry.aliases],
        );
      }
      if (previous?.audit_metadata.import_checksum === content.checksum) {
        unchanged++;
        continue;
      }
      if (previous) updated++;
      const revision = randomUUID();
      await local.query(
        `INSERT INTO skill_content_revisions(id,skill_id,format_version,checksum,files,content_length)
        VALUES($1,$2,$3,$4,$5::jsonb,$6)`,
        [
          revision,
          id,
          content.formatVersion,
          content.checksum,
          JSON.stringify(content.files),
          content.contentLength,
        ],
      );
      await local.query(
        `UPDATE user_custom_skills SET current_revision_id=$2,skill_name=$3,description=$4,category=$5,updated_at=$6,
          audit_metadata=audit_metadata || $7::jsonb WHERE id=$1 AND user_id IS NULL`,
        [
          id,
          revision,
          row.skill_name,
          row.description ?? '',
          row.category,
          row.updated_at,
          JSON.stringify({
            import_revision: revision,
            import_checksum: content.checksum,
            import_scope: scope,
          }),
        ],
      );
      files += content.files.length;
    }
    await local.query('COMMIT');
    console.log('本机解读技能', {
      inserted,
      updated,
      edited,
      unchanged,
      files,
    });
  } catch (error) {
    await local.query('ROLLBACK');
    throw error;
  } finally {
    local.release();
  }
}
