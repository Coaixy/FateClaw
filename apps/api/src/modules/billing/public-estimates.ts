import type {
  DeepSeekEstimateRow,
  DeepSeekCostEstimate,
} from '@fateclaw/contracts/model-settings';
import type { Pool, Client, PoolClient } from 'pg';

export async function estimatedCost(db: Pool | PoolClient | Client) {
  const {
    rows: [result],
  } = await db.query<{ amount: number | null }>(
    `SELECT sum(estimate_cny)::float8 AS amount FROM provider_public_estimates
     WHERE created_at BETWEEN now()-interval '30 days' AND now()`,
  );
  return result;
}

const aggregate = `SELECT tier, factor AS multiplier, purpose,
    count(*)::int AS calls,count(estimate_cny)::int AS covered,
    count(*) FILTER(WHERE usage_known AND estimate_cny IS NOT NULL)::int AS known,
    count(*) FILTER(WHERE NOT usage_known AND estimate_cny IS NOT NULL)::int AS approximated,
    count(*) FILTER(WHERE method IN ('median','question') AND estimate_cny IS NOT NULL)::int AS historical,
    count(*) FILTER(WHERE output_total IS NULL AND estimate_cny IS NOT NULL)::int AS input_only,
    count(*) FILTER(WHERE input_total>0 AND cached IS NULL AND estimate_cny IS NOT NULL)::int AS cache_missing,
    count(*) FILTER(WHERE NOT direct_deepseek AND estimate_cny IS NOT NULL)::int AS indirect,
    count(*) FILTER(WHERE model_inferred AND estimate_cny IS NOT NULL)::int AS inferred,
    sum(input_total) FILTER(WHERE estimate_cny IS NOT NULL)::float8 AS inputs,
    sum(cached) FILTER(WHERE estimate_cny IS NOT NULL)::float8 AS hits,
    sum(output_total) FILTER(WHERE estimate_cny IS NOT NULL)::float8 AS outputs,
    max(hit_price)::float8 AS hit_price,max(miss_price)::float8 AS miss_price,max(output_price)::float8 AS output_price,
    sum(estimate_cny)::float8 AS amount,
    sum(estimate_cny) FILTER(WHERE usage_known)::float8 AS recorded,
    sum(estimate_cny) FILTER(WHERE NOT usage_known)::float8 AS fallback
  FROM provider_public_estimates WHERE created_at>=now()-$1::int*interval '1 day' AND created_at<=now()
  GROUP BY tier,factor,purpose ORDER BY tier,factor,purpose`;
export function combineEstimates(
  rows: DeepSeekEstimateRow[],
  days: number,
): DeepSeekCostEstimate {
  const count = (
    key:
      | 'calls'
      | 'covered'
      | 'known'
      | 'approximated'
      | 'cache_missing'
      | 'indirect'
      | 'inferred'
      | 'historical'
      | 'input_only',
  ) => rows.reduce((s, x) => s + x[key], 0);
  const amount = (key: 'amount' | 'recorded' | 'fallback') => {
    const values = rows.map((r) => r[key]).filter((v) => v !== null);
    return values.length
      ? Number(values.reduce((a, b) => a + b, 0).toFixed(8))
      : null;
  };
  return {
    currency: 'CNY',
    source: 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing',
    asOf: '2026-12-27',
    days,
    calls: count('calls'),
    covered: count('covered'),
    known: count('known'),
    approximated: count('approximated'),
    inputOnly: count('input_only'),
    cacheMissing: count('cache_missing'),
    indirect: count('indirect'),
    inferred: count('inferred'),
    historical: count('historical'),
    total: amount('amount'),
    recorded: amount('recorded'),
    fallback: amount('fallback'),
    rows,
  };
}
export async function publicEstimates(
  db: Pool | PoolClient | Client,
  days = 30,
  legacy = false,
) {
  if (!Number.isSafeInteger(days) || days < 1 || days > 365)
    throw new RangeError('统计天数无效');
  let prefix = '';
  if (legacy) {
    const { legacyEstimateBasis, publicEstimateProjection } =
      await import('#infrastructure/migrations/versions/0127-deepseek-estimates');
    // For a pre-upgrade local copy, project in a read-only CTE without
    // migrating the database, inserting purchase rates or reading secrets.
    const {
      rows: [schema],
    } = await db.query(
      "SELECT to_regclass('provider_cost_ledger') IS NOT NULL AS corrected",
    );
    prefix = `WITH ${schema.corrected ? '' : 'provider_cost_ledger AS (SELECT * FROM provider_usage),'}
     estimate_basis AS (${legacyEstimateBasis}),provider_public_estimates AS (${publicEstimateProjection}) `;
  }
  const { rows } = await db.query<DeepSeekEstimateRow>(prefix + aggregate, [
    days,
  ]);
  return combineEstimates(rows, days);
}
