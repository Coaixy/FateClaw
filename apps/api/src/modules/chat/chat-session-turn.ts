import type { MemoryRequestScope } from '@fateclaw/contracts/memory';
import { prepareMemoryAdmissionScope } from '#modules/memory/repository';
import { MemoryError } from '#modules/memory/domain';
import { filterSessionContextMessages } from './session-context-access.js';

import crypto from 'node:crypto';
import type { ChatSessionSendResponseDto } from '@fateclaw/contracts/chat';
import type { SuccessResponse } from '@fateclaw/contracts/common';
import {
  getChatSession,
  getSessionMessageById,
  getSessionMessagesWithToolContext,
} from '#infrastructure/db';
import { logger } from '#infrastructure/logger';
import { SessionBillingConflict } from '#modules/billing/session-billing';
import {
  getRequestWalletSnapshot,
  type RequestWalletSnapshot,
} from '#modules/billing/wallet';
import { BILLING_ARREARS_MESSAGE } from '#modules/billing/plans';
import { resolveUserLlmRuntime } from '#modules/system/system-config';
import { dispatchAiChatPrompt } from '#runtime/resident-agent';
import { cancelTurn } from '#runtime/turns/queue';
import { normalizeOwnedChatSessionTitle } from '#shared/chat-session-title-policy';
import { fail, ok, type ServiceResult } from '#shared/service-result';
import type { ChatSession, NewMessage } from '#shared/types';
import {
  buildSessionBoardContexts,
  messageHasBoardContext,
  type SessionBoardContextDto,
} from './active-board-context.js';
import { getOwnedSession } from './chat-session-access.js';
import type { NormalizedChatSessionMessageInput } from './pasted-board-input.js';
import {
  WEB_CHAT_ASSISTANT_NAME,
  WEB_CHAT_USER_NAME,
} from './web-chat-runtime.js';

export interface OwnedChatSessionTurnOptions {
  reservedRequestId?: string;
  submission?: { id: string; hash: string };
}
interface PreparedOwnedChatSessionTurn {
  userMessage: NewMessage;
  userId: string;
  session: ChatSession;
  input: NormalizedChatSessionMessageInput;
  msgId: string;
  requestId: string;
  llmRuntime: Awaited<ReturnType<typeof resolveUserLlmRuntime>>;
  submission?: OwnedChatSessionTurnOptions['submission'];
  sessionBoardContexts: SessionBoardContextDto[];
  walletSnapshot: RequestWalletSnapshot;
  memoryScope: MemoryRequestScope;
}

function isPaymentRequiredError(errorMessage: string): boolean {
  return (
    errorMessage.includes('余额不足') ||
    errorMessage.includes('积分不足') ||
    errorMessage.includes('欠费')
  );
}

function createAiChatRequestId(): string {
  return `aichat-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
}

function buildSelectedBoardContext(message: NewMessage): boolean {
  return messageHasBoardContext(message);
}

export async function cancelOwnedChatSessionMessage(
  userId: string,
  sessionId: string,
  requestId?: string,
): Promise<ServiceResult<SuccessResponse>> {
  const sessionResult = await getOwnedSession(userId, sessionId);
  if (!sessionResult.ok) {
    return sessionResult;
  }

  await cancelTurn(userId, sessionId, requestId);
  return ok({ success: true });
}

export async function sendOwnedChatSessionMessage(
  userId: string,
  sessionId: string,
  input: NormalizedChatSessionMessageInput,
  options: OwnedChatSessionTurnOptions = {},
): Promise<ServiceResult<ChatSessionSendResponseDto>> {
  const prepared = await prepareOwnedChatSessionTurn(
    userId,
    sessionId,
    input,
    options,
  );
  if (!prepared.ok) {
    return prepared;
  }

  return enqueuePreparedOwnedChatSessionTurn(prepared.data);
}

async function prepareOwnedChatSessionTurn(
  userId: string,
  sessionId: string,
  input: NormalizedChatSessionMessageInput,
  options: OwnedChatSessionTurnOptions = {},
): Promise<ServiceResult<PreparedOwnedChatSessionTurn>> {
  const sessionResult = await getOwnedSession(userId, sessionId);
  if (!sessionResult.ok) {
    return sessionResult;
  }

  const session = sessionResult.data;
  let memoryScope: MemoryRequestScope;
  try {
    memoryScope = await prepareMemoryAdmissionScope({
      ownerUserId: userId,
      sessionId: session.id,
    });
  } catch (error) {
    if (error instanceof MemoryError)
      return fail(error.statusCode, error.message);
    throw error;
  }
  // Historical allowance sessions require explicit opt-in before a paid turn.
  if (input.expectedPool === 'benefit' || session.model_pool_key === 'benefit')
    return fail(409, '请先确认改为按量扣积分，然后重新发送。');
  const walletSnapshot = await getRequestWalletSnapshot(userId);
  if (walletSnapshot.wallet.inArrears) {
    return fail(402, BILLING_ARREARS_MESSAGE);
  }
  const msgId = 'aichat-' + crypto.randomUUID();
  const selectedBoardMessageId = input.selectedBoardMessageId;
  const selectedBoardContext = selectedBoardMessageId
    ? await (async () => {
        const selectedBoardMessage = await getSessionMessageById(
          session.account_id,
          session.id,
          selectedBoardMessageId,
        );
        if (!selectedBoardMessage) {
          return fail(404, '指定的盘面消息不存在');
        }
        if (!buildSelectedBoardContext(selectedBoardMessage)) {
          return fail(400, '指定的消息不包含可用盘面');
        }
        return ok(true);
      })()
    : null;
  if (selectedBoardContext && !selectedBoardContext.ok) {
    return selectedBoardContext;
  }

  const requestId = options.reservedRequestId ?? createAiChatRequestId();
  try {
    const currentSession = await getChatSession(session.id);
    if (!currentSession || currentSession.user_id !== userId)
      throw new Error('会话不存在或无权访问');
    if (currentSession.model_pool_key === 'benefit')
      throw new SessionBillingConflict(
        '请先确认改为按量扣积分，然后重新发送。',
      );
    const llmRuntime = await resolveUserLlmRuntime(userId);
    const userMessage: NewMessage = {
      id: msgId,
      account_id: session.account_id,
      user_id: userId,
      sender: userId,
      sender_name: WEB_CHAT_USER_NAME,
      content: input.content,
      metadata:
        input.inputKind === 'user_pasted_board'
          ? {
              kind: 'user_pasted_board',
              category: input.pastedBoard?.category,
            }
          : input.interactiveAnswer
            ? { interactive_answer: true }
            : null,

      timestamp: new Date().toISOString(),
      is_from_me: false,
      is_bot_message: false,
      session_id: session.id,
    };
    const boardMessages = await filterSessionContextMessages({
      forInference: true,
      scope: memoryScope,
      accountId: session.account_id,
      sessionId: session.id,
      messages: await getSessionMessagesWithToolContext(
        session.account_id,
        session.id,
      ),
      selectedBoardMessageId,
    });
    const sessionBoardContexts = buildSessionBoardContexts(boardMessages, {
      selectedBoardMessageId,
      currentPastedBoard:
        input.inputKind === 'user_pasted_board' && input.pastedBoard
          ? {
              sourceMessageId: msgId,
              pastedBoard: input.pastedBoard,
              createdAt: userMessage.timestamp,
            }
          : undefined,
    });
    if (selectedBoardMessageId) {
      const selected = sessionBoardContexts.find(
        (b) => b.sourceMessageId === selectedBoardMessageId,
      );
      if (!selected) return fail(409, '原盘无法读取，请重新选择。');
      selected.selectedByUser = true;
      if (input.comparisonBoardMessageId) {
        const other = sessionBoardContexts.find(
          (b) => b.sourceMessageId === input.comparisonBoardMessageId,
        );
        if (!other || other === selected)
          return fail(409, '对照盘无法读取，请重新选择两张原盘。');
        other.selectedByUser = true;
        sessionBoardContexts.splice(
          0,
          sessionBoardContexts.length,
          selected,
          other,
        );
      }
    }
    return ok({
      userId,
      userMessage,
      session,
      input,
      msgId,
      requestId,
      llmRuntime,
      submission: options.submission,
      sessionBoardContexts,
      walletSnapshot,
      memoryScope,
    });
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    logger.error(
      { accountId: session.account_id, sessionId: session.id, err },
      'AI 对话: 请求准备失败',
    );

    if (err instanceof MemoryError) return fail(err.statusCode, errorMessage);
    if (err instanceof SessionBillingConflict) return fail(409, errorMessage);
    if (isPaymentRequiredError(errorMessage)) {
      return fail(402, errorMessage);
    }

    return fail(502, '消息暂未确认，请保留输入，稍后重试。');
  }
}

async function readPersistedChatSessionTitle(
  sessionId: string,
): Promise<string | undefined> {
  try {
    const session = await getChatSession(sessionId);
    return session ? normalizeOwnedChatSessionTitle(session.title) : undefined;
  } catch (err) {
    // A title refresh must not fail an admitted turn or release its processing lock.
    logger.warn({ sessionId, err }, 'Failed to refresh chat session title');
    return undefined;
  }
}

async function dispatchPreparedChatTurn(
  prepared: PreparedOwnedChatSessionTurn,
) {
  const { input, llmRuntime, msgId, requestId, session } = prepared;
  return dispatchAiChatPrompt({
    accountId: session.account_id,
    userMessage: input.content,
    submission: prepared.submission,
    questionId: input.questionId,
    questionAnswers: input.questionAnswers,
    maxChargeCoins: input.maxChargeCoins,
    chartMode: input.chartMode,
    memoryAction: input.memoryAction,
    skipMemory: input.skipMemory,
    inputKind: input.inputKind,
    pastedBoard: input.pastedBoard,
    history: [],
    sessionBoardContexts: prepared.sessionBoardContexts,
    newChartPair: input.newChartPair,
    memoryScope: prepared.memoryScope,
    userName: WEB_CHAT_USER_NAME,
    assistantName: WEB_CHAT_ASSISTANT_NAME,
    sessionId: session.id,
    userMessageId: msgId,
    messageToPersist: prepared.userMessage,
    requestId,
    llmRuntime,
    walletSnapshot: prepared.walletSnapshot,
    waitForResponse: false,
  });
}

async function enqueuePreparedOwnedChatSessionTurn(
  prepared: PreparedOwnedChatSessionTurn,
): Promise<ServiceResult<ChatSessionSendResponseDto>> {
  const { requestId, session } = prepared;

  try {
    const output = await dispatchPreparedChatTurn(prepared);

    if (output.status === 'error') {
      const errorMessage =
        output.publicErrorText || output.text || output.error || 'AI 处理失败';
      return fail(
        isPaymentRequiredError(errorMessage) ? 402 : 502,
        errorMessage,
      );
    }

    return ok({
      text: '',
      accepted: true,
      request_id: output.requestId || requestId,
      session_title: await readPersistedChatSessionTitle(session.id),
    });
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    logger.error(
      { accountId: session.account_id, sessionId: session.id, err },
      'AI 对话: 请求入队失败',
    );

    if (err instanceof MemoryError) return fail(err.statusCode, errorMessage);
    if (err instanceof SessionBillingConflict) return fail(409, errorMessage);
    if (isPaymentRequiredError(errorMessage)) {
      return fail(402, errorMessage);
    }

    return fail(502, '消息暂未确认，请保留输入，稍后重试。');
  }
}
