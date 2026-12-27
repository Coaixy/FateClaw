import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getDbPool } from '#infrastructure/db-pool';
import { transaction } from '#infrastructure/transaction';

const amount = z
  .number()
  .finite()
  .min(0)
  .max(100_000_000)
  .refine((n) => Number(n.toFixed(6)) === n);
const base = {
  model: z.string().min(1).max(256),
  revision: z.number().int().nonnegative().nullable(),
  reference: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[\p{L}\d._/#-]+$/u),
  confirm: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
};
const single = z.string().min(1).max(512);
const tokens = z.number().int().min(0).max(100_000_000_000);
export const evidenceInput = z.union([
  z.strictObject({
    ...base,
    kind: z.literal('usage'),
    attempt: single,
    input: tokens,
    output: tokens,
  }),
  z.strictObject({
    ...base,
    kind: z.literal('rate'),
    attempt: single,
    input: amount,
    output: amount,
  }),
  z
    .strictObject({
      ...base,
      kind: z.literal('rate'),
      revision: z.number().int().nonnegative(),
      from: z.iso.datetime({ offset: true }),
      until: z.iso.datetime({ offset: true }),
      input: amount,
      output: amount,
    })
    .refine(
      (x) =>
        Date.parse(x.from) < Date.parse(x.until) &&
        Date.parse(x.until) <= Date.now(),
    ),
]);
export const costFilters = z.object({
  gap: z.enum(['all', 'usage', 'rate']).default('all'),
  model: z.string().max(256).default(''),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
});
export async function costExceptions({
  gap,
  model,
  page,
}: z.infer<typeof costFilters>) {
  const db = getDbPool();
  const { rows } = await db.query(
    `SELECT id,model_id,model_revision,purpose,created_at,usage_known,
    input_rate IS NULL OR output_rate IS NULL AS needs_rate,
    count(*) OVER()::int AS total
   FROM provider_cost_ledger
   WHERE attempt_status<>'dispatching' AND cost IS NULL
    AND ($1='all' OR ($1='usage' AND NOT usage_known) OR ($1='rate' AND (input_rate IS NULL OR output_rate IS NULL)))
    AND ($2='' OR model_id=$2)
   ORDER BY (NOT usage_known) DESC,created_at DESC,id LIMIT 25 OFFSET $3`,
    [gap, model, (page - 1) * 25],
  );
  const history =
    await db.query(`SELECT batch_id,kind,model_id,model_revision,evidence_ref,input_value::float8 AS input,output_value::float8 AS output,
   count(*)::int AS calls,min(created_at) AS created_at,valid_from,valid_until,withdrawn_at,withdrawal_reason
   FROM provider_cost_evidence GROUP BY batch_id,kind,model_id,model_revision,evidence_ref,input_value,output_value,valid_from,valid_until,withdrawn_at,withdrawal_reason
   ORDER BY min(created_at) DESC LIMIT 25`);
  return {
    items: rows,
    history: history.rows,
    total: rows[0]?.total ?? 0,
    page,
  };
}

export async function submitCostEvidence(raw: unknown) {
  const { confirm, ...data } = evidenceInput.parse(raw);
  const one = 'attempt' in data;
  return transaction(async (db) => {
    // A stale preview cannot authorize a different set of receipts.
    await db.query(
      "SELECT pg_advisory_xact_lock(hashtext('letfate:cost-evidence'))",
    );
    const { rows } = await db.query<{ id: string }>(
      `SELECT u.id FROM provider_usage u
   JOIN provider_cost_ledger c ON c.id=u.id
   WHERE u.model_id=$1 AND u.model_revision IS NOT DISTINCT FROM $2::integer
    AND u.attempt_status<>'dispatching'
    AND (u.id=$3 OR ($3::text IS NULL AND u.created_at>=$4 AND u.created_at<$5))
    AND (($6='usage' AND NOT c.usage_known) OR ($6='rate' AND
       (c.input_rate IS NULL OR c.output_rate IS NULL)
       AND (u.input_rate IS NULL OR u.input_rate=$7)
       AND (u.output_rate IS NULL OR u.output_rate=$8)))
   ORDER BY u.id LIMIT 5001 FOR UPDATE OF u`,
      [
        data.model,
        data.revision,
        one ? data.attempt : null,
        one ? null : data.from,
        one ? null : data.until,
        data.kind,
        data.input,
        data.output,
      ],
    );
    if (!rows.length || rows.length > 5000) return;
    if (
      data.kind === 'usage' &&
      (
        await db.query(
          "SELECT 1 FROM provider_cost_evidence WHERE kind='usage' AND model_id=$1 AND evidence_ref=$2 AND withdrawn_at IS NULL",
          [data.model, data.reference],
        )
      ).rowCount
    )
      return;
    const ids = rows.map((r) => r.id);
    const digest = createHash('sha256')
      .update(JSON.stringify([data, ids]))
      .digest('hex');
    if (!confirm) return { preview: digest, count: ids.length };
    if (confirm !== digest) return;
    const batch = randomUUID();
    await db.query(
      `INSERT INTO provider_cost_evidence(batch_id,usage_id,kind,input_value,output_value,evidence_ref,model_id,model_revision,valid_from,valid_until)
    SELECT $1,id,$2,$3,$4,$5,$6,$7,$8,$9 FROM unnest($10::text[]) id`,
      [
        batch,
        data.kind,
        data.input,
        data.output,
        data.reference,
        data.model,
        data.revision,
        one ? null : data.from,
        one ? null : data.until,
        ids,
      ],
    );
    return { batch, count: ids.length };
  });
}

export async function withdrawEvidence(raw: unknown) {
  const { batch, reason } = z
    .strictObject({
      batch: z.uuid(),
      reason: z.string().trim().min(2).max(160),
    })
    .parse(raw);
  return transaction(async (db) => {
    await db.query(
      "SELECT pg_advisory_xact_lock(hashtext('letfate:cost-evidence'))",
    );
    const result = await db.query(
      `UPDATE provider_cost_evidence SET withdrawn_at=now(),withdrawal_reason=$2
     WHERE batch_id=$1 AND withdrawn_at IS NULL`,
      [batch, reason],
    );
    return result.rowCount;
  });
}
