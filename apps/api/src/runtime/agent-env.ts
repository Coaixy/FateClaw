import { DATABASE_URL, REDIS_URL, TIMEZONE } from '#infrastructure/config';
import { getUserByAccountId, getUserById } from '#infrastructure/db';
import { pickSystemEnv } from '#infrastructure/process-env';
import { runtimeIpcKey } from './ipc-security.js';
import { getUserIdFromWebChatRuntimeId } from '#modules/chat/web-chat-runtime';
import { resolveProjectRoot } from '#infrastructure/project-root';

export interface AgentEnv {
  FATECLAW_ACCOUNT_ID: string;
  FATECLAW_USER_ID: string;
  FATECLAW_IPC_KEY: string;

  TZ: string;
  FATECLAW_TIMEZONE: string;
  FATECLAW_PI_SESSION_DIR?: string;
  FATECLAW_LOCAL_AGENT_RUNTIME: '1';
  FATECLAW_AGENT_PARENT_PID: string;
  FATECLAW_PROJECT_ROOT: string;

  REDIS_URL?: string;
  DATABASE_URL?: string;

  PATH?: string;
  Path?: string;
  HOME?: string;
  USERPROFILE?: string;
  SystemRoot?: string;
  WINDIR?: string;
  TEMP?: string;
  TMP?: string;
  ComSpec?: string;
  NODE_ENV?: string;
}

export async function buildAgentEnv(accountId: string): Promise<AgentEnv> {
  const webUserId = getUserIdFromWebChatRuntimeId(accountId);
  const user = webUserId
    ? await getUserById(webUserId)
    : await getUserByAccountId(accountId);
  const systemEnv = pickSystemEnv();

  const env: AgentEnv = {
    ...systemEnv,
    FATECLAW_ACCOUNT_ID: accountId,
    FATECLAW_USER_ID: user?.id ?? '',
    FATECLAW_IPC_KEY: runtimeIpcKey(accountId),

    TZ: TIMEZONE,
    FATECLAW_TIMEZONE: TIMEZONE,
    FATECLAW_PI_SESSION_DIR: process.env.FATECLAW_PI_SESSION_DIR || undefined,
    FATECLAW_LOCAL_AGENT_RUNTIME: '1',
    FATECLAW_AGENT_PARENT_PID: String(process.pid),
    FATECLAW_PROJECT_ROOT: resolveProjectRoot(),
    REDIS_URL: REDIS_URL || process.env.REDIS_URL || undefined,
    DATABASE_URL: DATABASE_URL || process.env.DATABASE_URL || undefined,

    NODE_ENV: process.env.NODE_ENV,
  };

  return env;
}

export function agentEnvToRecord(env: AgentEnv): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && value !== null) {
      result[key] = String(value);
    }
  }
  return result;
}
