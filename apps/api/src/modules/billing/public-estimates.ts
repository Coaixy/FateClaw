import type {
  DeepSeekCostBoard,
  DeepSeekEstimateRow,
  DeepSeekCostEstimate,
} from '@fateclaw/contracts/model-settings';
import type { Pool, Client, PoolClient } from 'pg';

type Database = Pool | PoolClient | Client;
const firstDay = `(date_trunc('day',now() AT TIME ZONE 'Asia/Shanghai') - ($1::int-1)*interval '1 day')`;
const costBreakdown = `bounds AS (
  SELECT ${firstDay} AS start_day,now() AT TIME ZONE 'Asia/Shanghai' AS local_now,
    CASE WHEN $1::int=1 THEN 'hour' ELSE 'day' END AS unit
), slots AS (
 SELECT generate_series(start_day,local_now,CASE WHEN unit='hour' THEN interval '1 hour' ELSE interval '1 day' END) AS time
 FROM bounds
), totals AS (
 SELECT date_trunc(unit,local_time) AS time, date_trunc('hour',local_time) AS hour,estimated_model AS model,purpose,
    sum(estimate_cny) AS amount,count(*)::int AS calls
 FROM provider_public_estimates CROSS JOIN bounds
 WHERE created_at BETWEEN (start_day AT TIME ZONE 'Asia/Shanghai') AND now()
   AND estimate_cny IS NOT NULL
 GROUP BY GROUPING SETS ((),(date_trunc(unit,local_time)),(date_trunc('hour',local_time)),(estimated_model),(purpose))
), daily AS (
 SELECT to_char(s.time,CASE WHEN $1::int=1 THEN 'HH24:MI' ELSE 'YYYY-MM-DD' END) AS label,
    coalesce(t.amount,0) AS amount,coalesce(t.calls,0) AS calls
 FROM slots s LEFT JOIN totals t ON s.time=t.time ORDER BY s.time
), hours AS (
 SELECT to_char(h.slot,'YYYY-MM-DD HH24:MI') AS label,coalesce(t.amount,0) AS amount,coalesce(t.calls,0) AS calls
 FROM bounds b CROSS JOIN LATERAL generate_series(
   (SELECT min(hour) FROM totals HAVING min(hour)>=b.local_now-interval '72 hours'),
    b.local_now,interval '1 hour') h(slot)
 LEFT JOIN totals t ON t.hour=h.slot
 WHERE $1::int>1
)
SELECT amount::float8 AS amount,calls, (amount/$1::int)::float8 AS daily,
  (amount/nullif(calls,0))::float8 AS average,
  (SELECT jsonb_agg(d ORDER BY label) FROM daily d) AS series,
  coalesce((SELECT jsonb_agg(h ORDER BY label) FROM hours h),'[]') AS hourly,
  coalesce((SELECT jsonb_agg(jsonb_build_object('label',model,'calls',calls,'amount',amount) ORDER BY amount DESC,model)
    FROM totals WHERE model IS NOT NULL),'[]') AS models,
  coalesce((SELECT jsonb_agg(jsonb_build_object('label',purpose,'calls',calls,'amount',amount) ORDER BY amount DESC,purpose)
    FROM totals WHERE purpose IS NOT NULL),'[]') AS purposes
FROM totals WHERE time IS NULL AND hour IS NULL AND model IS NULL AND purpose IS NULL`;

export async function estimatedCost(
  db: Database,
  days = 30,
  legacy = false,
): Promise<DeepSeekCostBoard> {
  const prefix = await estimateBasis(db, days, legacy);
  const {
    rows: [result],
  } = await db.query<Omit<DeepSeekCostBoard, 'days'>>(
    (prefix ? prefix + ', ' : 'WITH ') + costBreakdown,
    [days],
  );
  return { ...result, days };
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
  FROM provider_public_estimates WHERE created_at BETWEEN (${firstDay} AT TIME ZONE 'Asia/Shanghai') AND now()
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
async function estimateBasis(db: Database, days = 30, legacy = false) {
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
  return prefix;
}
export async function publicEstimates(db: Database, days = 30, legacy = false) {
  const prefix = await estimateBasis(db, days, legacy);
  const { rows } = await db.query<DeepSeekEstimateRow>(prefix + aggregate, [
    days,
  ]);
  return combineEstimates(rows, days);
}
