import { verifySchema } from '../apps/api/dist/infrastructure/schema/bootstrap.js';

export async function auditV2(db) {
  await verifySchema(db);
  const {
    rows: [state],
  } = await db.query(`SELECT
    (SELECT count(*)::int FROM users) AS users,
    (SELECT count(*)::int FROM charts) AS charts,
    (SELECT count(*)::int FROM turns) AS turns,
    (SELECT count(*)::int FROM site_skills WHERE released_revision_id IS NOT NULL) AS published,
    (SELECT count(*)::int FROM users u LEFT JOIN wallets w ON w.user_id=u.id WHERE w.id IS NULL) AS wallets_missing,
    (SELECT count(*)::int FROM turns t LEFT JOIN turn_charges c USING(request_id)
      LEFT JOIN wallets w ON w.id=c.wallet_id
      WHERE t.owner_user_id IS DISTINCT FROM w.user_id OR (t.state='completed')<>(c.received_at IS NOT NULL)) AS receipt_errors,
    (SELECT count(*)::int FROM turn_charges c LEFT JOIN wallet_transactions w
      ON w.request_id=c.request_id AND w.kind='overage_charge'
      WHERE c.actual_charge_coins<>coalesce(-w.amount_coins,0) OR w.wallet_id<>c.wallet_id) AS ledger_errors,
    (SELECT count(*)::int FROM turns t JOIN messages q ON q.id=t.user_message_id LEFT JOIN messages a ON a.id=t.final_message_id
      WHERE q.role<>'user' OR (t.state='completed' AND a.role IS DISTINCT FROM 'assistant')
         OR t.input ?| ARRAY['userMessage','sessionBoardContexts','history'] OR jsonb_path_exists(t.runtime,'$.**.apiKey')) AS turn_errors,
    (SELECT count(*)::int FROM turn_charts x JOIN turns t USING(request_id)
     JOIN chart_versions v ON v.id=x.version_id JOIN charts c ON c.id=v.chart_id
     WHERE c.temporary_session_id IS NOT NULL AND c.temporary_session_id<>t.session_id) AS scope_errors,
    (SELECT count(*)::int FROM turn_charges WHERE charge_state='pending' AND received_at < now()-interval '10 minutes') AS overdue`);
  console.log('V2 本地库核对', state);
  if (
    Object.entries(state).some(
      ([key, value]) => /(_errors|_missing|overdue)$/.test(key) && value > 0,
    )
  )
    throw Error('本地数据存在需要核对的记录');
}
