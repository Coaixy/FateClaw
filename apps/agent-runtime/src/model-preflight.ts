import type {
  AgentCapabilities,
  TurnRequest,
  LlmRuntimeSnapshot,
} from '@fateclaw/contracts/agent';
import {
  measureContext,
  contextBudget,
  type ModelCheckNode,
  type ModelPreflight,
} from '@fateclaw/contracts/model-settings';
import { createRequestScope } from './request-scope.js';
import { sharedBoardMaterials } from '#agent/pi-runtime/context-layer';
import { createQuestionTool } from '#agent/pi-runtime/question-tool';
import { turnInstructions } from '#agent/pi-runtime/turn-prompt';
import { fitTurnHistory } from '#agent/pi-runtime/turn-history';
import { createPiCustomTools } from '#agent/pi-runtime/tools';
import { MAX_TOPIC_CONTEXT } from '#agent/pi-runtime/tools/skill-search';
import { allowTurnTool, historyToMessages } from './shared-turn.js';

function forbidden(): never {
  throw new Error('配置预检禁止工具执行');
}

export function checkModelWindows(
  capabilities: AgentCapabilities,
  nodes: ModelCheckNode[],
): ModelPreflight {
  const base = {
    source: 'official',
    billingMode: 'metered',
    modelConfigId: 'fixture',
    authMode: 'openai_api_key',
    model: 'fixture',
    providerKey: 'fixture',
    apiKey: '',
    piApi: 'openai-completions',
  } as const;
  const runtime: LlmRuntimeSnapshot = {
    ...base,
    poolNodes: nodes.map((n, i) => ({
      ...base,
      modelConfigId: String(i),
      weight: 1,
      revision: 0,
      piApi: n.protocol,
      contextWindowTokens: n.window,
      maxOutputTokens: n.output,
    })),
  };
  const cases: Array<[string, Partial<TurnRequest>]> = [
    ['日常问候', { userMessage: '你好' }],
    [
      '带盘解读',
      {
        userMessage: '请沿用我选定的原盘分析转岗。',
        chartMode: 'read',
        sessionBoardContexts: [
          {
            sourceMessageId: 'board',
            source: 'official_paipan',
            skill: 'qimen-paipan',
            isCurrent: true,
            selectedByUser: true,
            artifactTitle: '奇门遁甲',
            promptText:
              '开门在坎一宫，值符天心，值使开门。\n' +
              '地盘、天盘、九星、八门、八神与时干资料。\n'.repeat(65),
          },
        ],
      },
    ],
    [
      '结构化补问',
      {
        userMessage: '转盘',
        questionReply: [{ title: '使用哪种盘式？', answer: '转盘' }],
        history: [
          { role: 'user', content: '帮我按指定时间起一张奇门盘。' },
          { role: 'assistant', content: '使用哪种盘式？' },
        ],
      },
    ],
    [
      '长对话',
      {
        userMessage: '继续之前的讨论，整理下周安排。',
        history: Array.from({ length: 24 }, (_, i) => [
          {
            role: 'user' as const,
            content: '第' + (i + 1) + '轮，请结合上次讨论补充建议。',
          },
          {
            role: 'assistant' as const,
            content:
              '这段材料只提供给本地上下文估算，用于核对较长的历史是否能按完整问答保留。'.repeat(
                24,
              ),
          },
        ]).flat(),
      },
    ],
  ];
  const checks = cases.map(([label, fixture]) => {
    const turn: TurnRequest = {
      accountId: 'web:fixture',
      ownerUserId: 'fixture',
      requestId: 'fixture',
      userMessageId: 'fixture',
      executionId: 'fixture',
      sessionId: 'fixture',
      userMessage: '',
      history: [],
      inputKind: 'normal',
      llmRuntime: runtime,
      capabilities,
      memoryScope: {
        scopeId: 'fixture',
        ownerUserId: 'fixture',
        actorKey: 'fixture',
        audienceKey: 'fixture',
        subjectId: 'fixture',
        epoch: 0,
        contextGeneration: 0,
        learningEnabled: false,
        recallEnabled: true,
        chatEditingEnabled: false,
        ownerAudience: true,
      },
      ...fixture,
    };
    const scope = createRequestScope();
    scope.shared = true;
    const tools = createPiCustomTools({
      requestScope: scope,
      accountId: turn.accountId,
      sessionBoards: turn.sessionBoardContexts,
      charts: capabilities.charts,
      knowledge: {
        requestId: 'fixture',
        executionId: 'fixture',
        skills: capabilities.skills,
        opened: new Set(),
      },
      paipan: forbidden,
      visualization: forbidden,
      memory: forbidden,
      memoryScope: turn.memoryScope,
      soulEditEnabled: false,
      soulStore: { read: forbidden, canEdit: forbidden, update: forbidden },
      recordExecution: forbidden,
    }).filter((t) => allowTurnTool(turn, t));
    const ask = createQuestionTool(forbidden);
    const activeTools = allowTurnTool(turn, ask) ? [...tools, ask] : tools;
    const system = turnInstructions(
      turn,
      [
        sharedBoardMaterials(turn),
        turn.chartMode === 'read' && capabilities.skills.length
          ? '## 与问题相关的资料\n' + '文'.repeat(MAX_TOPIC_CONTEXT)
          : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      activeTools,
      Date.UTC(2026, 0, 1),
    );
    const defs = activeTools.map(({ name, description, parameters }) => ({
      name,
      description,
      parameters,
    }));
    const user = turn.questionReply
      ? JSON.stringify({ answers: turn.questionReply })
      : turn.userMessage;
    const history = historyToMessages(turn, {
      api: 'openai-completions',
      provider: 'fixture',
      id: 'fixture',
    });
    const fitted = fitTurnHistory({
      runtime,
      system,
      tools: defs,
      user,
      history,
    });
    const size = measureContext({
      systemPrompt: fitted.system,
      messages: [...fitted.history, { role: 'user', content: user }],
      tools: defs,
    });
    const results = nodes.map((n) => {
      const estimated = contextBudget(size, n.protocol).estimatedInput;
      return { ...n, estimated, fits: estimated + n.output <= n.window };
    });
    const retained = fitted.history.length / 2,
      pairs = history.length / 2;
    return {
      label,
      pairs,
      retained,
      ok: results.some((x) => x.fits) && (!pairs || retained > 0),
      nodes: results,
    };
  });
  return {
    ok: checks.every((x) => x.ok),
    checks,
  };
}
