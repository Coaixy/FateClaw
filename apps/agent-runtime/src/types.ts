export { PUBLIC_REASON_CODES } from '@fateclaw/contracts';
export type { PublicReasonCode } from '@fateclaw/contracts';

export type {
  HistoryMessage,
  ChatInputKind,
  UserPastedBoardInput,
  PiThinkingLevel,
  LlmRuntimeSnapshot,
} from '@fateclaw/contracts/agent';
import type {
  HistoryMessage,
  ChatInputKind,
  UserPastedBoardInput,
  LlmRuntimeSnapshot,
} from '@fateclaw/contracts/agent';

export interface ContainerInput {
  capabilities?: import('@fateclaw/contracts/agent').AgentCapabilities;
  memoryScope?: import('@fateclaw/contracts/memory').MemoryRequestScope;
  accountId: string;
  executionId?: string;
  sessionId?: string;
  llmRuntime: LlmRuntimeSnapshot;
  userMessage: string;
  inputKind?: ChatInputKind;
  pastedBoard?: UserPastedBoardInput;
  piSessionBase?: import('@fateclaw/contracts/agent').PiSessionBase | null;
  acceptedAtMs?: number;
  sessionBoardContexts?: SessionBoardContext[];
  history: HistoryMessage[];
  userName?: string;
  assistantName?: string;
  personaPrompt?: string;
  outboxQueue?: string;
}

export type { SessionBoardContext } from '@fateclaw/contracts/agent';
import type { SessionBoardContext } from '@fateclaw/contracts/agent';

export type {
  AgentInboxRequest as ChatTaskInboxRequest,
  AgentInboxRequest as InboxRequest,
  AgentCancelRequest as CancelInboxRequest,
} from '@fateclaw/contracts/agent';

export type { TokenUsage } from '@fateclaw/contracts/agent';
import type { TokenUsage } from '@fateclaw/contracts/agent';

export interface SkillContextEntry {
  skill: string;
  output: string;
  artifactType?: string;
  artifactTitle?: string;
  artifactData?: unknown;
}

export interface Artifact {
  id: string;
  type: string;
  title: string;
  producer: string;
  category?: string;
  payload: unknown;
  rawOutput: string;
  createdAt: string;
}

export interface AgentTaskNode {
  id: string;
  kind: 'root' | 'specialist';
  status: 'completed' | 'running' | 'blocked' | 'failed';
  source: 'supervisor';
  specialist?: string;
  goal: string;
  category?: string;
  startedAt: string;
  completedAt?: string;
  outputPreview?: string;
}

export interface AgentEvidenceNode {
  id: string;
  source: 'history' | 'artifact' | 'assistant_reply';
  category?: string;
  producer?: string;
  title: string;
  contentPreview: string;
  createdAt: string;
  artifactId?: string;
  payload?: unknown;
}

export interface AgentGraphEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  relation: 'uses' | 'delegates' | 'produces' | 'responds_with';
}

export interface AgentGraphSummary {
  category?: string;
  specialistSequence: string[];
  taskCount: number;
  evidenceCount: number;
  finalTextPreview?: string;
}

export type { ChatSessionStreamEvent as AiChatStreamEvent } from '@fateclaw/contracts/chat';
export type AiChatProgressOutboxMessage =
  import('@fateclaw/contracts/agent').ProgressIpcPayload & { text: string };

export interface AgentTaskGraph {
  version: 1;
  requestId: string;
  accountId: string;
  sessionId?: string;
  rootTaskId: string;
  tasks: AgentTaskNode[];
  evidence: AgentEvidenceNode[];
  edges: AgentGraphEdge[];
  summary: AgentGraphSummary;
}

export interface ToolInvocation {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  source: 'model';
}

export interface TranscriptAssistantEvent {
  type: 'assistant';
  text: string;
}

export interface TranscriptToolUseEvent {
  type: 'tool_use';
  invocation: ToolInvocation;
}

export interface TranscriptToolResultEvent {
  type: 'tool_result';
  invocationId: string;
  ok: boolean;
  output: string;
  modelOutput?: string;
  artifactId?: string;
}

export type TranscriptEvent =
  TranscriptAssistantEvent | TranscriptToolUseEvent | TranscriptToolResultEvent;

export type TraceEventEntry = Record<string, unknown> & {
  type: string;
  timestamp: string;
  requestId?: string;
  accountId?: string;
};

export type { PiSessionSnapshot } from '@fateclaw/contracts/agent';
import type { PiSessionSnapshot } from '@fateclaw/contracts/agent';

export interface ContainerOutput {
  status: 'success' | 'error';
  result: string | null;
  newSessionId?: string;
  error?: string;
  publicErrorText?: string;
  publicReasonCode?: string;
  usage?: TokenUsage;
  skillContext?: SkillContextEntry[];
  transcript?: TranscriptEvent[];
  model?: string;
  provider?: string;
  traceEvents?: TraceEventEntry[];
  agentGraph?: AgentTaskGraph;
  piSession?:
    PiSessionSnapshot | import('@fateclaw/contracts/agent').PiSessionFrame;
}

export interface OutboxResponse {
  type: 'response';
  requestId: string;
  accountId: string;
  sessionId?: string;
  userMessageId?: string;
  ownerUserId?: string;
  text: string;
  status: 'success' | 'error';
  timestamp: string;
  error?: string;
  publicErrorText?: string;
  publicReasonCode?: string;
  usage?: TokenUsage;
  skillContext?: SkillContextEntry[];
  transcript?: TranscriptEvent[];
  model?: string;
  provider?: string;
  traceEvents?: TraceEventEntry[];
  agentGraph?: AgentTaskGraph;
  piSession?:
    PiSessionSnapshot | import('@fateclaw/contracts/agent').PiSessionFrame;
  metadata?: unknown;
}
