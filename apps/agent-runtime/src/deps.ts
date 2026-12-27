import {
  querySoulEditEnabled,
  querySoulContent,
  updateSoulContentDb,
  type SoulRequestContext,
} from './agent-db.js';

/**
 * 用户 Soul 读写存储。
 *
 * 参数：
 * - accountId：当前 agent-runtime 账号 ID。
 *
 * Returns the canonical Soul; update returns false on a stale hash or missing target.
 * 注意：实现层负责处理 web:{userId} 和微信账号的归属映射。
 */
export interface SoulStore {
  read(accountId: string, request?: SoulRequestContext): Promise<string>;
  canEdit(accountId: string): Promise<boolean>;
  update(
    accountId: string,
    content: string,
    expectedHash: string,
    request?: SoulRequestContext,
  ): Promise<boolean>;
}

/**
 * 单次 Agent Runtime 请求依赖集合。
 *
 * 注意：这些依赖是运行时边界，测试可注入替身；生产默认实现直连数据库。
 */
export interface AgentRuntimeDeps {
  soulStore: SoulStore;
}

const defaultAgentRuntimeDeps: AgentRuntimeDeps = {
  soulStore: {
    read(accountId, request) {
      return querySoulContent(accountId, request);
    },
    canEdit(accountId) {
      return querySoulEditEnabled(accountId);
    },
    update(accountId, content, expectedHash, request) {
      return updateSoulContentDb(accountId, content, expectedHash, request);
    },
  },
};

export function bindSoulStoreToRequest(
  store: SoulStore,
  request: SoulRequestContext,
): SoulStore {
  return {
    read: (accountId) => store.read(accountId, request),
    canEdit: (accountId) => store.canEdit(accountId),
    update: (accountId, content, expectedHash) =>
      store.update(accountId, content, expectedHash, request),
  };
}

/**
 * 获取生产默认 Agent Runtime 依赖。
 *
 * @returns 默认依赖集合。
 * @remarks 默认实现会直连数据库读取 Soul。
 */
export function getDefaultAgentRuntimeDeps(): AgentRuntimeDeps {
  return defaultAgentRuntimeDeps;
}
