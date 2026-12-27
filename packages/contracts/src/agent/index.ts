export const AGENT_STALL_MS = 8 * 60_000;
export const AGENT_MAX_DURATION_MS = 25 * 60_000;

export function agentInboxQueue(accountId: string): string {
  return `ipc:${accountId}:inbox`;
}

export function agentResultQueue(accountId: string): string {
  return `ipc:${accountId}:ai-chat:outbox`;
}

export interface HistoryMessage {
  contextPriority?: number;
  role: 'user' | 'assistant';
  content: string;
  timestamp?: string;
  toolContext?: Array<{
    skill: string;
    output: string;
    artifactType?: string;
    artifactTitle?: string;
    artifactData?: unknown;
  }>;
}

export type ChatInputKind = 'normal' | 'user_pasted_board';

export interface UserPastedBoardInput {
  category: string;
  content: string;
  question: string;
}

export const PI_THINKING_LEVELS = [
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
] as const;
export type PiThinkingLevel = (typeof PI_THINKING_LEVELS)[number];

export interface LlmRuntimeSnapshot {
  usageRequestId?: string;
  poolKey?: import('@fateclaw/contracts/model-settings').ModelPoolKey;
  poolRevision?: number;
  benefitPolicy?: import('@fateclaw/contracts/model-settings').BenefitPolicyDto;
  benefitRequestId?: string;
  poolNodes?: import('@fateclaw/contracts/model-settings').RuntimeModelPoolNode[];
  source: 'custom' | 'official';
  billingMode: 'none' | 'metered';
  modelConfigId: string;
  piApi:
    | 'openai-completions'
    | 'openai-responses'
    | 'anthropic-messages'
    | 'google-generative-ai';
  model: string;
  contextWindowTokens?: number;
  maxOutputTokens?: number;
  thinkingLevel?: PiThinkingLevel;
  apiKey: string;
  baseUrl?: string;
  authMode:
    | 'openai_api_key'
    | 'anthropic_api_key'
    | 'claude_code_oauth_token'
    | 'gemini_api_key';
  providerKey: string;
  inputTokenPricePerMillionCoins?: number;
  outputTokenPricePerMillionCoins?: number;
}

export interface SessionBoardContext {
  sourceMessageId: string;
  source: 'official_paipan' | 'user_pasted_board';
  skill: string;
  artifactTitle?: string;
  promptText: string;
  artifactData?: unknown;
  createdAt?: string;
  selectedByUser?: boolean;
  isCurrent?: boolean;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export interface PiSessionSnapshot {
  contextAudience?: string;
  contextGeneration?: number;
  format?: never;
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
  messageCount: number;
  messages: unknown[];
}

export interface PiSessionBase {
  contextAudience?: string;
  contextGeneration?: number;
  requestId: string;
  messagesHash: string;
  messageCount: number;
  checkpointDepth: number;
}

export interface PiSessionFrame extends Omit<PiSessionSnapshot, 'format'> {
  format: 'fateclaw-pi-frame-v1';
  kind: 'checkpoint' | 'delta';
  base?: PiSessionBase;
  messagesHash: string;
  checkpointDepth: number;
}

export interface OfficialSkillRef {
  chart?: string;
  aliases?: string[];
  isDefault?: boolean;
  references?: string[];
  routingRevision?: number;
  id: string;
  revision: string;
  checksum: string;
  name: string;
  scope: string;
  priority: number;
  generation: string;
}
export interface AgentCapabilities {
  skills: OfficialSkillRef[];
  suggestedSkillIds?: string[];
  charts: string[];
}

export interface AgentRequestData {
  chartMode?: import('../chat/index.js').ChartMode;
  memoryAction?: import('../chat/index.js').MemoryPermission;
  formChart?: { skill: string; input: Record<string, unknown> };
  skipMemory?: boolean;
  maxChargeCoins?: number;
  newChartPair?: [string, string];
  questionReply?: Array<{
    title: string;
    answer: string;
    field?: import('../chat/index.js').QuestionField;
  }>;
  capabilities?: AgentCapabilities;
  memoryScope?: import('../memory/index.js').MemoryRequestScope;
  accountId: string;
  userMessage: string;
  history: HistoryMessage[];
  sessionId?: string;
  inputKind?: ChatInputKind;
  pastedBoard?: UserPastedBoardInput;
  sessionBoardContexts?: SessionBoardContext[];
  userName?: string;
  assistantName?: string;
  personaPrompt?: string;
  outboxQueue?: string;
  piSessionBase?: PiSessionBase | null;
  acceptedAtMs?: number;
}

export type {
  AgentCancelRequest,
  AgentInboxRequest,
  ProgressIpcPayload,
  ResponseIpcPayload,
  SendMessageIpcPayload,
} from './ipc.js';

export type { TurnRequest, TurnHost, RunSharedTurn } from './turn.js';
export { CHART_TITLES, skillCatalogue } from './routing.js';
export { SHOUYI_PROMPT } from './prompt.js';
