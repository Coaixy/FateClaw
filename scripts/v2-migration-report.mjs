// Read-only checks on a trusted local copy. Return aggregate counts only.
const field = (name) => '"' + name.replaceAll('"', '""') + '"';
export async function inspectBusinessData(db) {
  const {
    rows: [mode],
  } = await db.query('SHOW transaction_read_only');
  if (mode.transaction_read_only !== 'on')
    throw new Error('迁移核对必须在只读事务执行');
  const query = async (sql) => (await db.query(sql)).rows[0];
  const rights = await query(`SELECT
   (SELECT count(*)::int FROM user_memberships WHERE status='active' AND current_period_end>now()) memberships,
   (SELECT count(*)::int FROM user_skill_subscriptions WHERE enabled AND (expires_at IS NULL OR expires_at>now())) subscriptions,
   (SELECT count(*)::int FROM chat_sessions WHERE model_pool_key='benefit' AND deleted_at IS NULL) legacy_sessions,
   (SELECT count(*)::int FROM balance_grants WHERE status='active' AND expires_at<=now() AND remaining_coins>0) expired_grants,
   (SELECT count(*)::int FROM balance_grants WHERE status='active' AND (expires_at IS NULL OR expires_at>now())) open_grants,
   (SELECT count(*)::int FROM chat_sessions WHERE pi_session_archive_payload IS NOT NULL) archived`);
  const counts =
    await query(`SELECT count(*)::int AS accounts,sum(purchased_coins) AS purchased,
   sum(bonus_coins) AS bonus,sum(reserved_coins) AS reserved,
   (SELECT count(*)::int FROM wallet_transactions) AS postings,
   (SELECT count(*)::int FROM recharge_orders WHERE status='paid') AS paid_orders,
   (SELECT coalesce(sum(amount_cents),0) FROM completed_recharge_refunds) AS refunded_cents,
   (SELECT count(*)::int FROM messages) AS messages,(SELECT count(*)::int FROM direct_paipan_commits) AS charts
   FROM users`);
  const issues = await query(`WITH granted AS (
    SELECT user_id,closed_account_id,sum(remaining_coins) amount FROM balance_grants WHERE status='active' GROUP BY user_id,closed_account_id
  ), accounts AS (
    SELECT id AS user_id,null::uuid AS closed_account_id,bonus_coins,reserved_coins FROM users UNION ALL
    SELECT NULL,id,bonus_coins,reserved_coins FROM closed_billing_accounts
  ), paid AS (
    SELECT request_id,user_id,closed_account_id,count(*) n,sum(amount_coins) amount FROM wallet_transactions
      WHERE kind='recharge_topup' GROUP BY request_id,user_id,closed_account_id
  ), refunds AS (
    SELECT recharge_order_id,sum(amount_cents) amount FROM completed_recharge_refunds GROUP BY recharge_order_id
  )
  SELECT
    (SELECT count(*)::int FROM accounts a LEFT JOIN granted g ON
      (a.user_id=g.user_id OR a.closed_account_id=g.closed_account_id)
      WHERE a.bonus_coins<>coalesce(g.amount,0)) AS gift_mismatches,
    (SELECT count(*)::int FROM accounts WHERE reserved_coins<>0) AS outstanding_holds,
    (SELECT count(*)::int FROM balance_grants WHERE remaining_coins<0 OR remaining_coins>amount_coins
       OR (status<>'active' AND remaining_coins<>0)) AS invalid_grants,
    (SELECT count(*)::int FROM recharge_orders o FULL JOIN paid p
      ON p.request_id=o.trade_id AND (p.user_id=o.user_id OR p.closed_account_id=o.closed_account_id)
      WHERE o.id IS NULL OR (o.status='paid' AND (o.credit_status IS DISTINCT FROM 'credited'
         OR p.n IS DISTINCT FROM 1 OR p.amount IS DISTINCT FROM o.amount_coins OR o.paid_at IS NULL))
       OR (o.status<>'paid' AND (p.n IS NOT NULL OR o.credit_status='credited'))) AS order_mismatches,
    (SELECT count(*)::int FROM recharge_orders WHERE status='pending') AS open_orders,
    (SELECT count(*)::int FROM refunds f LEFT JOIN recharge_orders o ON o.id=f.recharge_order_id
      WHERE o.status IS DISTINCT FROM 'paid' OR f.amount>o.amount_coins*100) AS invalid_refunds,
    (SELECT count(*)::int FROM (SELECT provider,provider_trade_id FROM recharge_orders WHERE status='paid'
      AND nullif(provider_trade_id,'') IS NOT NULL GROUP BY provider,provider_trade_id HAVING count(*)>1) d) AS duplicate_payments,
    (SELECT count(*)::int FROM billing_request_reservations WHERE charge_state='pending') AS pending_charges,
    (SELECT count(*)::int FROM billing_request_reservations b JOIN wallet_transactions w
      ON b.request_id=w.request_id AND w.kind='overage_charge'
      WHERE w.user_id IS DISTINCT FROM b.user_id OR w.closed_account_id IS DISTINCT FROM b.closed_account_id) AS mismatched_charge_owners,
    (SELECT count(*)::int FROM chat_sessions s LEFT JOIN users u ON u.id=s.user_id WHERE
      s.account_id LIKE 'web:%' AND (u.id IS NULL OR s.account_id<>'web:'||u.id)) AS session_owners,
    (SELECT count(*)::int FROM messages m LEFT JOIN chat_sessions s ON s.id=m.session_id
      WHERE m.session_id IS NOT NULL AND (s.id IS NULL OR s.account_id<>m.account_id
       OR (m.user_id IS NOT NULL AND m.user_id IS DISTINCT FROM s.user_id)
       OR (m.account_id LIKE 'web:%' AND m.user_id IS NULL) OR m.session_sequence IS NULL)) AS message_owners,
    (SELECT count(*)::int FROM direct_paipan_commits c LEFT JOIN chat_sessions s ON s.id=c.session_id AND s.user_id=c.user_id
      LEFT JOIN messages m ON m.session_id=c.session_id AND m.account_id=s.account_id AND m.id=c.result_message_id
      WHERE m.id IS NULL OR m.user_id IS DISTINCT FROM c.user_id) AS chart_owners,
    (SELECT count(*)::int FROM chat_submissions x LEFT JOIN agent_requests a USING(request_id)
       WHERE x.accepted AND (a.request_id IS NULL OR x.user_id IS DISTINCT FROM a.owner_user_id
          OR x.session_id IS DISTINCT FROM a.session_id)) AS submission_owners,
    (SELECT count(*)::int FROM agent_requests WHERE state IN ('queued','running','dispatched','result_ready')) AS active_turns,
    (SELECT count(*)::int FROM provider_usage WHERE attempt_status='dispatching') AS active_calls,
    (SELECT count(*)::int FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid
       WHERE c.relnamespace='public'::regnamespace AND (NOT i.indisvalid OR NOT i.indisready)) AS invalid_indexes,
    (SELECT count(*)::int FROM pg_constraint WHERE contype='f' AND NOT convalidated AND connamespace='public'::regnamespace) AS invalid_foreign_keys`);
  // An unexpired right is an operator decision. Keep it intact and list it separately.
  return {
    rights,
    counts,
    issues,
    consistent: Object.values(issues).every((n) => n === 0),
  };
}

export async function inventory(db) {
  return (
    await db.query(`SELECT relname AS name,array_agg(attname::text ORDER BY attnum) AS columns
   FROM pg_class t JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped
   WHERE t.relnamespace='public'::regnamespace AND t.relkind IN ('r','p') AND NOT t.relispartition
   GROUP BY relname ORDER BY relname`)
  ).rows;
}

// Project only original columns after an additive upgrade. Two independent
// order-insensitive aggregate checks avoid holding entire transcripts in JS.
export async function tableSignatures(db, tables, { before119 = false } = {}) {
  const result = Object.create(null);
  for (const { name, columns } of tables) {
    const projection = columns.map(field).join(',');
    const omitBackfill =
      before119 && name === 'provider_usage'
        ? " WHERE NOT (attempt_status='historical' AND id LIKE 'memory:%')"
        : '';
    const row = (
      await db.query(`SELECT count(*)::text AS rows,
      coalesce(sum(hashtextextended(payload,31)),0)::text AS a,
      coalesce(sum(hashtextextended(payload,179)),0)::text AS b
     FROM (SELECT to_jsonb(t)::text AS payload FROM
         (SELECT ${projection} FROM public.${field(name)}${omitBackfill}) t) v`)
    ).rows[0];
    result[name] = row;
  }
  return result;
}
export function compareTables(before, after) {
  const drift = [];
  for (const [name, r] of Object.entries(before)) {
    const next = after[name];
    if (!next || next.rows !== r.rows || next.a !== r.a || next.b !== r.b)
      drift.push(name);
  }
  return drift;
}
