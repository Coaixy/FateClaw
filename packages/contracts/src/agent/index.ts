export const AGENT_STALL_MS = 8 * 60_000;
export const AGENT_MAX_DURATION_MS = 25 * 60_000;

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
  poolRevision?: number;
  poolNodes?: import('@fateclaw/contracts/model-settings').RuntimeModelPoolNode[];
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
  versionId: string;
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
  userMessage: string;
  history: HistoryMessage[];
  sessionId?: string;
  inputKind?: ChatInputKind;
  sessionBoardContexts?: SessionBoardContext[];
  acceptedAtMs?: number;
}

export type { TurnProgress, TurnResult } from './events.js';
export type {
  TurnRequest,
  TurnHost,
  RunSharedTurn,
  SoulStore,
} from './turn.js';
export { CHART_TITLES, skillCatalogue } from './routing.js';
export { SHOUYI_PROMPT } from './prompt.js';
