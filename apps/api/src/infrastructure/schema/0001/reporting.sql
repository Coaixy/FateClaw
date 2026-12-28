CREATE VIEW provider_cost_ledger AS
WITH corrected AS (
         SELECT u.id,
            u.request_id,
            u.model_id,
            u.model_revision,
            u.purpose,
            u.created_at,
            u.attempt_status,
            u.failure_code,
            (u.usage_known OR (t.id IS NOT NULL)) AS usage_known,
                CASE
                    WHEN u.usage_known THEN u.input_tokens
                    ELSE (t.input_value)::bigint
                END AS input_tokens,
                CASE
                    WHEN u.usage_known THEN u.output_tokens
                    ELSE (t.output_value)::bigint
                END AS output_tokens,
            COALESCE(u.input_rate, r.input_value) AS input_rate,
            COALESCE(u.output_rate, r.output_value) AS output_rate,
            t.batch_id AS usage_evidence,
            r.batch_id AS rate_evidence
           FROM ((model_calls u
             LEFT JOIN provider_cost_evidence t ON (((t.usage_id = u.id) AND (t.kind = 'usage'::text) AND (t.withdrawn_at IS NULL))))
             LEFT JOIN provider_cost_evidence r ON (((r.usage_id = u.id) AND (r.kind = 'rate'::text) AND (r.withdrawn_at IS NULL))))
        )
 SELECT id,
    request_id,
    model_id,
    model_revision,
    purpose,
    created_at,
    attempt_status,
    failure_code,
    usage_known,
    input_tokens,
    output_tokens,
    input_rate,
    output_rate,
    usage_evidence,
    rate_evidence,
    ((((input_tokens)::numeric * input_rate) + ((output_tokens)::numeric * output_rate)) / (1000000)::numeric) AS cost
   FROM corrected;

CREATE VIEW provider_public_estimates AS
WITH estimate_basis AS (
         SELECT model_calls.id,
            model_calls.estimated_model,
            model_calls.direct_deepseek,
            model_calls.cache_read_tokens,
            model_calls.estimated_input,
            model_calls.estimated_output,
            model_calls.estimate_method
           FROM model_calls
        )
 SELECT id,
    request_id,
    purpose,
    model_id,
    model_revision,
    created_at,
    usage_known,
    estimated_model,
    direct_deepseek,
    attempt_status,
    local_time,
    method,
    input_total,
    output_total,
    cached,
    tier,
    factor,
    hit_price,
    miss_price,
    output_price,
    estimate_cny
   FROM ( WITH measured AS (
                 SELECT u.id,
                    u.request_id,
                    u.purpose,
                    u.model_id,
                    u.model_revision,
                    u.created_at,
                    u.usage_known,
                    b.estimated_model,
                    b.direct_deepseek,
                    u.attempt_status,
                    (u.created_at AT TIME ZONE 'Asia/Shanghai'::text) AS local_time,
                        CASE
                            WHEN u.usage_known THEN 'receipt'::text
                            ELSE b.estimate_method
                        END AS method,
                        CASE
                            WHEN u.usage_known THEN u.input_tokens
                            ELSE b.estimated_input
                        END AS input_total,
                        CASE
                            WHEN u.usage_known THEN u.output_tokens
                            ELSE b.estimated_output
                        END AS output_total,
                        CASE
                            WHEN (u.usage_known AND ((b.cache_read_tokens >= 0) AND (b.cache_read_tokens <= u.input_tokens))) THEN b.cache_read_tokens
                            ELSE NULL::bigint
                        END AS cached,
                        CASE
                            WHEN ((u.created_at >= '2026-09-09 16:00:00+00'::timestamptz) AND (b.estimated_model = ANY (ARRAY['deepseek-flash'::text, 'deepseek-v4.1-flash'::text, 'deepseek-v4-flash'::text, 'deepseek-v4-flash-vision-exp'::text, 'deepseek-v4.1-flash-1017'::text, 'deepseek-v4.1-flash-1214'::text]))) THEN 'Flash'::text
                            WHEN ((u.created_at >= '2026-08-16 16:00:00+00'::timestamptz) AND (b.estimated_model = ANY (ARRAY['deepseek-v4-pro'::text, 'deepseek-v4-pro-0813'::text]))) THEN 'Pro'::text
                            ELSE NULL::text
                        END AS tier
                   FROM (provider_cost_ledger u
                     JOIN estimate_basis b USING (id))
                  WHERE (u.attempt_status <> 'dispatching'::text)
                ), tariff AS (
                 SELECT measured.id,
                    measured.request_id,
                    measured.purpose,
                    measured.model_id,
                    measured.model_revision,
                    measured.created_at,
                    measured.usage_known,
                    measured.estimated_model,
                    measured.direct_deepseek,
                    measured.attempt_status,
                    measured.local_time,
                    measured.method,
                    measured.input_total,
                    measured.output_total,
                    measured.cached,
                    measured.tier,
                        CASE
                            WHEN ((EXTRACT(isodow FROM measured.local_time) <= (5)::numeric) AND (((EXTRACT(hour FROM measured.local_time) >= (9)::numeric) AND (EXTRACT(hour FROM measured.local_time) <= (11)::numeric)) OR ((EXTRACT(hour FROM measured.local_time) >= (14)::numeric) AND (EXTRACT(hour FROM measured.local_time) <= (17)::numeric))) AND (NOT ((((measured.local_time)::date >= '2026-09-25'::date) AND ((measured.local_time)::date <= '2026-09-27'::date)) OR (((measured.local_time)::date >= '2026-10-01'::date) AND ((measured.local_time)::date <= '2026-10-07'::date)) OR (((measured.local_time)::date >= '2027-01-01'::date) AND ((measured.local_time)::date <= '2027-01-03'::date)) OR (((measured.local_time)::date >= '2027-02-05'::date) AND ((measured.local_time)::date <= '2027-02-13'::date)) OR (((measured.local_time)::date >= '2027-04-03'::date) AND ((measured.local_time)::date <= '2027-04-05'::date)) OR (((measured.local_time)::date >= '2027-05-01'::date) AND ((measured.local_time)::date <= '2027-05-05'::date)) OR ((measured.local_time)::date = ANY (ARRAY['2027-06-09'::date, '2027-09-15'::date])) OR (((measured.local_time)::date >= '2027-10-01'::date) AND ((measured.local_time)::date <= '2027-10-07'::date))))) THEN 2
                            ELSE 1
                        END AS factor
                   FROM measured
                ), prices AS (
                 SELECT tariff.id,
                    tariff.request_id,
                    tariff.purpose,
                    tariff.model_id,
                    tariff.model_revision,
                    tariff.created_at,
                    tariff.usage_known,
                    tariff.estimated_model,
                    tariff.direct_deepseek,
                    tariff.attempt_status,
                    tariff.local_time,
                    tariff.method,
                    tariff.input_total,
                    tariff.output_total,
                    tariff.cached,
                    tariff.tier,
                    tariff.factor,
                    ((tariff.factor)::numeric *
                        CASE tariff.tier
                            WHEN 'Flash'::text THEN 0.02
                            WHEN 'Pro'::text THEN 0.15
                            ELSE NULL::numeric
                        END) AS hit_price,
                    ((tariff.factor)::numeric *
                        CASE tariff.tier
                            WHEN 'Flash'::text THEN 1.0
                            WHEN 'Pro'::text THEN 4.5
                            ELSE NULL::numeric
                        END) AS miss_price,
                    ((tariff.factor)::numeric *
                        CASE tariff.tier
                            WHEN 'Flash'::text THEN 4.0
                            WHEN 'Pro'::text THEN 13.5
                            ELSE NULL::numeric
                        END) AS output_price
                   FROM tariff
                )
         SELECT prices.id,
            prices.request_id,
            prices.purpose,
            prices.model_id,
            prices.model_revision,
            prices.created_at,
            prices.usage_known,
            prices.estimated_model,
            prices.direct_deepseek,
            prices.attempt_status,
            prices.local_time,
            prices.method,
            prices.input_total,
            prices.output_total,
            prices.cached,
            prices.tier,
            prices.factor,
            prices.hit_price,
            prices.miss_price,
            prices.output_price,
                CASE
                    WHEN ((prices.tier IS NOT NULL) AND (prices.input_total IS NOT NULL)) THEN ((((((prices.input_total - COALESCE(prices.cached, (0)::bigint)))::numeric * prices.miss_price) + ((COALESCE(prices.cached, (0)::bigint))::numeric * prices.hit_price)) + ((COALESCE(prices.output_total, (0)::bigint))::numeric * prices.output_price)) / (1000000)::numeric)
                    ELSE NULL::numeric
                END AS estimate_cny
           FROM prices) projection;
