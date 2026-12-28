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

async function withLockedSkill<T>(
  id: string,
  action: (db: import('pg').PoolClient, revision: string | null) => Promise<T>,
): Promise<T | 'missing'> {
  const db = await getDbPool().connect();
  try {
    await db.query('BEGIN');
    const { rows } = await db.query<{ current_revision_id: string | null }>(
      'SELECT current_revision_id FROM site_skills WHERE id=$1 FOR UPDATE',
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

async function withdrawRelease(db: import('pg').PoolClient, id: string) {
  const {
    rows: [release],
  } = await db.query(
    'SELECT generation FROM site_skills WHERE id=$1 AND generation IS NOT NULL',
    [id],
  );
  if (!release) return;
  await db.query(
    'UPDATE site_skills SET released_revision_id=NULL,generation=NULL WHERE id=$1',
    [id],
  );
  await db.query(
    `WITH withdrawn AS (
     UPDATE turns a SET cancel_requested_at=clock_timestamp()
      WHERE a.state IN ('queued','running') AND a.cancel_requested_at IS NULL
       AND a.input->'capabilities'->'skills' @> jsonb_build_array(jsonb_build_object('id',$1::text,'generation',$2::uuid))
       AND (((a.decision->'matched') ? $1::text
             AND (a.decision->>'reason' IN ('named','default','continued')
               OR jsonb_array_length(a.decision->'matched')=1))
         OR EXISTS(SELECT 1 FROM skill_reads r WHERE r.request_id=a.request_id AND r.skill_id=$1))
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
    await withdrawRelease(db, skillId);
    const { rowCount } = await db.query(
      'UPDATE site_skills SET trashed_at=now() WHERE id=$1 AND trashed_at IS NULL',
      [skillId],
    );
    if (!rowCount) return 'missing';
    return 'trashed';
  });
}

export async function restorePlatformSkill(skillId: string) {
  return withLockedSkill(skillId, async (db) => {
    const { rowCount } = await db.query(
      'UPDATE site_skills SET trashed_at=NULL WHERE id=$1 AND trashed_at IS NOT NULL',
      [skillId],
    );
    return rowCount ? 'restored' : 'missing';
  });
}

export async function setPlatformSkillRelease(
  skillId: string,
  revisionId: string | null,
) {
  return withLockedSkill(skillId, async (db, current) => {
    if (revisionId === null) {
      await withdrawRelease(db, skillId);
      return 'removed';
    }
    if (current !== revisionId) return 'stale';
    const result = await db.query(
      `UPDATE site_skills SET released_revision_id=$2,
       generation=coalesce(generation,gen_random_uuid()) WHERE id=$1 AND trashed_at IS NULL`,
      [skillId, revisionId],
    );
    if (!result.rowCount) return 'stale';
    await db.query('SELECT index_skill_revision($1)', [revisionId]);
    return 'released';
  });
}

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
  const revisionId = randomUUID();
  const db = await getDbPool().connect();
  try {
    await db.query('BEGIN');
    if (args.existing) {
      const current = await db.query(
        `SELECT id FROM site_skills
        WHERE id=$1 AND trashed_at IS NULL AND current_revision_id=$2 FOR UPDATE`,
        [id, args.existing.baseRevision],
      );
      if (!current.rowCount) throw new SkillRevisionConflictError();
    } else {
      await db.query(
        'INSERT INTO site_skills(id,current_revision_id) VALUES($1,$2)',
        [id, revisionId],
      );
    }
    await insertSkillContentRevision(
      db,
      id,
      revisionId,
      args.name,
      description,
      content,
    );
    if (args.existing)
      await db.query(
        'UPDATE site_skills SET current_revision_id=$2,updated_at=now() WHERE id=$1',
        [id, revisionId],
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

export async function rollBackRelease(
  id: string,
  revision: string,
  expected: string,
) {
  return withLockedSkill(id, async (db) => {
    const result = await db.query(
      `UPDATE site_skills s SET released_revision_id=r.id
       FROM skill_revisions r WHERE s.id=$1 AND r.skill_id=s.id AND r.id=$2
        AND s.released_revision_id=$3 AND s.trashed_at IS NULL`,
      [id, revision, expected],
    );
    if (result.rowCount)
      await db.query('SELECT index_skill_revision($1)', [revision]);
    return result.rowCount ? 'released' : 'stale';
  });
}
