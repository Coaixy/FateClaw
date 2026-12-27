import {
  agentResultQueue,
  AGENT_MAX_DURATION_MS,
  AGENT_STALL_MS,
} from '@fateclaw/contracts/agent';
import {
  claimDurableExecution,
  deliverDurableResult,
  startDurableExecutionHeartbeat,
} from './durable-execution.js';
import { encodeAgentIpc } from './ipc-security.js';
import { log } from './io.js';
import { getRedis } from './redis.js';
import { executeContainerInput } from './request-boundary.js';
import {
  createRequestScope,
  getLastRequestActivityAt,
  listScopedTraceEvents,
  setRequestId,
  type RequestScope,
} from './request-scope.js';
import type {
  InboxRequest,
  LlmRuntimeSnapshot,
  OutboxResponse,
} from './types.js';
import type { SessionControls } from './inbox-cancellation.js';

export interface InboxRequestState {
  activeSessions: Map<string, SessionControls>;
  pendingCancelRequests: Map<string, number>;
  activeRequests: Map<string, { request: InboxRequest; scope: RequestScope }>;
}

const WATCHDOG_CHECK_INTERVAL_MS = 1_000;

type RequestWatchdogResult = 'stall_timeout' | 'max_duration';

class AgentRequestTimeoutError extends Error {
  readonly publicErrorText = '这次处理超时了，请稍后再试。';
  readonly publicReasonCode = 'agent_timeout' as const;
}

function createRequestWatchdog(
  scope: RequestScope,
  startedAtMs = Date.now(),
): { promise: Promise<RequestWatchdogResult>; stop: () => void } {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const promise = new Promise<RequestWatchdogResult>((resolve) => {
    const check = () => {
      if (stopped) return;
      const now = Date.now();
      if (now - startedAtMs >= AGENT_MAX_DURATION_MS) {
        stopped = true;
        resolve('max_duration');
        return;
      }
      if (now - getLastRequestActivityAt(scope) >= AGENT_STALL_MS) {
        stopped = true;
        resolve('stall_timeout');
        return;
      }
      timer = setTimeout(check, WATCHDOG_CHECK_INTERVAL_MS);
    };
    timer = setTimeout(check, WATCHDOG_CHECK_INTERVAL_MS);
  });

  return {
    promise,
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}

function isLlmRuntimeSnapshot(value: unknown): value is LlmRuntimeSnapshot {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<LlmRuntimeSnapshot>;
  return (
    (record.piApi === 'openai-completions' ||
      record.piApi === 'openai-responses' ||
      record.piApi === 'anthropic-messages' ||
      record.piApi === 'google-generative-ai') &&
    (record.source === 'custom' || record.source === 'official') &&
    (record.billingMode === 'none' || record.billingMode === 'metered') &&
    typeof record.modelConfigId === 'string' &&
    record.modelConfigId.trim().length > 0 &&
    typeof record.model === 'string' &&
    record.model.trim().length > 0 &&
    (record.contextWindowTokens === undefined ||
      (typeof record.contextWindowTokens === 'number' &&
        Number.isInteger(record.contextWindowTokens) &&
        record.contextWindowTokens > 0)) &&
    (record.maxOutputTokens === undefined ||
      (typeof record.maxOutputTokens === 'number' &&
        Number.isInteger(record.maxOutputTokens) &&
        record.maxOutputTokens > 0)) &&
    (record.thinkingLevel === undefined ||
      record.thinkingLevel === 'off' ||
      record.thinkingLevel === 'minimal' ||
      record.thinkingLevel === 'low' ||
      record.thinkingLevel === 'medium' ||
      record.thinkingLevel === 'high' ||
      record.thinkingLevel === 'xhigh') &&
    typeof record.apiKey === 'string' &&
    record.apiKey.trim().length > 0 &&
    typeof record.providerKey === 'string' &&
    record.providerKey.trim().length > 0 &&
    (record.authMode === 'openai_api_key' ||
      record.authMode === 'anthropic_api_key' ||
      record.authMode === 'claude_code_oauth_token' ||
      record.authMode === 'gemini_api_key') &&
    (record.baseUrl === undefined || typeof record.baseUrl === 'string') &&
    (record.poolNodes === undefined ||
      (record.source === 'official' &&
        Array.isArray(record.poolNodes) &&
        record.poolNodes.length > 0 &&
        record.poolNodes.length <= 20 &&
        new Set(record.poolNodes.map((node) => node?.modelConfigId)).size ===
          record.poolNodes.length &&
        record.poolNodes.every(
          (node) =>
            node &&
            Number.isInteger(node.weight) &&
            node.weight >= 1 &&
            node.weight <= 1000 &&
            Number.isInteger(node.revision) &&
            node.revision > 0 &&
            isLlmRuntimeSnapshot({ ...record, ...node, poolNodes: undefined }),
        )))
  );
}

function parseInboxRequest(raw: string): InboxRequest {
  const parsed = JSON.parse(raw) as Partial<InboxRequest>;

  if (
    (parsed.type !== 'chat' && parsed.type !== 'task') ||
    !parsed.requestId ||
    !parsed.accountId ||
    !parsed.userMessage ||
    !isLlmRuntimeSnapshot(parsed.llmRuntime)
  ) {
    throw new Error('无效的 inbox 请求');
  }

  return parsed as InboxRequest;
}

export function buildFatalOutboxResponse(
  kind: 'uncaughtException' | 'unhandledRejection',
  detail: string,
  request: InboxRequest,
  scope?: RequestScope,
): OutboxResponse {
  return {
    type: 'response',
    requestId: request.requestId,
    accountId: request.accountId,
    sessionId: request.sessionId,
    userMessageId: request.userMessageId,
    ownerUserId: request.ownerUserId,
    text: '这次没有完成，原因：处理进程发生了未捕获的异常。',
    status: 'error',
    error: `daemon 进程 ${kind}：${detail}`,
    publicErrorText:
      '这次没有完成，处理进程发生了未预期的错误，请重新发送试试。',
    publicReasonCode: 'daemon_fatal_error',
    timestamp: new Date().toISOString(),
    usage: scope?.partialUsage,
    metadata: {
      kind: 'final',
      turn_complete: true,
      ...(!scope?.partialUsage ? { synthetic_terminal: true } : {}),
    },
  };
}

export function pushEncryptedOutbox(queue: string, payload: string) {
  return getRedis().lpush(queue, encodeAgentIpc(queue, payload));
}

class MissingMemoryScopeError extends Error {
  readonly publicErrorText = '这条历史请求缺少身份信息，请重新发送消息。';
}

export async function processInboxMessage(
  accountId: string,
  raw: string,
  state: InboxRequestState,
): Promise<void> {
  const { activeSessions, pendingCancelRequests, activeRequests } = state;
  let request: InboxRequest | undefined;
  const requestScope = createRequestScope();
  let stopLease = () => {};
  let ownsExecution = false;
  let generatedResult = false;
  let executionEnded = false;

  try {
    request = parseInboxRequest(raw);

    if (request.accountId !== accountId) {
      throw new Error(
        `inbox 请求账号不匹配: expected=${accountId} actual=${request.accountId}`,
      );
    }

    if (!(await claimDurableExecution(request))) return;
    ownsExecution = true;
    if (!request.memoryScope)
      throw new MissingMemoryScopeError('Missing admitted memory identity');
    const { requestId } = request;
    stopLease = startDurableExecutionHeartbeat(request, () => {
      const controls = activeSessions.get(requestId);
      if (controls) void controls.abort().catch(() => {});
      else pendingCancelRequests.set(requestId, Date.now());
    });

    activeRequests.set(requestId, { request, scope: requestScope });

    setRequestId(requestScope, requestId);
    log(
      `正在处理收件箱请求 requestId=${request.requestId} type=${request.type} accountId=${request.accountId}${request.outboxQueue ? ` outboxQueue=${request.outboxQueue}` : ''}`,
    );

    let raced:
      Awaited<ReturnType<typeof executeContainerInput>> | RequestWatchdogResult;
    const watchdog = createRequestWatchdog(requestScope);
    try {
      raced = await Promise.race([
        executeContainerInput(
          {
            accountId,
            executionId: request.executionId,
            sessionId: request.sessionId,
            llmRuntime: {
              ...request.llmRuntime,
              usageRequestId: request.requestId,
            },
            userMessage: request.userMessage,
            inputKind: request.inputKind,
            pastedBoard: request.pastedBoard,
            sessionBoardContexts: request.sessionBoardContexts,
            memoryScope: request.memoryScope,
            piSessionBase: request.piSessionBase,
            acceptedAtMs: request.acceptedAtMs,
            history: request.history ?? [],
            userName: request.userName,
            assistantName: request.assistantName,
            personaPrompt: request.personaPrompt,
            capabilities: request.capabilities,
            outboxQueue: request.outboxQueue,
          },
          requestScope,
          undefined,
          {
            onSessionReady(sessionControls) {
              if (executionEnded) {
                void sessionControls.abort().catch(() => {});
                return;
              }
              activeSessions.set(requestId, sessionControls);
              if (pendingCancelRequests.delete(requestId)) {
                void sessionControls.abort().catch(() => {});
              }
            },
          },
        ),
        watchdog.promise,
      ]);
    } finally {
      watchdog.stop();
    }

    if (raced === 'stall_timeout' || raced === 'max_duration') {
      executionEnded = true;
      void activeSessions
        .get(request.requestId)
        ?.abort()
        .catch(() => {});
      const detail =
        raced === 'stall_timeout'
          ? `请求连续 ${Math.round(AGENT_STALL_MS / 1000)}s 无进展，判定处理停滞`
          : `请求总时长超过 ${Math.round(AGENT_MAX_DURATION_MS / 1000)}s`;
      throw new AgentRequestTimeoutError(detail);
    }
    const output = raced;

    const response: OutboxResponse = {
      type: 'response',
      requestId: request.requestId,
      accountId,
      sessionId: request.sessionId,
      userMessageId: request.userMessageId,
      ownerUserId: request.ownerUserId,
      text:
        output.status === 'success'
          ? output.result || ''
          : output.publicErrorText || '抱歉，AI 服务暂时不可用',
      status: output.status,
      error: output.error,
      publicErrorText: output.publicErrorText,
      publicReasonCode: output.publicReasonCode,
      timestamp: new Date().toISOString(),
      usage: output.usage,
      skillContext: output.skillContext,
      transcript: output.transcript,
      model: output.model,
      provider: output.provider,
      traceEvents: output.traceEvents,
      agentGraph: output.agentGraph,
      piSession: output.piSession,
      metadata: {
        kind: 'final',
        turn_complete: true,
      },
    };

    const outboxQueue =
      request.outboxQueue ?? agentResultQueue(request.accountId);
    generatedResult = true;
    await deliverDurableResult(request, response, pushEncryptedOutbox);

    log(
      `已完成收件箱请求 requestId=${request.requestId} status=${output.status} outbox=${outboxQueue}`,
    );
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    log(`处理收件箱消息失败: ${errorMessage}`);

    if (
      !generatedResult &&
      request?.requestId &&
      (!request.executionId || ownsExecution)
    ) {
      try {
        const traceEvents = listScopedTraceEvents(requestScope);
        const timeoutError =
          error instanceof AgentRequestTimeoutError ? error : undefined;
        const publicErrorText =
          timeoutError?.publicErrorText ??
          (error instanceof MissingMemoryScopeError
            ? error.publicErrorText
            : '这次没有完成，原因：处理收件箱请求失败。');
        const errorResponse: OutboxResponse = {
          type: 'response',
          requestId: request.requestId,
          accountId,
          sessionId: request.sessionId,
          userMessageId: request.userMessageId,
          ownerUserId: request.ownerUserId,
          text: publicErrorText,
          status: 'error',
          error: errorMessage,
          publicErrorText,
          publicReasonCode: timeoutError?.publicReasonCode ?? 'daemon_error',
          timestamp: new Date().toISOString(),
          model: request.llmRuntime.model,
          provider: request.llmRuntime.piApi,
          traceEvents: traceEvents.length > 0 ? traceEvents : undefined,
          usage: requestScope.partialUsage,
          metadata: {
            kind: 'final',
            turn_complete: true,
          },
        };
        await deliverDurableResult(request, errorResponse, pushEncryptedOutbox);
      } catch (pushError) {
        log(
          `推送错误响应失败: ${pushError instanceof Error ? pushError.message : String(pushError)}`,
        );
      }
    }
  } finally {
    executionEnded = true;
    stopLease();
    if (request?.requestId && ownsExecution) {
      activeSessions.delete(request.requestId);
      pendingCancelRequests.delete(request.requestId);
      activeRequests.delete(request.requestId);
    }
    setRequestId(requestScope, undefined);
  }
}
