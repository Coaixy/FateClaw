import type {
  ChatInputKind,
  HistoryMessage,
  LlmRuntimeSnapshot,
  PiSessionBase,
  SessionBoardContext,
  UserPastedBoardInput,
} from './index.js';

export interface AgentInboxRequest {
  capabilities?: import('@fateclaw/contracts/agent').AgentCapabilities;
  memoryScope?: import('../memory/index.js').MemoryRequestScope;
  piSessionBase?: PiSessionBase | null;
  acceptedAtMs?: number;
  executionId?: string;
  type: 'chat' | 'task';
  requestId: string;
  accountId: string;
  timestamp: string;
  llmRuntime: LlmRuntimeSnapshot;
  userMessage: string;
  history: HistoryMessage[];
  inputKind?: ChatInputKind;
  pastedBoard?: UserPastedBoardInput;
  sessionBoardContexts?: SessionBoardContext[];
  sessionId?: string;
  userMessageId?: string;
  ownerUserId?: string;
  userName?: string;
  assistantName?: string;
  personaPrompt?: string;
  outboxQueue?: string;
}

export interface AgentCancelRequest {
  type: 'cancel';
  requestId: string;
  accountId: string;
  sessionId?: string;
  reason?: string;
  timestamp?: string;
}

export interface SendMessageIpcPayload {
  type: 'message';
  eventId?: string;
  accountId?: string;
  requestId?: string;
  sessionId?: string;
  userMessageId?: string;
  ownerUserId?: string;
  text?: string;
  timestamp?: string;
  metadata?: unknown;
  skillContext?: Array<{
    skill: string;
    output: string;
    artifactType?: string;
    artifactTitle?: string;
    artifactData?: unknown;
  }>;
}

export interface ProgressIpcPayload {
  type: 'progress';
  eventId?: string;
  accountId?: string;
  requestId?: string;
  text?: string;
  timestamp?: string;
  metadata?: {
    kind?: string;
    stage?: string;
    workflow?: string;
    tool_call_id?: string;
    tool_name?: string;
    tool_label?: string;
    tool_status?: 'running' | 'completed' | 'failed';
    tool_path?: string;
    query_text?: string;
    turn_index?: number;
    tool_result?: {
      query?: string;
      count?: number;
      items?: Array<{ title: string; url?: string; domain?: string }>;
      text?: string;
      truncated?: boolean;
    };
  };
}

export interface ResponseIpcPayload {
  type: 'response';
  eventId?: string;
  accountId?: string;
  requestId?: string;
  sessionId?: string;
  userMessageId?: string;
  ownerUserId?: string;
  text?: string;
  assistantMessages?: string[];
  status?: 'success' | 'error';
  error?: string;
  publicErrorText?: string;
  publicReasonCode?: string;
  timestamp?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
  skillContext?: Array<{
    skill: string;
    output: string;
    artifactType?: string;
    artifactTitle?: string;
    artifactData?: unknown;
  }>;
  transcript?: unknown[];
  model?: string;
  provider?: string;
  traceEvents?: unknown[];
  agentGraph?: unknown;
  piSession?: unknown;
  metadata?: unknown;
}
