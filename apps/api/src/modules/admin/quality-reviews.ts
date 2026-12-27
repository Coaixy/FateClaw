import { checkQualitySample } from './quality-evaluations.js';
import { z } from 'zod';
import { getDbPool } from '#infrastructure/db-pool';
import { transaction } from '#infrastructure/transaction';

export const qualityQuery = z
  .object({
    status: z
      .enum(['pending', 'approved', 'needs_fix', 'not_reviewed', 'all'])
      .default('all'),
  })
  .strict();
export const qualityPatch = z.strictObject({
  id: z.string().min(1).max(128),
  version: z.string().max(80).optional(),
  status: z.enum(['pending', 'approved', 'needs_fix', 'not_reviewed']),
  notes: z.string().max(2000).default(''),
  fact_error: z.boolean().nullable().default(null),
  repeat_question: z.boolean().nullable().default(null),
});
export async function listQuality(input: z.infer<typeof qualityQuery>) {
  const { rows } = await getDbPool().query(
    `SELECT s.id,s.skill,s.fixture,r.status,r.reviewer,r.notes,r.fact_error,r.repeat_question,r.reviewed_at,coalesce(r.reviewed_at::text,'') AS version FROM reading_quality_samples s JOIN reading_quality_reviews r ON r.sample_id=s.id WHERE ($1='all' OR r.status=$1) ORDER BY s.id`,
    [input.status],
  );
  const reviewed = rows.filter(
    (r) => r.status === 'approved' || r.status === 'needs_fix',
  );
  const items = await Promise.all(
    rows.map(async (row) => ({
      ...row,
      verified: await checkQualitySample(row.skill, row.fixture),
    })),
  );
  const valid = items.filter((row) => row.verified === true);
  const factMarked = reviewed.filter((r) => r.fact_error !== null);
  const repeatMarked = reviewed.filter((r) => r.repeat_question !== null);
  return {
    items,
    stats: {
      total: rows.length,
      engine_valid: valid.length,
      reviewed: reviewed.length,
      fact_error_rate: factMarked.length
        ? factMarked.filter((r) => r.fact_error).length / factMarked.length
        : null,
      repeat_question_rate: repeatMarked.length
        ? repeatMarked.filter((r) => r.repeat_question).length /
          repeatMarked.length
        : null,
    },
  };
}
export async function updateQuality(
  input: z.infer<typeof qualityPatch>,
  reviewer?: string,
) {
  return transaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE reading_quality_reviews SET status=$2,notes=$3,fact_error=$4,repeat_question=$5,reviewer=$6,reviewed_at=clock_timestamp() WHERE sample_id=$1 AND ($7::text IS NULL OR coalesce(reviewed_at::text,'')=$7) RETURNING *`,
      [
        input.id,
        input.status,
        input.notes,
        input.fact_error,
        input.repeat_question,
        reviewer ?? null,
        input.version ?? null,
      ],
    );
    if (!rows[0])
      throw Object.assign(new Error('审核记录已更新'), { statusCode: 409 });
    return rows[0];
  });
}
