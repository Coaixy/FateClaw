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
import type { SessionBoardContext } from '#agent/types';
import type { SoulStore } from '@fateclaw/contracts/agent';
import type { MemoryCaller } from '@fateclaw/contracts/agent/memory';
import type { RequestMemoryExcerpts } from '#agent/memory-client';
import { createPiManagedMemoryTools } from '#agent/pi-runtime/tools/memory-tool';

export interface CreatePiToolsOptions {
  knowledge?: KnowledgeAccess;
  sessionBoards?: SessionBoardContext[];
  paipan?: PaipanCaller;
  charts?: string[];
  visualization?: VisualizationCaller;
  soulStore: SoulStore;
  soulEditEnabled?: boolean;
  memory?: MemoryCaller;
  memoryScope?: import('@fateclaw/contracts/memory').MemoryRequestScope;
  memoryExcerpts?: RequestMemoryExcerpts;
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
      now: options.now,
      defaultTimeZone: options.defaultTimeZone,
    }),
    createPiGanzhiByDatetimeTool(),
    createPiGanzhiReverseTool(),
  ];
  if (soulToolsAvailable(options)) {
    tools.push(
      createPiSoulReadTool({
        soulStore: options.soulStore,
        soulEditEnabled: options.soulEditEnabled,
      }),
    );
    if (options.soulEditEnabled ?? true) {
      tools.push(
        createPiSoulEditTool({
          soulStore: options.soulStore,
          soulEditEnabled: options.soulEditEnabled,
        }),
      );
    }
  }
  if (options.memoryScope)
    tools.push(
      ...createPiManagedMemoryTools({
        memory: options.memory,
        memoryScope: options.memoryScope,
        excerpts: options.memoryExcerpts ?? new Map(),
      }),
    );
  if (options.knowledge?.skills.length) {
    tools.push(
      ...officialKnowledgeTools({
        ...options.knowledge,
      }),
    );
  }
  if (options.visualization) {
    tools.push(
      createPiVisualizationTool({
        visualization: options.visualization,
      }),
    );
  }
  if (options.paipan) {
    tools.push(
      createPiPaipanTool({
        sessionBoards,
        paipan: options.paipan,
        charts: options.charts,
      }),
    );
  }
  if (sessionBoards.length || options.paipan) {
    tools.push(
      createPiSessionBoardTool({
        sessionBoards,
      }),
    );
  }
  return tools;
}
