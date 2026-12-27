import { type ToolDefinition as PiToolDefinition } from '@earendil-works/pi-coding-agent';

import { createPiCurrentTimeTool } from '#agent/pi-runtime/tools/current-time-tool';
import type { PaipanCaller } from '@fateclaw/contracts/agent/paipan';
import { createPiPaipanTool } from '#agent/pi-runtime/tools/paipan-tool';
import type { VisualizationCaller } from '@fateclaw/contracts/agent/visualization';
import { createPiVisualizationTool } from '#agent/pi-runtime/tools/visualization-tool';
import { createPiGanzhiByDatetimeTool } from '#agent/pi-runtime/tools/ganzhi-by-datetime-tool';
import { createPiGanzhiReverseTool } from '#agent/pi-runtime/tools/ganzhi-reverse-tool';
import { createPiSessionBoardTool } from '#agent/pi-runtime/tools/session-board-tool';
import {
  officialKnowledgeTools,
  type KnowledgeAccess,
} from '#agent/pi-runtime/tools/official-knowledge';
import {
  createPiSoulEditTool,
  createPiSoulReadTool,
  soulToolsAvailable,
} from '#agent/pi-runtime/tools/soul-tool';
import type { RequestScope } from '#agent/request-scope';
import type { PiToolExecutionRecord } from './types.js';
import type { SessionBoardContext } from '#agent/types';
import type { SoulStore } from '#agent/deps';
import type { MemoryCaller } from '@fateclaw/contracts/agent/memory';
import type { MemoryRequestScope } from '@fateclaw/contracts/memory';
import type { RequestMemoryExcerpts } from '#agent/memory-client';
import { createPiManagedMemoryTools } from '#agent/pi-runtime/tools/memory-tool';

export interface CreatePiToolsOptions {
  requestScope: RequestScope;
  knowledge?: Omit<KnowledgeAccess, 'accountId'>;
  sessionBoards?: SessionBoardContext[];
  paipan?: PaipanCaller;
  charts?: string[];
  visualization?: VisualizationCaller;
  accountId: string;
  soulStore: SoulStore;
  soulEditEnabled?: boolean;
  memory?: MemoryCaller;
  memoryScope?: MemoryRequestScope;
  memoryExcerpts?: RequestMemoryExcerpts;
  recordExecution(record: PiToolExecutionRecord): void;
  now?: () => Date;
  defaultTimeZone?: string;
}

export function createPiCustomTools(
  options: CreatePiToolsOptions,
): PiToolDefinition[] {
  const sessionBoards = (options.sessionBoards ?? []).map((board) => ({
    ...board,
  }));
  const tools: PiToolDefinition[] = [
    createPiCurrentTimeTool({
      requestScope: options.requestScope,
      recordExecution: options.recordExecution,
      now: options.now,
      defaultTimeZone: options.defaultTimeZone,
    }),
    createPiGanzhiByDatetimeTool({
      requestScope: options.requestScope,
      recordExecution: options.recordExecution,
    }),
    createPiGanzhiReverseTool({
      requestScope: options.requestScope,
      recordExecution: options.recordExecution,
    }),
  ];
  if (soulToolsAvailable(options)) {
    tools.push(
      createPiSoulReadTool({
        requestScope: options.requestScope,
        recordExecution: options.recordExecution,
        accountId: options.accountId,
        soulStore: options.soulStore,
        soulEditEnabled: options.soulEditEnabled,
      }),
    );
    if (options.soulEditEnabled ?? true) {
      tools.push(
        createPiSoulEditTool({
          requestScope: options.requestScope,
          recordExecution: options.recordExecution,
          accountId: options.accountId,
          soulStore: options.soulStore,
          soulEditEnabled: options.soulEditEnabled,
        }),
      );
    }
  }
  if (options.memoryScope)
    tools.push(
      ...createPiManagedMemoryTools({
        requestScope: options.requestScope,
        recordExecution: options.recordExecution,
        memory: options.memory,
        memoryScope: options.memoryScope,
        excerpts: options.memoryExcerpts ?? new Map(),
      }),
    );
  if (options.knowledge?.skills.length) {
    tools.push(
      ...officialKnowledgeTools(options, {
        ...options.knowledge,
        accountId: options.accountId,
      }),
    );
  }
  if (options.visualization) {
    tools.push(
      createPiVisualizationTool({
        requestScope: options.requestScope,
        recordExecution: options.recordExecution,
        visualization: options.visualization,
      }),
    );
  }
  if (options.paipan) {
    tools.push(
      createPiPaipanTool({
        requestScope: options.requestScope,
        recordExecution: options.recordExecution,
        sessionBoards,
        paipan: options.paipan,
        charts: options.charts,
      }),
    );
  }
  if (sessionBoards.length || options.paipan) {
    tools.push(
      createPiSessionBoardTool({
        requestScope: options.requestScope,
        sessionBoards,
        recordExecution: options.recordExecution,
      }),
    );
  }
  return tools;
}
