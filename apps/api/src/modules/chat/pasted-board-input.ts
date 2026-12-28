import { CHART_TITLES } from '@fateclaw/contracts/agent';
import {
  validTurnLimit,
  isQuestionResponseList,
  type QuestionResponse,
} from '@fateclaw/contracts/chat';
import type {
  MemoryPermission,
  ChartMode,
  ChatInputKindDto,
  ChatSessionSendRequestDto,
  UserPastedBoardInputDto,
} from '@fateclaw/contracts/chat';

export type ChatInputKind = ChatInputKindDto;
export type UserPastedBoardInput = UserPastedBoardInputDto;

export interface NormalizedChatSessionMessageInput {
  chartMode?: ChartMode;
  memoryAction?: MemoryPermission;
  skipMemory?: boolean;
  maxChargeCoins?: number;
  content: string;
  interactiveAnswer?: boolean;
  questionId?: string;
  questionAnswers?: QuestionResponse[];
  comparisonVersionId?: string;
  newChartPair?: [string, string];
  selectedVersionId?: string;
  inputKind: ChatInputKind;
  pastedBoard?: UserPastedBoardInput;
}

type NormalizeResult =
  | { ok: true; data: NormalizedChatSessionMessageInput }
  | { ok: false; statusCode: 400; error: string };

function trimOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function normalizePastedBoard(value: unknown): NormalizeResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, statusCode: 400, error: '自贴盘面数据不能为空' };
  }

  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).some(
      (k) => !['category', 'content', 'question'].includes(k),
    )
  )
    return { ok: false, statusCode: 400, error: '盘面包含不支持的字段。' };
  const category = trimOptionalString(record.category);
  const content = trimOptionalString(record.content);
  const question = trimOptionalString(record.question);

  if (!category) {
    return { ok: false, statusCode: 400, error: '自贴盘面术数类型不能为空' };
  }
  if (!content) {
    return { ok: false, statusCode: 400, error: '自贴盘面原文不能为空' };
  }
  if (!question) {
    return { ok: false, statusCode: 400, error: '自贴盘面问题不能为空' };
  }

  return {
    ok: true,
    data: {
      content: question,
      inputKind: 'user_pasted_board',
      pastedBoard: { category, content, question },
    },
  };
}

export function normalizeChatSessionMessageBody(
  body: unknown,
): NormalizeResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, statusCode: 400, error: '消息内容不能为空' };
  }

  const typedBody = body as ChatSessionSendRequestDto;
  if (
    typedBody.skip_memory !== undefined &&
    typeof typedBody.skip_memory !== 'boolean'
  )
    return { ok: false, statusCode: 400, error: '请检查本轮记忆设置' };
  const limit = typedBody.max_charge_coins;
  if (limit !== undefined && !validTurnLimit(limit))
    return {
      ok: false,
      statusCode: 400,
      error: '单轮上限需为 0.01 至 1000000 积分，最多两位小数',
    };
  const fields = new Set([
    'skip_memory',
    'max_charge_coins',
    'input_kind',
    'content',
    'selected_version_id',
    'comparison_version_id',
    'submission_id',
    'pasted_board',
    'new_chart_pair',
    'question_id',
    'question_answers',
    'interactive_answer',
    'chart_mode',
    'memory_action',
  ]);
  if (Object.keys(body).some((k) => !fields.has(k)))
    return { ok: false, statusCode: 400, error: '消息包含不支持的字段。' };
  const inputKind =
    typedBody.input_kind === undefined ? 'normal' : typedBody.input_kind;
  if (
    (inputKind === 'normal' && 'pasted_board' in typedBody) ||
    (inputKind === 'user_pasted_board' &&
      ('content' in typedBody ||
        'selected_version_id' in typedBody ||
        'question_id' in typedBody ||
        'question_answers' in typedBody ||
        'interactive_answer' in typedBody)) ||
    ('interactive_answer' in typedBody &&
      typeof typedBody.interactive_answer !== 'boolean')
  )
    return { ok: false, statusCode: 400, error: '消息内容与输入类型不符。' };
  if (inputKind !== 'normal' && inputKind !== 'user_pasted_board') {
    return { ok: false, statusCode: 400, error: '未知消息输入类型' };
  }

  const mode = 'chart_mode' in typedBody ? typedBody.chart_mode : undefined;
  const memoryAction =
    'memory_action' in typedBody ? typedBody.memory_action : undefined;
  if (
    memoryAction !== undefined &&
    (!['remember', 'update', 'forget', 'soul'].includes(memoryAction) ||
      typedBody.skip_memory ||
      inputKind !== 'normal' ||
      ('question_id' in typedBody && typedBody.question_id))
  )
    return { ok: false, statusCode: 400, error: '请重新确认本轮记忆操作。' };
  const pair =
    'new_chart_pair' in typedBody ? typedBody.new_chart_pair : undefined;
  const compare =
    'comparison_version_id' in typedBody
      ? typedBody.comparison_version_id
      : undefined;
  const first = trimOptionalString(typedBody.selected_version_id);
  if (
    mode !== undefined &&
    (!['new', 'read'].includes(mode) ||
      inputKind !== 'normal' ||
      (mode === 'new' && first) ||
      (mode === 'read' && pair))
  )
    return {
      ok: false,
      statusCode: 400,
      error: '本轮排盘操作冲突，请重新选择。',
    };
  if (
    (typedBody.selected_version_id !== undefined && !first) ||
    (compare !== undefined &&
      (!first ||
        !trimOptionalString(compare) ||
        compare.trim() === first ||
        inputKind !== 'normal')) ||
    (pair !== undefined &&
      (!!first ||
        inputKind !== 'normal' ||
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        pair.some(
          (skill) =>
            typeof skill !== 'string' || !Object.hasOwn(CHART_TITLES, skill),
        )))
  )
    return { ok: false, statusCode: 400, error: '请重新选择要对照的两张盘。' };
  if (typedBody.input_kind === 'user_pasted_board') {
    const pastedBoardResult = normalizePastedBoard(
      (body as Record<string, unknown>).pasted_board,
    );
    if (!pastedBoardResult.ok) return pastedBoardResult;
    return {
      ok: true,
      data: {
        ...pastedBoardResult.data,
        ...(typedBody.skip_memory ? { skipMemory: true } : {}),
        ...(limit !== undefined ? { maxChargeCoins: limit } : {}),
      },
    };
  }

  if (
    typedBody.question_id !== undefined &&
    (typeof typedBody.question_id !== 'string' ||
      !/^aichat-[\w-]{1,100}$/.test(typedBody.question_id) ||
      !typedBody.interactive_answer)
  )
    return { ok: false, statusCode: 400, error: '问题编号有误' };
  if (
    typedBody.question_answers !== undefined &&
    (!typedBody.question_id ||
      !isQuestionResponseList(typedBody.question_answers))
  )
    return { ok: false, statusCode: 400, error: '请检查问题卡中选择的答案。' };
  const content = trimOptionalString(typedBody.content);
  if (!content) {
    return { ok: false, statusCode: 400, error: '消息内容不能为空' };
  }

  return {
    ok: true,
    data: {
      content,
      ...(memoryAction ? { memoryAction } : {}),
      ...(mode ? { chartMode: mode } : {}),
      ...(compare ? { comparisonVersionId: compare.trim() } : {}),
      ...(pair ? { newChartPair: pair } : {}),
      ...(typedBody.question_answers
        ? { questionAnswers: typedBody.question_answers }
        : {}),
      ...(typedBody.question_id ? { questionId: typedBody.question_id } : {}),
      selectedVersionId: first,
      inputKind: 'normal',
      ...('interactive_answer' in typedBody &&
      typedBody.interactive_answer === true
        ? { interactiveAnswer: true }
        : {}),
      ...(typedBody.skip_memory ? { skipMemory: true } : {}),
      ...(limit !== undefined ? { maxChargeCoins: limit } : {}),
      pastedBoard: undefined,
    },
  };
}
