import { randomUUID } from 'node:crypto';
import {
  prepareSkillContent,
  readSkillMarkdownMetadata,
  SkillContentValidationError,
  type SkillContentFile,
} from '@fateclaw/contracts/skills/content';
import { SkillRevisionConflictError } from '#modules/skills/skill-errors';
import { insertSkillContentRevision } from './skill-content-repository.js';
import { getDbPool } from '#infrastructure/db-pool';

// Serialize publish, delete, restore and edits on the same parent row.
// Read the trash marker *after* acquiring the lock so a waiting operation
// sees the previous transaction's result under READ COMMITTED.
async function withLockedSkill<T>(
  id: string,
  action: (db: import('pg').PoolClient, revision: string | null) => Promise<T>,
): Promise<T | 'missing'> {
  const db = await getDbPool().connect();
  try {
    await db.query('BEGIN');
    const { rows } = await db.query<{ current_revision_id: string | null }>(
      'SELECT current_revision_id FROM user_custom_skills WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',
      [id],
    );
    if (!rows[0]) {
      await db.query('ROLLBACK');
      return 'missing';
    }
    const result = await action(db, rows[0].current_revision_id);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

// Publish a cancellation in the same transaction as withdrawal. An ordinary
// edit/rollback keeps its generation and does not interrupt an active reading.
export async function withdrawRelease(db: import('pg').PoolClient, id: string) {
  const {
    rows: [release],
  } = await db.query(
    'DELETE FROM platform_skill_releases WHERE skill_id=$1 RETURNING generation',
    [id],
  );
  if (!release) return;
  await db.query(
    `WITH withdrawn AS (
     UPDATE agent_requests a SET cancel_requested_at=clock_timestamp()
      WHERE a.engine='shared' AND a.state IN ('queued','running') AND a.cancel_requested_at IS NULL
       AND a.input->'capabilities'->'skills' @> jsonb_build_array(jsonb_build_object('id',$1::text,'generation',$2::uuid))
       AND (((a.decision->'matched') ? $1::text
             AND (a.decision->>'reason' IN ('named','default','continued')
               OR jsonb_array_length(a.decision->'matched')=1))
         OR EXISTS(SELECT 1 FROM agent_skill_reads r WHERE r.request_id=a.request_id AND r.skill_id=$1))
      RETURNING request_id)
    SELECT pg_notify('letfate_turns','stop:'||request_id) FROM withdrawn`,
    [id, release.generation],
  );
}

export async function trashPlatformSkill(
  skillId: string,
  expectedRevision: string | null,
) {
  return withLockedSkill(skillId, async (db, current) => {
    if (current !== expectedRevision) return 'stale';
    const { rowCount } = await db.query(
      'INSERT INTO platform_skill_trash(skill_id) VALUES($1) ON CONFLICT DO NOTHING',
      [skillId],
    );
    if (!rowCount) return 'missing';
    await withdrawRelease(db, skillId);
    return 'trashed';
  });
}

export async function restorePlatformSkill(skillId: string) {
  return withLockedSkill(skillId, async (db) => {
    const { rowCount } = await db.query(
      'DELETE FROM platform_skill_trash WHERE skill_id=$1',
      [skillId],
    );
    return rowCount ? 'restored' : 'missing';
  });
}

export async function setPlatformSkillRelease(
  skillId: string,
  revisionId: string | null,
) {
  try {
    return await withLockedSkill(skillId, async (db, current) => {
      if (revisionId === null) {
        await withdrawRelease(db, skillId);
        return 'removed';
      }
      if (current !== revisionId) return 'stale';
      const result = await db.query(
        `INSERT INTO platform_skill_releases (skill_id,revision_id,dir_name,skill_name,description)
       SELECT s.id,r.id,s.dir_name,s.skill_name,COALESCE(s.description,'')
       FROM user_custom_skills s
       JOIN skill_content_revisions r ON r.skill_id=s.id AND r.id=s.current_revision_id
       WHERE s.id=$1 AND s.deleted_at IS NULL AND s.install_status='installed'
         AND NOT EXISTS(SELECT 1 FROM platform_skill_trash WHERE skill_id=s.id)
       ON CONFLICT (skill_id) DO UPDATE SET revision_id=EXCLUDED.revision_id,
         dir_name=EXCLUDED.dir_name,skill_name=EXCLUDED.skill_name,description=EXCLUDED.description,released_at=NOW()`,
        [skillId],
      );
      if (result.rowCount)
        await db.query('SELECT index_skill_revision($1)', [revisionId]);
      return result.rowCount ? 'released' : 'stale';
    });
  } catch (error) {
    if ((error as { code?: string })?.code === '23505') return 'duplicate';
    throw error;
  }
}

// New content is a draft until explicitly released. A stale browser cannot
// overwrite another revision or edit a historical user's original files.
export async function saveSiteSkillDraft(args: {
  name: string;
  files: SkillContentFile[];
  existing?: { id: string; baseRevision: string };
}) {
  const content = prepareSkillContent(args.files);
  const source = content.files.find(
    (file) => file.path === 'SKILL.md',
  )!.content;
  if (!source.trim())
    throw new SkillContentValidationError('请填写 SKILL.md 正文。');
  const { description } = readSkillMarkdownMetadata(source, args.name);
  const id = args.existing?.id ?? randomUUID();
  const db = await getDbPool().connect();
  try {
    await db.query('BEGIN');
    if (args.existing) {
      const current = await db.query(
        `SELECT id FROM user_custom_skills
        WHERE id=$1 AND user_id IS NULL AND deleted_at IS NULL AND current_revision_id=$2 FOR UPDATE`,
        [id, args.existing.baseRevision],
      );
      if (
        !current.rowCount ||
        (
          await db.query(
            'SELECT 1 FROM platform_skill_trash WHERE skill_id=$1',
            [id],
          )
        ).rowCount
      )
        throw new SkillRevisionConflictError();
    } else {
      const slug = args.name
        .toLowerCase()
        .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
        .slice(0, 40);
      const dir = 'site-' + slug + '-' + id.slice(0, 8);
      await db.query(
        `INSERT INTO user_custom_skills(id,user_id,skill_name,dir_name,description,install_status,enabled,visibility)
        VALUES($1,NULL,$2,$3,$4,'installed',false,'private')`,
        [id, args.name, dir, description],
      );
    }
    const revision = await insertSkillContentRevision(db, id, content);
    await db.query(
      `UPDATE user_custom_skills SET skill_name=$2,description=$3,current_revision_id=$4,updated_at=now() WHERE id=$1 AND user_id IS NULL`,
      [id, args.name, description, revision.revisionId],
    );
    await db.query('COMMIT');
    return id;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

// Re-publish the historical revision without rewriting the draft or losing later edits.
export async function rollBackRelease(
  id: string,
  revision: string,
  expected: string,
) {
  return withLockedSkill(id, async (db) => {
    const result = await db.query(
      `UPDATE platform_skill_releases p SET revision_id=r.id,
 description=$4,released_at=clock_timestamp()
 FROM skill_content_revisions r WHERE p.skill_id=$1 AND r.skill_id=p.skill_id AND r.id=$2
 AND p.revision_id=$3 AND NOT EXISTS(SELECT 1 FROM platform_skill_trash t WHERE t.skill_id=p.skill_id)`,
      [id, revision, expected, await revisionDescription(db, id, revision)],
    );
    if (result.rowCount)
      await db.query('SELECT index_skill_revision($1)', [revision]);
    return result.rowCount ? 'released' : 'stale';
  });
}
async function revisionDescription(
  db: import('pg').PoolClient,
  id: string,
  revision: string,
) {
  const { rows } = await db.query(
    `SELECT file->>'content' body FROM skill_content_revisions r CROSS JOIN LATERAL jsonb_array_elements(r.files) file
 WHERE r.skill_id=$1 AND r.id=$2 AND file->>'path'='SKILL.md'`,
    [id, revision],
  );
  return rows[0]
    ? (readSkillMarkdownMetadata(rows[0].body, '').description ?? '')
    : '';
}
