'use client';

import {
  lazy,
  Suspense,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { ArrowDown, Plus, CircleStop } from 'lucide-react';

import {
  AiChatComposer,
  shouldSendOnEnter,
} from '@/components/ai-chat/ai-chat-composer';
import { MeteredPriceButton } from '@/components/settings/metered-pricing';
import { useChatService } from '@/features/model-settings/use-chat-service';
import { ChatLoadingState } from '@/components/chat/chat-loading-state';
import {
  shouldPromptForPastedBoard,
  type UserPastedBoardInput,
} from '@/features/chat/pasted-board-input';
import { startUserPastedBoardSubmission } from '@/features/chat/pasted-board-submission';
import {
  filterProgressMessages,
  getLatestProgressLabel,
} from '@/features/chat/utils/display';
import {
  stageLoginDraft,
  STAGE_GUEST_CHAT,
  readPendingPreview,
  finishPendingPreview,
  takeLoginDraft,
  takeGuestPreview,
  type GuestPreview,
  clearLoginDraft,
} from '@/features/chat/login-handoff';
import { useBoardDraft } from '@/features/chat/hooks/use-board-draft';
import { parseToolContext } from '@/features/chat/utils/tool-context';
import { TurnPermissions, memoryActions, chartModes } from './turn-permissions';
import { useTurnDraft } from '@/features/chat/hooks/use-turn-draft';
import { BoardPicker } from './board-picker';
import {
  boardIdentity,
  boardLabel,
  type QuestionResponse,
} from '@fateclaw/contracts/chat';
import {
  replySteps,
  typedQuestionChoice,
} from '@/features/chat/interactive-questions';
import { renderPastedBoardContext } from './pasted-board-context';
import { Welcome } from './letfate-landscape';
import { Button, IconButton } from '@fateclaw/chat-ui/ui';
import {
  chatSessionsApi,
  type ChatSession,
  findReceipt,
} from '@/features/chat/api';
import { usePendingSend, clearSend } from '@/features/chat/utils/outbox';
import { acknowledgeSubmission } from '@/features/chat/utils/submission';
import { useChatMessages } from '@/features/chat/hooks/use-chat-messages';
import { type ChatDraftSubmission } from '@/features/chat/hooks/use-chat-draft';
import { useChatSessions } from '@/features/chat/hooks/use-chat-sessions';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { useChartSheet } from '@/features/chat/hooks/use-chart-sheet';
import { usePastedBoard } from '@/features/chat/hooks/use-pasted-board';
import { useReplyStatus } from '@/features/chat/hooks/use-reply-status';
import { useBillingSnapshot } from '@/features/billing/hooks/use-billing-snapshot';
import { paipanApi, type PaipanCommitResponse } from '@/features/paipan/api';
import { buildLoginHref } from '@/lib/auth-redirect';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/use-toast';

const AiChatMessageList = lazy(() =>
  import('./ai-chat-message-list').then(({ AiChatMessageList }) => ({
    default: AiChatMessageList,
  })),
);

const PaipanSheet = dynamic(
  () => import('./paipan-sheet').then((m) => m.PaipanSheet),
  { ssr: false, loading: () => <ChatSheetLoading /> },
);
const MatterDialog = dynamic(
  () => import('./journal').then((m) => m.MatterDialog),
  { ssr: false, loading: () => <ChatSheetLoading /> },
);
const TurnMemory = dynamic(
  () => import('./turn-memory').then((m) => m.TurnMemory),
  { ssr: false, loading: () => <ChatSheetLoading /> },
);
const BilledReply = dynamic(
  () => import('./billed-reply').then((m) => m.BilledReply),
  { ssr: false, loading: () => <ChatSheetLoading /> },
);
const OriginalBoard = dynamic(
  () => import('./original-board').then((m) => m.OriginalBoard),
  { ssr: false, loading: () => <ChatSheetLoading /> },
);
const QuestionCard = dynamic(
  () => import('./question-card').then((m) => m.QuestionCard),
  { ssr: false, loading: () => <ChatSheetLoading /> },
);

const PastedBoardSheet = dynamic(
  () =>
    import('@/components/ai-chat/pasted-board-sheet').then(
      (module) => module.PastedBoardSheet,
    ),
  { ssr: false, loading: () => <ChatSheetLoading /> },
);

export function AiChatWorkspace() {
  const { t } = useI18n();
  const { toast } = useToast();
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const { status: billingStatus, loading: billingLoading } =
    useBillingSnapshot();
  const {
    chatAvailable,
    loading: sessionsLoading,
    sessions,
    selectedSession,
    selectedSessionRevision,
    setSelectedSession,
    createSession,
    touchSession,
  } = useChatSessions();
  const {
    input,
    setInput,
    takeDraft,
    restoreDraft,
    adoptDraft,
    dismissedQuestion,
    dismissQuestion,
    rawLimit,
    setRawLimit,
    maxChargeCoins,
    invalidLimit,
    memoryAction,
    allowMemory,
    saveMode,
    chartMode,
    setMemoryFlag,
    skipMemory,
  } = useTurnDraft(user?.id, selectedSession);
  const [receipt, setReceipt] = useState<{ request: string; reply: string }>();
  const [matter, setMatter] = useState<string>();
  const [memoryRequest, setMemoryRequest] = useState<string>();
  const [original, setOriginal] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const [pendingPreview, setPendingPreview] = useState<string>();
  const [claiming, setClaiming] = useState(false);
  const [newBoardId, setNewBoardId] = useState<string>();
  const { board: selectedBoard, setBoard } = useBoardDraft({
    userId: user?.id,
    sessionId: selectedSession,
  });
  const activeSubmissionRef = useRef<ChatDraftSubmission | null>(null);
  const {
    pastedBoardSheet,
    dispatchPastedBoard,
    pasteChoice,
    dispatchPasteChoice,
    handleComposerPaste,
    openPastedBoardSheet,
    closePastedBoardSheet,
    handleUsePasteAsBoard,
    handleKeepPasteAsMessage,
  } = usePastedBoard(setInput);
  const createdForPaste = useRef<string | null>(null);
  const createSessionWithDraft = useCallback(
    async (onCreated?: (session: ChatSession) => void) => {
      return createSession((session) => {
        if (pastedBoardSheet.sheetOpen) createdForPaste.current = session.id;
        onCreated?.(session);
        adoptDraft(session.id, activeSubmissionRef.current ?? undefined);
      });
    },
    [createSession, adoptDraft, pastedBoardSheet.sheetOpen],
  );
  const {
    paipanSheetConfig,
    dispatchPaipanSheetConfig,
    paipanCatalogState,
    reloadCatalog,
  } = useChartSheet(user?.id);
  const chatMessages = useChatMessages({
    userId: user?.id,
    chatAvailable,
    selectedSession,
    selectedSessionRevision,
    sessions,
    createSession: createSessionWithDraft,
    touchSession,
  });
  const pendingSend = usePendingSend(user?.id, selectedSession);
  const awaitingReceipt = !!pendingSend && !chatMessages.sending;
  const refreshChat = chatMessages.refreshMessages;
  useEffect(() => {
    if (!user?.id || !awaitingReceipt || !pendingSend) return;
    const controller = new AbortController();
    void findReceipt(selectedSession, pendingSend.id, controller.signal).then(
      (receipt) => {
        if (!receipt || controller.signal.aborted) return;
        acknowledgeSubmission(user.id, selectedSession, pendingSend.id);
        void refreshChat();
      },
    );
    return () => controller.abort();
  }, [awaitingReceipt, pendingSend, user?.id, selectedSession, refreshChat]);
  const selectedSessionInfo = sessions.find(
    (entry) => entry.id === selectedSession,
  );
  // Deep links may target an older session outside the sidebar's 500 rows.
  useEffect(() => {
    if (
      !user?.id ||
      sessionsLoading ||
      !selectedSession ||
      selectedSessionInfo ||
      sessions.length < 500
    )
      return;
    const controller = new AbortController();
    void chatSessionsApi
      .session(selectedSession, controller.signal)
      .then((session) => {
        if (
          !controller.signal.aborted &&
          session.id === selectedSession &&
          session.account_id === 'web:' + user.id
        )
          touchSession(session.id, session);
      })
      .catch(() => {
        /* The history request handles unavailable sessions. */
      });
    return () => controller.abort();
  }, [
    selectedSession,
    selectedSessionInfo,
    sessions.length,
    sessionsLoading,
    touchSession,
    user?.id,
  ]);
  const service = useChatService({
    userId: user?.id,
    sessionId: selectedSession || undefined,
    session: selectedSessionInfo,
    sending: chatMessages.sending,
    onSessionChange: touchSession,
  });
  // Older servers may still bind an existing session to an allowance. Never
  // silently switch that session to metered billing.
  const canSwitchToMetered =
    service.poolKey === 'benefit' && Boolean(service.overview?.model);
  const showServiceNotice =
    chatAvailable &&
    !service.busy &&
    (Boolean(service.error) ||
      Boolean(
        service.overview && (!service.overview.model || canSwitchToMetered),
      ));
  const modelControl = showServiceNotice ? (
    <div className="lf-service-notice" aria-live="polite">
      <span>
        {t(
          canSwitchToMetered
            ? 'letfate.legacyUnavailable'
            : 'letfate.unavailable',
        )}
      </span>
      <button
        type="button"
        disabled={chatMessages.sending}
        onClick={() => void service.refresh()}
      >
        {t('letfate.reloadService')}
      </button>
      {canSwitchToMetered && (
        <button
          type="button"
          disabled={chatMessages.sending}
          onClick={() => void service.confirmMetered()}
        >
          {t('letfate.switchMetered')}
        </button>
      )}
    </div>
  ) : (
    <MeteredPriceButton
      model={service.overview?.model}
      guest={!user}
      limit={rawLimit}
      onLimit={setRawLimit}
    />
  );
  const selectedSessionMessagesLoaded =
    !selectedSession || chatMessages.loadedSessionId === selectedSession;
  const continuationBlocked =
    selectedSessionMessagesLoaded && chatMessages.continuationBlocked;
  const previousScope = useRef({ selectedSession, userId: user?.id });
  useEffect(() => {
    if (
      previousScope.current.selectedSession === selectedSession &&
      previousScope.current.userId === user?.id
    )
      return;
    // A first message creates a session before the message POST. Keep only
    // that originating form mounted until the submission has an outcome.
    if (
      previousScope.current.userId !== user?.id ||
      createdForPaste.current !== selectedSession
    )
      dispatchPastedBoard({ type: 'close' });
    createdForPaste.current = null;
    previousScope.current = { selectedSession, userId: user?.id };
    setOriginal(undefined);
    setReceipt(undefined);
    setMemoryRequest(undefined);
    allowMemory(undefined);
    setMatter(undefined);
    setChoosing(false);
    dispatchPaipanSheetConfig({ type: 'close' });
    dispatchPasteChoice({ type: 'clear' });
    setPendingPreview(undefined);
  }, [
    allowMemory,
    dispatchPaipanSheetConfig,
    dispatchPastedBoard,
    dispatchPasteChoice,
    selectedSession,
    user?.id,
  ]);

  useEffect(() => {
    if (!selectedSession || !selectedSessionMessagesLoaded || !user?.id) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('sid') !== selectedSession) return;
    const hash = new URLSearchParams(url.hash.slice(1));
    const request = hash.get('receipt'),
      reply = hash.get('reply');
    if (request && reply && request.length <= 256 && reply.length <= 256) {
      setReceipt({ request, reply });
      url.hash = '';
      window.history.replaceState(window.history.state, '', url);
      return;
    }
    const target = hash.get('board');
    if (target && target.length <= 256) {
      setOriginal(target);
      url.hash = '';
      window.history.replaceState(window.history.state, '', url);
    }
  }, [selectedSession, selectedSessionMessagesLoaded, user?.id]);

  useEffect(() => {
    if (authLoading || user || selectedSession) return;
    function prepare(event: Event) {
      if (input.trim() && !stageLoginDraft(input)) {
        toast('error', t('letfate.noStorage'));
        event.preventDefault();
      }
    }
    window.addEventListener(STAGE_GUEST_CHAT, prepare);
    return () => window.removeEventListener(STAGE_GUEST_CHAT, prepare);
  }, [input, t, toast, user, authLoading, selectedSession]);
  useEffect(() => {
    if (!user || !pendingPreview || claiming) return;
    const saved = readPendingPreview(user.id);
    if (!saved) return;
    const timer = setTimeout(
      () => {
        finishPendingPreview(pendingPreview);
        setPendingPreview(undefined);
        toast('error', t('letfate.expire'));
      },
      Math.max(0, saved.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [user, pendingPreview, claiming, toast, t]);
  const requestLogin = useCallback(
    (draft?: string, preview?: GuestPreview) => {
      if (!stageLoginDraft(draft?.trim() ?? '', preview)) {
        toast('error', t('letfate.noStorage'));
        return;
      }
      router.push(buildLoginHref());
    },
    [router, t, toast],
  );

  useEffect(() => {
    if (authLoading) return;
    if (!user?.id && !selectedSession) {
      const recovered = takeGuestPreview();
      if (recovered)
        dispatchPaipanSheetConfig({ type: 'openPreChat', recovered });
      return;
    }
    if (selectedSession) return;
    if (!user?.id) {
      clearLoginDraft();
      return;
    }
    const transfer = takeLoginDraft(user.id);
    const preview =
      transfer?.previewId ?? readPendingPreview(user.id)?.previewId;
    if (preview) setPendingPreview(preview);
    if (!transfer) return;
    if (transfer.question)
      setInput((current) =>
        current && current !== transfer.question
          ? current + '\n' + transfer.question
          : transfer.question,
      );
  }, [
    dispatchPaipanSheetConfig,
    authLoading,
    user?.id,
    selectedSession,
    setInput,
  ]);

  const displayMessages = useMemo(
    () => filterProgressMessages(chatMessages.messages),
    [chatMessages.messages],
  );
  const lastMessage = displayMessages.at(-1);
  useEffect(() => {
    if (!newBoardId || !displayMessages.some((m) => m.id === newBoardId))
      return;
    // A directly committed board has no agent request ID. Its entrance is
    // local to this commit, not to subsequent visits to the session.
    const frame = requestAnimationFrame(() => setNewBoardId(undefined));
    return () => cancelAnimationFrame(frame);
  }, [newBoardId, displayMessages]);
  const expires = lastMessage?.metadata?.question_expires_at;
  const [elapsedCard, setElapsedCard] = useState<string>();
  useEffect(() => {
    if (!expires) return;
    const due = Date.parse(expires) - Date.now();
    const timer = setTimeout(() => setElapsedCard(expires), Math.max(0, due));
    return () => clearTimeout(timer);
  }, [expires]);
  const cardExpired =
    lastMessage?.metadata?.question_state === 'expired' ||
    !!(expires && elapsedCard === expires);
  const replyId = lastMessage?.metadata?.request_id || lastMessage?.id;
  const handleSend = useCallback(
    async (
      answer?: string,
      answerTo?: string,
      questionAnswers?: QuestionResponse[],
    ) => {
      const text = (answer ?? input).trim();
      let responding = Boolean(answer);
      if (
        !text ||
        awaitingReceipt ||
        chatMessages.sending ||
        pendingPreview ||
        !selectedSessionMessagesLoaded
      )
        return;
      if (continuationBlocked) return;
      if (authLoading) return;
      if (selectedBoard === null || invalidLimit) return;
      if (!answer && !selectedBoard && dismissedQuestion !== replyId) {
        const choice = typedQuestionChoice(lastMessage, text);
        if (choice) {
          responding = true;
          answerTo = choice.id;
          questionAnswers = choice.responses;
        }
      }
      if (!chatAvailable) {
        setInput(text);
        requestLogin(text);
        return;
      }
      if (service.blocked) {
        if (!service.busy)
          toast('error', service.error || t('letfate.unavailable'));
        return;
      }
      // The draft store is synchronous. Capture the submitted answer so a
      // failed POST can restore it, including across first-session creation.
      if (responding) setInput(text);
      const submission = takeDraft();
      activeSubmissionRef.current = submission;

      try {
        const sent = await chatMessages.sendMessageWithOptions(text, {
          ...(responding
            ? {
                interactiveAnswer: true,
                questionId: answerTo,
                ...(answerTo && questionAnswers ? { questionAnswers } : {}),
              }
            : {}),
          skipMemory: skipMemory || undefined,
          maxChargeCoins,
          selectedBoardMessageId: selectedBoard?.id,
          comparisonBoardMessageId: selectedBoard?.compareId,
          newChartPair: selectedBoard?.newPair,
          chartMode: selectedBoard ? undefined : chartMode,
          memoryAction: responding || skipMemory ? undefined : memoryAction,
        });
        if (sent) {
          setMemoryFlag('');
          saveMode('');
          allowMemory(undefined);
          setBoard(undefined);
          setChoosing(false);
        }
        if (!sent && answerTo) void chatMessages.refreshMessages();
        if (!sent && submission) restoreDraft(submission);
        return sent;
      } catch (error) {
        if (submission) restoreDraft(submission);
        toast(
          'error',
          error instanceof Error ? error.message : t('aiChat.sendFailed'),
        );
      } finally {
        if (activeSubmissionRef.current === submission)
          activeSubmissionRef.current = null;
      }
    },
    [
      allowMemory,
      chatAvailable,
      awaitingReceipt,
      chatMessages,
      selectedSessionMessagesLoaded,
      pendingPreview,
      selectedBoard,
      chartMode,
      memoryAction,
      saveMode,
      maxChargeCoins,
      skipMemory,
      setMemoryFlag,
      invalidLimit,
      setBoard,
      replyId,
      dismissedQuestion,
      lastMessage,
      setInput,
      service,
      continuationBlocked,
      authLoading,
      input,
      requestLogin,
      takeDraft,
      restoreDraft,
      t,
      toast,
    ],
  );

  const handleRetrySending = chatMessages.syncProgress;

  const handleStopGenerating = useCallback(() => {
    void chatMessages.stopGenerating();
  }, [chatMessages]);

  const handleInputChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(event.target.value);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!chatMessages.sending && shouldSendOnEnter(event)) {
      event.preventDefault();
      void handleSend();
    }
  };

  const handlePastedBoardSubmit = useCallback(
    async (
      pastedBoard: UserPastedBoardInput,
      onRejected: (reason: string) => void,
    ) => {
      if (authLoading) {
        return false;
      }

      if (!chatAvailable) {
        requestLogin(pastedBoard.content);
        return false;
      }
      if (continuationBlocked) {
        return false;
      }

      if (chatMessages.sending) {
        toast('error', t('aiChat.previousMessageProcessing'));
        return false;
      }
      if (invalidLimit) {
        toast('error', '请检查单轮上限');
        return false;
      }
      return startUserPastedBoardSubmission({
        pastedBoard,
        sendMessage: async (content, options) => {
          const submission =
            pastedBoardSheet.draftSource === 'manual' ? null : takeDraft();
          activeSubmissionRef.current = submission;
          try {
            const sent = await chatMessages.sendMessageWithOptions(
              content,
              {
                ...options,
                maxChargeCoins,
                skipMemory: skipMemory || undefined,
              },
              onRejected,
            );
            if (sent) {
              setMemoryFlag('');
              saveMode('');
              allowMemory(undefined);
            }
            if (!sent && submission) restoreDraft(submission);
            return sent;
          } catch (error) {
            if (submission) restoreDraft(submission);
            throw error;
          } finally {
            if (activeSubmissionRef.current === submission)
              activeSubmissionRef.current = null;
          }
        },
      });
    },
    [
      allowMemory,
      authLoading,
      chatAvailable,
      continuationBlocked,
      chatMessages,
      pastedBoardSheet.draftSource,
      saveMode,
      maxChargeCoins,
      skipMemory,
      setMemoryFlag,
      invalidLimit,
      takeDraft,
      restoreDraft,
      requestLogin,
      t,
      toast,
    ],
  );

  const progressLabel = chatMessages.sending
    ? chatMessages.run.phase === 'queued'
      ? t('letfate.preparingReply')
      : getLatestProgressLabel(chatMessages.messages, t)
    : null;
  const billingStatusReady = Boolean(user && !billingLoading && billingStatus);
  const billingArrears = Boolean(
    billingStatusReady && billingStatus && billingStatus.available_coins < 0,
  );
  const latestMessageNotice =
    selectedSession &&
    service.poolKey !== 'benefit' &&
    displayMessages.length > 0 &&
    billingStatusReady
      ? billingArrears
        ? 'arrears'
        : null
      : null;
  const switchingSession =
    Boolean(selectedSession) &&
    chatMessages.loading &&
    chatMessages.loadedSessionId !== selectedSession &&
    !chatMessages.sending;
  const showCenteredComposer =
    !selectedSession ||
    (!chatMessages.loading &&
      !chatMessages.sending &&
      displayMessages.length === 0);
  const questions = useMemo(() => {
    if (
      continuationBlocked ||
      switchingSession ||
      chatMessages.sending ||
      choosing ||
      selectedBoard ||
      pendingPreview
    )
      return;
    if (
      lastMessage &&
      selectedSession &&
      selectedSessionMessagesLoaded &&
      dismissedQuestion !== replyId
    )
      return cardExpired ? undefined : replySteps(lastMessage);
  }, [
    continuationBlocked,
    switchingSession,
    chatMessages.sending,
    choosing,
    selectedBoard,
    pendingPreview,
    lastMessage,
    cardExpired,
    dismissedQuestion,
    selectedSession,
    selectedSessionMessagesLoaded,
    replyId,
  ]);
  const questionId = lastMessage?.metadata?.question_id;
  const card =
    questions && questionId ? (
      <QuestionCard
        key={JSON.stringify([user?.id, selectedSession, questionId])}
        userId={user?.id}
        draftId={JSON.stringify([selectedSession, questionId])}
        animate={questionId === chatMessages.liveRequestId}
        catalog={paipanCatalogState.items}
        steps={questions}
        followOnMount={chatMessages.followingLatest}
        disabled={authLoading || Boolean(chatAvailable && service.blocked)}
        hasDraft={Boolean(input.trim())}
        loggedIn={chatAvailable}
        onDirectReply={() =>
          chatMessages.inputRef.current?.focus({ preventScroll: true })
        }
        onClose={() => {
          if (replyId) dismissQuestion(replyId);
          saveMode('read');
          chatMessages.inputRef.current?.focus({ preventScroll: true });
        }}
        boundQuestion
        onAnswer={async (text, fields) =>
          Boolean(await handleSend(text, questionId, fields))
        }
      />
    ) : null;
  const stopped = useReplyStatus(selectedSession, chatMessages.run.phase);
  const handlePaipanCommitted = useCallback(
    async (result: PaipanCommitResponse) => {
      if (result.session.account_id !== 'web:' + user?.id) return;
      setNewBoardId(result.resultMessage.id);
      touchSession(result.session.id, result.session);
      if (result.session.id === selectedSession) {
        if (paipanSheetConfig.revision) {
          const entry = parseToolContext(result.resultMessage.tool_context)[0];
          if (entry)
            setBoard({
              id: result.resultMessage.id,
              title: boardLabel({
                ...boardIdentity(
                  entry.skill,
                  entry.artifactData,
                  entry.artifactTitle,
                ),
                generation: entry.revision?.generation,
              }),
            });
        }
        await chatMessages.refreshMessages();
        return;
      }
      adoptDraft(result.session.id);
      setSelectedSession(result.session.id);
    },
    [
      chatMessages,
      selectedSession,
      user?.id,
      adoptDraft,
      paipanSheetConfig.revision,
      setBoard,
      setSelectedSession,
      touchSession,
    ],
  );

  const openPreChatPaipan = useCallback(
    (skill?: string) => {
      if (authLoading) {
        return;
      }

      dispatchPaipanSheetConfig({ type: 'openPreChat', skill });
    },
    [dispatchPaipanSheetConfig, authLoading],
  );

  const openCurrentSessionPaipan = useCallback(
    (skill?: string) => {
      if (authLoading) {
        return;
      }
      if (continuationBlocked) {
        return;
      }

      dispatchPaipanSheetConfig({ type: 'openCurrentSession', skill });
    },
    [dispatchPaipanSheetConfig, authLoading, continuationBlocked],
  );

  const handleClosePaipanSheet = useCallback(
    () => dispatchPaipanSheetConfig({ type: 'close' }),
    [dispatchPaipanSheetConfig],
  );
  const handleOpenComposerPastedBoard = useCallback(() => {
    if (authLoading) {
      return;
    }

    if (!chatAvailable) {
      requestLogin(input);
      return;
    }
    if (continuationBlocked) {
      return;
    }

    openPastedBoardSheet(
      shouldPromptForPastedBoard(input) ? input : '',
      'composer',
    );
  }, [
    authLoading,
    chatAvailable,
    continuationBlocked,
    input,
    openPastedBoardSheet,
    requestLogin,
  ]);
  const pastedBoardDisabled =
    authLoading || chatMessages.sending || continuationBlocked;
  const claimPreview = async () => {
    if (!pendingPreview || claiming) return;
    setClaiming(true);
    try {
      const result = await paipanApi.commit({
        target: 'new_session_from_preview',
        previewId: pendingPreview,
      });
      await handlePaipanCommitted(result);
      finishPendingPreview(pendingPreview);
      setPendingPreview(undefined);
    } catch (error) {
      toast(
        'error',
        error instanceof Error ? error.message : t('letfate.expire'),
      );
    } finally {
      setClaiming(false);
    }
  };
  const onSelectBoard = useCallback(
    (id: string, title: string, compareId?: string) => {
      setChoosing(false);
      setBoard({ id, title, compareId });
      chatMessages.inputRef.current?.focus({ preventScroll: true });
    },
    [setBoard, chatMessages.inputRef],
  );
  const restoreQuestion = useCallback(
    (question: string) => {
      setInput((draft) => draft || question);
      chatMessages.inputRef.current?.focus({ preventScroll: true });
    },
    [setInput, chatMessages.inputRef],
  );

  const composer = (
    <AiChatComposer
      inputRef={chatMessages.inputRef}
      input={input}
      sending={chatMessages.sending}
      stopping={chatMessages.stopping}
      disabled={authLoading || continuationBlocked}
      disabledMessage={chatMessages.continuationBlockMessage}
      tools={
        <div
          className="lf-tools"
          data-active={paipanSheetConfig.mode !== null || undefined}
        >
          <IconButton
            label={t('letfate.tools')}
            aria-haspopup="dialog"
            disabled={
              awaitingReceipt || pastedBoardDisabled || Boolean(pendingPreview)
            }
            onClick={() =>
              selectedSession ? openCurrentSessionPaipan() : openPreChatPaipan()
            }
          >
            <Plus size={18} strokeWidth={1.8} />
            <span>{t('letfate.toolLabel')}</span>
          </IconButton>
        </div>
      }
      selectedSession={selectedSession}
      hasMessages={!showCenteredComposer}
      modelControl={modelControl}
      sendDisabled={
        awaitingReceipt ||
        invalidLimit ||
        selectedBoard === null ||
        !selectedSessionMessagesLoaded ||
        service.blocked ||
        Boolean(pendingPreview)
      }
      pasteChoiceOpen={Boolean(pasteChoice.text)}
      pasteChoicePreview={pasteChoice.text}
      onInputChange={handleInputChange}
      onPaste={(event) =>
        handleComposerPaste(
          event,
          chatMessages.sending || continuationBlocked || !chatAvailable,
        )
      }
      onKeyDown={handleKeyDown}
      onUsePasteAsBoard={handleUsePasteAsBoard}
      onKeepPasteAsMessage={handleKeepPasteAsMessage}
      onDismissPasteChoice={() => {
        dispatchPasteChoice({ type: 'clear' });
      }}
      onSend={() => void handleSend()}
      onStop={handleStopGenerating}
    />
  );

  return (
    <div className={'lf-workspace' + (showCenteredComposer ? ' is-home' : '')}>
      <Welcome active={showCenteredComposer} />
      {chatMessages.historyError && (
        <div
          role="alert"
          className="mx-auto mb-2 flex w-full max-w-3xl items-center justify-between gap-2 rounded-lg border border-error/25 bg-error/5 px-3 py-2 text-[12px] text-error"
        >
          <span>{chatMessages.historyError}</span>
          <button
            type="button"
            onClick={() => void chatMessages.refreshMessages()}
            className="min-h-9 shrink-0 rounded-md px-2 hover:bg-error/10"
          >
            {t('aiChat.reading.retryHistory')}
          </button>
        </div>
      )}
      <div
        className={
          showCenteredComposer
            ? 'hidden'
            : 'relative flex min-h-0 flex-1 flex-col'
        }
      >
        <div
          ref={chatMessages.scrollRef}
          data-artifact-viewport
          className={`relative min-h-0 flex-1 overflow-y-auto overscroll-contain py-3 lg:py-5 ${
            chatMessages.sending ? '' : 'scroll-smooth'
          }`}
        >
          {showCenteredComposer ? null : (
            <Suspense fallback={<ChatLoadingState modern />}>
              <AiChatMessageList
                modern
                liveRequestId={chatMessages.liveRequestId}
                newBoardId={newBoardId}
                renderMessageContext={renderPastedBoardContext}
                onMatter={
                  selectedSession.startsWith('session-temp-')
                    ? undefined
                    : setMatter
                }
                onOpenMemory={setMemoryRequest}
                onOpenBoard={setOriginal}
                onSelectBoard={!continuationBlocked ? onSelectBoard : undefined}
                messages={displayMessages}
                questionCard={card}
                loading={chatMessages.loading}
                sending={chatMessages.sending}
                progressLabel={progressLabel}
                replySlow={chatMessages.replySlow}
                onRetry={handleRetrySending}
                onRestoreQuestion={
                  !input &&
                  !pendingPreview &&
                  !continuationBlocked &&
                  !selectedBoard &&
                  !choosing
                    ? restoreQuestion
                    : undefined
                }
                selectedSession={selectedSession}
                switchingSession={switchingSession}
                loadingOlder={chatMessages.loadingOlder}
                showCenteredComposer={false}
                latestMessageNotice={latestMessageNotice}
                composer={null}
              />
            </Suspense>
          )}
          {!showCenteredComposer && stopped && <AiChatFloatingStatus />}
        </div>

        {!showCenteredComposer && chatMessages.showScrollToLatest && (
          <div className="lf-jump">
            <button
              type="button"
              data-lf-latest
              onClick={chatMessages.scrollToLatest}
            >
              <ArrowDown size={13} aria-hidden="true" />
              {t(
                chatMessages.sending
                  ? 'aiChat.reading.newContent'
                  : 'aiChat.reading.latest',
              )}
            </button>
          </div>
        )}
      </div>

      <ComposerDock home={showCenteredComposer}>
        {choosing && selectedSession && (
          <BoardPicker
            key={selectedSession}
            sessionId={selectedSession}
            select={onSelectBoard}
            close={() => setChoosing(false)}
          />
        )}
        {awaitingReceipt && pendingSend && user && (
          <section className="lf-clarify" aria-label="核对发送状态">
            <strong>尚未确认收到消息</strong>
            <p className="line-clamp-2 break-all">{pendingSend.content}</p>
            <div className="lf-recover">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  clearSend(user.id, selectedSession, pendingSend.id);
                  const o = pendingSend.options;
                  if (o?.skipMemory) setMemoryFlag('1');
                  if (o?.inputKind === 'user_pasted_board') {
                    dispatchPastedBoard({
                      type: 'close',
                      retained: o.pastedBoard,
                    });
                    dispatchPastedBoard({
                      type: 'open',
                      draft: o.pastedBoard.content,
                      source: 'composer',
                    });
                  } else {
                    if (o?.selectedBoardMessageId)
                      setBoard({
                        id: o.selectedBoardMessageId,
                        compareId: o.comparisonBoardMessageId,
                        title: o.comparisonBoardMessageId
                          ? '甲盘 / 乙盘'
                          : '原盘',
                      });
                    else if (o?.newChartPair)
                      setBoard({
                        newPair: o.newChartPair,
                        title: o.newChartPair.join(' / '),
                      });
                    setInput((current) =>
                      current && current !== pendingSend.content
                        ? pendingSend.content + '\n\n' + current
                        : pendingSend.content,
                    );
                  }
                }}
              >
                取回原文
              </Button>
              <Button
                type="button"
                disabled={service.blocked || !selectedSessionMessagesLoaded}
                onClick={() =>
                  void chatMessages.sendMessageWithOptions(
                    pendingSend.content,
                    pendingSend.options,
                  )
                }
              >
                核对并重试
              </Button>
            </div>
          </section>
        )}
        {cardExpired && !chatMessages.sending && (
          <p role="status" className="text-center text-sm text-muted">
            问题卡已过期，可以在下方直接提问。
          </p>
        )}
        {pendingPreview && (
          <div className="lf-recover">
            <Button
              type="button"
              loading={claiming}
              onClick={() => void claimPreview()}
            >
              {t('letfate.keep')}
            </Button>
            <Button
              variant="ghost"
              type="button"
              disabled={claiming}
              onClick={() => {
                finishPendingPreview(pendingPreview);
                setPendingPreview(undefined);
              }}
            >
              {t('common.cancel')}
            </Button>
          </div>
        )}
        {invalidLimit && (
          <p className="text-sm text-error" role="alert">
            单轮上限已失效，请重新设置。
          </p>
        )}
        {((chartMode && !selectedBoard) || (memoryAction && !skipMemory)) && (
          <div className="lf-recover flex-wrap text-xs text-muted">
            {chartMode && !selectedBoard && (
              <button
                type="button"
                className="py-2"
                onClick={() => saveMode('')}
              >
                {chartModes[chartMode]} ×
              </button>
            )}
            {memoryAction && !skipMemory && (
              <button
                type="button"
                className="py-2"
                onClick={() => allowMemory(undefined)}
              >
                仅本轮允许{memoryActions[memoryAction]} ×
              </button>
            )}
          </div>
        )}
        {skipMemory && (
          <div className="lf-recover text-xs text-muted">
            <span>
              {selectedSession.startsWith('session-temp-') ? (
                '临时对话 · 记忆已关闭'
              ) : (
                <button
                  type="button"
                  className="py-2"
                  onClick={() => setMemoryFlag('')}
                >
                  本轮不使用记忆 ×
                </button>
              )}
            </span>
          </div>
        )}
        {selectedBoard === null && (
          <div className="lf-recover" role="alert">
            <span>请重新选择盘面</span>
            <Button type="button" onClick={() => setBoard()}>
              {t('common.cancel')}
            </Button>
          </div>
        )}
        {selectedBoard && (
          <div className="lf-recover">
            <Button
              variant="secondary"
              type="button"
              className="whitespace-normal text-xs leading-relaxed"
              aria-label={t('common.cancel') + ' · ' + selectedBoard.title}
              onClick={() => setBoard(undefined)}
            >
              {selectedBoard.newPair
                ? '同轮新建'
                : selectedBoard.compareId
                  ? '对照'
                  : t('letfate.saved')}{' '}
              · {selectedBoard.title} ×
            </Button>
          </div>
        )}
        {chatMessages.run.phase === 'syncing' &&
          displayMessages.some(
            (message) =>
              message.id.startsWith('opt-user-') &&
              message.metadata?.kind === 'user_pasted_board',
          ) && (
            <p role="status" className="text-center text-sm text-muted">
              {t('aiChat.boardSendPending')}
            </p>
          )}
        {chatMessages.run.error &&
          displayMessages.at(-1)?.metadata?.kind !== 'error' && (
            <p role="alert" className="text-center text-sm text-error">
              {chatMessages.run.error}
            </p>
          )}
        {composer}
        {!showCenteredComposer && (
          <p className="lf-disclaimer">{t('aiChat.composer.aiDisclaimer')}</p>
        )}
      </ComposerDock>
      {matter && (
        <MatterDialog id={matter} close={() => setMatter(undefined)} />
      )}
      {memoryRequest && (
        <TurnMemory
          request={memoryRequest}
          close={() => setMemoryRequest(undefined)}
        />
      )}
      {receipt && selectedSession && (
        <BilledReply
          key={receipt.request}
          session={selectedSession}
          {...receipt}
          close={() => setReceipt(undefined)}
        />
      )}
      {original && selectedSession && (
        <OriginalBoard
          key={JSON.stringify([selectedSession, original])}
          sessionId={selectedSession}
          messageId={original}
          open={setOriginal}
          revise={
            !continuationBlocked && !chatMessages.sending
              ? (board) =>
                  dispatchPaipanSheetConfig({
                    type: 'openCurrentSession',
                    skill: board.entry.skill,
                    revision: board,
                  })
              : undefined
          }
          close={() => setOriginal(undefined)}
          select={!continuationBlocked ? onSelectBoard : undefined}
        />
      )}
      {paipanSheetConfig.mode !== null && (
        <PaipanSheet
          open={paipanSheetConfig.mode !== null}
          mode={paipanSheetConfig.mode ?? 'pre-chat'}
          catalog={paipanCatalogState.items}
          catalogLoading={paipanCatalogState.loading}
          sessionId={selectedSession || undefined}
          revision={paipanSheetConfig.revision}
          preferenceOwner={
            selectedSession.startsWith('session-temp-') ? undefined : user?.id
          }
          initialSkill={paipanSheetConfig.skill}
          recovered={paipanSheetConfig.recovered}
          lockSkill={paipanSheetConfig.lockSkill}
          canCommit={
            chatAvailable &&
            (paipanSheetConfig.mode !== 'current-session' ||
              !continuationBlocked)
          }
          onClose={handleClosePaipanSheet}
          chooseFirst
          onPaste={() => {
            handleClosePaipanSheet();
            handleOpenComposerPastedBoard();
          }}
          memoryToggle={
            user ? (
              <TurnPermissions
                mode={chartMode}
                changeMode={(value) => saveMode(value ?? '')}
                bound={Boolean(selectedBoard)}
                memory={memoryAction}
                changeMemory={allowMemory}
                off={skipMemory}
                skip={(value) => setMemoryFlag(value ? '1' : '')}
                temporary={selectedSession.startsWith('session-temp-')}
              />
            ) : undefined
          }
          onPair={(newPair, title) => {
            handleClosePaipanSheet();
            setBoard({ newPair, title });
            chatMessages.inputRef.current?.focus();
          }}
          onBoards={
            selectedSession
              ? () => {
                  handleClosePaipanSheet();
                  setChoosing(true);
                }
              : undefined
          }
          onReload={reloadCatalog}
          onAuthRequired={(preview) => requestLogin(input, preview)}
          onCommitted={handlePaipanCommitted}
        />
      )}

      {pastedBoardSheet.sheetOpen && (
        <PastedBoardSheet
          open={pastedBoardSheet.sheetOpen}
          initialContent={pastedBoardSheet.draft}
          retained={pastedBoardSheet.retained}
          initialQuestion={pastedBoardSheet.draft === input ? '' : input}
          catalog={paipanCatalogState.items}
          onClose={closePastedBoardSheet}
          onSubmit={handlePastedBoardSubmit}
          modelControl={modelControl}
          submitBlockedMessage={
            service.blocked
              ? showServiceNotice
                ? service.error || t('letfate.unavailable')
                : t('common.loading')
              : ''
          }
        />
      )}
    </div>
  );
}

function AiChatFloatingStatus() {
  const { t } = useI18n();
  return (
    <div className="pointer-events-none sticky bottom-2 z-10 mt-2 flex justify-center px-3">
      <span className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-hairline bg-surface-card/95 px-2.5 text-[11px] text-muted shadow-sm backdrop-blur transition-colors">
        <CircleStop size={12} />
        <span>{t('aiChat.home.outputStopped')}</span>
      </span>
    </div>
  );
}

function ChatSheetLoading() {
  const { t } = useI18n();
  return (
    <div
      role="status"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/15 backdrop-blur-sm"
    >
      <div className="rounded-xl border border-hairline bg-surface-raised px-5 py-4 text-sm text-muted shadow-lg">
        {t('common.loading')}
      </div>
    </div>
  );
}

function ComposerDock({
  home,
  children,
}: {
  home: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<number>(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    if (
      last.current &&
      matchMedia(
        '(min-width: 768px) and (prefers-reduced-motion: no-preference)',
      ).matches
    ) {
      el.getAnimations?.().forEach((animation) => animation.cancel());
      el.animate?.(
        [
          { transform: 'translateY(' + (last.current - top) + 'px)' },
          { transform: 'none' },
        ],
        { duration: 360, easing: 'cubic-bezier(.2,.8,.22,1)' },
      );
    }
    last.current = top;
    const observer = new ResizeObserver(() => {
      last.current = el.getBoundingClientRect().top;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [home]);
  return (
    <div className="lf-dock">
      <div ref={ref}>{children}</div>
    </div>
  );
}
