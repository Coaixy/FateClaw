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
  id: z.string().min(1),
  status: z.enum(['pending', 'approved', 'needs_fix', 'not_reviewed']),
  notes: z.string().max(2000).default(''),
  fact_error: z.boolean().nullable().default(null),
  repeat_question: z.boolean().nullable().default(null),
});
export async function listQuality(input: z.infer<typeof qualityQuery>) {
  const { rows } = await getDbPool().query(
    `SELECT s.id,s.skill,s.fixture,r.status,r.reviewer,r.notes,r.fact_error,r.repeat_question,r.reviewed_at
 FROM reading_quality_samples s JOIN reading_quality_reviews r ON r.sample_id=s.id
 WHERE ($1='all' OR r.status=$1) ORDER BY s.id`,
    [input.status],
  );
  return {
    items: rows,
    disclaimer: '以下状态仅代表人工审核记录，系统不会把未审核样例计入准确率。',
  };
}
export async function updateQuality(
  input: z.infer<typeof qualityPatch>,
  reviewer?: string,
) {
  return transaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE reading_quality_reviews SET status=$2,notes=$3,fact_error=$4,repeat_question=$5,reviewer=$6,reviewed_at=now() WHERE sample_id=$1 RETURNING *`,
      [
        input.id,
        input.status,
        input.notes,
        input.fact_error,
        input.repeat_question,
        reviewer ?? null,
      ],
    );
    return rows[0] ?? null;
  });
}
