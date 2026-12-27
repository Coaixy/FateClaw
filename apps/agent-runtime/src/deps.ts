import {
  querySoulEditEnabled,
  querySoulContent,
  updateSoulContentDb,
  type SoulRequestContext,
} from './agent-db.js';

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

export function getDefaultAgentRuntimeDeps(): AgentRuntimeDeps {
  return defaultAgentRuntimeDeps;
}
