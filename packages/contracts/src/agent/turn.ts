import type {
  AgentRequestData,
  LlmRuntimeSnapshot,
  ProgressIpcPayload,
  ResponseIpcPayload,
} from './index.js';
import type { MemoryCaller } from './memory.js';
import type { PaipanCaller } from './paipan.js';
import type { VisualizationCaller } from './visualization.js';
import type { ChatSessionStreamEvent } from '../chat/index.js';
import type {
  RuntimeModelPoolNode,
  ModelFailureKind,
} from '../model-settings/index.js';

// In-process only: these functions and credentials never travel through durable messages.
export interface TurnHost {
  onPoolBusy?: () => void;
  onContextOverflow?: () => void;
  readReference?: (
    ref: import('./index.js').OfficialSkillRef,
    path: string,
    term?: string,
  ) => Promise<{ path: string; body: string }[]>;
  signal: AbortSignal;
  paipan: PaipanCaller;
  memory: MemoryCaller;
  visualization: VisualizationCaller;
  publish: (event: ChatSessionStreamEvent) => void;
  progress: (event: ProgressIpcPayload) => void;
  beforeModel: (data: {
    node: RuntimeModelPoolNode;
    attemptId: string;
    skillIds: string[];
    estimatedInput: number;
    reserveInput?: number;
    maxOutput: number;
  }) => Promise<void | 'busy' | { maxOutput: number }>;
  afterModel: (data: {
    attemptId: string;
    outcome: 'success' | 'failure' | 'cancelled';
    failureCode?: ModelFailureKind;
    input: number;
    output: number;
    known: boolean;
    // Input already includes cached tokens. These counters are for cost projections only.
    cacheRead?: number;
    estimatedOutput?: number;
    firstContentMs?: number;
  }) => Promise<void>;
}
export interface TurnRequest extends AgentRequestData {
  requestId: string;
  executionId: string;
  sessionId: string;
  ownerUserId: string;
  userMessageId: string;
  llmRuntime: LlmRuntimeSnapshot;
  summary?: string;
}
export type RunSharedTurn = (
  turn: TurnRequest,
  host: TurnHost,
) => Promise<ResponseIpcPayload>;
