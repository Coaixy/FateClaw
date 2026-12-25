import { createPiSessionFrame } from '@fateclaw/contracts/agent/session';
import {
  createAgentSession,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';

import { traceEvent } from '#agent/trace';
import type {
  PiThinkingLevel,
  PiSessionSnapshot,
  SkillContextEntry,
  TokenUsage,
} from '#agent/types';
import {
  preparePiSession,
  type PreparePiSessionOptions,
} from './prepare-session.js';
import { createPiCustomTools } from './tools.js';
import { buildVisibleSessionBoardContexts } from './context-layer.js';
import {
  createPiEventCollector,
  extractLatestAssistantResult,
} from './events.js';
import {
  createAiChatStreamPublisher,
  enrichAiChatStreamEvent,
  publishAiChatStreamEvent,
  pushAiChatOutboxMessage,
} from '#agent/ai-chat-stream';
import { log } from '#agent/io';
import { attachPartialUsage } from '#agent/partial-usage';
import { recordBenefitToolCall } from '#agent/benefit-execution';
import { createFateClawPiSessionManager } from './session-manager.js';
import type { PiToolExecutionRecord } from './types.js';
import { getRequestId } from '#agent/request-scope';
import { installModelPool } from './model-pool.js';
import {
  createManagedMemoryCompactionExtension,
  installManagedMemoryProjection,
} from './memory-context.js';
import type { RequestMemoryExcerpts } from '#agent/memory-client';
import { createHostToolCaller } from '#agent/host-tool-client';
import { bindSoulStoreToRequest } from '#agent/deps';
import {
  CancelledAgentRequestError,
  ModelCallError,
} from '#agent/public-error';

const DEFAULT_THINKING_LEVEL: PiThinkingLevel = 'medium';

function resolveThinkingLevel(
  level: PiThinkingLevel | undefined,
): PiThinkingLevel {
  return level ?? DEFAULT_THINKING_LEVEL;
}

export interface PiSessionRunResult {
  text: string | null;
  usage: TokenUsage;
  records: PiToolExecutionRecord[];
  persistedSkillContext: SkillContextEntry[];
  piSession?:
    PiSessionSnapshot | import('@fateclaw/contracts/agent').PiSessionFrame;
}

function buildPiSessionSnapshot(args: {
  id?: string;
  file?: string;
  persisted: boolean;
  provider: string;
  model: string;
  userPrompt: string;
  systemPrompt: string;
  appendSystemPrompt: string[];
  allowedTools: string[];
  readableSkills: Array<{
    name: string;
    description?: string;
  }>;
  messages: unknown[];
  contextGeneration?: number;
  contextAudience?: string;
}): PiSessionSnapshot {
  return {
    id: args.id,
    file: args.file,
    persisted: args.persisted,
    provider: args.provider,
    model: args.model,
    userPrompt: args.userPrompt,
    systemPrompt: args.systemPrompt,
    appendSystemPrompt: args.appendSystemPrompt,
    allowedTools: args.allowedTools,
    readableSkills: args.readableSkills,
    messageCount: args.messages.length,
    messages: args.messages,
    ...(args.contextGeneration !== undefined
      ? { contextGeneration: args.contextGeneration }
      : {}),
    ...(args.contextAudience !== undefined
      ? { contextAudience: args.contextAudience }
      : {}),
  };
}

export async function runPiSession(
  args: PreparePiSessionOptions & {
    /** session 创建完成后暴露最小控制面，宿主可据此中断当前 turn。 */
    onSessionReady?: (sessionControls: { abort: () => Promise<void> }) => void;
  },
): Promise<PiSessionRunResult> {
  const usage: TokenUsage = {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  };
  const records: PiToolExecutionRecord[] = [];
  let lastAssistantText: string | null = null;

  const {
    routingSessionId,
    paipan,
    visualization,
    providerRuntime,
    sessionContext,
    resourceLoader,
  } = await preparePiSession(args);
  const requestId = getRequestId(args.requestScope);
  const memoryScope = args.containerInput.memoryScope;
  const contextAudience = memoryScope?.contextAudience ?? '';
  const memory =
    memoryScope && requestId && args.containerInput.executionId
      ? createHostToolCaller('memory', {
          accountId: args.containerInput.accountId,
          requestId,
          executionId: args.containerInput.executionId,
        })
      : undefined;
  const memoryExcerpts: RequestMemoryExcerpts = new Map();

  try {
    const readableSkills = resourceLoader
      .getSkills()
      .skills.filter((skill) => !skill.disableModelInvocation);
    const systemPrompt = resourceLoader.getSystemPrompt() ?? '';
    const customTools = createPiCustomTools({
      requestScope: args.requestScope,
      readableSkills,
      sessionBoards: buildVisibleSessionBoardContexts(args.containerInput),
      paipan,
      visualization,
      accountId: args.containerInput.accountId,
      soulStore: memoryScope
        ? bindSoulStoreToRequest(args.runtime.deps.soulStore, {
            requestId: requestId ?? '',
            executionId: args.containerInput.executionId ?? '',
          })
        : args.runtime.deps.soulStore,
      soulEditEnabled: sessionContext.soulEditEnabled,
      memoryScope,
      memory,
      memoryExcerpts,
      recordExecution(record) {
        records.push(record);
      },
    }).map((tool) =>
      args.containerInput.llmRuntime.poolKey !== 'benefit'
        ? tool
        : {
            ...tool,
            async execute(...params: Parameters<typeof tool.execute>) {
              await recordBenefitToolCall(args.containerInput.llmRuntime);
              return tool.execute(...params);
            },
          },
    );

    const allowedToolNames = customTools.map((tool) => tool.name);
    // Pi 1.3 omits tool prompt contributions when a custom system prompt is supplied.
    const appendSystemPrompt = [
      ...resourceLoader.getAppendSystemPrompt(),
      [
        '<fateclaw_tool_guidance>',
        ...customTools.flatMap((tool) => [
          `### ${tool.name}`,
          tool.promptSnippet ?? '',
          ...(tool.promptGuidelines ?? []).map((rule) => `- ${rule}`),
        ]),
        '</fateclaw_tool_guidance>',
      ]
        .filter(Boolean)
        .join('\n'),
    ];
    const settingsManager = SettingsManager.inMemory({
      compaction: { enabled: true },
      // Warming issues extra billable calls outside the user-requested turn.
      cacheWarming: 'off',
      retry: {
        enabled: !args.containerInput.llmRuntime.poolNodes?.length,
        maxRetries: 2,
      },
      images: { blockImages: true },
      enableInstallTelemetry: false,
    });
    const cwd = process.cwd();
    const piSession = createFateClawPiSessionManager({
      cwd,
      sessionId: args.containerInput.sessionId,
      contextGeneration: memoryScope?.contextGeneration,
      contextAudience,
    });
    const extensions = resourceLoader.getExtensions();
    const memoryCompaction = memoryScope
      ? createManagedMemoryCompactionExtension()
      : undefined;
    installModelPool(providerRuntime, args.containerInput.llmRuntime, {
      trace: (event) => traceEvent(event, args.requestScope),
      answerSessionId: piSession.manager.getSessionId(),
      routingSessionId,
    });
    const { session } = await createAgentSession({
      cwd,
      agentDir: cwd,
      model: providerRuntime.model,
      thinkingLevel: resolveThinkingLevel(
        args.containerInput.llmRuntime.thinkingLevel,
      ),
      modelRuntime: providerRuntime.modelRuntime,
      resourceLoader: {
        ...resourceLoader,
        getAppendSystemPrompt: () => appendSystemPrompt,
        ...(memoryCompaction
          ? {
              getExtensions: () => ({
                ...extensions,
                extensions: [...extensions.extensions, memoryCompaction],
              }),
            }
          : {}),
      },
      sessionManager: piSession.manager,
      settingsManager,
      noTools: 'all',
      tools: allowedToolNames,
      customTools,
    });
    if (memoryScope)
      installManagedMemoryProjection({
        agent: session.agent,
        memory,
        scope: memoryScope,
        query: args.containerInput.userMessage,
        requestScope: args.requestScope,
        excerpts: memoryExcerpts,
      });

    let cancelled = false;

    const stream = createAiChatStreamPublisher((event) => {
      void publishAiChatStreamEvent({
        sessionId: args.containerInput.sessionId,
        event: enrichAiChatStreamEvent({
          event,
          requestId: getRequestId(args.requestScope),
          accountId: args.containerInput.accountId,
          sessionId: args.containerInput.sessionId,
        }),
      }).catch((err) => {
        log(
          `AI Chat stream event 发布失败: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    });
    const modelStartedAtMs = Date.now();
    const unsubscribe = session.subscribe(
      createPiEventCollector({
        requestScope: args.requestScope,
        usage,
        modelStartedAtMs,
        accountId: args.containerInput.accountId,
        requestId: getRequestId(args.requestScope),
        setLastAssistantText(text) {
          lastAssistantText = text;
        },
        publishStreamEvent: stream.publish,
        pushOutboxProgress(message) {
          void pushAiChatOutboxMessage({
            outboxQueue: args.containerInput.outboxQueue,
            message,
          }).catch((err) => {
            log(
              `AI Chat tool progress 入队失败: ${err instanceof Error ? err.message : String(err)}`,
            );
          });
        },
      }),
    );

    try {
      args.onSessionReady?.({
        abort: () => {
          cancelled = true;
          return session.abort();
        },
      });
      traceEvent(
        {
          type: 'pi_session_started',
          provider: args.containerInput.llmRuntime.piApi,
          model: args.containerInput.llmRuntime.model,
          customToolCount: customTools.length,
          builtinToolsDisabled: true,
          piSessionId: piSession.piSessionId,
          piSessionFile: piSession.sessionFile,
          piSessionPersisted: piSession.persisted,
        },
        args.requestScope,
      );
      if (cancelled) throw new CancelledAgentRequestError();
      await session.prompt(args.containerInput.userMessage, {
        source: 'extension',
      });
      const latestAssistant = extractLatestAssistantResult(
        session.state.messages,
      );
      if (latestAssistant?.error) {
        // Pi 把 Provider 欠费、鉴权和协议错误写在 assistant.errorMessage，prompt 本身可能正常 resolve。
        // 转成异常后复用 request-boundary 的脱敏与 publicErrorText 映射，避免成功空回复。
        throw latestAssistant.modelFailure
          ? new ModelCallError(
              latestAssistant.modelFailure,
              args.containerInput.llmRuntime.poolKey ?? 'official',
            )
          : new Error(latestAssistant.error);
      }
      if (
        args.containerInput.llmRuntime.poolKey === 'benefit' &&
        !latestAssistant?.text?.trim()
      )
        throw new Error('免费模型未能完成回答，请稍后重试');
      const snapshot = buildPiSessionSnapshot({
        id: piSession.piSessionId,
        file: piSession.sessionFile,
        persisted: piSession.persisted,
        provider: args.containerInput.llmRuntime.piApi,
        model: args.containerInput.llmRuntime.model,
        userPrompt: args.containerInput.userMessage,
        systemPrompt,
        appendSystemPrompt,
        allowedTools: allowedToolNames,
        readableSkills: readableSkills.map(({ name, description }) => ({
          name,
          description,
        })),
        messages: session.state.messages,
        contextGeneration: memoryScope?.contextGeneration,
        contextAudience: memoryScope ? contextAudience : undefined,
      });
      return {
        text: latestAssistant?.text ?? lastAssistantText,
        usage,
        records,
        persistedSkillContext: sessionContext.persistedSkillContext,
        piSession:
          args.containerInput.piSessionBase !== undefined
            ? createPiSessionFrame(
                snapshot,
                (args.containerInput.piSessionBase?.contextGeneration ?? 0) ===
                  (memoryScope?.contextGeneration ?? 0) &&
                  (args.containerInput.piSessionBase?.contextAudience ?? '') ===
                    contextAudience
                  ? (args.containerInput.piSessionBase ?? undefined)
                  : undefined,
              )
            : snapshot,
      };
    } catch (err) {
      // 回传异常发生前已消耗的 Token，供宿主记录用量。
      attachPartialUsage(err, usage);
      throw err;
    } finally {
      traceEvent(
        {
          type: 'agent_timing',
          stage: 'generation',
          durationMs: Date.now() - modelStartedAtMs,
        },
        args.requestScope,
      );
      unsubscribe();
      stream.close();
      session.dispose();
    }
  } finally {
    resourceLoader.disposeSkillSnapshots();
  }
}
