export class InvalidAiChatPayloadError extends Error {}

export class AgentReadyTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`本地 agent 进程 ${timeoutMs}ms 内未上报就绪`);
  }
}
