import type {
  AdminModelSettingsUpdate,
  AdminSystemConfigOverview,
} from '@/lib/admin-api';

export type NodeInput = AdminModelSettingsUpdate['nodes'][number];
export const levels = {
  off: '关闭',
  minimal: '最低',
  low: '低',
  medium: '中等',
  high: '高',
  xhigh: '最高',
};
export const protocols = {
  'anthropic-messages': 'Anthropic Messages',
  'openai-completions': 'OpenAI Chat',
  'openai-responses': 'OpenAI Responses',
  'google-generative-ai': 'Gemini',
};

export function toDraft(
  s: AdminSystemConfigOverview,
): AdminModelSettingsUpdate {
  return {
    revision: s.revision,
    enabled: s.enabled,
    display_name: s.model.display_name,
    thinking_level: s.thinking_level,
    input_token_price_per_million_coins:
      s.model.input_token_price_per_million_coins,
    output_token_price_per_million_coins:
      s.model.output_token_price_per_million_coins,
    nodes: s.nodes.map((n) => ({
      id: n.id,
      display_name: n.display_name,
      model_name: n.model_name,
      enabled: n.enabled,
      weight: n.weight,
      pi_api: n.pi_api,
      auth_mode: n.auth_mode,
      base_url: n.base_url,
      context_window_tokens: n.context_window_tokens,
    })),
  };
}
export function allocation(nodes: NodeInput[]) {
  const total = nodes.reduce((sum, n) => sum + (n.enabled ? n.weight : 0), 0);
  return nodes.map((n) => (total && n.enabled ? (100 * n.weight) / total : 0));
}
export function estimateCharge(
  pool: AdminSystemConfigOverview['model'],
  input: number,
  output: number,
) {
  const sum =
    (input * pool.input_token_price_per_million_coins) / 1e6 +
    (output * pool.output_token_price_per_million_coins) / 1e6;
  return Math.round(sum * 100) / 100;
}
export function statusLabel(n: AdminSystemConfigOverview['nodes'][number]) {
  if (!n.enabled) return '已停用';
  if (!n.has_secret) return '未配置密钥';
  if (n.cooldown_until)
    return Date.parse(n.cooldown_until) > Date.now() ? '冷却中' : '等待恢复';
  return '可用';
}
