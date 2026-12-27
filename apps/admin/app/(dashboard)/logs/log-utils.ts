import type { ConversationLogSummary } from '@/lib/admin-api';
export function formatTime(iso: string) {
  return new Date(iso).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function tokenLabel(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function logPreview(value: string | null, limit: number) {
  if (!value) return '';
  const plain = value
    .replace(/📥[^\n]*Finished\s*$/i, '')
    .replace(/```visualization[\s\S]*?(?:```|$)/gi, '[图表]')
    .replace(/^(?:#{1,6}|>)\s+/gm, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const characters = Array.from(plain);
  if (characters.length > limit)
    return characters.slice(0, limit).join('') + '…';
  return plain && Array.from(value).length >= limit ? plain + '…' : plain;
}

export function chargeLabel(
  log: Pick<
    ConversationLogSummary,
    'charge_waived' | 'charged_coins' | 'charge_state'
  >,
) {
  if (log.charge_waived) return '已免扣费';
  if (log.charge_state === 'pending') return '待结算';
  if (log.charged_coins == null) return '未记录';
  if (log.charged_coins === 0) return '未扣费';
  return (
    log.charged_coins.toLocaleString('zh-CN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) + ' 积分'
  );
}

export function durationLabel(ms: number | null) {
  if (ms == null) return '耗时未知';
  if (ms < 1000) return Math.round(ms) + ' 毫秒';
  if (ms < 60000) return (ms / 1000).toFixed(1) + ' 秒';
  return (
    Math.floor(ms / 60000) + ' 分 ' + Math.floor((ms % 60000) / 1000) + ' 秒'
  );
}

const failures: Record<string, string> = {
  authentication: '凭据无效',
  permission: '访问受限',
  quota: '额度不足',
  rate_limit: '调用限流',
  shared_pool_rate_limit: '共享限流',
  not_found: '模型未找到',
  timeout: '响应超时',
  overloaded: '节点繁忙',
  unavailable: '服务异常',
  network: '连接失败',
  context: '上下文过长',
  content_filter: '内容拦截',
  invalid_request: '请求不兼容',
  empty_response: '空回复',
  interrupted: '回复中断',
};
export function attemptLabel(status: string, failure?: string | null) {
  if (status === 'failure')
    return failure && Object.hasOwn(failures, failure)
      ? failures[failure]
      : '调用失败';
  const labels: Record<string, string> = {
    success: '成功',
    cancelled: '已停止',
    release: '已结束',
    historical: '历史记录',
    unknown: '待核对',
    completed: '已完成',
    dispatching: '处理中',
  };
  return Object.hasOwn(labels, status) ? labels[status] : '待核对';
}
