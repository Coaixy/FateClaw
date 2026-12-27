import { randomUUID } from 'node:crypto';
import type {
  ModelProviderType,
  OfficialModelConfig,
  PiThinkingLevel,
} from '#shared/types';
import { getDbPool, type DbQueryable } from '#infrastructure/db-pool';
import type {
  BenefitPolicyDto,
  ModelAuthModeDto,
} from '@fateclaw/contracts/model-settings';

export class ModelConfigurationError extends Error {
  readonly statusCode = 400;
}

export interface PlatformModelPool {
  enabled: boolean;
  revision: number;
  benefit_policy: BenefitPolicyDto | null;
  primary_node_id: string | null;
  public_model_id: string;
  model_key: string;
  display_name: string;
  thinking_level: PiThinkingLevel;
  input_token_price_per_million_coins: number;
  output_token_price_per_million_coins: number;
}

export interface PlatformModelNode {
  model: OfficialModelConfig;
  weight: number;
  revision: number;
  hasSecret: boolean;
  failureCount: number;
  cooldownUntil: string | null;
}

export interface PlatformModelSettings {
  pool: PlatformModelPool;
  nodes: PlatformModelNode[];
}

export interface PlatformModelRuntimeSettings extends PlatformModelSettings {
  nodes: Array<PlatformModelNode & { secretValue: string | null }>;
}

async function readPlatformModelSettings(
  db: DbQueryable,
  includeCredential = false,
  poolKey: 'official' = 'official',
  credentials = localCredentials.get(db),
  nodeId?: string,
): Promise<PlatformModelRuntimeSettings> {
  const { rows } = await db.query<PlatformModelRuntimeSettings>(
    `SELECT to_jsonb(pool) AS pool, COALESCE((
       SELECT jsonb_agg(jsonb_build_object(
         'model', to_jsonb(model), 'weight', node.weight, 'revision', node.revision,
         'failureCount', node.failure_count, 'cooldownUntil', node.cooldown_until,
         ${includeCredential ? "'secretValue', (SELECT secret_value FROM system_secrets WHERE key = model.api_key_secret_key)," : ''}
         'hasSecret', EXISTS (SELECT 1 FROM system_secrets
           WHERE key = model.api_key_secret_key AND secret_value <> '')
       ) ORDER BY (model.id = pool.primary_node_id) DESC, model.created_at, model.id)
       FROM official_model_pool_nodes node
       JOIN official_model_configs model ON model.id = node.model_config_id
       WHERE node.pool_id=pool.id ${nodeId !== undefined ? 'AND node.model_config_id=$2' : ''}
     ), '[]'::jsonb) AS nodes
     FROM official_model_pool_settings pool WHERE pool.id = $1`,
    ['default', ...(nodeId !== undefined ? [nodeId] : [])],
  );
  if (!rows[0]) throw new Error('Official model pool migration is missing');
  const settings = rows[0];
  if (poolKey === 'official' && credentials) {
    for (const node of settings.nodes) {
      const { model } = node;
      if (model.api_key_secret_key !== 'runtime:' + model.id) continue;
      const bound = credentials.get(model.id);
      const match =
        bound &&
        model.pi_api === bound.protocol &&
        model.base_url === bound.url &&
        (model.extra_json?.auth_mode ?? defaultAuthMode(model.pi_api)) ===
          bound.auth;
      node.hasSecret = !!match;
      if (includeCredential) node.secretValue = match ? bound.key : null;
    }
  }
  return settings;
}

// Only the local V2 launcher supplies these references. Keep the normal
// database writer, node health and optimistic revision checks in both modes.
interface BoundCredential {
  url: string | null;
  protocol: ModelProviderType;
  auth: unknown;
  key: string;
}
const localCredentials = new WeakMap<
  DbQueryable,
  Map<string, BoundCredential>
>();

export function bindLocalModelCredentials(
  local: DbQueryable,
  nodes: PlatformModelRuntimeSettings['nodes'],
) {
  const credentials = new Map<string, BoundCredential>();
  for (const { model, secretValue } of nodes) {
    if (!secretValue?.trim()) continue;
    credentials.set(model.id, {
      url: model.base_url,
      protocol: model.pi_api,
      auth: model.extra_json?.auth_mode ?? defaultAuthMode(model.pi_api),
      key: secretValue,
    });
  }
  localCredentials.set(local, credentials);
}

export function getPlatformModelSettings(
  poolKey: 'official' = 'official',
): Promise<PlatformModelSettings> {
  return readPlatformModelSettings(getDbPool(), false, poolKey);
}

export function getPlatformModelRuntimeSettings(
  poolKey: 'official' = 'official',
): Promise<PlatformModelRuntimeSettings> {
  return readPlatformModelSettings(getDbPool(), true, poolKey);
}

// Keep the list and ordinary saves metadata-only. The owner editor loads
// just its selected node, scoped to the current official pool.
export async function getAdminModelKey(id: string) {
  const { pool, nodes } = await readPlatformModelSettings(
    getDbPool(),
    true,
    'official',
    undefined,
    id,
  );
  const node = nodes.find((entry) => entry.model.id === id);
  if (!node) return null;
  return { revision: pool.revision, api_key: node.secretValue ?? '' };
}

export interface PlatformModelNodeInput {
  id?: string;
  displayName: string;
  piApi: ModelProviderType;
  baseUrl: string | null;
  modelName: string;
  secretValue?: string;
  authMode?: ModelAuthModeDto;
  contextWindowTokens: number | null;
  enabled: boolean;
  weight: number;
}

export interface PlatformModelConfigInput {
  displayName: string;
  thinkingLevel: PiThinkingLevel;
  inputTokenPricePerMillionCoins: number;
  outputTokenPricePerMillionCoins: number;
  nodes: PlatformModelNodeInput[];
  actor?: string;
  primaryNodeId?: string;
  poolKey?: 'official';
  revision?: number;
  enabled?: boolean;
}

function defaultAuthMode(piApi: ModelProviderType): ModelAuthModeDto {
  return piApi === 'anthropic-messages'
    ? 'anthropic_api_key'
    : piApi === 'google-generative-ai'
      ? 'gemini_api_key'
      : 'openai_api_key';
}

export async function savePlatformModelConfig(
  input: PlatformModelConfigInput,
): Promise<PlatformModelSettings> {
  if (input.poolKey && input.poolKey !== 'official')
    throw new ModelConfigurationError('仅可编辑官方服务');
  const db = getDbPool();
  const credentials = localCredentials.get(db);
  const client = await db.connect();
  const poolId = 'default';
  try {
    await client.query('BEGIN');
    // All pool membership, connection and price changes have one writer boundary.
    await client.query(
      'SELECT id FROM official_model_pool_settings WHERE id = $1 FOR UPDATE',
      [poolId],
    );
    const current = await readPlatformModelSettings(
      client,
      false,
      input.poolKey,
      credentials,
    );
    if (
      input.revision !== undefined &&
      input.revision !== current.pool.revision
    )
      throw new ModelConfigurationError('配置已更新，请刷新后重新编辑');
    if (!input.nodes.some((n) => n.enabled))
      throw new ModelConfigurationError('至少启用一个模型');
    if (
      input.primaryNodeId &&
      !input.nodes.some((n) => n.id === input.primaryNodeId && n.enabled)
    )
      throw new ModelConfigurationError('请选择已启用的主节点');
    if (
      !input.primaryNodeId &&
      current.pool.primary_node_id &&
      !input.nodes.some((node) => node.id === current.pool.primary_node_id)
    ) {
      throw new ModelConfigurationError(
        '主节点必须保留，可以编辑配置，不能删除',
      );
    }
    let primaryNodeId = input.primaryNodeId ?? current.pool.primary_node_id;
    const retainedIds: string[] = [];
    for (const node of input.nodes) {
      const previous = current.nodes.find(
        (entry) => entry.model.id === node.id,
      );
      if (node.id && !previous)
        throw new ModelConfigurationError('模型节点不存在，请刷新后重试');
      const id = previous?.model.id ?? randomUUID();
      if (retainedIds.includes(id))
        throw new ModelConfigurationError('模型节点不能重复');
      retainedIds.push(id);
      primaryNodeId ??= id;
      const secretValue = node.secretValue?.trim();
      if (node.enabled && !secretValue && !previous?.hasSecret) {
        throw new ModelConfigurationError('启用模型节点前，请先配置 API 密钥');
      }
      const authMode =
        node.authMode ??
        (previous?.model.pi_api === node.piApi
          ? previous.model.extra_json?.auth_mode
          : undefined) ??
        defaultAuthMode(node.piApi);
      const connectionChanged =
        previous &&
        (previous.model.pi_api !== node.piApi ||
          previous.model.base_url !== node.baseUrl ||
          (previous.model.extra_json?.auth_mode ??
            defaultAuthMode(previous.model.pi_api)) !== authMode);
      if (!secretValue && previous?.hasSecret && connectionChanged) {
        throw new ModelConfigurationError(
          '更换接口协议、地址或认证方式时，请填写新的 API 密钥',
        );
      }
      const previousKey = previous?.model.api_key_secret_key;
      const secretKey =
        previousKey && !(secretValue && previousKey === 'runtime:' + id)
          ? previousKey
          : 'official-model:' + id + ':secret';
      if (secretValue) {
        await client.query(
          `INSERT INTO system_secrets (key, secret_value, updated_by, updated_at)
           VALUES ($1, $2, $3, NOW()) ON CONFLICT (key) DO UPDATE SET
           secret_value = EXCLUDED.secret_value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
          [secretKey, secretValue, input.actor ?? 'admin'],
        );
      }
      const extraJson = {
        ...previous?.model.extra_json,
        auth_mode: authMode,
        context_window_tokens: node.contextWindowTokens,
      };
      await client.query(
        `INSERT INTO official_model_configs (
           id, model_key, pi_api, display_name, enabled, priority, base_url, model_name,
           api_key_secret_key, input_token_price_per_million_coins,
           output_token_price_per_million_coins, extra_json, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,0,$6,$7,$8,$9,$10,$11,NOW(),NOW())
         ON CONFLICT (id) DO UPDATE SET pi_api=EXCLUDED.pi_api, display_name=EXCLUDED.display_name,
           enabled=EXCLUDED.enabled, base_url=EXCLUDED.base_url, model_name=EXCLUDED.model_name,
           api_key_secret_key=EXCLUDED.api_key_secret_key, extra_json=EXCLUDED.extra_json, updated_at=NOW()`,
        [
          id,
          previous?.model.model_key ?? `pool-node-${id}`,
          node.piApi,
          node.displayName,
          node.enabled,
          node.baseUrl,
          node.modelName,
          secretKey,
          input.inputTokenPricePerMillionCoins,
          input.outputTokenPricePerMillionCoins,
          JSON.stringify(extraJson),
        ],
      );
      // Unit costs belong to a particular provider and model. Usage already
      // recorded has its own rate snapshot and is never repriced.
      if (
        previous &&
        (connectionChanged || previous.model.model_name !== node.modelName)
      ) {
        await client.query('DELETE FROM provider_rates WHERE model_id=$1', [
          id,
        ]);
      }
      const resetHealth = Boolean(
        secretValue ||
        connectionChanged ||
        (previous &&
          (previous.model.model_name !== node.modelName ||
            previous.model.enabled !== node.enabled ||
            previous.model.extra_json?.context_window_tokens !==
              node.contextWindowTokens)),
      );
      await client.query(
        `INSERT INTO official_model_pool_nodes (model_config_id, weight,pool_id) VALUES ($1,$2,$4)
         ON CONFLICT (model_config_id) DO UPDATE SET weight=EXCLUDED.weight,
           revision=official_model_pool_nodes.revision + CASE WHEN $3 THEN 1 ELSE 0 END,
           health_generation=official_model_pool_nodes.health_generation + CASE WHEN $3 THEN 1 ELSE 0 END,
           failure_count=CASE WHEN $3 THEN 0 ELSE official_model_pool_nodes.failure_count END,
           cooldown_until=CASE WHEN $3 THEN NULL ELSE official_model_pool_nodes.cooldown_until END,
           cooldown_reason=CASE WHEN $3 THEN NULL ELSE official_model_pool_nodes.cooldown_reason END,
           probe_until=CASE WHEN $3 THEN NULL ELSE official_model_pool_nodes.probe_until END,
           probe_token=CASE WHEN $3 THEN NULL ELSE official_model_pool_nodes.probe_token END`,
        [id, node.weight, resetHealth, poolId],
      );
    }
    await client.query(
      'UPDATE official_model_pool_settings SET primary_node_id=$2 WHERE id=$1',
      [poolId, primaryNodeId],
    );
    // Historical model rows and their credential references remain available to billing records.
    await client.query(
      'DELETE FROM official_model_pool_nodes WHERE pool_id=$2 AND NOT (model_config_id = ANY($1::text[]))',
      [retainedIds, poolId],
    );
    await client.query(
      `UPDATE official_model_pool_settings SET display_name=$1, thinking_level=$2,
         input_token_price_per_million_coins=$3, output_token_price_per_million_coins=$4,
         primary_node_id=$5, updated_at=NOW(),revision=revision+1,enabled=$7,benefit_policy=$8
       WHERE id=$6`,
      [
        input.displayName,
        input.thinkingLevel,
        input.inputTokenPricePerMillionCoins,
        input.outputTokenPricePerMillionCoins,
        primaryNodeId,
        poolId,
        true,
        null,
      ],
    );
    const updated = await readPlatformModelSettings(
      client,
      false,
      input.poolKey,
      credentials,
    );
    await client.query('COMMIT');
    return updated;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function createConfigAuditLog(input: {
  id: string;
  actorUserId?: string | null;
  action: string;
  targetType: string;
  targetKey: string;
  before?: unknown;
  after?: unknown;
}): Promise<void> {
  await getDbPool().query(
    `INSERT INTO config_audit_logs
       (
         id, actor_user_id, action, target_type, target_key,
         before_json, after_json, created_at
       )
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
    [
      input.id,
      input.actorUserId ?? null,
      input.action,
      input.targetType,
      input.targetKey,
      input.before === undefined ? null : JSON.stringify(input.before),
      input.after === undefined ? null : JSON.stringify(input.after),
    ],
  );
}
