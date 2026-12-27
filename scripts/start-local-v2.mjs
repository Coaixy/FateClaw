// Only the isolated development launcher opts in to the configured official
// providers. Never load the source .env into the API or agent environment.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { readV2Source } from './v2-read-source.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const project = fileURLToPath(new URL('../', import.meta.url));
const runtime = resolve(project, '.fateclaw/v2-local/runtime');
const api = pathToFileURL(resolve(runtime, 'apps/api/dist') + '/');

async function readOfficialSettings() {
  return readV2Source('model-settings', async (source) => {
    const { rows } = await source.query(`
      SELECT p.revision AS pool_revision, p.primary_node_id, p.public_model_id,
        p.model_key AS pool_key, p.display_name AS pool_name, p.thinking_level,
        p.input_token_price_per_million_coins AS input_price,
        p.output_token_price_per_million_coins AS output_price,
        m.id, m.model_key, m.pi_api, m.display_name, m.model_name, m.base_url,
        m.extra_json->>'auth_mode' AS auth_mode,
        m.extra_json->'context_window_tokens' AS context_window_tokens,
        n.weight, n.revision, s.secret_value
      FROM official_model_pool_settings p
      JOIN official_model_pool_nodes n ON n.pool_id = p.id
      JOIN official_model_configs m ON m.id = n.model_config_id
      JOIN system_secrets s ON s.key = m.api_key_secret_key
      WHERE p.id = 'default' AND p.enabled AND m.enabled AND s.secret_value <> ''
      ORDER BY (m.id = p.primary_node_id) DESC, m.created_at, m.id`);
    const first = rows[0];
    if (!first || !rows.some((row) => row.id === first.primary_node_id))
      throw new Error('Missing active primary model');
    return {
      pool: {
        enabled: true,
        revision: first.pool_revision,
        primary_node_id: first.primary_node_id,
        public_model_id: first.public_model_id,
        model_key: first.pool_key,
        display_name: first.pool_name,
        thinking_level: first.thinking_level,
        benefit_policy: null,
        input_token_price_per_million_coins: first.input_price,
        output_token_price_per_million_coins: first.output_price,
      },
      nodes: rows.map((row) => {
        if (row.base_url) {
          const url = new URL(row.base_url);
          if (
            url.protocol !== 'https:' ||
            url.username ||
            url.password ||
            url.search ||
            url.hash
          )
            throw new Error('Unsupported model URL');
        }
        return {
          model: {
            id: row.id,
            model_key: row.model_key,
            display_name: row.display_name,
            pi_api: row.pi_api,
            enabled: true,
            priority: 0,
            model_name: row.model_name,
            base_url: row.base_url,
            api_key_secret_key: 'runtime:' + row.id,
            extra_json: {
              auth_mode: row.auth_mode,
              context_window_tokens: row.context_window_tokens,
            },
          },
          weight: row.weight,
          revision: row.revision,
          hasSecret: true,
          secretValue: row.secret_value,
          failureCount: 0,
          cooldownUntil: null,
        };
      }),
    };
  });
}

// Seed editable metadata once. The old launcher kept local overrides
// separately. Upgrade those rows without overwriting subsequent owner edits.
async function prepareLocalRouting(db, { pool, nodes }) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      "SELECT id FROM official_model_pool_settings WHERE id='default' FOR UPDATE",
    );
    const {
      rows: [state],
    } = await client.query(`SELECT EXISTS(
       SELECT 1 FROM official_model_configs WHERE model_key='reference-'||id AND api_key_secret_key IS NOT NULL
    ) AS initialized,to_regclass('public.v2_local_model_controls') AS legacy`);
    if (state.initialized) {
      await client.query('COMMIT');
      return;
    }
    const source = JSON.stringify([
      pool.revision,
      nodes.map((n) => [n.model.id, n.revision]),
    ]);
    const legacy = state.legacy
      ? (
          await client.query(
            'SELECT revision,settings FROM v2_local_model_controls WHERE source=$1',
            [source],
          )
        ).rows[0]
      : undefined;
    const saved = legacy?.settings;
    for (const { model, weight, revision } of nodes) {
      const override = saved?.nodes.find((n) => n.id === model.id);
      const { rowCount } = await client.query(
        `INSERT INTO official_model_configs(id,model_key,pi_api,display_name,model_name,enabled,base_url,api_key_secret_key,extra_json)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
        ON CONFLICT (id) DO UPDATE SET pi_api=excluded.pi_api,display_name=excluded.display_name,
          model_name=excluded.model_name,enabled=excluded.enabled,base_url=excluded.base_url,
          api_key_secret_key=excluded.api_key_secret_key,extra_json=excluded.extra_json,updated_at=now()
        WHERE official_model_configs.model_key=excluded.model_key AND official_model_configs.api_key_secret_key IS NULL`,
        [
          model.id,
          'reference-' + model.id,
          model.pi_api,
          override?.displayName ?? model.display_name,
          model.model_name,
          override?.enabled ?? true,
          model.base_url,
          model.api_key_secret_key,
          JSON.stringify(model.extra_json),
        ],
      );
      if (rowCount !== 1) throw new Error('Local model id conflict');
      await client.query(
        `INSERT INTO official_model_pool_nodes(model_config_id,pool_id,weight,revision)
        VALUES ($1,'default',$2,$3) ON CONFLICT (model_config_id) DO UPDATE
        SET weight=excluded.weight,revision=excluded.revision
        WHERE official_model_pool_nodes.pool_id='default'`,
        [model.id, override?.weight ?? weight, revision],
      );
    }
    await client.query(
      `UPDATE official_model_pool_settings SET primary_node_id=$1, revision=$2,
       display_name=$3,thinking_level=$4,input_token_price_per_million_coins=$5,
       output_token_price_per_million_coins=$6,enabled=true WHERE id='default'`,
      [
        pool.primary_node_id,
        legacy?.revision ?? pool.revision,
        saved?.displayName ?? pool.display_name,
        saved?.thinkingLevel ?? pool.thinking_level,
        saved?.inputPrice ?? pool.input_token_price_per_million_coins,
        saved?.outputPrice ?? pool.output_token_price_per_million_coins,
      ],
    );
    await client.query(`DELETE FROM official_model_pool_nodes n USING official_model_configs m
       WHERE n.pool_id='default' AND m.id=n.model_config_id AND m.model_key='reference-'||m.id
       AND m.api_key_secret_key IS NULL`);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// Only run on a newly created local cluster. Never replace passwords or
// replenish balances when restarting or refreshing a running site.
async function initialize() {
  if (!existsSync(resolve(runtime, '../initialize')))
    throw new Error('Local initialization was not requested');
  const { initDatabase, closeDatabase, getUserByPhone } = await import(
    new URL('infrastructure/db.js', api)
  );
  const { createAdminUser, adjustUserPurchasedBalance } = await import(
    new URL('modules/admin/admin-service.js', api)
  );
  const password = readFileSync(
    resolve(runtime, '../local-login.txt'),
    'utf8',
  ).match(/^登录密码 (\S+)$/m)?.[1];
  if (!password) throw new Error('Missing local password');
  try {
    await initDatabase();
    for (const phone of ['13900003620', '13900003621']) {
      if (await getUserByPhone(phone)) continue;
      const user = await createAdminUser({
        phone,
        password,
        role: 'consumer',
        phoneVerified: true,
      });
      await adjustUserPurchasedBalance(user.id, 1000, '本地调试积分');
    }
  } finally {
    await closeDatabase();
  }
}

async function start() {
  const mode = process.argv[2];
  if (
    process.cwd() !== runtime ||
    !existsSync(resolve(runtime, 'pnpm-workspace.yaml')) ||
    !existsSync(resolve(runtime, 'package.json')) ||
    !/^postgresql:\/\/letfate:[a-f0-9]+@127\.0\.0\.1:55482\/postgres$/.test(
      process.env.DATABASE_URL,
    ) ||
    process.env.REDIS_URL !== 'redis://127.0.0.1:56482/0' ||
    process.env.API_HOST !== '127.0.0.1' ||
    process.env.API_PORT !== '3620' ||
    !['--initialize', '--official-pool', '--import-skills'].includes(mode)
  )
    throw new Error('Isolated runtime required');
  const { initDbPool } = await import(
    new URL('infrastructure/db-pool.js', api)
  );
  const { bindLocalModelCredentials } = await import(
    new URL('infrastructure/repositories/config-repository.js', api)
  );
  const db = initDbPool(process.env.DATABASE_URL);
  const check = await db.query('SHOW data_directory');
  if (realpathSync(check.rows[0].data_directory) !== resolve(runtime, '../db'))
    throw new Error('Wrong local cluster');
  if (mode === '--initialize') return initialize();
  if (mode === '--import-skills') {
    const { importSkills } = await import('./v2-import-skills.mjs');
    try {
      await importSkills(db, process.argv[3]);
    } finally {
      await db.end();
    }
    return;
  }
  const settings = await readOfficialSettings();
  bindLocalModelCredentials(db, settings.nodes);
  await prepareLocalRouting(db, settings);
  console.log(
    'Imported provider connections available:',
    settings.nodes.length,
  );
  const { main } = await import(new URL('app/index.js', api));
  await main();
}
start().catch((error) => {
  console.error('Local V2 startup failed', error?.code ?? error?.name);
  process.exit(1);
});
