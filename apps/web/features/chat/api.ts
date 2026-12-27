import { pendingSend, storeSend, ReceiptPending } from './utils/outbox';
import { acknowledgeSubmission, beginSubmission } from './utils/submission';
import type {
  ChartBookmarkDto,
  MatterChangeDto,
  ReadingMatterDto,
  MemoryPermission,
  ChartMode,
  ChatInputKindDto,
  QuestionResponse,
  ChatSessionDto,
  ChatSessionStreamTicket,
  BoardSearchDto,
  BoardSearchPageDto,
  OriginalBoardDto,
  SessionBoardListResponseDto,
  ShareLinkDto,
  SharePreviewDto,
  ShareScopeDto,
  ChatSessionShareResponseDto,
  ChatSessionSendRequestDto,
  ChatSessionSendResponseDto,
  MessageDto,
  SessionMessageListResponseDto,
  SharedChatSessionDto,
  UserPastedBoardInputDto,
} from '@fateclaw/contracts/chat';
import type { SuccessResponse } from '@fateclaw/contracts/common';

import { requestJson } from '@/lib/http/client';
import { getApiBase } from '@/lib/http/client';
import {
  getAuthTokenSnapshot,
  isAuthTokenSnapshotCurrent,
  createAuthScopedInFlightCache,
} from '@/lib/auth-scoped-cache';

export type Message = MessageDto;
export type ChatSession = ChatSessionDto;
export type ChatSessionShareResponse = ChatSessionShareResponseDto;
export type SharedChatSession = SharedChatSessionDto;
export type ChatInputKind = ChatInputKindDto;
export type UserPastedBoardInput = UserPastedBoardInputDto;

type NormalChatSessionSendOptions = {
  chartMode?: ChartMode;
  memoryAction?: MemoryPermission;
  comparisonBoardMessageId?: string;
  newChartPair?: [string, string];
  skipMemory?: boolean;
  maxChargeCoins?: number;
  selectedBoardMessageId?: string;
  inputKind?: 'normal';
  interactiveAnswer?: boolean;
  questionId?: string;
  questionAnswers?: QuestionResponse[];
  pastedBoard?: never;
};

type UserPastedBoardChatSessionSendOptions = {
  skipMemory?: boolean;
  maxChargeCoins?: number;
  selectedBoardMessageId?: string;
  inputKind: 'user_pasted_board';
  pastedBoard: UserPastedBoardInput;
};

export type ChatSessionSendOptions =
  NormalChatSessionSendOptions | UserPastedBoardChatSessionSendOptions;

export type ChatSessionRequestOptions = {
  signal?: AbortSignal;
  userId?: string;
};

export type {
  ChatSessionStreamEvent,
  ChatSessionStreamTicket,
} from '@fateclaw/contracts/chat';

export type { SkillContextEntryDto as SkillContextEntry } from '@fateclaw/contracts/chat';
export { parseToolContext } from './utils/tool-context';

export function buildChatSessionStreamUrl(sessionId: string, ticket: string) {
  const base = getApiBase();
  const path = `/api/chat-sessions/s/${encodeURIComponent(sessionId)}/stream?ticket=${encodeURIComponent(ticket)}`;
  const sameOriginUrl = (targetPath: string) => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}${targetPath}`;
  };
  if (!base) {
    return sameOriginUrl(path);
  }
  if (!/^https?:\/\//.test(base)) {
    return sameOriginUrl(`${base.replace(/\/$/, '')}${path}`);
  }
  const url = new URL(path, base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

const chatSessionListRequestCache = createAuthScopedInFlightCache<
  ChatSession[]
>({
  maxAgeMs: 30_000,
});

function archiveChatSessionRequest(sessionId: string) {
  return requestJson<SuccessResponse>(
    `/api/chat-sessions/s/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE' },
  ).finally(clearChatSessionsCache);
}

/**
 * 清理聊天会话列表的请求和结果缓存。
 *
 * @returns 无返回值。
 */
export function clearChatSessionsCache() {
  chatSessionListRequestCache.clear();
}

export async function findReceipt(
  session: string,
  id: string,
  signal?: AbortSignal,
) {
  const path =
    '/api/chat-sessions/s/' +
    encodeURIComponent(session) +
    '/messages/receipts/' +
    encodeURIComponent(id);
  try {
    const r = await requestJson<ChatSessionSendResponseDto>(path, {
      signal,
      timeoutMs: 2500,
    });
    return r.accepted && r.request_id ? r : undefined;
  } catch (error) {
    return (error as { status?: number })?.status === 404 ? null : undefined;
  }
}
const bookmarkPath = (session: string, id: string) =>
  '/api/chat-sessions/s/' +
  encodeURIComponent(session) +
  '/boards/' +
  encodeURIComponent(id) +
  '/bookmark';
export const chatSessionsApi = {
  bookmark: (session: string, id: string, signal?: AbortSignal) =>
    requestJson<{ bookmark: ChartBookmarkDto | null }>(
      bookmarkPath(session, id),
      { signal },
    ),
  changeBookmark: (
    session: string,
    id: string,
    change: ChartBookmarkDto | { revision: number; remove: true },
  ) =>
    requestJson<SuccessResponse>(bookmarkPath(session, id), {
      method: 'PUT',
      body: JSON.stringify(change),
    }),
  matters: (page: number, signal?: AbortSignal) =>
    requestJson<ReadingMatterDto[]>('/api/chat-sessions/matters?page=' + page, {
      signal,
    }),
  matter: (id: string, signal?: AbortSignal) =>
    requestJson<ReadingMatterDto>(
      '/api/chat-sessions/matters/' + encodeURIComponent(id),
      { signal },
    ),
  changeMatter: (id: string, input: MatterChangeDto) =>
    requestJson<SuccessResponse>(
      '/api/chat-sessions/matters/' + encodeURIComponent(id),
      { method: 'POST', body: JSON.stringify(input) },
    ),
  session: (id: string, signal?: AbortSignal) =>
    requestJson<ChatSession>('/api/chat-sessions/s/' + encodeURIComponent(id), {
      signal,
    }),
  searchBoards: (input: BoardSearchDto, signal?: AbortSignal) =>
    requestJson<BoardSearchPageDto>('/api/chat-sessions/boards/search', {
      method: 'POST',
      body: JSON.stringify(input),
      signal,
    }),
  readListSnapshot: chatSessionListRequestCache.peek,
  list: () =>
    chatSessionListRequestCache.get(() =>
      requestJson<ChatSession[]>('/api/chat-sessions'),
    ),
  archived: (options: ChatSessionRequestOptions = {}) =>
    requestJson<ChatSession[]>('/api/chat-sessions/archived', {
      signal: options.signal,
      timeoutMs: 15_000,
    }),
  /** 某客户名下的全部会话（活跃 + 已归档），客户档案历史视图用。 */
  byClient: (clientId: string) =>
    requestJson<ChatSession[]>(
      `/api/chat-sessions/by-client/${encodeURIComponent(clientId)}`,
    ),
  create: async (title?: string, temporary = false) => {
    const submissionId = globalThis.crypto?.randomUUID?.();
    const token = getAuthTokenSnapshot();
    try {
      return await requestJson<ChatSession>('/api/chat-sessions', {
        method: 'POST',
        body: JSON.stringify({ title, temporary, submission_id: submissionId }),
        timeoutMs: 15000,
      });
    } catch (error) {
      if (
        !submissionId ||
        !isAuthTokenSnapshotCurrent(token) ||
        (error as { status?: number })?.status !== 0
      )
        throw error;
      return await requestJson<ChatSession>(
        '/api/chat-sessions/created/' +
          submissionId +
          '?temporary=' +
          temporary,
        { timeoutMs: 10000 },
      );
    } finally {
      clearChatSessionsCache();
    }
  },
  update: (sessionId: string, title: string) =>
    requestJson<SuccessResponse>(
      `/api/chat-sessions/s/${encodeURIComponent(sessionId)}`,
      { method: 'PATCH', body: JSON.stringify({ title }) },
    ).finally(clearChatSessionsCache),
  archive: archiveChatSessionRequest,
  remove: archiveChatSessionRequest,
  restore: (sessionId: string) =>
    requestJson<ChatSession>(
      `/api/chat-sessions/s/${encodeURIComponent(sessionId)}/restore`,
      { method: 'POST', timeoutMs: 15_000 },
    ).finally(clearChatSessionsCache),
  shares: (sid: string, signal?: AbortSignal) =>
    requestJson<ShareLinkDto[]>(
      '/api/chat-sessions/s/' + encodeURIComponent(sid) + '/shares',
      { signal },
    ),
  revokeShare: (sid: string, id: string) =>
    requestJson<SuccessResponse>(
      '/api/chat-sessions/s/' +
        encodeURIComponent(sid) +
        '/shares/' +
        encodeURIComponent(id),
      { method: 'DELETE' },
    ).finally(clearChatSessionsCache),
  previewShare: (sid: string, scope: ShareScopeDto, signal?: AbortSignal) =>
    requestJson<SharePreviewDto>(
      '/api/chat-sessions/s/' + encodeURIComponent(sid) + '/share/preview',
      { method: 'POST', body: JSON.stringify(scope), signal },
    ),
  share: (
    sessionId: string,
    scope: ShareScopeDto,
    digest: string,
    options: ChatSessionRequestOptions = {},
  ) =>
    requestJson<ChatSessionShareResponse>(
      `/api/chat-sessions/s/${encodeURIComponent(sessionId)}/share`,
      {
        method: 'POST',
        body: JSON.stringify({ scope, digest }),
        signal: options.signal,
        timeoutMs: 15_000,
      },
    ).finally(clearChatSessionsCache),
  shared: (token: string, options: ChatSessionRequestOptions = {}) =>
    requestJson<SharedChatSession>(
      `/api/chat-sessions/shared/${encodeURIComponent(token)}`,
      { signal: options.signal, timeoutMs: 15_000 },
    ),
  createStreamTicket: (
    sessionId: string,
    options: ChatSessionRequestOptions = {},
  ) =>
    requestJson<ChatSessionStreamTicket>(
      `/api/chat-sessions/s/${encodeURIComponent(sessionId)}/stream-ticket`,
      { method: 'POST', signal: options.signal, timeoutMs: 15_000 },
    ),
  turn: (sessionId: string, id: string, after: number, epoch: number) =>
    requestJson<import('./utils/turn-replay').ReplySnapshot>(
      `/api/chat-sessions/s/${encodeURIComponent(sessionId)}/turns/${encodeURIComponent(id)}?after_seq=${after}&epoch=${epoch}`,
      { timeoutMs: 5000 },
    ),
  cancel: (sessionId: string, requestId: string) =>
    requestJson<SuccessResponse>(
      `/api/chat-sessions/s/${encodeURIComponent(sessionId)}/messages/cancel`,
      {
        method: 'POST',
        body: JSON.stringify({ request_id: requestId }),
        timeoutMs: 15_000,
      },
    ),
  board: (sessionId: string, messageId: string) =>
    requestJson<OriginalBoardDto>(
      `/api/chat-sessions/s/${encodeURIComponent(sessionId)}/boards/${encodeURIComponent(messageId)}`,
    ),

  boards: (sessionId: string) =>
    requestJson<SessionBoardListResponseDto>(
      `/api/chat-sessions/s/${encodeURIComponent(sessionId)}/boards`,
      { timeoutMs: 15_000 },
    ),
  messages: (
    sessionId: string,
    limit = 50,
    before?: string,
    beforeId?: string,
  ) =>
    requestJson<SessionMessageListResponseDto>(
      `/api/chat-sessions/s/${encodeURIComponent(sessionId)}/messages?limit=${limit}${before ? `&before=${encodeURIComponent(before)}` : ''}${before && beforeId ? `&before_id=${encodeURIComponent(beforeId)}` : ''}`,
      { timeoutMs: 15_000 },
    ),
  send: async (
    sessionId: string,
    content: string,
    options?: ChatSessionSendOptions,
    requestOptions?: ChatSessionRequestOptions,
  ) => {
    let body: ChatSessionSendRequestDto;

    if (options?.inputKind === 'user_pasted_board') {
      const pastedBoard = options.pastedBoard;
      if (!pastedBoard) {
        throw new Error('pastedBoard is required for user_pasted_board input');
      }
      body = {
        content,
        skip_memory: options?.skipMemory,
        max_charge_coins: options?.maxChargeCoins,
        selected_board_message_id: options.selectedBoardMessageId,
        input_kind: 'user_pasted_board',
        pasted_board: pastedBoard,
      };
    } else {
      body = {
        content,
        skip_memory: options?.skipMemory,
        max_charge_coins: options?.maxChargeCoins,
        selected_board_message_id: options?.selectedBoardMessageId,
        comparison_board_message_id: options?.comparisonBoardMessageId,
        new_chart_pair: options?.newChartPair,
        chart_mode: options?.chartMode,
        memory_action: options?.memoryAction,
        input_kind: options?.inputKind,
        interactive_answer: options?.interactiveAnswer,
        question_id: options?.questionId,
        question_answers: options?.questionAnswers,
      };
    }

    const owner = requestOptions?.userId;
    const before = pendingSend(owner, sessionId);
    if (
      before &&
      (before.content !== content ||
        JSON.stringify(before.options) !== JSON.stringify(options))
    )
      throw new ReceiptPending();
    const submissionId =
      before?.id ??
      (await beginSubmission(
        requestOptions?.userId,
        sessionId,
        JSON.stringify(body),
      ));
    if (submissionId) {
      body.submission_id = submissionId;
      if (owner)
        storeSend(owner, sessionId, {
          id: submissionId,
          content,
          options,
          created: before?.created ?? Date.now(),
        });
    }
    const fetchOptions: Parameters<typeof requestJson>[1] = {
      method: 'POST',
      body: JSON.stringify(body),
      exposeServerErrorMessage: true,
      headers: {
        'x-no-compression': '1',
      },
      // 纵深防御兜底，不是本次卡死场景的根因修复——正常情况下这个请求会很快
      // 返回（后端排队即提前 accept），真正长时间无响应更可能是连接层面异常。
      timeoutMs: 15_000,
    };

    if (requestOptions?.signal) {
      fetchOptions.signal = requestOptions.signal;
    }

    const path = `/api/chat-sessions/s/${encodeURIComponent(sessionId)}/messages`;
    const clear = () =>
      acknowledgeSubmission(requestOptions?.userId, sessionId, submissionId);
    if (before) {
      // An explicit retry may POST only the same id, and only after a negative receipt.
      const receipt = await findReceipt(
        sessionId,
        before.id,
        requestOptions?.signal,
      );
      if (receipt) {
        clear();
        return receipt;
      }
      if (receipt === undefined) throw new ReceiptPending();
    }
    try {
      const received = await requestJson<ChatSessionSendResponseDto>(
        path,
        fetchOptions,
      );
      clear();
      return received;
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status && status < 500) clear();
      if (
        submissionId &&
        !requestOptions?.signal?.aborted &&
        (!status || status >= 500)
      ) {
        for (const wait of [0, 400, 1200]) {
          if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
          if (requestOptions?.signal?.aborted) break;
          const receipt = await findReceipt(
            sessionId,
            submissionId,
            requestOptions?.signal,
          );
          if (receipt) {
            clear();
            return receipt;
          }
        }
        if (owner) throw new ReceiptPending();
      }
      throw error;
    } finally {
      clearChatSessionsCache();
    }
  },
};
