import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ClientBase } from 'pg';

// A fresh installation has one lineage. An older application's catalog must
// never be treated as an empty LetFate database, even if its ledger is empty.
export const SCHEMA_ID = 'letfate_v2_0001';
const files = [
  'identity',
  'conversations',
  'charts',
  'execution',
  'skills',
  'models',
  'billing',
  'memory',
  'operations',
  'relations',
  'hooks',
  'reporting',
] as const;

function baseline() {
  return files
    .map((name) =>
      readFileSync(
        new URL('./0001/' + name + '.sql', import.meta.url),
        'utf8',
      ).replaceAll('\r\n', '\n'),
    )
    .join('\n');
}

type SchemaClient = Pick<ClientBase, 'query'>;
const incompatible = () =>
  new Error(
    '目标库不是当前 LetFate v2 独立库。请检查 DATABASE_URL，使用空库初始化。',
  );
const sql = baseline();
const digest = createHash('sha256').update(sql).digest('hex');
function declaredNames(kind: string) {
  return Array.from(
    sql.matchAll(new RegExp('^CREATE ' + kind + ' ([a-z_]+) ', 'gm')),
    (match) => match[1],
  );
}
const tables = declaredNames('TABLE');
const views = declaredNames('VIEW');
const triggers = declaredNames('TRIGGER');

export async function verifySchema(client: SchemaClient) {
  const { rows } = await client.query(
    'SELECT id,checksum FROM public.letfate_schema LIMIT 2',
  );
  if (
    rows.length !== 1 ||
    rows[0].id !== SCHEMA_ID ||
    rows[0].checksum !== digest
  )
    throw incompatible();
  const {
    rows: [state],
  } = await client.query(
    `
    SELECT current_schema()='public'
       AND count(*) FILTER(WHERE relkind='r' AND relname=ANY($1::text[]))=cardinality($1::text[])
       AND count(*) FILTER(WHERE relkind='v' AND relname=ANY($2::text[]))=cardinality($2::text[])
       AND (SELECT count(DISTINCT t.tgname) FROM pg_trigger t JOIN pg_class r ON r.oid=t.tgrelid
              WHERE r.relnamespace='public'::regnamespace AND NOT t.tgisinternal
                AND t.tgenabled IN ('O','A') AND t.tgname=ANY($3::text[]))=cardinality($3::text[])
       AS ready FROM pg_class WHERE relnamespace='public'::regnamespace`,
    [tables, views, triggers],
  );
  if (!state.ready) throw incompatible();
}

export async function initializeSchema(client: SchemaClient): Promise<void> {
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL lock_timeout='10s'");
    await client.query("SET LOCAL statement_timeout='120s'");
    await client.query('SELECT pg_advisory_xact_lock(708527,1)');
    const {
      rows: [state],
    } = await client.query(`
      SELECT current_schema() AS namespace, to_regclass('public.letfate_schema') IS NOT NULL AS ledger,
        EXISTS (SELECT 1 FROM pg_depend dep JOIN pg_namespace ns ON ns.oid=dep.refobjid
           WHERE dep.refclassid='pg_namespace'::regclass AND ns.nspname !~ '^pg_' AND ns.nspname<>'information_schema'
            AND dep.classid <> 'pg_extension'::regclass
            AND NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.classid=dep.classid AND e.objid=dep.objid AND e.deptype='e')
        ) AS occupied`);
    if (state.namespace !== 'public') throw incompatible();
    if (!state.ledger) {
      if (state.occupied) throw incompatible();
      await client.query(sql);
      await client.query(
        'INSERT INTO public.letfate_schema(id,checksum) VALUES ($1,$2)',
        [SCHEMA_ID, digest],
      );
    }
    await verifySchema(client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
