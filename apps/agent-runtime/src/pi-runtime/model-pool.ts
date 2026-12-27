import { randomUUID } from 'node:crypto';
import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type AssistantMessageEvent,
  type Context,
  type ModelsSimpleStreamOptions,
  type Usage,
} from '@earendil-works/pi-ai';
import {
  classifyModelFailure,
  measureContext,
  contextBudget,
  formatModelFailure,
  isOpenCodeGoBaseUrl,
  type ModelFailure,
  type ModelFailureKind,
  type RuntimeModelPoolNode,
} from '@fateclaw/contracts/model-settings';
import type { LlmRuntimeSnapshot } from '#agent/types';
import {
  databaseModelPoolHealth,
  routingFactor,
  type RoutingSample,
  type ModelPoolHealthStore,
  type ModelPoolClaim,
} from '#agent/model-pool-health';
import { getAgentDbPool } from '#agent/agent-db';
import { redactRuntimeSensitiveValues } from '#agent/public-error';
import {
  requiresDisabledThinking,
  type TurnProvider,
  createTurnProvider,
} from './connection.js';

const FIRST_CONTENT_TIMEOUT_MS = 45_000;
const STREAM_IDLE_TIMEOUT_MS = 60_000;
const ATTEMPT_TIMEOUT_MS = 180_000;

class LocalModelTimeoutError extends Error {}

function errorDetails(
  error: unknown,
  runtime: LlmRuntimeSnapshot,
  includeMessage = true,
  depth = 0,
): Record<string, unknown> {
  const value =
    error && typeof error === 'object'
      ? (error as {
          name?: unknown;
          message?: unknown;
          code?: unknown;
          cause?: unknown;
        })
      : undefined;
  const redact = (text: string) =>
    redactRuntimeSensitiveValues(text, runtime)
      .replace(/\s+/g, ' ')
      .slice(0, 4096);
  return {
    name:
      typeof value?.name === 'string' && /^[\w.]{1,64}$/.test(value.name)
        ? redact(value.name)
        : 'Error',
    ...(includeMessage
      ? {
          message: redact(
            typeof value?.message === 'string' ? value.message : String(error),
          ),
        }
      : {}),
    ...(typeof value?.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(value.code)
      ? { code: redact(value.code) }
      : {}),
    ...(depth < 3 && value?.cause !== undefined
      ? {
          cause: errorDetails(value.cause, runtime, includeMessage, depth + 1),
        }
      : {}),
  };
}

export function weightedNodeOrder(
  nodes: RuntimeModelPoolNode[],
  random = Math.random,
  weight: (node: RuntimeModelPoolNode) => number = (n) => n.weight,
): RuntimeModelPoolNode[] {
  const remaining = [...nodes];
  const result: RuntimeModelPoolNode[] = [];
  while (remaining.length) {
    let ticket =
      random() * remaining.reduce((sum, node) => sum + weight(node), 0);
    let index = 0;
    for (; index < remaining.length - 1; index += 1) {
      ticket -= weight(remaining[index]);
      if (ticket < 0) break;
    }
    result.push(...remaining.splice(index, 1));
  }
  return result;
}

function emptyUsage(): Usage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

function addUsage(left: Usage, right: Usage): Usage {
  return {
    input: left.input + right.input,
    output: left.output + right.output,
    cacheRead: left.cacheRead + right.cacheRead,
    cacheWrite: left.cacheWrite + right.cacheWrite,
    totalTokens: left.totalTokens + right.totalTokens,
    cost: {
      input: left.cost.input + right.cost.input,
      output: left.cost.output + right.cost.output,
      cacheRead: left.cost.cacheRead + right.cost.cacheRead,
      cacheWrite: left.cost.cacheWrite + right.cost.cacheWrite,
      total: left.cost.total + right.cost.total,
    },
  };
}

function isProviderFailure(status: number | undefined, text: string): boolean {
  if (status !== undefined && status >= 400) {
    if (
      [401, 402, 403, 404, 408, 409, 425, 429].includes(status) ||
      status >= 500
    )
      return true;
    return /quota|billing|balance|insufficient|rate.?limit|overload|model.*not.*found/i.test(
      text,
    );
  }
  if (
    /context.*(length|window)|maximum context|too many tokens|invalid.*(request|schema|tool)|content.*(policy|filter)/i.test(
      text,
    )
  )
    return false;
  return /timeout|timed out|fetch failed|econn|enotfound|socket|network|terminated|stream ended|empty response|50[0-9]|429|unauthori[sz]ed|invalid api key|quota|rate.?limit|billing|balance|insufficient|overload|unavailable/i.test(
    text,
  );
}

function hasContent(event: AssistantMessageEvent): boolean {
  return (
    ('delta' in event && event.delta.length > 0) ||
    event.type === 'toolcall_end' ||
    ((event.type === 'text_end' || event.type === 'thinking_end') &&
      event.content.length > 0)
  );
}

async function nextEvent(
  iterator: AsyncIterator<AssistantMessageEvent>,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<IteratorResult<AssistantMessageEvent>> {
  return new Promise((resolve, reject) => {
    const abort = () =>
      finish(() => reject(new Error('Model request aborted')));
    const timer = setTimeout(
      () =>
        finish(() =>
          reject(new LocalModelTimeoutError('Model pool provider timeout')),
        ),
      Math.max(1, timeoutMs),
    );
    const finish = (complete: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      complete();
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    else
      void iterator.next().then(
        (value) => finish(() => resolve(value)),
        (error) => finish(() => reject(error)),
      );
  });
}

/** Install at the model-call boundary so tools and the enclosing session are never replayed. */
export function installModelPool(
  primary: TurnProvider,
  runtime: LlmRuntimeSnapshot,
  options: {
    host?: import('@fateclaw/contracts/agent').TurnHost;
    openedSkills?: Set<string>;
    health?: ModelPoolHealthStore;
    random?: () => number;
    trace?: (event: Record<string, unknown>) => void;
    firstContentTimeoutMs?: number;
    idleTimeoutMs?: number;
    answerSessionId?: string;
    routingSessionId?: string;
  } = {},
): void {
  if (runtime.poolKey === 'benefit')
    throw new Error('旧额度已停用，请确认按量计费。');
  if (runtime.source !== 'official' || !runtime.poolNodes?.length) return;
  const nodes = runtime.poolNodes;
  const routingSessionId = options.routingSessionId ?? randomUUID();
  const health = options.health ?? databaseModelPoolHealth;
  const nodeContext = (node: RuntimeModelPoolNode) => ({
    poolKey: runtime.poolKey ?? 'official',
    nodeId: node.modelConfigId,
    provider: node.piApi,
    providerKey: node.providerKey,
    model: node.model,
  });
  const startedAttempts = new Set<string>();
  const firstContent = new Map<string, number>();
  let requests = 0;
  const finishHealth = async (
    node: RuntimeModelPoolNode,
    claim: ModelPoolClaim,
    outcome: 'success' | 'failure' | 'release',
    usage: Usage | undefined,
    attemptId: string,
    received: AssistantMessage | undefined,
    receipt?: {
      outcome: 'cancelled' | 'failure';
      failureCode?: ModelFailureKind;
    },
  ) => {
    try {
      const cost = options.host
        ? startedAttempts.delete(attemptId)
          ? options.host.afterModel({
              attemptId,
              outcome: receipt?.outcome ?? 'success',
              failureCode: receipt?.failureCode,
              input:
                (usage?.input ?? 0) +
                (usage?.cacheRead ?? 0) +
                (usage?.cacheWrite ?? 0),
              output: usage?.output ?? 0,
              known: Boolean(usage?.totalTokens),
              ...(usage?.cacheRead && usage.cacheRead > 0
                ? { cacheRead: usage.cacheRead }
                : {}),
              ...(!usage?.totalTokens && received?.content.length
                ? {
                    estimatedOutput: Math.ceil(
                      measureContext({ messages: [received] }).units,
                    ),
                  }
                : {}),
              firstContentMs: firstContent.get(attemptId),
            })
          : undefined
        : runtime.usageRequestId
          ? getAgentDbPool().query(
              `INSERT INTO provider_usage(id,model_id,request_id,purpose,input_tokens,output_tokens,usage_known,cache_read_tokens,model_revision)
        VALUES($1,$2,$3,'chat',$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
              [
                attemptId,
                node.modelConfigId,
                runtime.usageRequestId,
                (usage?.input ?? 0) +
                  (usage?.cacheRead ?? 0) +
                  (usage?.cacheWrite ?? 0),
                usage?.output ?? 0,
                Boolean(usage?.totalTokens),
                usage?.cacheRead || null,
                node.revision,
              ],
            )
          : undefined;
      // A health-store outage must not let an outstanding receipt race settlement.
      const finished = await Promise.allSettled([
        health.finish(node, claim, outcome),
        cost,
      ]);
      for (const result of finished)
        if (result.status === 'rejected') throw result.reason;
    } catch (error) {
      options.trace?.({
        type: 'model_pool_health_update_failed',
        level: 'warn',
        message: '模型池健康状态或用量登记失败',
        ...nodeContext(node),
        outcome,
        // Database messages may contain private row values; retain only error metadata.
        error: errorDetails(error, runtime, false),
      });
    }
  };
  const providers = new Map<string, Promise<TurnProvider>>();
  // Each user request installs its own pool. Compaction uses a separate session ID.
  let answeringNode: RuntimeModelPoolNode | undefined;
  let observations: Promise<Map<string, RoutingSample>> | undefined;
  async function recent() {
    if (nodes.length < 2 || !health.recent || !options.host) return;
    observations ??= health.recent(nodes).catch(() => {
      options.trace?.({
        type: 'model_pool_statistics_unavailable',
        level: 'warn',
      });
      return new Map<string, RoutingSample>();
    });
    return observations;
  }
  primary.modelRuntime.streamSimple = (
    _model,
    context: Context,
    requestOptions?: ModelsSimpleStreamOptions,
  ) => {
    const output = createAssistantMessageEventStream();
    let accumulated = emptyUsage();
    let currentNode: RuntimeModelPoolNode | undefined;
    let phase: 'claim' | 'provider' | 'settlement' = 'claim';
    const fallbackError = (
      aborted: boolean,
      usage: Usage = accumulated,
      modelFailure: ModelFailure = { kinds: ['pool_unavailable'] },
    ): AssistantMessage & { modelFailure?: ModelFailure } => ({
      role: 'assistant',
      content: [],
      api: primary.model.api,
      provider: primary.model.provider,
      model: primary.model.id,
      usage,
      stopReason: aborted ? 'aborted' : 'error',
      timestamp: Date.now(),
      errorMessage: aborted
        ? '请求已取消'
        : formatModelFailure(modelFailure, runtime.poolKey).publicErrorText,
      ...(!aborted ? { modelFailure } : {}),
    });
    const run = async () => {
      // SDK compaction has its own routing ID and does not publish an answer.
      const answerCall =
        options.answerSessionId !== undefined &&
        requestOptions?.sessionId === options.answerSessionId;
      const attemptedNodeIds: string[] = [];
      const skippedNodeIds: string[] = [];
      const failureKinds = new Set<ModelFailureKind>();
      const preferred = answerCall ? answeringNode : undefined;
      const size = measureContext(context);
      const samples = await recent();
      const weights = new Map(
        nodes.map((node) => {
          const { estimatedInput } = contextBudget(size, node.piApi);
          const reserve = Math.min(
            requestOptions?.maxTokens ?? 16384,
            node.maxOutputTokens ?? runtime.maxOutputTokens ?? 16384,
          );
          const fraction =
            (estimatedInput + reserve) /
            (node.contextWindowTokens ?? runtime.contextWindowTokens ?? 128000);
          // Prefer breathing room for tools and subsequent turns near the window boundary.
          const factor =
            routingFactor(samples?.get(node.modelConfigId)) *
            (fraction > 0.9 ? 0.65 : 1);
          return [node, node.weight * factor] as const;
        }),
      );
      const alternatives = weightedNodeOrder(
        preferred ? nodes.filter((node) => node !== preferred) : nodes,
        options.random,
        (node) => weights.get(node) ?? node.weight,
      );
      // Prefer full reasoning. A DeepSeek Messages backup can still answer a tool
      // continuation in non-thinking mode when Pi cannot replay its reasoning.
      const withoutThinking = new Set(
        requestOptions?.reasoning
          ? nodes.filter((node) => requiresDisabledThinking(node, context))
          : [],
      );
      const candidates = [
        ...(preferred ? [preferred] : []),
        ...alternatives.filter((node) => !withoutThinking.has(node)),
        ...alternatives.filter((node) => withoutThinking.has(node)),
      ];
      let overflows = 0;
      for (const node of candidates) {
        if (node.poolKey === 'benefit') continue;
        if (requestOptions?.signal?.aborted) {
          output.push({
            type: 'error',
            reason: 'aborted',
            error: fallbackError(true, accumulated),
          });
          return;
        }
        const { estimatedInput, reserveInput } = contextBudget(
          size,
          node.piApi,
        );
        let maxOutput = Math.min(
          requestOptions?.maxTokens ?? 16384,
          node.maxOutputTokens ?? runtime.maxOutputTokens ?? 16384,
        );
        if (
          estimatedInput + maxOutput >
          (node.contextWindowTokens ?? runtime.contextWindowTokens ?? 128000)
        ) {
          skippedNodeIds.push(node.modelConfigId);
          overflows++;
          options.trace?.({
            type: 'model_pool_node_skipped',
            ...nodeContext(node),
            reason: 'context_limit',
          });
          continue;
        }
        currentNode = node;
        phase = 'claim';
        const attemptId = randomUUID();
        const claim = await health.claim(node, attemptId);
        if (!claim) {
          skippedNodeIds.push(node.modelConfigId);
          options.trace?.({
            type: 'model_pool_node_skipped',
            ...nodeContext(node),
            reason: 'claim_denied',
          });
          continue;
        }
        attemptedNodeIds.push(node.modelConfigId);
        phase = 'provider';
        options.trace?.({
          type: 'model_pool_attempt_started',
          configuredWeight: node.weight,
          routingWeight: weights.get(node),
          ...nodeContext(node),
          ...(withoutThinking.has(node)
            ? { thinkingDisabledReason: 'incompatible_history' }
            : {}),
        });
        const controller = new AbortController();
        const signal = AbortSignal.any([
          controller.signal,
          ...(requestOptions?.signal ? [requestOptions.signal] : []),
          ...(options.host ? [options.host.signal] : []),
        ]);
        const buffered: AssistantMessageEvent[] = [];
        let published = false;
        let latest: AssistantMessage | undefined;
        let status: number | undefined;

        let transportError: unknown;
        let terminal: AssistantMessageEvent | undefined;
        const startedAt = Date.now();
        let activityAt = startedAt;
        try {
          if (options.host) {
            options.host.signal.throwIfAborted();
            if (requests >= 8) throw new Error('本轮调用次数已达上限');
            const admitted = await options.host.beforeModel({
              attemptId,
              node,
              skillIds: [...(options.openedSkills ?? [])],
              estimatedInput,
              reserveInput,
              maxOutput,
            });
            if (admitted === 'busy') {
              skippedNodeIds.push(node.modelConfigId);
              await finishHealth(
                node,
                claim,
                'release',
                undefined,
                attemptId,
                undefined,
              );
              continue;
            }
            if (admitted) maxOutput = Math.min(maxOutput, admitted.maxOutput);
            requests++;
            startedAttempts.add(attemptId);
            signal.throwIfAborted();
          }
          let provider = providers.get(node.modelConfigId);
          if (!provider) {
            provider = createTurnProvider(
              {
                ...runtime,
                ...node,
                baseUrl: node.baseUrl,
                poolNodes: undefined,
              },
              routingSessionId,
            );
            providers.set(node.modelConfigId, provider);
          }
          const selected = await provider;
          signal.throwIfAborted();
          // The direct pi-ai adapters consume final headers. Transform only the
          // selected node's headers, without forwarding the primary node's auth.
          const headers = {
            ...((await requestOptions?.transformHeaders?.({
              ...selected.model.headers,
            })) ?? selected.model.headers),
          };
          if (!isOpenCodeGoBaseUrl(selected.model.baseUrl)) {
            for (const key of Object.keys(headers)) {
              if (/^x-opencode-(session|client)$/i.test(key))
                delete headers[key];
            }
          }
          signal.throwIfAborted();
          const stream = selected.modelRuntime.streamSimple(
            selected.model,
            context,
            {
              ...requestOptions,
              maxTokens: maxOutput,
              ...(withoutThinking.has(node) ? { reasoning: undefined } : {}),
              // SDK compaction may carry the representative node's auth. Resolve each attempt's own credential.
              apiKey: node.apiKey,
              headers,
              env: undefined,
              transformHeaders: undefined,
              signal,
              maxRetries: 0,
              ...(node.piApi !== 'google-generative-ai'
                ? {
                    // onResponse follows SDK success; capture error headers before normalization.
                    fetch: async (
                      input: Parameters<typeof fetch>[0],
                      init?: Parameters<typeof fetch>[1],
                    ) => {
                      try {
                        const response = await (
                          requestOptions?.fetch ?? globalThis.fetch
                        )(input, init);
                        status = response.status;

                        return response;
                      } catch (error) {
                        transportError = error;
                        throw error;
                      }
                    },
                  }
                : {}),
              timeoutMs: options.idleTimeoutMs ?? STREAM_IDLE_TIMEOUT_MS,
              async onResponse(response, model) {
                status = response.status;

                await requestOptions?.onResponse?.(response, model);
              },
            },
          );
          const iterator = stream[Symbol.asyncIterator]();
          while (true) {
            const idle = published
              ? (options.idleTimeoutMs ?? STREAM_IDLE_TIMEOUT_MS)
              : (options.firstContentTimeoutMs ?? FIRST_CONTENT_TIMEOUT_MS);
            const deadline = Math.min(
              startedAt + ATTEMPT_TIMEOUT_MS,
              activityAt + idle,
            );
            const item = await nextEvent(
              iterator,
              signal,
              deadline - Date.now(),
            );
            if (item.done)
              throw new Error('Provider stream ended before terminal event');
            const event = item.value;
            latest =
              event.type === 'error'
                ? event.error
                : event.type === 'done'
                  ? event.message
                  : event.partial;
            if (event.type === 'error' || event.type === 'done') {
              terminal = event;
              if (event.type === 'error')
                throw new Error(
                  event.error.errorMessage ?? 'Provider unavailable',
                );
              if (!event.message.content.length)
                throw new Error('Provider returned an empty response');
              phase = 'settlement';
              await finishHealth(
                node,
                claim,
                'success',
                event.message.usage,
                attemptId,
                event.message,
              );
              if (answerCall) answeringNode = node;
              phase = 'provider';
              for (const pending of buffered) output.push(pending);
              output.push({
                ...event,
                message: {
                  ...event.message,
                  usage: addUsage(accumulated, event.message.usage),
                },
              });
              options.trace?.({
                type: 'model_pool_attempt_completed',
                ...nodeContext(node),
                outcome: 'success',
                statusCode: status,
                durationMs: Date.now() - startedAt,
              });
              return;
            }
            if (!published && hasContent(event)) {
              firstContent.set(attemptId, Date.now() - startedAt);
              published = true;
              for (const pending of buffered) output.push(pending);
              buffered.length = 0;
            }
            if (published) {
              output.push(event);
              activityAt = Date.now();
            } else buffered.push(event);
          }
        } catch (error) {
          controller.abort();
          const failure = transportError ?? error;
          const failureMessage =
            failure instanceof Error ? failure.message : String(failure);
          const aborted = Boolean(
            requestOptions?.signal?.aborted || options.host?.signal.aborted,
          );
          const modelFailure: ModelFailure = {
            kinds: [
              phase === 'provider'
                ? (classifyModelFailure(failureMessage, status) ?? 'unknown')
                : 'internal',
            ],
          };
          if (!aborted && modelFailure.kinds[0] === 'context')
            options.host?.onContextOverflow?.();
          if (!aborted) failureKinds.add(modelFailure.kinds[0]);
          const retryable =
            (!options.host || startedAttempts.has(attemptId)) &&
            !aborted &&
            phase === 'provider' &&
            isProviderFailure(status, failureMessage);
          // Failover eligibility does not establish that the shared provider is unhealthy.
          const providerFailure =
            retryable &&
            !(error instanceof LocalModelTimeoutError) &&
            transportError === undefined;
          accumulated = addUsage(accumulated, latest?.usage ?? emptyUsage());
          const attemptUsage = latest?.usage;
          options.trace?.({
            type: 'model_pool_attempt_completed',
            level: aborted ? 'debug' : 'warn',
            message: aborted ? '模型调用已取消' : '模型调用失败',
            ...nodeContext(node),
            outcome: aborted
              ? 'cancelled'
              : providerFailure
                ? 'provider_failure'
                : retryable
                  ? 'local_failure'
                  : 'request_error',
            statusCode: status,
            phase,
            durationMs: Date.now() - startedAt,
            published,
            retryable,
            providerFailure,
            error: errorDetails(failure, runtime, phase === 'provider'),
          });
          await finishHealth(
            node,
            claim,
            providerFailure ? 'failure' : 'release',
            attemptUsage,
            attemptId,
            latest,
            aborted
              ? { outcome: 'cancelled' }
              : { outcome: 'failure', failureCode: modelFailure.kinds[0] },
          );
          if (aborted || published || !retryable) {
            const final = terminal?.type === 'error' ? terminal.error : latest;
            const publicFailure = fallbackError(
              aborted,
              accumulated,
              modelFailure,
            );
            output.push({
              type: 'error',
              reason: aborted ? 'aborted' : 'error',
              error: {
                ...(final ?? publicFailure),
                usage: accumulated,
                stopReason: aborted ? 'aborted' : 'error',
                errorMessage: publicFailure.errorMessage,
                ...(!aborted ? { modelFailure } : {}),
              },
            });
            return;
          }
        } finally {
          controller.abort();
        }
      }
      if (
        overflows > 0 &&
        overflows === candidates.filter((n) => n.poolKey !== 'benefit').length
      )
        options.host?.onContextOverflow?.();
      else if (!failureKinds.size && skippedNodeIds.length > overflows)
        options.host?.onPoolBusy?.();
      options.trace?.({
        type: 'model_pool_exhausted',
        level: 'error',
        message: attemptedNodeIds.length
          ? '模型池所有尝试均失败'
          : '模型池没有可认领节点',
        poolKey: runtime.poolKey ?? 'official',
        reason: attemptedNodeIds.length
          ? 'all_attempts_failed'
          : 'no_claimable_nodes',
        attemptedNodeIds,
        skippedNodeIds,
      });
      output.push({
        type: 'error',
        reason: 'error',
        error: fallbackError(false, accumulated, {
          kinds: failureKinds.size ? [...failureKinds] : ['pool_unavailable'],
        }),
      });
    };
    void run().catch((error) => {
      options.trace?.({
        type: 'model_pool_error',
        level: 'error',
        message: '模型池执行失败',
        poolKey: runtime.poolKey ?? 'official',
        ...(currentNode ? nodeContext(currentNode) : {}),
        phase,
        error: errorDetails(error, runtime, false),
      });
      // Infrastructure failures terminate the stream; no raw provider or database values cross the boundary.
      output.push({
        type: 'error',
        reason: 'error',
        error: fallbackError(false, accumulated, { kinds: ['internal'] }),
      });
    });
    return output;
  };
}
