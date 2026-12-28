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
import { ArrowDown, Plus, CircleStop, BookmarkMinus } from 'lucide-react';

import {
  AiChatComposer,
  shouldSendOnEnter,
} from '@/components/ai-chat/ai-chat-composer';
import { useChatService } from '@/features/model-settings/use-chat-service';
import { ChatLoadingState } from '@fateclaw/chat-ui/components/chat/chat-loading-state';
import {
  shouldPromptForPastedBoard,
  type UserPastedBoardInput,
} from '@/features/chat/pasted-board-input';
import { startUserPastedBoardSubmission } from '@/features/chat/pasted-board-submission';
import {
  filterProgressMessages,
  getLatestProgressLabel,
} from '@fateclaw/chat-ui/features/chat/utils/display';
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
import { useTurnDraft } from '@/features/chat/hooks/use-turn-draft';
import { useReferencedBoards } from '@/features/chat/hooks/use-referenced-boards';
import { TurnOptionsSheet, type TurnOptions } from './turn-options';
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
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
import { useToast } from '@fateclaw/chat-ui/lib/use-toast';

const AiChatMessageList = lazy(() =>
  import('@fateclaw/chat-ui/components/ai-chat/ai-chat-message-list').then(
    ({ AiChatMessageList }) => ({
      default: AiChatMessageList,
    }),
  ),
);

const PaipanSheet = dynamic(
  () => import('./paipan-sheet').then((m) => m.PaipanSheet),
  { ssr: false, loading: () => <ChatSheetLoading /> },
);
const TurnMemory = dynamic(
  () => import('./turn-memory').then((m) => m.TurnMemory),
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
  const selectedSessionInfo = sessions.find(
    (entry) => entry.id === selectedSession,
  );
  const temporary = selectedSessionInfo?.temporary === true;
  const preferenceOwner = temporary ? undefined : (user?.id ?? 'guest');
  const {
    input,
    setInput,
    takeDraft,
    restoreDraft,
    adoptDraft,
    dismissedQuestion,
    dismissQuestion,
    maxChargeCoins,
    invalidLimit,
  } = useTurnDraft(user?.id, selectedSession);
  const [linkedReply, setLinkedReply] = useState<{
    session: string;
    request: string;
    reply: string;
  }>();
  const clearLinkedReply = useCallback(() => setLinkedReply(undefined), []);
  const lastPage = useRef<string | undefined>(undefined);
  const [memoryRequest, setMemoryRequest] = useState<string>();
  const [original, setOriginal] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const [editingTurn, setEditingTurn] = useState(false);
  const [turnOptions, setTurnOptions] = useState<TurnOptions>();
  const explicitChoice =
    !!turnOptions?.chartMode || !!turnOptions?.memoryAction;
  const [pendingPreview, setPendingPreview] = useState<string>();
  const [claiming, setClaiming] = useState(false);
  const [newBoardId, setNewBoardId] = useState<string>();
  const { board: selectedBoard, setBoard } = useBoardDraft({
    userId: user?.id,
    sessionId: selectedSession,
  });
  const pasteConflict = explicitChoice || selectedBoard !== undefined;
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
        if (!controller.signal.aborted && session.id === selectedSession)
          touchSession(session.id, session);
      })
      .catch(() => {});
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
  });
  const showServiceNotice =
    chatAvailable &&
    !service.busy &&
    (Boolean(service.error) ||
      Boolean(service.overview && !service.overview.model));
  const serviceNotice = showServiceNotice ? (
    <div className="lf-service-notice" aria-live="polite">
      <span>{t('letfate.unavailable')}</span>
      <button
        type="button"
        disabled={chatMessages.sending}
        onClick={() => void service.refresh()}
      >
        {t('letfate.reloadService')}
      </button>
    </div>
  ) : null;
  const selectedSessionMessagesLoaded =
    !selectedSession || chatMessages.loadedSessionId === selectedSession;
  const previousScope = useRef({ selectedSession, userId: user?.id });
  useEffect(() => {
    if (
      previousScope.current.selectedSession === selectedSession &&
      previousScope.current.userId === user?.id
    )
      return;
    if (
      previousScope.current.userId !== user?.id ||
      createdForPaste.current !== selectedSession
    )
      dispatchPastedBoard({ type: 'close' });
    createdForPaste.current = null;
    previousScope.current = { selectedSession, userId: user?.id };
    setOriginal(undefined);
    setEditingTurn(false);
    setTurnOptions(undefined);
    setLinkedReply(undefined);
    setMemoryRequest(undefined);
    setChoosing(false);
    dispatchPaipanSheetConfig({ type: 'close' });
    dispatchPasteChoice({ type: 'clear' });
    setPendingPreview(undefined);
  }, [
    dispatchPaipanSheetConfig,
    dispatchPastedBoard,
    dispatchPasteChoice,
    selectedSession,
    user?.id,
  ]);

  useEffect(() => {
    if (!selectedSessionMessagesLoaded || !user?.id) return;
    function openLink() {
      const url = new URL(window.location.href);
      if ((url.searchParams.get('sid') ?? '') !== selectedSession) return;
      const hash = new URLSearchParams(url.hash.slice(1));
      const request = hash.get('receipt'),
        reply = hash.get('reply'),
        target = hash.get('board');
      if (
        selectedSession &&
        request &&
        reply &&
        request.length <= 256 &&
        reply.length <= 256
      ) {
        lastPage.current = undefined;
        setLinkedReply({ session: selectedSession, request, reply });
      } else if (target && target.length <= 256) {
        setOriginal(target);
      } else return;
      url.hash = '';
      window.history.replaceState(window.history.state, '', url);
    }
    openLink();
    window.addEventListener('hashchange', openLink);
    return () => window.removeEventListener('hashchange', openLink);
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
  const {
    referenceBoards,
    failed: boardsFailed,
    retry: retryBoards,
  } = useReferencedBoards(user?.id, selectedSession, displayMessages);
  const lastMessage = displayMessages.at(-1);
  const linkedMessage =
    linkedReply?.session === selectedSession && selectedSessionMessagesLoaded
      ? displayMessages.find(
          (m) =>
            m.id === linkedReply.reply &&
            m.role === 'assistant' &&
            m.metadata?.request_id === linkedReply.request,
        )
      : undefined;
  const { hasMoreOlder, loadingOlder, loadOlderMessages } = chatMessages;
  const oldest = chatMessages.messages[0]?.id;
  useEffect(() => {
    if (
      !linkedReply ||
      linkedReply.session !== selectedSession ||
      !selectedSessionMessagesLoaded ||
      linkedMessage ||
      loadingOlder
    )
      return;
    if (!hasMoreOlder || !oldest || lastPage.current === oldest) {
      setLinkedReply(undefined);
      return;
    }
    lastPage.current = oldest;
    void loadOlderMessages();
  }, [
    linkedReply,
    selectedSession,
    selectedSessionMessagesLoaded,
    linkedMessage,
    loadingOlder,
    hasMoreOlder,
    oldest,
    loadOlderMessages,
  ]);
  useEffect(() => {
    if (!newBoardId || !displayMessages.some((m) => m.id === newBoardId))
      return;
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
      if (authLoading) return;
      if (selectedBoard === null || invalidLimit) return;
      if (
        !answer &&
        !selectedBoard &&
        !explicitChoice &&
        dismissedQuestion !== replyId
      ) {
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
          maxChargeCoins,
          ...turnOptions,
          ...(temporary ? { skipMemory: true } : {}),
          ...(selectedBoard ? { chartMode: 'read' as const } : {}),
          selectedVersionId: selectedBoard?.id,
          comparisonVersionId: selectedBoard?.compareId,
        });
        if (sent) {
          setBoard(undefined);
          setTurnOptions(undefined);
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
      chatAvailable,
      awaitingReceipt,
      chatMessages,
      selectedSessionMessagesLoaded,
      pendingPreview,
      selectedBoard,
      explicitChoice,
      turnOptions,
      temporary,
      maxChargeCoins,
      invalidLimit,
      setBoard,
      replyId,
      dismissedQuestion,
      lastMessage,
      setInput,
      service,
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

      if (chatMessages.sending) {
        toast('error', t('aiChat.previousMessageProcessing'));
        return false;
      }
      if (invalidLimit) {
        toast('error', t('letfate.invalidReadingLimit'));
        return false;
      }
      if (pasteConflict) {
        onRejected(t('letfate.pasteConflict'));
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
                skipMemory: temporary || turnOptions?.skipMemory,
                maxChargeCoins,
              },
              onRejected,
            );
            if (sent) setTurnOptions(undefined);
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
      authLoading,
      chatAvailable,
      chatMessages,
      pastedBoardSheet.draftSource,
      pasteConflict,
      turnOptions?.skipMemory,
      temporary,
      maxChargeCoins,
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
    selectedSession && displayMessages.length > 0 && billingStatusReady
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
      switchingSession ||
      chatMessages.sending ||
      choosing ||
      explicitChoice ||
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
    switchingSession,
    chatMessages.sending,
    choosing,
    explicitChoice,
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
        preferenceOwner={preferenceOwner}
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
      setTurnOptions(undefined);
      setBoard(undefined);
      setNewBoardId(result.resultMessage.id);
      touchSession(result.session.id, result.session);
      if (result.session.id === selectedSession) {
        if (paipanSheetConfig.revision) {
          const entry = result.resultMessage.artifacts?.[0];
          if (entry)
            setBoard({
              id: result.version_id,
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

      dispatchPaipanSheetConfig({ type: 'openCurrentSession', skill });
    },
    [dispatchPaipanSheetConfig, authLoading],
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

    if (pasteConflict) {
      toast('error', t('letfate.pasteConflict'));
      return;
    }
    openPastedBoardSheet(
      shouldPromptForPastedBoard(input) ? input : '',
      'composer',
    );
  }, [
    authLoading,
    chatAvailable,
    input,
    openPastedBoardSheet,
    requestLogin,
    pasteConflict,
    t,
    toast,
  ]);
  const pastedBoardDisabled = authLoading || chatMessages.sending;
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
      setTurnOptions((previous) =>
        previous?.skipMemory || previous?.memoryAction
          ? {
              skipMemory: previous.skipMemory,
              memoryAction: previous.memoryAction,
            }
          : undefined,
      );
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

  const guestHome = !authLoading && !chatAvailable && !selectedSession;
  const showFreeCharts = guestHome && paipanCatalogState.items.length > 0;
  const composer = (
    <AiChatComposer
      inputRef={chatMessages.inputRef}
      input={input}
      sending={chatMessages.sending}
      stopping={chatMessages.stopping}
      disabled={authLoading}
      tools={
        <div
          className="lf-tools"
          data-active={paipanSheetConfig.mode !== null || undefined}
        >
          <IconButton
            label={t(showFreeCharts ? 'letfate.freeCharts' : 'letfate.tools')}
            aria-haspopup="dialog"
            disabled={
              awaitingReceipt || pastedBoardDisabled || Boolean(pendingPreview)
            }
            onClick={() =>
              selectedSession ? openCurrentSessionPaipan() : openPreChatPaipan()
            }
          >
            <Plus size={18} strokeWidth={1.8} />
            <span>
              {t(showFreeCharts ? 'letfate.freeCharts' : 'letfate.toolLabel')}
            </span>
          </IconButton>
          {guestHome && (
            <span className="lf-guest-rate">{t('letfate.guestRate')}</span>
          )}
          {temporary && (
            <span className="lf-memory-off">
              <BookmarkMinus size={16} strokeWidth={1.7} aria-hidden="true" />
              {t('letfate.memoryDisabled')}
            </span>
          )}
        </div>
      }
      selectedSession={selectedSession}
      hasMessages={!showCenteredComposer}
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
        handleComposerPaste(event, chatMessages.sending || !chatAvailable)
      }
      onKeyDown={handleKeyDown}
      onUsePasteAsBoard={() => {
        if (pasteConflict) toast('error', t('letfate.pasteConflict'));
        else handleUsePasteAsBoard();
      }}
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
      {boardsFailed && (
        <div className="lf-recover" role="alert">
          <span>{t('letfate.summaryError')}</span>
          <Button variant="ghost" onClick={retryBoards}>
            {t('history.retry')}
          </Button>
        </div>
      )}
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
                linkedReplyId={linkedMessage?.id}
                onLinkedReplyShown={clearLinkedReply}
                liveRequestId={chatMessages.liveRequestId}
                newBoardId={newBoardId}
                renderMessageContext={renderPastedBoardContext}
                onOpenMemory={setMemoryRequest}
                onOpenBoard={setOriginal}
                onSelectBoard={onSelectBoard}
                messages={displayMessages}
                referenceBoards={referenceBoards}
                questionCard={card}
                loading={chatMessages.loading}
                sending={chatMessages.sending}
                progressLabel={progressLabel}
                replySlow={chatMessages.replySlow}
                onRetry={handleRetrySending}
                onRestoreQuestion={
                  !input && !pendingPreview && !selectedBoard && !choosing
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
        {choosing && chatAvailable && (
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
                    if (o?.selectedVersionId)
                      setBoard({
                        id: o.selectedVersionId,
                        compareId: o.comparisonVersionId,
                        title: o.comparisonVersionId
                          ? t('letfate.selectPairName')
                          : t('reading.original'),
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
          <div className="lf-recover text-sm text-error" role="alert">
            <button
              type="button"
              className="underline"
              onClick={() => router.push('/wallet/')}
            >
              {t('letfate.invalidReadingLimit')}
            </button>
          </div>
        )}
        {turnOptions && (
          <div className="lf-recover">
            <Button
              variant="secondary"
              className="whitespace-normal"
              disabled={chatMessages.sending || awaitingReceipt}
              onClick={() => setEditingTurn(true)}
            >
              {[
                turnOptions.chartMode
                  ? t(
                      turnOptions.newChartPair
                        ? 'letfate.twoNew'
                        : 'letfate.newChart',
                    )
                  : null,
                turnOptions.skipMemory
                  ? t('letfate.noContext')
                  : turnOptions.memoryAction
                    ? t('letfate.' + turnOptions.memoryAction)
                    : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Button>
            <Button
              variant="ghost"
              disabled={chatMessages.sending || awaitingReceipt}
              onClick={() => setTurnOptions(undefined)}
            >
              {t('common.cancel')}
            </Button>
          </div>
        )}
        {selectedBoard === null && (
          <div className="lf-recover" role="alert">
            <span>{t('letfate.pickAgain')}</span>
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
              {selectedBoard.compareId
                ? t('letfate.compare')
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
        {!pastedBoardSheet.sheetOpen && serviceNotice}
        {composer}
      </ComposerDock>
      {editingTurn && user && (
        <TurnOptionsSheet
          key={JSON.stringify([user.id, selectedSession])}
          temporary={temporary}
          charts={paipanCatalogState.items}
          value={turnOptions}
          hasBoard={!!selectedBoard}
          close={() => setEditingTurn(false)}
          apply={(value) => {
            setTurnOptions(value);
            setEditingTurn(false);
          }}
        />
      )}
      {memoryRequest && (
        <TurnMemory
          request={memoryRequest}
          close={() => setMemoryRequest(undefined)}
        />
      )}
      {original && (
        <OriginalBoard
          temporary={temporary}
          key={JSON.stringify([selectedSession, original])}
          sessionId={selectedSession || undefined}
          versionId={original}
          open={setOriginal}
          revise={
            !chatMessages.sending
              ? (board) =>
                  dispatchPaipanSheetConfig({
                    type: selectedSession
                      ? 'openCurrentSession'
                      : 'openPreChat',
                    skill: board.entry.skill,
                    revision: board,
                  })
              : undefined
          }
          close={() => setOriginal(undefined)}
          select={onSelectBoard}
        />
      )}
      {paipanSheetConfig.mode !== null && (
        <PaipanSheet
          temporary={temporary}
          open={paipanSheetConfig.mode !== null}
          mode={paipanSheetConfig.mode ?? 'pre-chat'}
          catalog={paipanCatalogState.items}
          catalogLoading={paipanCatalogState.loading}
          sessionId={selectedSession || undefined}
          revision={paipanSheetConfig.revision}
          preferenceOwner={preferenceOwner}
          initialSkill={paipanSheetConfig.skill}
          recovered={paipanSheetConfig.recovered}
          lockSkill={paipanSheetConfig.lockSkill}
          canCommit={chatAvailable}
          onClose={handleClosePaipanSheet}
          chooseFirst
          onPaste={() => {
            handleClosePaipanSheet();
            handleOpenComposerPastedBoard();
          }}
          onBoards={
            chatAvailable
              ? () => {
                  handleClosePaipanSheet();
                  setChoosing(true);
                }
              : undefined
          }
          onTurnOptions={
            chatAvailable
              ? () => {
                  handleClosePaipanSheet();
                  setEditingTurn(true);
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
          serviceNotice={serviceNotice}
          submitBlockedMessage={
            pasteConflict
              ? t('letfate.pasteConflict')
              : service.blocked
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
