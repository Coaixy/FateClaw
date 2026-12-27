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

/**
 * 创建 Pi custom tools 所需的运行时参数。
 *
 * 参数：
 * - requestScope：当前请求作用域。
 * - knowledge：传入本轮可读取的官方目录。空目录仍提供 grep/read。
 * - sessionBoards: Boards authorized for this request.
 * - paipan: Host caller bound to an admitted request; also enables reading newly created boards.
 * - accountId：当前 agent-runtime 账号 ID，用于读写 Dashboard 维护的唯一 Soul。
 * - soulStore：Soul 读写存储。
 * - soulEditEnabled：是否允许本轮注册 edit_soul；默认开启用于兼容测试和历史调用。
 * - recordExecution：工具执行记录回调。
 * - now：可选时钟函数，用于固定当前时间工具的测试结果。
 * - defaultTimeZone：当前时间工具默认时区。
 *
 * 注意：这里统一注册 FateClaw 暴露给 Pi 的受控工具；写入型工具必须在自身实现中做权限和意图校验。
 */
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
  /** Request-local read text shared with the provider projection. */
  memoryExcerpts?: RequestMemoryExcerpts;
  recordExecution(record: PiToolExecutionRecord): void;
  now?: () => Date;
  defaultTimeZone?: string;
}

/**
 * 创建本轮 Pi 会话允许调用的 custom tools。
 *
 * 参数：CreatePiToolsOptions。
 * 返回：Pi coding agent 可注册的工具定义列表。
 * Chart creation requires an admitted host request; Skill grep/read requires authorized knowledge.
 */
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
  if (options.knowledge) {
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
  // The shared runtime always supplies a catalogue caller, including when
  // no board exists yet. Legacy sessions can omit the entire capability.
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
