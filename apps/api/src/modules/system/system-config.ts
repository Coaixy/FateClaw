import { preflightModels } from './model-preflight.js';
import {
  getPlatformModelSettings,
  getPlatformModelRuntimeSettings,
  savePlatformModelConfig,
} from '#infrastructure/db';
import {
  ModelConfigurationError,
  type PlatformModelSettings,
  type PlatformModelRuntimeSettings,
} from '#infrastructure/repositories/config-repository';
import { getDefaultMaxOutputTokens } from '#shared/output-token-policy';
import {
  normalizeConfiguredContextWindowTokens,
  resolveContextWindow,
} from '#shared/model-context-window';
import type {
  ModelProviderType,
  OfficialModelConfig,
  PiThinkingLevel,
} from '#shared/types';
import { PI_THINKING_LEVELS } from '#shared/types';
import type {
  AdminModelSettingsOverviewDto,
  AdminModelSettingsUpdateDto,
  RuntimeModelPoolNode,
  ModelAuthModeDto,
  ModelSettingsOverviewDto,
  OfficialModelDto,
} from '@fateclaw/contracts/model-settings';

type RuntimeSecretSource = 'database' | 'missing';
export class ModelUnavailableError extends Error {
  readonly code = 'MODEL_UNAVAILABLE';
}
export type ProviderAuthMode = ModelAuthModeDto;
export const DEFAULT_PI_THINKING_LEVEL: PiThinkingLevel = 'medium';

export interface EffectiveLlmRuntimeConfig {
  poolKey?: 'official';
  poolRevision?: number;
  source: 'official';
  billingMode: 'metered';
  modelConfigId: string;
  providerKey: string;
  piApi: ModelProviderType;
  displayName: string;
  authMode: ProviderAuthMode;
  secret: string;
  secretSource: RuntimeSecretSource;
  baseUrl: string | null;
  model: string;
  contextWindowTokens: number;
  maxOutputTokens: number;
  thinkingLevel: PiThinkingLevel;
  inputTokenPricePerMillionCoins: number;
  outputTokenPricePerMillionCoins: number;
  poolNodes?: RuntimeModelPoolNode[];
}

function normalizeThinkingLevel(value: unknown): PiThinkingLevel {
  return PI_THINKING_LEVELS.includes(value as PiThinkingLevel)
    ? (value as PiThinkingLevel)
    : DEFAULT_PI_THINKING_LEVEL;
}

function normalizeAuthMode(model: OfficialModelConfig): ProviderAuthMode {
  const value = model.extra_json?.auth_mode;
  if (model.pi_api === 'anthropic-messages') {
    return value === 'claude_code_oauth_token' ? value : 'anthropic_api_key';
  }
  return model.pi_api === 'google-generative-ai'
    ? 'gemini_api_key'
    : 'openai_api_key';
}

function modelContextWindow(model: OfficialModelConfig): number | null {
  return normalizeConfiguredContextWindowTokens(
    model.extra_json?.context_window_tokens,
    model.display_name,
  );
}

function configuredNodes(settings: PlatformModelSettings) {
  if (settings.pool.enabled === false) return [];
  return settings.nodes.filter(
    ({ model, hasSecret }) =>
      model.enabled &&
      model.model_name.trim() &&
      hasSecret &&
      model.api_key_secret_key,
  );
}

export async function listServiceStatusNodes(poolKey: 'official') {
  const settings = await getPlatformModelSettings(poolKey);
  return configuredNodes(settings).map(({ model: { pi_api, base_url } }) => ({
    pi_api,
    base_url,
  }));
}

function nodeContextWindow(model: OfficialModelConfig): number {
  return resolveContextWindow({
    model: model.model_name,
    configured: modelContextWindow(model),
  });
}

function publicPoolModel(settings: PlatformModelSettings): OfficialModelDto {
  const nodes = configuredNodes(settings);
  return {
    id: settings.pool.public_model_id,
    model_key: settings.pool.model_key,
    display_name: settings.pool.display_name,
    description: '由平台统一调度可用模型节点，按公开 Token 价格计费。',
    model_name: settings.pool.model_key,
    context_window_tokens: nodes.length
      ? Math.max(...nodes.map(({ model }) => nodeContextWindow(model)))
      : null,
    input_token_price_per_million_coins:
      settings.pool.input_token_price_per_million_coins,
    output_token_price_per_million_coins:
      settings.pool.output_token_price_per_million_coins,
    has_secret: nodes.length > 0,
  };
}

function adminOverview(
  settings: PlatformModelSettings,
): AdminModelSettingsOverviewDto {
  return {
    revision: settings.pool.revision,
    enabled: settings.pool.enabled,
    model: publicPoolModel(settings),
    thinking_level: normalizeThinkingLevel(settings.pool.thinking_level),
    nodes: settings.nodes.map(
      ({ model, weight, hasSecret, failureCount, cooldownUntil }) => ({
        id: model.id,
        is_primary: model.id === settings.pool.primary_node_id,
        display_name: model.display_name,
        model_name: model.model_name,
        pi_api: model.pi_api,
        base_url: model.base_url,
        auth_mode: normalizeAuthMode(model),
        context_window_tokens: modelContextWindow(model),
        enabled: model.enabled,
        weight,
        has_secret: hasSecret,
        failure_count: failureCount,
        cooldown_until: cooldownUntil,
        updated_at: model.updated_at,
      }),
    ),
  };
}

function resolvePlatformRuntime(
  settings: PlatformModelRuntimeSettings,
  poolKey: 'official' = 'official',
): EffectiveLlmRuntimeConfig | null {
  const eligible = new Set(
    configuredNodes(settings).map((entry) => entry.model.id),
  );
  const nodes = settings.nodes.filter(
    ({ model, hasSecret, secretValue }) =>
      model.enabled &&
      model.model_name.trim() &&
      hasSecret &&
      model.api_key_secret_key &&
      secretValue &&
      eligible.has(model.id),
  );
  if (!nodes.length) return null;
  const first = nodes[0];
  const model = first.model;
  const contextWindowTokens = Math.max(
    ...nodes.map(({ model }) => nodeContextWindow(model)),
  );
  return {
    source: 'official',
    poolKey,
    poolRevision: settings.pool.revision,
    billingMode: 'metered',
    modelConfigId: settings.pool.public_model_id,
    providerKey: settings.pool.model_key,
    piApi: model.pi_api,
    displayName: settings.pool.display_name,
    authMode: normalizeAuthMode(model),
    secret: first.secretValue!,
    secretSource: 'database',
    baseUrl: model.base_url,
    model: model.model_name.trim(),
    contextWindowTokens,
    maxOutputTokens: Math.max(
      ...nodes.map(({ model }) =>
        getDefaultMaxOutputTokens(model.model_name, nodeContextWindow(model)),
      ),
    ),
    thinkingLevel: normalizeThinkingLevel(settings.pool.thinking_level),
    inputTokenPricePerMillionCoins:
      settings.pool.input_token_price_per_million_coins,
    outputTokenPricePerMillionCoins:
      settings.pool.output_token_price_per_million_coins,
    poolNodes: nodes.map(({ model, weight, revision, secretValue }) => ({
      contextWindowTokens: nodeContextWindow(model),
      maxOutputTokens: getDefaultMaxOutputTokens(
        model.model_name,
        nodeContextWindow(model),
      ),
      modelConfigId: model.id,
      revision,
      weight,
      piApi: model.pi_api,
      model: model.model_name.trim(),
      providerKey: model.model_key,
      authMode: normalizeAuthMode(model),
      apiKey: secretValue!,
      baseUrl: model.base_url ?? undefined,
      poolKey,
    })),
  };
}

export async function resolveOfficialLlmRuntime(): Promise<EffectiveLlmRuntimeConfig | null> {
  return resolvePlatformRuntime(await getPlatformModelRuntimeSettings());
}

export async function resolveUserLlmRuntime(
  _userId: string,
): Promise<EffectiveLlmRuntimeConfig> {
  const runtime = await resolveOfficialLlmRuntime();
  if (!runtime)
    throw new ModelUnavailableError('对话服务暂不可用，请稍后重试。');
  return runtime;
}

export async function getSystemConfigOverview(): Promise<AdminModelSettingsOverviewDto> {
  return adminOverview(await getPlatformModelSettings());
}

export async function getUserModelSettingsOverview(
  _userId?: string,
): Promise<ModelSettingsOverviewDto> {
  const settings = await getPlatformModelSettings();
  return {
    model: configuredNodes(settings).length ? publicPoolModel(settings) : null,
  };
}

function normalizeOfficialBaseUrl(value: string | null): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  if (!URL.canParse(raw))
    throw new ModelConfigurationError('请输入有效的接口地址');
  const url = new URL(raw);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new ModelConfigurationError(
      '接口地址仅支持 HTTP 或 HTTPS，不能包含用户名、密码、查询参数或片段',
    );
  }
  return raw;
}

export async function saveOfficialModelSettings(
  input: AdminModelSettingsUpdateDto & { actor?: string },
): Promise<AdminModelSettingsOverviewDto> {
  // Check URL syntax first, then run all four request shapes on the server
  // even when a client bypasses the interactive preview.
  for (const node of input.nodes) normalizeOfficialBaseUrl(node.base_url);
  const check = await preflightModels(input.nodes);
  if (!check.ok)
    throw new ModelConfigurationError(
      '没有可容纳以下场景的启用节点，请增大上下文窗口或精简指令。' +
        check.checks
          .filter((c) => !c.ok)
          .map((c) => c.label)
          .join('、'),
    );
  const updated = await savePlatformModelConfig({
    poolKey: 'official',
    revision: input.revision,
    ...(input.primary_node_id ? { primaryNodeId: input.primary_node_id } : {}),
    enabled: input.enabled,
    displayName: input.display_name.trim(),
    thinkingLevel: input.thinking_level,
    inputTokenPricePerMillionCoins: input.input_token_price_per_million_coins,
    outputTokenPricePerMillionCoins: input.output_token_price_per_million_coins,
    nodes: input.nodes.map((node) => ({
      id: node.id,
      displayName: node.display_name.trim(),
      piApi: node.pi_api,
      baseUrl: normalizeOfficialBaseUrl(node.base_url),
      modelName: node.model_name.trim(),
      secretValue: node.api_key,
      authMode: node.auth_mode,
      contextWindowTokens: normalizeConfiguredContextWindowTokens(
        node.context_window_tokens,
        node.display_name,
      ),
      enabled: node.enabled,
      weight: node.weight,
    })),
    actor: input.actor,
  });
  return adminOverview(updated);
}
