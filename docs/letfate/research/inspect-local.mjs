// LetFate local V2 only. No .env, application startup, provider call or individual message output.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { realpathSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { getPiSessionSnapshot } from '../../../apps/api/dist/infrastructure/repositories/pi-session-frames-repository.js';
const root = fileURLToPath(new URL('../../../', import.meta.url));
const dir = realpathSync(join(root, '.fateclaw/v2-local'));
const { Client } = createRequire(join(root, 'apps/api/package.json'))('pg');
const db = new Client({
  host: dir,
  port: 55482,
  user: 'letfate',
  database: 'postgres',
  options: '-c default_transaction_read_only=on',
  statement_timeout: 5000,
  connectionTimeoutMillis: 3000,
});
const run = async (query) => (await db.query(query)).rows;
const out = async (name, query) =>
  console.log(name, JSON.stringify(await run(query)));
function scope(base, exclude) {
  const path = join(root, base);
  const files = readdirSync(path, { recursive: true }).filter(
    (f) => /\.tsx?$/.test(f) && !exclude?.test(f),
  );
  const body = files.map((f) => readFileSync(join(path, f), 'utf8'));
  console.log(base, {
    files: files.length,
    lines: body.reduce((n, s) => n + s.split('\n').length - 1, 0),
    codingAgentImports: body.filter((s) =>
      s.includes('@earendil-works/pi-coding-agent'),
    ).length,
  });
}
for (const part of [
  'apps/api/src/runtime',
  'apps/api/src/modules/memory',
  'apps/agent-runtime/src',
  'apps/web/features/chat',
  'apps/api/src/modules/chat',
  'apps/admin/app',
])
  scope(part);
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.equal(
    (await run('SHOW transaction_read_only'))[0].transaction_read_only,
    'on',
  );
  assert.equal(
    realpathSync((await run('SHOW data_directory'))[0].data_directory),
    realpathSync(join(dir, 'db')),
  );
  const tables = (
    await run(
      "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1",
    )
  ).map((x) => x.tablename);
  console.log('tables', tables.length);
  const plan = join(root, 'docs/letfate/v2-data-plan.md');
  if (existsSync(plan)) {
    const names = [
      ...readFileSync(plan, 'utf8').matchAll(/^\| ([a-z][a-z_0-9]*) \|/gm),
    ].map((m) => m[1]);
    assert.deepEqual(names.sort(), tables);
    console.log('OK complete one-to-one table inventory');
  }
  await out(
    'turns',
    `select state,count(*) n,count(distinct owner_user_id) owners,round(percentile_cont(0.5) within group(order by extract(epoch from updated_at-created_at))::numeric,2) median_s,round(percentile_cont(0.95) within group(order by extract(epoch from updated_at-created_at))::numeric,2) p95_s,round(max(extract(epoch from updated_at-created_at)),2) max_s from agent_requests group by state`,
  );
  await out(
    'calls',
    `select purpose,count(*) n,count(distinct request_id) requests,count(*) filter(where usage_known) known,count(cost) cost_known from provider_usage group by purpose`,
  );
  await out(
    'calls by turn',
    `with t as (
 select a.request_id,count(p.id) calls,extract(epoch from max(a.updated_at)-min(a.created_at)) elapsed,sum(p.input_tokens) input,sum(p.output_tokens) output,(select count(*) from agent_skill_reads s where s.request_id=a.request_id) rds
 from agent_requests a join provider_usage p using(request_id) where p.purpose='chat' and state='completed' group by a.request_id)
 select calls,count(*) turns,round(avg(elapsed)::numeric,2) sec, round(avg(input),1) input,round(avg(output),1) output,count(*) filter(where rds>0) w_reads from t group by calls order by calls`,
  );
  await out(
    'delivery',
    `select count(*) filter(where d.request_id is null) no_receipt,count(*) filter(where b.request_id is null) no_billing, count(*) filter(where b.charge_state='pending') pending,
 count(*) filter(where b.charge_state='charged' and coalesce(w.amount,0)<>b.actual_charge_coins) charge_mismatch,
 count(*) filter(where w.n>1) multi_debit_rows,
 count(*) filter(where a.input='{}'::jsonb) cleared_inputs
 from agent_requests a left join agent_result_deliveries d using(request_id) left join billing_request_reservations b using(request_id)
 left join (select request_id, -sum(amount_coins) amount, count(*) n from wallet_transactions where kind='overage_charge' group by request_id) w using(request_id)`,
  );
  await out(
    'sessions',
    `select count(*) sessions, count(pi_session_archive_payload) archives, count(client_id) clients, count(*) filter(where model_pool_key='benefit') legacy_allowance from chat_sessions`,
  );
  await out(
    'messages',
    `select count(*) n,count(*) filter(where metadata::jsonb->>'kind'='final') final,count(*) filter(where metadata::jsonb->>'kind' in ('thinking','tool_trace')) process,count(*) filter(where metadata::jsonb->>'kind'='board_result') boards from messages`,
  );
  await out(
    'storage',
    `select (select sum(pg_column_size(frame)) from pi_session_frames) frame_bytes, (select sum(pg_column_size(trace_events)) from conversation_log_payloads) trace_bytes,(select count(*) from memory_usage) memory_usage_rows, (select count(*) from memory_items where status='active') active_memories, (select count(*) from memory_items where status='active' and last_recalled_at is not null) recalled,(select count(*) from user_memberships) memberships,(select count(*) from recharge_orders) orders`,
  );
  await out(
    'skills',
    `select (select count(*) from skill_global_config where globally_enabled) charts,(select count(*) from platform_skill_trash) bin,count(*) published, sum(jsonb_array_length(r.files)) files, sum(r.content_length) chars,count(s.user_id) author_owned, count(c.skill_id) routed,
 sum((select length(f->>'content') from jsonb_array_elements(r.files) f where f->>'path'='SKILL.md')) entry_chars
 from platform_skill_releases p join skill_content_revisions r on r.id=p.revision_id join user_custom_skills s on s.id=p.skill_id left join skill_routing c on p.skill_id=c.skill_id`,
  );
  await out(
    'catalog',
    `select (select count(*) from pg_constraint where contype='f' and connamespace='public'::regnamespace) fk,(select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relnamespace='public'::regnamespace and not t.tgisinternal) triggers`,
  );
  await out(
    'triggers',
    `select c.relname,t.tgname from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relnamespace='public'::regnamespace and not t.tgisinternal order by 1,2`,
  );
  await out(
    'coverage',
    `select count(*) filter(where charged_at is not null and metadata ? 'wallet') new_marker,
 count(*) filter(where charged_at is not null and not(metadata ? 'wallet')) legacy_marker,
 count(*) filter(where charged_at is not null) charged,
 count(*) filter(where metadata ? 'wallet' and not exists(select from provider_usage p where p.request_id=b.request_id and purpose='chat')) no_breakdown,
 (select count(*) from memory_usage a where not exists(select 1 from provider_usage u where u.id='memory:'||a.id)) as memory_rows_without_new_ledger,
 (select count(*) from pi_session_frames where jsonb_typeof(frame->'systemPrompt')='string') frames_with_system from billing_request_reservations b`,
  );
  const frames = await run(
    `select f.request_id,f.account_id,f.session_id,f.message_count,f.frame->>'kind' kind from pi_session_frames f order by created_at`,
  );
  const counts = {
    frames: frames.length,
    delta: 0,
    verified: 0,
    invalid: 0,
    sessions: new Set(frames.map((r) => r.session_id)).size,
  };
  for (const row of frames) {
    if (row.kind === 'delta') counts.delta++;
    try {
      const snapshot = await getPiSessionSnapshot(
        row.request_id,
        row.account_id,
        db,
      );
      assert.equal(snapshot?.messages.length, row.message_count);
      counts.verified++;
    } catch {
      counts.invalid++;
    }
  }
  console.log('frame reconstruction', counts);
  assert.equal(counts.invalid, 0);
} finally {
  await db.query('ROLLBACK');
  await db.end();
}
