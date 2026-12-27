import type { ModelFailureKind } from '@fateclaw/contracts/model-settings';
import {
  CHART_CONFLICT_MESSAGE,
  INVALID_OUTPUT_MESSAGE,
} from '@fateclaw/contracts/chat';

export const failureMessages = {
  interrupted: '这次解读中途断开，已保存的盘面仍可使用。本次不扣积分。',
  timeout: '等待模型回复超时，请稍后重试。本次不扣积分。',
  unavailable:
    '模型暂时不可用，请稍后重试。若多次失败请联系管理员。本次不扣积分。',
  withdrawn: '这次对话使用的资料或设置已更新，请重新提问。本次不扣积分。',
  context_limit:
    '本轮材料超出模型上下文容量，请精简内容或另开对话。本次不扣积分。',
  insufficient_balance:
    '当前可用积分不足以完成本轮解读，请查看余额与待结算费用。本次不扣积分。',
  charge_limit:
    '本轮预计用量超过你设置的单轮上限。请缩短问题或调整费用上限后再试。本次不扣积分。',
  model_busy: '模型正在处理较多请求，请稍后重试。本次不扣积分。',
  model_network:
    '与模型服务的网络连接中断，请稍后沿用原问题重试。本次不扣积分。',
  model_parameters:
    '模型服务不支持当前请求参数，请联系管理员检查模型配置。本次不扣积分。',
  model_config:
    '模型通道暂时不可用，请联系管理员检查配置或服务额度。本次不扣积分。',
  model_filter: '模型无法回答当前内容，请调整问题后再试。本次不扣积分。',
  invalid_chart: '这次没有生成新盘，请检查排盘信息后再试。本次不扣积分。',
  invalid_output: INVALID_OUTPUT_MESSAGE,
  fact_conflict: CHART_CONFLICT_MESSAGE,
  user_stop: '已停止回复。',
} as const;
export type FailureReason = Exclude<keyof typeof failureMessages, 'user_stop'>;

// Never copy provider messages, endpoint names or upstream billing details to users.
const publicReasons: Record<ModelFailureKind, FailureReason> = {
  authentication: 'model_config',
  permission: 'model_config',
  quota: 'model_config',
  not_found: 'model_config',
  shared_pool_rate_limit: 'model_busy',
  rate_limit: 'model_busy',
  overloaded: 'model_busy',
  timeout: 'timeout',
  unavailable: 'unavailable',
  pool_unavailable: 'unavailable',
  internal: 'unavailable',
  unknown: 'unavailable',
  network: 'model_network',
  context: 'context_limit',
  invalid_request: 'model_parameters',
  interrupted: 'interrupted',
  empty_response: 'invalid_output',
  content_filter: 'model_filter',
};
export const modelReason = (kind: ModelFailureKind): FailureReason =>
  Object.hasOwn(publicReasons, kind) ? publicReasons[kind] : 'unavailable';

export class TurnRejected extends Error {
  constructor(readonly reason: FailureReason) {
    super(failureMessages[reason]);
  }
}
