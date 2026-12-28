-- psql -X -v request_id='aichat-…' -f docs/examples/inspect-turn.sql
\set ON_ERROR_STOP on
\pset null '∅'

BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL TIME ZONE 'UTC';

-- Execution, delivery, and settlement can finish at different times.
SELECT a.request_id, a.state, a.outcome, a.execution_epoch,
       a.created_at, a.started_at, a.first_attempt_at,
       a.cancel_requested_at, a.deadline_at, a.lease_until,
       a.lease_until > transaction_timestamp() AS lease_live,
       a.decision->>'workClass' AS work_class,
       (a.metrics->>'queueMs')::bigint AS queue_ms,
       (a.metrics->>'prepareMs')::bigint AS prepare_ms,
       (a.metrics->>'firstContentMs')::bigint AS first_content_ms,
       (a.metrics->>'firstAnswerMs')::bigint AS first_answer_ms,
       (a.metrics->>'durationMs')::bigint AS duration_ms,
       (a.metrics->>'attempts')::int AS attempts,
       (a.metrics->>'unknown')::int AS unknown_usage,
       a.delivered_at, a.final_message_id, m.session_sequence,
       m.metadata->>'billing_status' AS message_billing,
       b.charge_state, b.held
FROM turns a
LEFT JOIN messages m ON m.id=a.final_message_id AND m.user_id=a.owner_user_id AND m.session_id=a.session_id
LEFT JOIN turn_charges b USING(request_id)
WHERE a.request_id=:'request_id';

SELECT x.position, x.origin, v.chart_id, x.version_id, v.generation, c.skill
FROM turn_charts x JOIN chart_versions v ON v.id=x.version_id AND v.user_id=x.user_id
JOIN charts c ON c.id=v.chart_id
WHERE x.request_id=:'request_id' ORDER BY x.position;

-- One row per upstream attempt. Unknown usage is not zero usage.
SELECT execution_epoch, id AS attempt_id, model_id, model_revision,
       attempt_status, failure_code, usage_known,
       CASE WHEN usage_known THEN input_tokens END AS input_tokens,
       CASE WHEN usage_known THEN output_tokens END AS output_tokens,
       estimated_input, max_cost, created_at, first_content_ms, finished_at
FROM model_calls
WHERE request_id = :'request_id' AND purpose = 'chat'
ORDER BY execution_epoch, created_at, id;

-- Aggregate ledger entries independently of the number of model attempts.
WITH debit AS (
  SELECT request_id, count(*) AS entries, sum(amount_coins) AS balance_delta
  FROM wallet_transactions
  WHERE request_id = :'request_id' AND kind = 'overage_charge'
  GROUP BY request_id
)
SELECT b.charge_state,b.waived,b.received_at,b.charged_at,b.input_tokens,b.output_tokens,
       b.input_rate,b.output_rate,b.max_charge_coins AS user_limit,b.held,
       b.raw_charge_coins AS raw_cost,b.actual_charge_coins AS charged,
       coalesce(w.entries, 0) AS debit_count,
       coalesce(w.balance_delta, 0) AS balance_delta,
       CASE
         WHEN b.charge_state <> 'charged' THEN 'pending'
         WHEN b.held<>0 THEN 'hold_present'
         WHEN b.actual_charge_coins = 0 AND w.entries IS NULL THEN 'zero'
         WHEN b.actual_charge_coins > 0 AND w.entries = 1
          AND w.balance_delta = -b.actual_charge_coins THEN 'matched'
         ELSE 'check_ledger'
       END AS ledger_check
FROM turn_charges b
LEFT JOIN debit w ON w.request_id = b.request_id
WHERE b.request_id = :'request_id';

COMMIT;
