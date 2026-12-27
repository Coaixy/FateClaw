import {
  runAgentLoop,
  type AgentEvent,
  type AgentLoopConfig,
  type AgentTool,
} from '@earendil-works/pi-agent-core';
import type { Message, Model, Api } from '@earendil-works/pi-ai';
import {
  type RunSharedTurn,
  type TurnRequest,
  type TurnHost,
  type TokenUsage,
} from '@fateclaw/contracts/agent';
import {
  type ChatQuestion,
  type ReadingSource,
  hasToolMarkup,
  publicTextStream,
  INVALID_OUTPUT_MESSAGE,
} from '@fateclaw/contracts/chat';

import { bindSoulStoreToRequest, getDefaultAgentRuntimeDeps } from './deps.js';
import { createRequestScope } from './request-scope.js';
import { createAiChatStreamPublisher } from './stream-batches.js';
import {
  buildSharedMaterials,
  buildVisibleSessionBoardContexts,
} from '#agent/pi-runtime/context-layer';
import {
  compileSharedPrompt,
  currentCastFacts,
  readingStyle,
  questionBlockReason,
} from '#agent/pi-runtime/turn-prompt';
import { createTurnProvider } from '#agent/pi-runtime/connection';
import { createPiCustomTools } from '#agent/pi-runtime/tools';
import { soulToolsAvailable } from '#agent/pi-runtime/tools/soul-tool';
import {
  checkChartClaims,
  CHART_CONFLICT_MESSAGE,
} from '@fateclaw/contracts/chat';
import { fitTurnHistory } from '#agent/pi-runtime/turn-history';
import { turnReads } from '#agent/pi-runtime/turn-reads';
import { prepareTurnBoard } from '#agent/pi-runtime/turn-board';
import { createQuestionTool } from '#agent/pi-runtime/question-tool';
import { buildToolProgressMessage } from '#agent/pi-runtime/progress-messages';
import { installManagedMemoryProjection } from '#agent/pi-runtime/memory-context';
import { installModelPool } from '#agent/pi-runtime/model-pool';
import {
  extractLatestAssistantResult,
  withFigureIntroduction,
  mergeAssistantUsage,
} from '#agent/pi-runtime/answer';
import type { RequestMemoryExcerpts } from './memory-client.js';

export function allowTurnTool(turn: TurnRequest, tool: { name: string }) {
  if (tool.name === 'create_paipan' && turn.chartMode === 'read') return false;
  if (['remember_memory', 'forget_memory', 'update_memory'].includes(tool.name))
    return tool.name === turn.memoryAction + '_memory';
  return true;
}

export function turnInstructions(
  turn: TurnRequest,
  materials: string,
  tools: { name: string; promptGuidelines?: readonly string[] }[],
  timestamp: number,
) {
  const { systemPrompt, prompts } = compileSharedPrompt(turn, {
    materials,
    toolNames: tools.map((tool) => tool.name),
  });
  return [
    systemPrompt,
    ...prompts,
    currentCastFacts(turn),
    '当前北京时间为 ' +
      new Date(timestamp).toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        hour12: false,
      }) +
      '。这是请求时间，用于当前时刻和相对日期，不可用于补全缺失的年份。',
    ...tools.flatMap((tool) => tool.promptGuidelines ?? []),
    readingStyle(turn),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function historyToMessages(
  turn: Pick<TurnRequest, 'history'>,
  model: Pick<Model<Api>, 'api' | 'provider' | 'id'>,
): Message[] {
  return turn.history.map((item) => {
    const timestamp = Date.parse(item.timestamp ?? '') || 0;
    if (item.role === 'user')
      return { role: 'user', content: item.content, timestamp };
    return {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp,
      content: [{ type: 'text', text: item.content }],
      stopReason: 'stop',
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
  });
}

// Only public action boundaries and visible answer text leave the engine.
export function turnEvents(
  turn: TurnRequest,
  host: TurnHost,
  usage: TokenUsage,
  board?: ReturnType<typeof prepareTurnBoard>,
) {
  const stream = createAiChatStreamPublisher((e) => host.publish(e));
  const catalogues = new Set<string>();
  const boards = turn.sessionBoardContexts ?? [];
  const reads = new Set<string>();
  function reading(): ReadingSource {
    const current = boards.find((entry) => entry.isCurrent);
    const candidates = new Set<string>();
    const selected = boards
      .filter((b) => b.selectedByUser)
      .map((b) => b.sourceMessageId);
    for (const id of selected) candidates.add(id);
    for (const b of board?.drawn ?? []) candidates.add(b.sourceMessageId);
    if (board?.created) candidates.add(board.created.sourceMessageId);
    if (!selected.length && !turn.newChartPair && !board?.created)
      for (const id of reads) candidates.add(id);
    if (!candidates.size && current?.source === 'official_paipan')
      candidates.add(current.sourceMessageId);
    // Only a single source may drive automatic line/palace highlighting.
    return {
      format: 'ink-v1',
      ...(candidates.size > 1 ? { boardMessageIds: [...candidates] } : {}),
      ...(candidates.size === 1 && turn.inputKind !== 'user_pasted_board'
        ? { boardMessageId: [...candidates][0] }
        : {}),
      ...(turn.inputKind === 'normal' && !turn.questionReply?.length
        ? { userMessageId: turn.userMessageId }
        : {}),
    };
  }
  let output = publicTextStream();
  let index = 0,
    snapshot = '',
    considering = false;
  const action = (
    toolName: string,
    toolCallId: string,
    status: 'running' | 'completed' | 'failed',
  ) => {
    const { accountId, requestId } = turn;
    stream.publish({
      type: status === 'running' ? 'tool_start' : 'tool_end',
      toolName,
      toolCallId,
      isError: status === 'failed',
    });
    host.progress(
      buildToolProgressMessage({
        accountId,
        requestId,
        toolName,
        toolCallId,
        status,
      }),
    );
  };
  // Assertions may cross arbitrary token boundaries. An official chart
  // response is released only after the complete assertion can be checked.
  const sources = () => [
    ...boards,
    ...(board?.drawn ?? (board?.created ? [board.created] : [])),
  ];
  const check = (text: string) => checkChartClaims(text, reading(), sources());
  const missingChart = () =>
    (turn.newChartPair && (board?.drawn?.length ?? 0) < 2) ||
    ((turn.formChart || turn.chartMode === 'new') && !board?.created);
  const guarded = () =>
    !!missingChart() ||
    sources().some((b) => b.artifactData && b.source === 'official_paipan');
  function publishText(delta: string) {
    if (!delta || board?.failed) return;
    snapshot += delta;
    stream.publish({
      type: 'assistant_delta',
      delta,
      snapshot,
      reading: reading(),
      turnIndex: index,
    });
  }
  function emit(event: AgentEvent) {
    if (host.signal.aborted) return;
    switch (event.type) {
      case 'turn_start':
        snapshot = '';
        output = publicTextStream();
        stream.publish({ type: 'turn_start', turnIndex: ++index });
        break;
      case 'message_update': {
        const chunk = event.assistantMessageEvent;
        if (
          chunk.type === 'thinking_start' ||
          chunk.type === 'thinking_delta'
        ) {
          if (!considering) {
            action('consider_answer', 'analysis-' + index, 'running');
            considering = true;
          }
        } else if (
          considering &&
          (chunk.type === 'thinking_end' ||
            chunk.type === 'text_delta' ||
            chunk.type === 'toolcall_start')
        ) {
          action('consider_answer', 'analysis-' + index, 'completed');
          considering = false;
        }
        if (chunk.type === 'text_delta' && chunk.delta) {
          const part = output.push(chunk.delta);
          if (!guarded()) publishText(part);
        }
        break;
      }
      case 'turn_end': {
        if (considering) {
          action('consider_answer', 'analysis-' + index, 'completed');
          considering = false;
        }
        if (event.message.role === 'assistant') {
          mergeAssistantUsage(usage, event.message);
          const text = event.message.content
            .filter((x) => x.type === 'text')
            .map((x) => x.text)
            .join('');
          if (board?.failed || output.invalid || hasToolMarkup(text)) break;
          if (guarded()) {
            output.finish();
            if (
              missingChart() ||
              check(text) ||
              event.message.content.some((x) => x.type === 'toolCall')
            )
              break;
            publishText(text);
          } else publishText(output.finish());
          if (
            text.trim() &&
            !event.message.content.some((x) => x.type === 'toolCall')
          )
            stream.publish({
              type: 'assistant_message',
              turnIndex: index,
              text,
              reading: reading(),
            });
        }
        break;
      }
      case 'tool_execution_start':
        // Looking up a method is read-only. Show it separately from an
        // actual chart, without publishing tool arguments or remote output.
        if (
          event.toolName === 'create_paipan' &&
          event.args?.mode === 'catalog'
        )
          catalogues.add(event.toolCallId);
        action(
          catalogues.has(event.toolCallId) ? 'paipan_catalog' : event.toolName,
          event.toolCallId,
          'running',
        );
        break;
      case 'tool_execution_end': {
        const tool = catalogues.delete(event.toolCallId)
          ? 'paipan_catalog'
          : event.toolName;
        const failed =
          event.isError ||
          (event.result as { details?: { isError?: boolean } })?.details
            ?.isError;
        if (!failed && tool === 'get_session_board') {
          const id = (
            event.result as {
              details?: { board?: { sourceMessageId?: string } };
            }
          )?.details?.board?.sourceMessageId;
          if (id && boards.some((b) => b.sourceMessageId === id)) reads.add(id);
        }
        // Include provider schema failures that never reached the tool.
        // After a rejected creation, suppress apparent success in the live
        // stream until a corrected operation has a verified receipt.
        if (
          board &&
          tool === 'create_paipan' &&
          failed &&
          !board.created &&
          !board.readOnly
        )
          board.failed = true;
        action(tool, event.toolCallId, failed ? 'failed' : 'completed');
        break;
      }
      case 'agent_end':
        stream.publish({
          type: 'agent_end',
          messageCount: event.messages.length,
        });
        break;
    }
  }
  return {
    emit,
    close: stream.close,
    reading,
    check,
    missingChart,
    invalidOutput: () => output.invalid,
  };
}

export const runSharedTurn: RunSharedTurn = async (turn, host) => {
  // A direct selection scopes both the prompt and the board reader.
  const selected = turn.sessionBoardContexts?.filter((b) => b.selectedByUser);
  if (selected?.length) turn = { ...turn, sessionBoardContexts: selected };
  const {
    requestId,
    executionId,
    accountId,
    ownerUserId,
    sessionId,
    userMessageId,
    memoryScope,
    llmRuntime,
  } = turn;
  const base = {
    type: 'response' as const,
    requestId,
    sessionId,
    accountId,
    ownerUserId,
    userMessageId,
  };
  const usage: TokenUsage = {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  };
  const scope = createRequestScope();
  scope.requestId = requestId;
  scope.shared = true;
  const board = prepareTurnBoard(turn, host);
  const { emit, close, invalidOutput, reading, check, missingChart } =
    turnEvents(turn, host, usage, board);
  const excerpts: RequestMemoryExcerpts = new Map();
  const referenced = new Map<
    string,
    import('@fateclaw/contracts/memory').MemoryReference
  >();
  const opened = new Set<string>();
  const skills = turn.capabilities?.skills ?? [];
  const knowledge = {
    requestId,
    executionId,
    accountId,
    skills,
    opened,
    readReference: host.readReference,
  };
  try {
    host.signal.throwIfAborted();
    host.publish({ type: 'agent_start' });
    if (
      llmRuntime.source !== 'official' ||
      !llmRuntime.poolNodes?.length ||
      !memoryScope
    )
      throw new Error('本轮未配置运行节点或访问范围');
    const soulStore = bindSoulStoreToRequest(
      getDefaultAgentRuntimeDeps().soulStore,
      { requestId, executionId },
    );
    const soulEditEnabled =
      turn.memoryAction === 'soul' &&
      soulToolsAvailable(turn) &&
      (await soulStore.canEdit(accountId));
    const ctx = await buildSharedMaterials({
      input: turn,
      runtime: { deps: { soulStore } },
      soulEditEnabled,
    });
    const tools = createPiCustomTools({
      knowledge,
      requestScope: scope,
      accountId,
      sessionBoards: buildVisibleSessionBoardContexts(turn),
      paipan: board.paipan,
      charts: turn.capabilities?.charts,
      visualization: host.visualization,
      soulStore,
      soulEditEnabled,
      memoryScope,
      memory: host.memory,
      memoryExcerpts: excerpts,
      recordExecution() {},
    }).filter((tool) => allowTurnTool(turn, tool));
    let question: string | undefined, items: ChatQuestion[] | undefined;
    let operations = 0,
      steps = 0,
      failedForms = 0,
      closing = false;
    const reads = turnReads();
    const coreTools = tools.map((t) => {
      // The registered tools take only arguments, signal and update. None require an editor context.
      const tool = t as unknown as AgentTool;
      return {
        ...tool,
        execute: async (...args: Parameters<AgentTool['execute']>) => {
          if (question || ++operations > 12)
            throw new Error('本轮已完成必要操作，请直接回应。');
          host.signal.throwIfAborted();
          return reads.run(tool.name, args[1], board.drawn ?? [], () =>
            tool.execute(...args),
          );
        },
      };
    });
    const ask = createQuestionTool((text, q) => {
      const blocked = questionBlockReason(turn, board.created, q);
      if (blocked) throw new Error(blocked);
      if (question) throw new Error('这轮问题已提交。');
      question = text;
      items = q;
    });
    const timestamp = turn.acceptedAtMs ?? Date.now();
    const instructions = turnInstructions(
      turn,
      ctx.materials,
      tools,
      timestamp,
    );
    const primary = await createTurnProvider(llmRuntime, sessionId);
    installModelPool(primary, llmRuntime, {
      host,
      openedSkills: opened,
      answerSessionId: sessionId,
      routingSessionId: sessionId,
    });
    const atLimit = () =>
      reads.endTools || steps >= 5 || operations >= 12 || failedForms >= 2;
    const config: AgentLoopConfig = {
      model: primary.model,
      sessionId,
      maxTokens: llmRuntime.maxOutputTokens ?? 16384,
      reasoning:
        llmRuntime.thinkingLevel === 'off'
          ? undefined
          : (llmRuntime.thinkingLevel ?? 'medium'),
      toolExecution: 'sequential',
      convertToLlm: (messages) =>
        messages.filter((m): m is Message =>
          ['system', 'user', 'assistant', 'toolResult'].includes(m.role),
        ),
      // Only the final budget-limited answer is text-only. In particular,
      // executing a tool does not change the declarations of later calls.
      prepareNextTurn: ({ context }) => {
        host.signal.throwIfAborted();
        if (atLimit()) {
          closing = true;
          return {
            context: { ...context, tools: [] },
            messages: [
              {
                role: 'system',
                timestamp: Date.now(),
                content:
                  '本轮工具调用已结束。只用已经取得的真实结果简短回答。没有取得结果时说明未完成和仍缺的信息。不要输出工具标签、调用参数或虚构结果。',
              },
            ],
          };
        }
      },
      prepareRequest: () => {
        host.signal.throwIfAborted();
        steps++;
      },
      // Never ask for a text-only 'success' after an uncorrected creation:
      // the only valid outcomes here are a saved chart, a form, or failure.
      finishTurn: () =>
        question ||
        closing ||
        (board.failed && (board.repeatedRejection || atLimit()))
          ? { action: 'end' }
          : undefined,
    };
    installManagedMemoryProjection({
      agent: config,
      memory: host.memory,
      scope: memoryScope,
      query: turn.userMessage,
      requestScope: scope,
      projected(refs) {
        for (const { kind, id, revision, offset, limit } of refs)
          referenced.set(JSON.stringify([kind, id, revision, offset, limit]), {
            kind,
            id,
            revision,
            offset,
            limit,
          });
      },
      excerpts,
    });
    const fitted = fitTurnHistory({
      runtime: llmRuntime,
      system: instructions,
      summary: turn.summary,
      history: historyToMessages(turn, primary.model),
      priorities: turn.history.map((x) => x.contextPriority ?? 0),
      user: turn.questionReply?.length
        ? JSON.stringify({ answers: turn.questionReply })
        : turn.userMessage,
      tools: [...coreTools, ask].map(({ name, description, parameters }) => ({
        name,
        description,
        parameters,
      })),
    });
    const response = await runAgentLoop(
      [
        {
          role: 'user',
          content: turn.questionReply?.length
            ? JSON.stringify({ answers: turn.questionReply })
            : turn.userMessage,
          timestamp,
        },
      ],
      {
        messages: [
          { role: 'system', content: fitted.system, timestamp },
          ...fitted.history,
        ],
        tools: [...coreTools, ask],
      },
      config,
      (event) => {
        if (
          event.type === 'tool_execution_end' &&
          event.toolName === 'ask_user' &&
          event.isError
        )
          failedForms++;
        emit(event);
      },
      host.signal,
      primary.modelRuntime.streamSimple,
    );
    const last = extractLatestAssistantResult(response);
    host.signal.throwIfAborted();
    if (last?.error || !(question || last?.text || board.failed))
      throw new Error('未取得完整答复');
    const text = question ?? withFigureIntroduction(response, last?.text ?? '');
    if (invalidOutput() || hasToolMarkup(text)) {
      return {
        ...base,
        status: 'error',
        publicReasonCode: 'invalid_output',
        text: INVALID_OUTPUT_MESSAGE,
        usage,
      };
    }
    const conflict = !question && check(text);
    if (conflict)
      return {
        ...base,
        status: 'error',
        publicReasonCode: 'fact_conflict',
        text: CHART_CONFLICT_MESSAGE,
        usage,
        metadata: { fact_field: conflict.field, reading: reading() },
      };
    // A failed create is not a delivered chart. A genuine question card
    // may still ask for a missing field, otherwise waive this turn.
    if ((board.failed || missingChart()) && !question)
      return {
        ...base,
        status: 'error',
        publicReasonCode: 'invalid_chart',
        text: '这次没有生成盘面，请核对排盘参数。',
        usage,
      };
    return {
      ...base,
      status: 'success',
      timestamp: new Date().toISOString(),
      text,
      usage,
      model: llmRuntime.model,
      provider: llmRuntime.piApi,
      metadata: {
        steps,
        operations,
        duplicate_reads: reads.duplicates,
        rejected_questions: failedForms,
        questions: items,
        ...(referenced.size
          ? { memory_references: [...referenced.values()].slice(0, 100) }
          : {}),
        ...(!question ? { reading: reading() } : {}),
        question_format: 'native',
      },
      skillContext: ctx.persistedSkillContext,
    };
  } finally {
    close();
  }
};
