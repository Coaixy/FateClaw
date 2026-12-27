/** Both processes use the same V2 execution deadlines, including replayed requests. */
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
  /** 结构化工具/skill 结果，供模型上下文复用。 */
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

/** Pi runtime 可选的思考等级，缺省时由 runtime 按 medium 处理。 */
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

export interface AgentProfile {
  revision: number;
  identity: string;
  instructions: string;
  style: string;
  interpretation: string;
  tools: string;
}
export const DEFAULT_AGENT_PROFILE: AgentProfile = {
  revision: 1,
  identity: '你是 LetFate 的个人助手，默认名字叫守义。',
  instructions:
    '先理解用户真正想解决的问题。只在缺少关键信息时追问，沿用已经确认的资料。',
  style:
    '回答理性、温和、直接。先回应用户最想知道的事，必要时再展开依据，少用术语和套话。',
  interpretation:
    '先说明盘面事实，再讲解读依据与不确定性，最后给出可操作的建议。用户点名流派时优先采用该流派。',
  tools: '普通聊天无需起盘。解读时先查最相关的技能，已有盘面优先复用。',
};
export interface OfficialSkillRef {
  /** Empty means use the title and scope to infer relevance. */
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
  profile: AgentProfile;
  /** All published entries available to the turn, without file bodies. */
  skills: OfficialSkillRef[];
  /** Optional recommendations, not grants. An empty match does not hide the catalogue. */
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
  /** Verified fields from the one form answered in this turn. */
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

export type {
  SitePlan,
  SiteReleaseList,
  SitePreview,
  SiteRoute,
} from './site-release.js';
