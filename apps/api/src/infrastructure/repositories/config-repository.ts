import { transaction } from '#infrastructure/transaction';
import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import type {
  ModelProviderType,
  OfficialModelConfig,
  PiThinkingLevel,
} from '#shared/types';
import { getDbPool, type DbQueryable } from '#infrastructure/db-pool';
import type { ModelAuthModeDto } from '@fateclaw/contracts/model-settings';

export class ModelConfigurationError extends Error {
  readonly statusCode = 400;
}

export interface PlatformModelPool {
  enabled: boolean;
  revision: number;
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
  nodeId?: string,
): Promise<PlatformModelRuntimeSettings> {
  const { rows } = await db.query<PlatformModelRuntimeSettings>(
    `SELECT to_jsonb(pool) AS pool, COALESCE((
       SELECT jsonb_agg(jsonb_build_object(
         'model', to_jsonb(model), 'weight', model.weight, 'revision', model.revision,
         'failureCount', model.failure_count, 'cooldownUntil', model.cooldown_until,
         ${includeCredential ? "'secretValue', (SELECT secret_value FROM model_credentials WHERE model_id = model.id)," : ''}
         'hasSecret', EXISTS (SELECT 1 FROM model_credentials
           WHERE model_id = model.id AND secret_value <> '')
       ) ORDER BY (model.id = pool.primary_node_id) DESC, model.created_at, model.id)
       FROM model_nodes model
       ${nodeId !== undefined ? 'WHERE model.id=$2' : ''}
     ), '[]'::jsonb) AS nodes
     FROM model_service pool WHERE pool.id = $1`,
    ['default', ...(nodeId !== undefined ? [nodeId] : [])],
  );
  if (!rows[0]) throw new Error('Model service is not initialized');
  const settings = rows[0];
  return settings;
}

export function getPlatformModelSettings(): Promise<PlatformModelSettings> {
  return readPlatformModelSettings(getDbPool(), false);
}

export function getPlatformModelRuntimeSettings(): Promise<PlatformModelRuntimeSettings> {
  return readPlatformModelSettings(getDbPool(), true);
}

export async function getAdminModelKey(id: string) {
  const { pool, nodes } = await readPlatformModelSettings(
    getDbPool(),
    true,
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
  revision: number;
  enabled: boolean;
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
  return transaction((db) => writeModelConfig(db, input));
}

async function writeModelConfig(
  client: PoolClient,
  input: PlatformModelConfigInput,
): Promise<PlatformModelSettings> {
  const poolId = 'default';
  await client.query('SELECT id FROM model_service WHERE id = $1 FOR UPDATE', [
    poolId,
  ]);
  const current = await readPlatformModelSettings(client, false);
  if (input.revision !== current.pool.revision)
    throw new ModelConfigurationError('配置已更新，请刷新后重新编辑');
  if (
    ![
      input.inputTokenPricePerMillionCoins,
      input.outputTokenPricePerMillionCoins,
    ].every((n) => Number.isInteger(n) && n > 0 && n <= 1_000_000)
  )
    throw new ModelConfigurationError(
      '对话输入和输出单价都必须在 1 至 1000000 之间',
    );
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
    throw new ModelConfigurationError('主节点必须保留，可以编辑配置，不能删除');
  }
  let primaryNodeId = input.primaryNodeId ?? current.pool.primary_node_id;
  if (
    primaryNodeId &&
    !input.nodes.some((node) => node.id === primaryNodeId && node.enabled)
  )
    throw new ModelConfigurationError('请先将其他启用中的模型设为主节点');
  const retainedIds: string[] = [];
  for (const node of input.nodes) {
    const previous = current.nodes.find((entry) => entry.model.id === node.id);
    if (node.id && !previous)
      throw new ModelConfigurationError('模型节点不存在，请刷新后重试');
    const id = previous?.model.id ?? randomUUID();
    if (retainedIds.includes(id))
      throw new ModelConfigurationError('模型节点不能重复');
    retainedIds.push(id);
    if (node.enabled) primaryNodeId ??= id;
    const secretValue = node.secretValue?.trim();
    if (node.enabled && !secretValue && !previous?.hasSecret) {
      throw new ModelConfigurationError('启用模型节点前，请先配置 API 密钥');
    }
    const authMode =
      node.authMode ??
      (previous?.model.pi_api === node.piApi
        ? previous.model.auth_mode
        : undefined) ??
      defaultAuthMode(node.piApi);
    const connectionChanged =
      previous &&
      (previous.model.pi_api !== node.piApi ||
        previous.model.base_url !== node.baseUrl ||
        previous.model.auth_mode !== authMode);
    if (!secretValue && previous?.hasSecret && connectionChanged) {
      throw new ModelConfigurationError(
        '更换接口协议、地址或认证方式时，请填写新的 API 密钥',
      );
    }
    if (
      previous &&
      (connectionChanged || previous.model.model_name !== node.modelName)
    )
      await client.query('DELETE FROM provider_rates WHERE model_id=$1', [id]);
    const resetHealth = Boolean(
      secretValue ||
      connectionChanged ||
      (previous &&
        (previous.model.model_name !== node.modelName ||
          previous.model.enabled !== node.enabled ||
          previous.model.context_window_tokens !== node.contextWindowTokens)),
    );
    await client.query(
      `INSERT INTO model_nodes AS stored
         (id,model_key,pi_api,display_name,enabled,base_url,model_name,auth_mode,context_window_tokens,weight)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (id) DO UPDATE SET
        pi_api=excluded.pi_api,display_name=excluded.display_name,enabled=excluded.enabled,
        base_url=excluded.base_url,model_name=excluded.model_name,auth_mode=excluded.auth_mode,
        context_window_tokens=excluded.context_window_tokens,weight=excluded.weight,updated_at=now(),
        revision=stored.revision+CASE WHEN $11 THEN 1 ELSE 0 END,
        health_generation=stored.health_generation+CASE WHEN $11 THEN 1 ELSE 0 END,
        failure_count=CASE WHEN $11 THEN 0 ELSE stored.failure_count END,
        cooldown_until=CASE WHEN $11 THEN NULL ELSE stored.cooldown_until END,
        probe_until=CASE WHEN $11 THEN NULL ELSE stored.probe_until END,
        probe_token=CASE WHEN $11 THEN NULL ELSE stored.probe_token END`,
      [
        id,
        previous?.model.model_key ?? 'node-' + id,
        node.piApi,
        node.displayName,
        node.enabled,
        node.baseUrl,
        node.modelName,
        authMode,
        node.contextWindowTokens,
        node.weight,
        resetHealth,
      ],
    );
    if (secretValue)
      await client.query(
        `INSERT INTO model_credentials(model_id,secret_value,updated_by) VALUES ($1,$2,$3)
       ON CONFLICT(model_id) DO UPDATE SET secret_value=excluded.secret_value,updated_by=excluded.updated_by,updated_at=now()`,
        [id, secretValue, input.actor ?? 'admin'],
      );
  }
  await client.query(
    `UPDATE model_service SET display_name=$1, thinking_level=$2,
         input_token_price_per_million_coins=$3, output_token_price_per_million_coins=$4,
         primary_node_id=$5, updated_at=NOW(),revision=revision+1,enabled=$7
       WHERE id=$6`,
    [
      input.displayName,
      input.thinkingLevel,
      input.inputTokenPricePerMillionCoins,
      input.outputTokenPricePerMillionCoins,
      primaryNodeId,
      poolId,
      input.enabled,
    ],
  );
  await client.query(
    `WITH removed AS (DELETE FROM model_nodes WHERE NOT(id=ANY($1::text[])) RETURNING id)
    DELETE FROM provider_rates WHERE model_id IN (SELECT id FROM removed)`,
    [retainedIds],
  );
  const updated = await readPlatformModelSettings(client, false);

  return updated;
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
