export interface AgentContext {
  accountId: string;
  userId: string;
  timezone: string;
}

let _ctx: AgentContext | null = null;

function requireEnv(key: string): string {
  const value = process.env[key]?.trim();
  if (!value) {
    throw new Error(`缺少环境变量 ${key}`);
  }
  return value;
}

export function initContext(): AgentContext {
  _ctx = {
    accountId: requireEnv('FATECLAW_ACCOUNT_ID'),
    userId: process.env.FATECLAW_USER_ID?.trim() || '',
    timezone:
      process.env.FATECLAW_TIMEZONE || process.env.TZ || 'Asia/Shanghai',
  };
  return _ctx;
}

export function getContext(): AgentContext {
  if (!_ctx) {
    throw new Error('AgentContext 未初始化，请先调用 initContext()');
  }
  return _ctx;
}
