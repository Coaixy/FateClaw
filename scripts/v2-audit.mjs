import { CHART_TITLES } from '../packages/contracts/dist/agent/index.js';
import { readFileSync } from 'node:fs';
import {
  restorePiSessionFrame,
  PI_SESSION_CHECKPOINT_INTERVAL,
} from '../packages/contracts/dist/agent/session.js';

export function verifyToolPairs(messages) {
  const open = new Set();
  for (const message of messages) {
    if (message?.role === 'assistant' && Array.isArray(message.content)) {
      for (const part of message.content) {
        if (part?.type !== 'toolCall') continue;
        if (!part.id || open.has(part.id)) return false;
        open.add(part.id);
      }
    }
    if (message?.role === 'toolResult' && !open.delete(message.toolCallId))
      return false;
  }
  return open.size === 0;
}

async function verifyFrame(db, row) {
  const { rows } = await db.query(
    `WITH RECURSIVE chain AS (
   SELECT request_id,base_request_id,frame,0 AS depth FROM pi_session_frames WHERE request_id=$1 AND session_id=$2 AND account_id=$3
   UNION ALL
   SELECT f.request_id,f.base_request_id,f.frame,c.depth+1 FROM chain c JOIN pi_session_frames f ON f.request_id=c.base_request_id
     AND f.session_id=$2 AND f.account_id=$3 WHERE c.depth<$4
 ) SELECT * FROM chain ORDER BY depth DESC`,
    [
      row.request_id,
      row.session_id,
      row.account_id,
      PI_SESSION_CHECKPOINT_INTERVAL - 1,
    ],
  );
  let snapshot, previous;
  try {
    for (const frame of rows) {
      if (
        (frame.base_request_id ?? undefined) !== previous ||
        frame.frame.base?.requestId !== previous
      )
        return false;
      snapshot = restorePiSessionFrame(frame.frame, snapshot);
      previous = frame.request_id;
    }
    return (
      previous === row.request_id &&
      snapshot?.messages.length === row.message_count &&
      verifyToolPairs(snapshot.messages)
    );
  } catch {
    return false;
  }
}

export const removedIn128 = new Set([
  'agent_profiles',
  'agent_publications',
  'site_releases',
  'reading_quality_samples',
  'reading_quality_reviews',
]);

const added = [
  'reading_quality_samples',
  'reading_quality_reviews',
  'ops_exception_followups',
  'site_releases',
  'provider_cost_evidence',
  'chart_bookmarks',
  'reading_matters',
  'reading_updates',
  'chat_shares',
  'closed_billing_accounts',
  'turn_commitments',
  'conversation_summaries',
  'turn_questions',
  'turn_steps',
  'conversation_actions',
  'agent_publications',
  'chat_sequence_counters',
  'skill_reference_index',
];

function auditRouting(skills) {
  const defaults = new Set();
  const ids = new Set();
  let invalid = 0;
  for (const skill of skills) {
    if (
      !skill.name ||
      ids.has(skill.id) ||
      (skill.chart && !Object.hasOwn(CHART_TITLES, skill.chart))
    )
      invalid++;
    ids.add(skill.id);
    if (skill.isDefault) {
      if (!skill.chart || defaults.has(skill.chart)) invalid++;
      defaults.add(skill.chart);
    }
  }
  return { published: ids.size, defaults: defaults.size, invalid };
}

export async function auditV2(db) {
  const read = async (sql) => (await db.query(sql)).rows;
  const [mode] = await read('SHOW transaction_read_only');
  if (mode.transaction_read_only !== 'on') throw new Error('核对需要只读连接');
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const source = readme.match(
    /<!-- v2-audit:tables:start -->([\s\S]*?)<!-- v2-audit:tables:end -->/,
  )?.[1];
  if (!source) throw new Error('README.md 缺少数据库核对表清单');
  const dispositions = Object.fromEntries(
    [...source.matchAll(/^\| ([a-z0-9_]+) \| ([^|]+?) \|/gm)].map((m) => [
      m[1],
      m[2],
    ]),
  );
  const baseline = Object.keys(dispositions).length;
  for (const table of added) dispositions[table] = '新增';
  const objects =
    await read(`SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace
   AND relkind IN('r','p') AND NOT relispartition ORDER BY relname`);
  const currentVersion = Number(
    (await read('SELECT left(max(id),4)::int AS v FROM schema_migrations'))[0]
      ?.v,
  );
  if (currentVersion >= 128)
    for (const table of removedIn128) delete dispositions[table];
  const unlisted = objects
    .filter((x) => !dispositions[x.relname])
    .map((x) => x.relname);
  const increments = {
    120: ['chat_shares'],
    121: ['reading_matters', 'reading_updates'],
    122: ['chart_bookmarks'],
    123: ['provider_cost_evidence'],
    124: ['site_releases'],
    125: ['ops_exception_followups'],
    126: ['reading_quality_samples', 'reading_quality_reviews'],
  };
  const pending = Object.entries(increments)
    .filter(([v]) => Number(v) > currentVersion)
    .flatMap(([, items]) => items);
  const missing = Object.keys(dispositions).filter(
    (table) =>
      !pending.includes(table) &&
      !['仅本机', '本机'].includes(dispositions[table]) &&
      !objects.some((x) => x.relname === table),
  );
  const [schema] =
    await read(`SELECT (SELECT max(id) FROM schema_migrations) AS version,
   (SELECT count(*)::int FROM pg_constraint WHERE connamespace='public'::regnamespace AND contype='f') AS foreign_keys,
   count(*)::int AS triggers,count(*) FILTER(WHERE tgname IN('benefit_execution_boundary','registration_invite_recharge_qualification'))::int obsolete,
   count(*) FILTER(WHERE tgname IN('turn_charge_receipt','provider_usage_rates','memory_cost','chat_message_position') AND tgenabled<>'D')::int required
 FROM pg_trigger t JOIN pg_class c ON t.tgrelid=c.oid WHERE c.relnamespace='public'::regnamespace AND NOT t.tgisinternal`);
  const frames =
    await read(`SELECT f.request_id,f.account_id,f.session_id,f.message_count,f.base_request_id IS NOT NULL delta,
    coalesce((a.session_id=c.id AND a.account_id=f.account_id AND a.owner_user_id=c.user_id AND
       a.memory_scope->>'ownerUserId'=c.user_id AND a.memory_scope->>'actorKey' IS NOT NULL AND
       coalesce(f.frame->>'contextAudience','')=a.memory_scope->>'contextAudience' AND
       coalesce(f.frame->>'contextGeneration','0')=a.memory_scope->>'contextGeneration'),false) attributed,
    coalesce((d.delivered AND u.user_id=c.user_id AND m.user_id=c.user_id AND NOT u.is_bot_message AND m.is_bot_message
       AND m.metadata->>'kind'='final' AND m.metadata->>'request_id'=a.request_id),false) paired,
    (c.deleted_at IS NOT NULL OR m.deleted_at IS NOT NULL OR u.deleted_at IS NOT NULL) archived
  FROM pi_session_frames f LEFT JOIN agent_requests a ON a.request_id=f.request_id
  LEFT JOIN chat_sessions c ON c.id=f.session_id AND c.account_id=f.account_id
  LEFT JOIN agent_result_deliveries d ON d.request_id=f.request_id AND d.account_id=f.account_id
  LEFT JOIN messages u ON u.id=a.user_message_id AND u.session_id=c.id AND u.account_id=c.account_id
  LEFT JOIN messages m ON m.id=d.final_message_id AND m.session_id=c.id AND m.account_id=c.account_id`);
  const history = {
    frames: frames.length,
    delta: 0,
    verified: 0,
    displayOnly: 0,
    unattributed: 0,
    archived: 0,
    invalid: 0,
  };
  for (const row of frames) {
    if (row.delta) history.delta++;
    if (!(await verifyFrame(db, row))) history.invalid++;
    else if (!row.attributed) history.unattributed++;
    else if (row.archived) history.archived++;
    else if (!row.paired) history.displayOnly++;
    else history.verified++;
  }
  const costs = (
    await read("SELECT to_regclass('provider_cost_ledger') AS ledger")
  )[0]?.ledger
    ? 'provider_cost_ledger'
    : 'provider_usage';
  const [ledger] = await read(`WITH entries AS (
    SELECT request_id,count(*) n,sum(amount_coins) amount FROM wallet_transactions WHERE kind='overage_charge'
    AND request_id IS NOT NULL GROUP BY request_id
   )
   SELECT count(*) FILTER(WHERE charge_state='charged')::int charged,
    count(*) FILTER(WHERE charge_state='pending')::int pending,
    count(*) FILTER(WHERE n>1 OR (charge_state='charged' AND coalesce(e.amount,0)+b.actual_charge_coins<>0)
     OR (n IS NOT NULL AND charge_state IS DISTINCT FROM 'charged'))::int mismatched,
    (SELECT count(*) FROM turn_commitments c LEFT JOIN billing_request_reservations r USING(request_id)
      WHERE r.charge_state IS DISTINCT FROM 'pending')::int invalid_holds,
    (SELECT count(*)::int FROM ${costs} WHERE NOT usage_known AND attempt_status<>'dispatching') unknown_usage,
    (SELECT count(*)::int FROM ${costs} WHERE input_rate IS NULL OR output_rate IS NULL) unpriced,
    (SELECT count(*)::int FROM memory_usage u WHERE NOT EXISTS(SELECT 1 FROM provider_usage p WHERE p.id='memory:'||u.id)) missing_memory
    FROM billing_request_reservations b FULL JOIN entries e USING(request_id)`);
  const [runtime] = await read(`SELECT
    count(*) FILTER(WHERE state IN ('queued','dispatched','running','result_ready'))::int busy,
    count(*) FILTER(WHERE engine='shared' AND state='completed')::int completed,
    count(*) FILTER(WHERE engine='shared' AND state='completed' AND NOT EXISTS(
     SELECT 1 FROM agent_result_deliveries d JOIN messages m ON m.id=d.final_message_id AND m.account_id=d.account_id
     WHERE d.request_id=a.request_id AND d.delivered AND m.session_id=a.session_id AND m.user_id=a.owner_user_id
       AND m.metadata->>'request_id'=a.request_id AND m.metadata->>'kind'=CASE WHEN a.outcome='success' THEN 'final' ELSE 'error' END
    ))::int missing_delivery,
    count(*) FILTER(WHERE engine='shared' AND (EXISTS(SELECT FROM pi_session_frames f WHERE f.request_id=a.request_id)
      OR EXISTS(SELECT 1 FROM conversation_log_payloads p JOIN conversation_logs l ON l.id=p.log_id WHERE l.request_id=a.request_id
        AND (coalesce(p.transcript,'[]')<>'[]'::jsonb OR coalesce(p.trace_events,'[]')<>'[]'::jsonb OR p.agent_graph IS NOT NULL))))::int legacy_writes,
    count(*) FILTER(WHERE engine='shared' AND EXISTS(SELECT 1 FROM conversation_log_payloads p JOIN conversation_logs l ON l.id=p.log_id
      WHERE l.request_id=a.request_id AND p.transcript='[]'::jsonb AND p.trace_events IS NULL AND p.agent_graph IS NULL))::int empty_log_rows,
    (SELECT count(*) FROM messages WHERE session_id IS NOT NULL AND session_sequence IS NULL)::int missing_sequence,
    (SELECT count(*) FROM chat_sessions WHERE pi_session_archive_payload IS NOT NULL)::int archives
   FROM agent_requests a`);
  const [catalogue] =
    await read(`SELECT count(*)::int skills,coalesce(sum(jsonb_array_length(r.files)),0)::int files,
    count(s.user_id)::int user_authored,count(*) FILTER(WHERE s.deleted_at IS NOT NULL OR s.install_status<>'installed' OR t.skill_id IS NOT NULL
     OR NOT EXISTS(SELECT 1 FROM skill_reference_index i WHERE i.revision_id=p.revision_id AND i.path='SKILL.md'))::int invalid,
    (SELECT count(*) FROM skill_global_config WHERE globally_enabled)::int charts,
    (SELECT count(*) FROM platform_skill_trash)::int trash,
    (SELECT count(*) FROM skill_routing WHERE is_default)::int defaults
   FROM platform_skill_releases p JOIN user_custom_skills s ON s.id=p.skill_id
   JOIN skill_content_revisions r ON r.id=p.revision_id LEFT JOIN platform_skill_trash t ON t.skill_id=p.skill_id`);
  const routing = auditRouting(
    await read(`SELECT p.skill_id id,p.skill_name name,coalesce(c.scope,p.description,'') scope,
    c.chart,coalesce(c.aliases,'{}') aliases,c.is_default AS "isDefault" FROM platform_skill_releases p
    LEFT JOIN skill_routing c ON c.skill_id=p.skill_id ORDER BY coalesce(c.priority,50) DESC,p.dir_name`),
  );
  const report = {
    routing,
    schema: {
      ...schema,
      baseline,
      tables: objects.length,
      unlisted,
      missing,
      pending,
    },
    history,
    ledger,
    runtime,
    catalogue,
  };
  console.log('V2 核对', JSON.stringify(report));
  if (
    routing.invalid ||
    baseline !== 89 ||
    missing.length ||
    unlisted.length ||
    schema.obsolete ||
    schema.required !== 4 ||
    history.invalid ||
    history.unattributed ||
    ledger.mismatched ||
    ledger.invalid_holds ||
    ledger.missing_memory ||
    runtime.legacy_writes ||
    runtime.missing_sequence ||
    runtime.missing_delivery ||
    catalogue.invalid
  )
    throw new Error('V2 核对发现差异，请检查以上各项');
  return report;
}
