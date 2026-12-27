/**
 * 聊天域跨端契约。
 */

import type { TextResponse } from '../common/api.js';
import type { ChatQuestion } from './questions.js';
import type { QuestionResponse } from './branches.js';
import type { ReadingSource } from './stream.js';
export {
  chartField,
  questionChartInput,
  formatChartAnswer,
  type QuestionField,
} from './form-fields.js';
export {
  checkChartClaims,
  CHART_CONFLICT_MESSAGE,
  type ChartConflict,
} from './fact-check.js';
export type { ReadingSource } from './stream.js';
export {
  questionPath,
  validQuestionField,
  validQuestionNumber,
  legacyBranchAnswer,
  resolveQuestionAnswers,
  isQuestionResponseList,
  type QuestionResponse,
  type QuestionCondition,
} from './branches.js';

export {
  castMethodName,
  movingLineNames,
  jingzhanLines,
  readHexagram,
  describeHexagram,
  hexagramName,
  type Hexagram,
} from './hexagram.js';
export {
  chartInputIssue,
  validChartDate,
  positiveCastNumber,
} from './chart-validation.js';
export { chartClock } from './chart-clock.js';
export { liurenGenerals } from './liuren.js';
export { fullQimenGodName } from './qimen.js';
export {
  nativeChatQuestions,
  formatChatQuestions,
  type ChatQuestion,
} from './questions.js';

/** 工具/检索结果的来源条目（搜索、知识检索类工具的单条结果）。 */
export interface ToolResultItemDto {
  /** 结果标题。 */
  title: string;
  /** 结果链接（如有）。 */
  url?: string;
  /** 结果来源域名（如 finance.yahoo.com），用于卡片右侧展示。 */
  domain?: string;
}

/**
 * 工具调用结果的轻量预览，随消息 metadata 落库供历史回看。
 *
 * 为避免 JSONB 膨胀，落库前会做归一化与限长截断：能识别的搜索/检索类结果存为 items 列表，
 * 其余统一降级为截断后的 text 摘要。
 */
export interface ToolResultPreviewDto {
  /** 工具输入摘要，通常是搜索/查询词，用作卡片标题。 */
  query?: string;
  /** 结果条数（如 "10 results"）。 */
  count?: number;
  /** 结构化结果/来源列表。 */
  items?: ToolResultItemDto[];
  /** 无法结构化时的纯文本结果摘要（已截断）。 */
  text?: string;
  /** 结果是否因限长被截断。 */
  truncated?: boolean;
}

export interface MessageMetadataDto {
  skip_memory?: boolean;
  max_charge_coins?: number;
  metered_rates?: { input: number; output: number };
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
  memory_references?: import('../memory/index.js').MemoryReference[];
  reading?: ReadingSource;
  submission_id?: string;
  question_format?: 'native';
  answer_to?: string;
  question_path?: number[];
  rule?: boolean;
  questions?: ChatQuestion[];
  question_id?: string;
  question_state?: 'open' | 'answered' | 'expired';
  question_expires_at?: string;
  steps?: Array<{
    tool_name: string;
    tool_call_id: string;
    tool_status: 'running' | 'completed' | 'failed';
    at?: string;
  }>;
  outcome?: string;
  billing_status?: 'pending' | 'settled' | 'waived' | 'review';
  pool_key?: 'official' | 'benefit';
  benefit_status?: 'consumed' | 'released';
  kind?: string;
  stage?: string;
  workflow?: string;
  board_skill?: string;
  retry_board_message_id?: string;
  query_text?: string;
  tool_call_id?: string;
  tool_name?: string;
  tool_label?: string;
  tool_status?: 'running' | 'completed' | 'failed';
  tool_path?: string;
  /** 工具调用结果预览；持久化富卡片所需，缺省时前端降级为简化节点。 */
  tool_result?: ToolResultPreviewDto;
  /** 所属 agent 回合序号；用于思考块的稳定 id 与穿插排序。 */
  turn_index?: number;
  turn_complete?: boolean;
  request_id?: string;
  /** 本轮 AI 回复从提交到最终响应的耗时，单位毫秒。 */
  duration_ms?: number;
  /** 本轮 AI 回复实际结算的积分金额。 */
  actual_charge_coins?: number;
  /** 本轮 AI 回复按模型价格计算的原始积分金额。 */
  raw_charge_coins?: number;
}

/** Bounded owner-facing projections. No transcript, graph or session payload. */
export interface AdminConversationLogDto {
  id: string;
  account_id: string;
  request_id: string;
  session_id: string | null;
  phone_suffix: string | null;
  question: string | null;
  reply: string | null;
  outcome: 'answered' | 'failed' | 'interrupted' | 'undelivered' | 'unknown';
  duration_ms: number | null;
  charge_waived: boolean;
  charge_state: string | null;
  charged_coins: number | null;
  usage: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  } | null;
  model: string | null;
  provider: string | null;
  created_at: string;
  tool_call_count: number;
  chart?: string | null;
  reason?: string | null;
  profile_revision?: number | null;
  site_release?: string | null;
  publication?: string | null;
  techniques?: string[];
  boards?: number;
  reads?: number;
  questions?: number;
  queue_ms?: number | null;
  first_answer_ms?: number | null;
  attempts?: Array<{
    node: string;
    status: string;
    failure?: string | null;
    known: boolean;
    firstMs?: number | null;
    durationMs?: number | null;
    tokens: number;
  }>;
}

export interface MessageDto {
  sequence?: number;
  id: string;
  account_id: string;
  sender: string;
  sender_name: string;
  content: string;
  timestamp: string;
  is_from_me: boolean;
  is_bot_message: boolean;
  metadata?: MessageMetadataDto | null;
  tool_context?: string | null;
}

export interface SessionMessageListResponseDto {
  messages: MessageDto[];
  processing: boolean;
  /** The active request from the session processing lock, or null when idle. */
  processing_request_id?: string | null;
  /** 当前会话是否因 Pi session 本地状态缺失而禁止继续追问。 */
  continuation_blocked?: boolean;
  /** 禁止追问的机器可读原因。 */
  continuation_block_reason?: 'pi_session_missing';
  /** 禁止追问时展示给用户的提示文案。 */
  continuation_block_message?: string;
}

export {
  boardLabel,
  boardIdentity,
  type BoardIdentity,
} from './board-identity.js';
export interface OriginalBoardDto {
  parent_input?: Record<string, unknown>;
  summary: SessionBoardSummaryDto;
  entry: SkillContextEntryDto;
}
export interface SessionBoardSummaryDto {
  generation?: number;
  detail?: string;
  chart_time?: string;
  source_message_id: string;
  skill: string;
  title: string;
  created_at?: string;
}

export interface ReadingMatterDto {
  request_id: string;
  session_id: string;
  title: string;
  pinned: boolean;
  question: string;
  answer: string;
  reply_id: string;
  board_ids: string[];
  created_at: string;
  updates: Array<{ id: string; content: string; created_at: string }>;
}
export type MatterChangeDto =
  | { action: 'pin'; title: string }
  | { action: 'append'; id: string; content: string }
  | { action: 'remove' };
export interface ChartBookmarkDto {
  tags: string[];
  note: string;
  revision: number;
}
export interface BoardSearchDto {
  bookmarked?: boolean;
  tag?: string;
  query?: string;
  skill?: string;
  from?: string;
  to?: string;
  before?: { at: string; id: string };
}
export interface BoardHitDto extends SessionBoardSummaryDto {
  bookmark?: ChartBookmarkDto;
  session_id: string;
  session_title: string;
}
export interface BoardSearchPageDto {
  items: BoardHitDto[];
  next?: BoardSearchDto['before'];
}

export interface SessionBoardListResponseDto {
  boards: SessionBoardSummaryDto[];
}

export interface ChatSessionDto {
  temporary?: boolean;
  model_pool_key?: 'official' | 'benefit';
  id: string;
  account_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  share_active?: boolean;
  share_token?: string | null;
  /** 会话归档时间；未归档时为空。 */
  deleted_at?: string | null;
  /** 关联的客户档案 id；未关联时为空。 */
  client_id?: string | null;
}

/** 客户状态标记：vip 重点客户、follow_up 待跟进、done 已完成。 */
export type ClientStatusDto = 'vip' | 'follow_up' | 'done';

/** 客户（被算者）档案。卦师为客户建档，发起排盘时关联并用生辰预填。 */
export interface ClientProfileDto {
  id: string;
  name: string;
  gender?: '男' | '女' | null;
  /** 阳历生日 YYYY-MM-DD。 */
  solar_date?: string | null;
  /** 出生小时 0-23。 */
  hour?: number | null;
  /** 出生分钟 0-59。 */
  minute?: number | null;
  birthplace?: string | null;
  notes?: string | null;
  /** 自由标签（卦师自定义，可多个）。 */
  tags: string[];
  /** 客户状态；未标记时为 null。 */
  status: ClientStatusDto | null;
  created_at: string;
  updated_at: string;
  /** 该客户的解读会话数（列表统计用，可选）。 */
  session_count?: number;
  /** 该客户最近一次解读时间（可选）。 */
  last_session_at?: string | null;
}

export interface ShareScopeDto {
  message_ids: string[];
  include_questions: boolean;
  include_charts: boolean;
  hide_personal: boolean;
  mask_terms: string[];
  follow: boolean;
  days: 1 | 7 | 30;
}
export interface SharePreviewDto {
  view: SharedChatSessionDto;
  digest: string;
}
export interface ShareLinkDto {
  id: string;
  created_at: string;
  expires_at?: string;
  count: number;
  follow: boolean;
  include_questions: boolean;
  include_charts: boolean;
  legacy?: boolean;
}
export interface ChatSessionShareResponseDto {
  link_id?: string;
  expires_at?: string;
  share_token: string;
  share_url_path: string;
  session: ChatSessionDto;
}

export interface SharedChatSessionDto {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  messages: MessageDto[];
}

export type ChatInputKindDto = 'normal' | 'user_pasted_board';

export interface UserPastedBoardInputDto {
  category: string;
  content: string;
  question: string;
}

export function validTurnLimit(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0.01 &&
    value <= 1000000 &&
    Math.round(value * 100) / 100 === value
  );
}
export type MemoryPermission = 'remember' | 'forget' | 'update' | 'soul';
export type ChartMode = 'read' | 'new';
export interface NormalChatSessionSendRequestDto {
  chart_mode?: ChartMode;
  memory_action?: MemoryPermission;
  skip_memory?: boolean;
  max_charge_coins?: number;
  comparison_board_message_id?: string;
  new_chart_pair?: [string, string];
  submission_id?: string;
  expected_pool?: 'benefit' | 'official';
  content: string;
  selected_board_message_id?: string;
  input_kind?: 'normal';
  interactive_answer?: boolean;
  question_id?: string;
  question_answers?: QuestionResponse[];
}

export interface UserPastedBoardChatSessionSendRequestDto {
  skip_memory?: boolean;
  max_charge_coins?: number;
  submission_id?: string;
  expected_pool?: 'benefit' | 'official';
  content?: string;
  selected_board_message_id?: string;
  input_kind: 'user_pasted_board';
  pasted_board: UserPastedBoardInputDto;
}

export type ChatSessionSendRequestDto =
  NormalChatSessionSendRequestDto | UserPastedBoardChatSessionSendRequestDto;

export type SkillParamTypeDto =
  'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';

export interface SkillParamItemSchemaDto {
  type: SkillParamTypeDto;
  enum?: unknown[];
}

export interface SkillParamPropertyDto {
  type: SkillParamTypeDto | SkillParamTypeDto[];
  description: string;
  default?: unknown;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  items?: SkillParamItemSchemaDto;
  properties?: Record<string, SkillParamPropertyDto>;
  required?: string[];
}

export interface SkillConditionalRequirementDto {
  when: {
    field: string;
    equals: unknown;
  };
  required: string[];
  description?: string;
}

export interface SkillExamplePayloadDto {
  name?: string;
  description?: string;
  value: Record<string, unknown>;
}

export interface SkillParametersSchemaDto {
  type: 'object';
  properties: Record<string, SkillParamPropertyDto>;
  required?: string[];
  conditionalRequired?: SkillConditionalRequirementDto[];
  atLeastOneOf?: string[][];
  allOrNoneOf?: string[][];
  examples?: SkillExamplePayloadDto[];
}

export interface BoardRevisionDto {
  parentId: string;
  rootId: string;
  generation: number;
  changed: string[];
}
export interface SkillContextEntryDto {
  receipt?: { engine: string; digest: string };
  chartInput?: Record<string, unknown>;
  revision?: BoardRevisionDto;
  skill: string;
  output: string;
  artifactType?: string;
  artifactTitle?: string;
  artifactData?: unknown;
}

export interface PaipanCatalogItemDto {
  skill: string;
  name: string;
  description: string;
  parameters?: SkillParametersSchemaDto;
  examples?: SkillExamplePayloadDto[];
}

export interface PaipanPreviewResponseDto {
  previewId: string;
  skillContextEntry: SkillContextEntryDto;
  expiresAt: string;
}

/**
 * 八字干支反推请求。
 *
 * year/month/day 为必填三柱；hour 为空时只反推公历日期，传入时反推具体时间。
 */
export interface PaipanGanzhiReverseRequestDto {
  year: string;
  month: string;
  day: string;
  hour?: string;
  startYear: number;
  endYear: number;
  limit?: number;
}

/**
 * 干支反推命中的单个公历候选。
 */
export interface PaipanGanzhiReverseMatchDto {
  solar: string;
  year: number;
  month: number;
  day: number;
  hour?: number;
  minute?: number;
  second?: number;
}

/**
 * 八字干支反推响应。
 */
export interface PaipanGanzhiReverseResponseDto {
  mode: 'three_pillars' | 'eight_char';
  input: PaipanGanzhiReverseRequestDto;
  matches: PaipanGanzhiReverseMatchDto[];
  total: number;
  truncated: boolean;
}

export interface PaipanCommitRequestDto {
  client_id?: string | null;
  target: 'new_session_from_preview' | 'current_session';
  previewId?: string;
  sessionId?: string;
  skill?: string;
  input?: Record<string, unknown>;
}

export interface PaipanCommitResponseDto {
  session: ChatSessionDto;
  requestMessage: MessageDto;
  resultMessage: MessageDto;
}

export type QueryProcessStepType =
  | 'matched_skills'
  | 'interpretation_start'
  | 'view_index'
  | 'read_section'
  | 'completed'
  | 'fallback';

export interface QueryProcessStepDto {
  type: QueryProcessStepType;
  timestamp: string;
  title: string;
  detail?: string;
  queryText?: string;
  skillDir?: string;
  skillName?: string;
  sectionTitle?: string;
}

export interface QueryProcessResponseDto {
  available: boolean;
  request_id: string | null;
  timeline: QueryProcessStepDto[];
}

export interface ChatSessionSendResponseDto extends TextResponse {
  session_title?: string;
  /** 异步提交后的后台请求 ID，可用于关联流式事件和查询过程。 */
  request_id?: string;
  /** 为 true 表示服务端已接收并开始后台处理，text 可为空。 */
  accepted?: true;
}

export type {
  ChatSessionStreamEvent,
  ChatSessionStreamTicket,
} from './stream.js';

export {
  hasToolMarkup,
  publicTextStream,
  TOOL_MARKUP_PATTERN,
  INVALID_OUTPUT_MESSAGE,
} from './model-output.js';
