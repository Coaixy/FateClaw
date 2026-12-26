'use client';

import {
  lazy,
  Suspense,
  type ClipboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import {
  AlertCircle,
  ArrowDown,
  Plus,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  CircleStop,
  Sparkles,
} from 'lucide-react';

import {
  AiChatComposer,
  shouldSendOnEnter,
} from '@/components/ai-chat/ai-chat-composer';
import { ModelSelector } from '@/components/ai-chat/model-selector';
import { useModelSelection } from '@/features/model-settings/use-model-selection';
import {
  AiChatEmptyState,
  NewChatStartChoice,
  type NewChatStartMode,
} from '@/components/ai-chat/ai-chat-start';
import { ChatLoadingState } from '@/components/chat/chat-loading-state';
import { PaipanSkillRail } from '@/components/ai-chat/paipan-skill-rail';
import {
  shouldPromptForPastedBoard,
  type UserPastedBoardInput,
  type UnsentPastedBoard,
} from '@/features/chat/pasted-board-input';
import { startUserPastedBoardSubmission } from '@/features/chat/pasted-board-submission';
import {
  filterProgressMessages,
  getLatestProgressLabel,
} from '@/features/chat/utils/display';
import {
  stageLoginDraft,
  takeLoginDraft,
  takeGuestPreview,
  type GuestPreview,
  clearLoginDraft,
} from '@/features/chat/login-handoff';
import {
  readPendingChart,
  continueChart,
} from '@/features/chat/chart-clarification';
import { BoardPicker } from './board-picker';
import { renderPastedBoardContext } from './pasted-board-context';
import { Welcome } from './letfate-landscape';
import { Button, IconButton } from '@fateclaw/chat-ui/ui';
import { useLayoutEffect } from 'react';
import { type ChatSession } from '@/features/chat/api';
import { useChatMessages } from '@/features/chat/hooks/use-chat-messages';
import {
  useChatDraft,
  type ChatDraftSubmission,
} from '@/features/chat/hooks/use-chat-draft';
import { SessionContextBar } from '@/components/ai-chat/session-context-bar';
import { useChatSessions } from '@/features/chat/hooks/use-chat-sessions';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { clearBillingCache } from '@/features/billing/api';
import { useBillingSnapshot } from '@/features/billing/hooks/use-billing-snapshot';
import {
  paipanApi,
  type PaipanCatalogItem,
  type PaipanCommitResponse,
} from '@/features/paipan/api';
import { buildLoginHref } from '@/lib/auth-redirect';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/use-toast';

type PaipanSheetMode = 'pre-chat' | 'current-session';
type PasteChoiceSelection = {
  readonly start: number;
  readonly end: number;
};
type PastedBoardDraftSource = 'composer' | 'paste' | 'manual';
type ReplyStatus = 'completed' | 'stopped' | 'failed';
const AiChatMessageList = lazy(() =>
  import('./ai-chat-message-list').then(({ AiChatMessageList }) => ({
    default: AiChatMessageList,
  })),
);

const PaipanSheet = dynamic(
  () =>
    import('@/components/ai-chat/paipan-sheet').then(
      (module) => module.PaipanSheet,
    ),
  { ssr: false, loading: () => <ChatSheetLoading /> },
);
const PastedBoardSheet = dynamic(
  () =>
    import('@/components/ai-chat/pasted-board-sheet').then(
      (module) => module.PastedBoardSheet,
    ),
  { ssr: false, loading: () => <ChatSheetLoading /> },
);

function scheduleIdleTask(task: () => void) {
  if (typeof window === 'undefined') {
    return () => {};
  }
  const browserWindow = window as Window &
    typeof globalThis & {
      requestIdleCallback?: (
        callback: () => void,
        options?: { timeout: number },
      ) => number;
      cancelIdleCallback?: (handle: number) => void;
    };

  if (browserWindow.requestIdleCallback) {
    const idleId = browserWindow.requestIdleCallback(() => task(), {
      timeout: 1200,
    });
    return () => browserWindow.cancelIdleCallback?.(idleId);
  }

  const timeoutId = browserWindow.setTimeout(task, 250);
  return () => browserWindow.clearTimeout(timeoutId);
}

// ===== 术数目录状态 =====
// 目录列表与加载态由 AI Chat 统一拉取、成组变化。
type PaipanCatalogState = {
  items: PaipanCatalogItem[];
  loading: boolean;
};

type PaipanCatalogAction =
  | { type: 'load' }
  | { type: 'success'; items: PaipanCatalogItem[] }
  | { type: 'error' };

const INITIAL_PAIPAN_CATALOG_STATE: PaipanCatalogState = {
  items: [],
  loading: false,
};

function paipanCatalogReducer(
  state: PaipanCatalogState,
  action: PaipanCatalogAction,
): PaipanCatalogState {
  switch (action.type) {
    case 'load':
      return { items: [], loading: true };
    case 'success':
      return { items: action.items, loading: false };
    case 'error':
      return { items: [], loading: false };
    default:
      return state;
  }
}

// ===== 排盘弹层开合配置 =====
// 弹层模式、预选术数、是否锁定术数、预选客户 id 总是被同一个打开/关闭动作整体改写。
type PaipanSheetConfigState = {
  recovered?: GuestPreview;
  mode: PaipanSheetMode | null;
  skill: string | null;
  lockSkill: boolean;
  clientId: string | null;
};

type PaipanSheetConfigAction =
  | { type: 'openPreChat'; skill?: string; recovered?: GuestPreview }
  | { type: 'openCurrentSession'; skill?: string }
  | { type: 'openForClient'; clientId: string }
  | { type: 'close' };

const INITIAL_PAIPAN_SHEET_CONFIG_STATE: PaipanSheetConfigState = {
  mode: null,
  skill: null,
  lockSkill: false,
  clientId: null,
};

function paipanSheetConfigReducer(
  state: PaipanSheetConfigState,
  action: PaipanSheetConfigAction,
): PaipanSheetConfigState {
  switch (action.type) {
    case 'openPreChat':
      // 仅改写模式/术数/锁定，保留既有客户预选（与原 openPreChatPaipan 一致）。
      return {
        ...state,
        mode: 'pre-chat',
        recovered: action.recovered,
        skill: action.skill ?? null,
        lockSkill: Boolean(action.skill),
      };
    case 'openCurrentSession':
      return {
        ...state,
        mode: 'current-session',
        skill: action.skill ?? null,
        lockSkill: Boolean(action.skill),
      };
    case 'openForClient':
      // 客户卡片"发起排盘"：默认八字、不锁定、记录客户 id。
      return {
        mode: 'pre-chat',
        skill: 'bazi-paipan',
        lockSkill: false,
        clientId: action.clientId,
      };
    case 'close':
      return INITIAL_PAIPAN_SHEET_CONFIG_STATE;
    default:
      return state;
  }
}

// ===== 粘贴成盘弹层草稿 =====
// 草稿内容、弹层开合、草稿来源在打开弹层时一起写入；来源决定提交后是否清空输入框。
type PastedBoardState = {
  draft: string;
  sheetOpen: boolean;
  draftSource: PastedBoardDraftSource;
  retained?: UnsentPastedBoard;
};

type PastedBoardAction =
  | { type: 'open'; draft: string; source: PastedBoardDraftSource }
  | {
      type: 'close';
      sheet?: PastedBoardState;
      retained?: UnsentPastedBoard;
    };

const INITIAL_PASTED_BOARD_STATE: PastedBoardState = {
  draft: '',
  sheetOpen: false,
  draftSource: 'manual',
};

function pastedBoardReducer(
  state: PastedBoardState,
  action: PastedBoardAction,
): PastedBoardState {
  switch (action.type) {
    case 'open':
      if (state.retained && action.source === 'composer')
        return { ...state, sheetOpen: true };
      return {
        draft: action.draft,
        sheetOpen: true,
        draftSource: action.source,
      };
    case 'close':
      if (action.sheet && action.sheet !== state) return state;
      return action.retained
        ? { ...state, sheetOpen: false, retained: action.retained }
        : INITIAL_PASTED_BOARD_STATE;
    default:
      return state;
  }
}

// ===== 粘贴选择气泡 =====
// 用户在输入框粘贴疑似排盘文本时，记录候选文本与原选区，供"作为盘面/作为消息"二选一。
type PasteChoiceState = {
  text: string;
  selection: PasteChoiceSelection | null;
};

type PasteChoiceAction =
  | { type: 'prompt'; text: string; selection: PasteChoiceSelection }
  | { type: 'clear' };

const INITIAL_PASTE_CHOICE_STATE: PasteChoiceState = {
  text: '',
  selection: null,
};

function pasteChoiceReducer(
  state: PasteChoiceState,
  action: PasteChoiceAction,
): PasteChoiceState {
  switch (action.type) {
    case 'prompt':
      return { text: action.text, selection: action.selection };
    case 'clear':
      return INITIAL_PASTE_CHOICE_STATE;
    default:
      return state;
  }
}

export function AiChatWorkspace({
  modern = false,
  startMode: newChatStartMode,
  setStartMode: setNewChatStartMode,
  clientId,
  onOpenGuide,
}: {
  modern?: boolean;
  startMode: NewChatStartMode;
  setStartMode: (mode: NewChatStartMode) => void;
  clientId: string | null;
  onOpenGuide?: () => void;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const { status: billingStatus, loading: billingLoading } =
    useBillingSnapshot();
  const {
    chatAvailable,
    sessions,
    selectedSession,
    selectedSessionRevision,
    setSelectedSession,
    createSession,
    touchSession,
  } = useChatSessions();
  const { input, setInput, takeDraft, restoreDraft, adoptDraft } = useChatDraft(
    { userId: user?.id, sessionId: selectedSession },
  );
  const { input: pendingText, setInput: setPendingText } = useChatDraft({
    userId: user?.id,
    sessionId: 'clarify:' + selectedSession,
  });
  const pending = useMemo(() => readPendingChart(pendingText), [pendingText]);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(
      () => setPendingText(''),
      Math.max(0, pending.expires - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [pending, setPendingText]);
  const [choosing, setChoosing] = useState(false);
  const [reload, setReload] = useState(0);
  const [pendingPreview, setPendingPreview] = useState<string>();
  const [claiming, setClaiming] = useState(false);
  const [board, setBoard] = useState<{
    sessionId: string;
    id: string;
    title: string;
  }>();
  const selectedBoard =
    board?.sessionId === selectedSession ? board : undefined;
  const activeSubmissionRef = useRef<ChatDraftSubmission | null>(null);
  const [pastedBoardSheet, dispatchPastedBoard] = useReducer(
    pastedBoardReducer,
    INITIAL_PASTED_BOARD_STATE,
  );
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
  // 排盘弹层开合配置（模式 / 预选术数 / 锁定 / 预选客户 id）合并为单一 reducer。
  const [paipanSheetConfig, dispatchPaipanSheetConfig] = useReducer(
    paipanSheetConfigReducer,
    INITIAL_PAIPAN_SHEET_CONFIG_STATE,
  );
  // 术数目录列表与加载态。
  const [paipanCatalogState, dispatchPaipanCatalog] = useReducer(
    paipanCatalogReducer,
    INITIAL_PAIPAN_CATALOG_STATE,
  );
  // 输入框粘贴疑似排盘文本时的二选一气泡（候选文本 + 原选区）。
  const [pasteChoice, dispatchPasteChoice] = useReducer(
    pasteChoiceReducer,
    INITIAL_PASTE_CHOICE_STATE,
  );
  const [replyStatus, setReplyStatus] = useState<ReplyStatus | null>(null);
  const previousRunPhaseRef = useRef('idle');

  const chatMessages = useChatMessages({
    chatAvailable,
    selectedSession,
    selectedSessionRevision,
    sessions,
    createSession: createSessionWithDraft,
    touchSession,
  });
  const selectedSessionInfo = sessions.find(
    (entry) => entry.id === selectedSession,
  );
  const modelSelection = useModelSelection({
    userId: user?.id,
    sessionId: selectedSession || undefined,
    session: selectedSessionInfo,
    sending: chatMessages.sending,
    onSessionChange: touchSession,
  });
  const modelControl = chatAvailable ? (
    <ModelSelector
      overview={modelSelection.overview}
      poolKey={modelSelection.poolKey}
      busy={modelSelection.busy || chatMessages.sending}
      error={modelSelection.error}
      onChange={(key) => void modelSelection.change(key)}
      onRetry={() => void modelSelection.refresh()}
    />
  ) : undefined;
  const expectedPool = modelSelection.poolKey;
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
    setChoosing(false);
    setBoard(undefined);
    dispatchPaipanSheetConfig({ type: 'close' });
    dispatchPasteChoice({ type: 'clear' });
    setPendingPreview(undefined);
  }, [selectedSession, user?.id]);

  const requestLogin = useCallback(
    (draft?: string, preview?: GuestPreview) => {
      if (
        !stageLoginDraft(
          draft?.trim() ?? '',
          modern ? preview : preview?.previewResult,
        )
      ) {
        toast('error', t('letfate.noStorage'));
        return;
      }
      router.push(buildLoginHref());
    },
    [router, t, toast, modern],
  );

  useEffect(() => {
    if (authLoading) return;
    if (modern && !user?.id && !selectedSession) {
      const recovered = takeGuestPreview();
      if (recovered)
        dispatchPaipanSheetConfig({ type: 'openPreChat', recovered });
      return;
    }
    if (!user?.id || selectedSession) {
      clearLoginDraft();
      return;
    }
    const transfer = takeLoginDraft(user.id);
    if (!transfer) return;
    if (transfer.previewId) setPendingPreview(transfer.previewId);
    if (transfer.question)
      setInput((current) =>
        current && current !== transfer.question
          ? current + '\n' + transfer.question
          : transfer.question,
      );
    setNewChatStartMode('plain');
  }, [
    authLoading,
    modern,
    user?.id,
    selectedSession,
    setInput,
    setNewChatStartMode,
  ]);

  useEffect(() => {
    let cancelled = false;
    dispatchPaipanCatalog({ type: 'load' });

    const cancelIdleTask = scheduleIdleTask(() => {
      if (cancelled) return;

      // 术数目录由 AI Chat 统一加载，避免空态入口和排盘弹层各自重复请求。
      void paipanApi
        .catalog()
        .then((items) => {
          if (cancelled) return;
          // success/error 各自把 loading 落定为 false（原 finally 的职责合并进来）。
          dispatchPaipanCatalog({ type: 'success', items });
        })
        .catch((error) => {
          if (cancelled) return;
          dispatchPaipanCatalog({ type: 'error' });
          toast(
            'error',
            error instanceof Error
              ? error.message
              : t('aiChat.loadPaipanFailed'),
          );
        });
    });

    return () => {
      cancelled = true;
      cancelIdleTask();
    };
  }, [t, toast, reload, user?.id]);

  const handleSend = useCallback(async () => {
    let text = input.trim();
    if (!text || chatMessages.sending || pendingPreview) return;
    if (continuationBlocked) return;
    if (authLoading) return;
    if (
      modern &&
      selectedSession &&
      !selectedBoard &&
      /(?:上次|上一|之前|前面|原来|刚才|最早).{0,5}(?:那张|那份|张盘|个盘|一盘|那一卦|那个卦|的卦|的盘)/.test(
        text,
      )
    ) {
      setChoosing(true);
      return;
    }
    if (modern && !selectedBoard) {
      const step = continueChart(pending, text);
      if (step.next) {
        setPendingText(JSON.stringify(step.next));
        if (step.next !== pending) setInput('');
        chatMessages.inputRef.current?.focus();
        return;
      }
      if (!step.message) {
        setPendingText('');
        setInput('');
        return;
      }
      text = step.message;
    }
    if (!chatAvailable) {
      setPendingText('');
      setInput(text);
      requestLogin(text);
      return;
    }
    if (modelSelection.blocked) {
      if (modelSelection.busy) toast('info', t('modelChoice.loading'));
      else toast('error', modelSelection.error || t('modelChoice.blocked'));
      return;
    }
    if (pending) {
      setPendingText('');
      setInput(text);
    }
    const submission = takeDraft();
    activeSubmissionRef.current = submission;

    try {
      const sent = await chatMessages.sendMessageWithOptions(text, {
        expectedPool,
        selectedBoardMessageId: selectedBoard?.id,
      });
      if (sent) {
        setBoard(undefined);
        setChoosing(false);
      }
      if (!sent && submission) restoreDraft(submission);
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
  }, [
    chatAvailable,
    chatMessages,
    pendingPreview,
    selectedSession,
    selectedBoard,
    pending,
    setInput,
    setPendingText,
    modern,
    expectedPool,
    modelSelection,
    continuationBlocked,
    authLoading,
    input,
    requestLogin,
    takeDraft,
    restoreDraft,
    t,
    toast,
  ]);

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

  const openPastedBoardSheet = useCallback(
    (content = '', source: PastedBoardDraftSource = 'manual') => {
      dispatchPastedBoard({ type: 'open', draft: content, source });
      dispatchPasteChoice({ type: 'clear' });
    },
    [],
  );

  const closePastedBoardSheet = useCallback(
    (retained?: UnsentPastedBoard) => {
      dispatchPastedBoard({ type: 'close', sheet: pastedBoardSheet, retained });
    },
    [pastedBoardSheet],
  );

  const handleComposerPaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      if (chatMessages.sending || continuationBlocked || !chatAvailable) {
        return;
      }

      const text = event.clipboardData.getData('text');
      if (!shouldPromptForPastedBoard(text)) return;

      event.preventDefault();
      dispatchPasteChoice({
        type: 'prompt',
        text,
        selection: {
          start: event.currentTarget.selectionStart,
          end: event.currentTarget.selectionEnd,
        },
      });
    },
    [chatAvailable, continuationBlocked, chatMessages.sending],
  );

  const handleUsePasteAsBoard = useCallback(() => {
    // openPastedBoardSheet 内部已清空气泡，这里再清一次保持与原实现一致。
    openPastedBoardSheet(pasteChoice.text, 'paste');
    dispatchPasteChoice({ type: 'clear' });
  }, [openPastedBoardSheet, pasteChoice.text]);

  const handleKeepPasteAsMessage = useCallback(() => {
    if (!pasteChoice.text) return;
    setInput((previous) => {
      if (
        pasteChoice.selection &&
        pasteChoice.selection.start >= 0 &&
        pasteChoice.selection.end >= pasteChoice.selection.start &&
        pasteChoice.selection.end <= previous.length
      ) {
        const beforeSelection = previous.slice(0, pasteChoice.selection.start);
        const afterSelection = previous.slice(pasteChoice.selection.end);
        return `${beforeSelection}${pasteChoice.text}${afterSelection}`;
      }

      const separator = previous && !previous.endsWith('\n') ? '\n' : '';
      return `${previous}${separator}${pasteChoice.text}`;
    });
    dispatchPasteChoice({ type: 'clear' });
  }, [pasteChoice.selection, pasteChoice.text, setInput]);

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
      return startUserPastedBoardSubmission({
        pastedBoard,
        sendMessage: async (content, options) => {
          const submission =
            pastedBoardSheet.draftSource === 'manual' ? null : takeDraft();
          activeSubmissionRef.current = submission;
          try {
            const sent = await chatMessages.sendMessageWithOptions(
              content,
              { ...options, expectedPool },
              onRejected,
            );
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
      continuationBlocked,
      chatMessages,
      pastedBoardSheet.draftSource,
      expectedPool,
      takeDraft,
      restoreDraft,
      requestLogin,
      t,
      toast,
    ],
  );

  const displayMessages = useMemo(
    () => filterProgressMessages(chatMessages.messages),
    [chatMessages.messages],
  );
  const progressLabel = chatMessages.sending
    ? getLatestProgressLabel(chatMessages.messages, t)
    : null;
  const billingStatusReady = Boolean(user && !billingLoading && billingStatus);
  const billingArrears = Boolean(
    billingStatusReady && billingStatus && billingStatus.available_coins < 0,
  );
  const latestMessageNotice =
    selectedSession &&
    modelSelection.poolKey !== 'benefit' &&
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

  useEffect(() => {
    const phase = chatMessages.run.phase;
    const previous = previousRunPhaseRef.current;
    previousRunPhaseRef.current = phase;
    if (
      phase === 'idle' ||
      phase === 'queued' ||
      phase === 'running' ||
      phase === 'syncing' ||
      phase === 'stopping'
    ) {
      setReplyStatus(null);
    } else if (previous !== 'idle' && previous !== phase) {
      setReplyStatus(phase);
      clearBillingCache();
    }
  }, [chatMessages.run.phase]);

  useEffect(() => {
    previousRunPhaseRef.current = 'idle';
    setReplyStatus(null);
  }, [selectedSession]);

  useEffect(() => {
    if (!replyStatus) return;

    const timeoutId = window.setTimeout(() => {
      setReplyStatus(null);
    }, 2400);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [replyStatus]);

  const handlePaipanCommitted = useCallback(
    async (result: PaipanCommitResponse) => {
      if (result.session.account_id !== 'web:' + user?.id) return;
      touchSession(result.session.id, result.session);
      if (result.session.id === selectedSession) {
        await chatMessages.refreshMessages();
        return;
      }
      setPendingText('');
      adoptDraft(result.session.id);
      setSelectedSession(result.session.id);
    },
    [
      chatMessages,
      selectedSession,
      user?.id,
      adoptDraft,
      setPendingText,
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
    [authLoading],
  );

  const openSkillMarket = useCallback(() => {
    router.push('/discover');
  }, [router]);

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
    [authLoading, continuationBlocked],
  );

  const handleClosePaipanSheet = useCallback(() => {
    if (paipanSheetConfig.mode === 'pre-chat' && !selectedSession) {
      setNewChatStartMode('choice');
    }
    dispatchPaipanSheetConfig({ type: 'close' });
  }, [paipanSheetConfig.mode, selectedSession, setNewChatStartMode]);

  // 客户卡片"发起排盘"会带 ?client= 进入：自动打开排盘并预选该客户（默认八字，可改）。
  useEffect(() => {
    if (!clientId || authLoading) return;

    const url = new URL(window.location.href);
    if (url.searchParams.get('client') !== clientId) return;

    setNewChatStartMode('paipan');
    dispatchPaipanSheetConfig({ type: 'openForClient', clientId });
    url.searchParams.delete('client');
    window.history.replaceState(
      null,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
  }, [authLoading, clientId, setNewChatStartMode]);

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
  const paipanActionTitle = t('aiChat.toolbar.jointPaipan');
  const claimPreview = async () => {
    if (!pendingPreview || claiming) return;
    setClaiming(true);
    try {
      const result = await paipanApi.commit({
        target: 'new_session_from_preview',
        previewId: pendingPreview,
      });
      await handlePaipanCommitted(result);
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
    (id: string, title: string) => {
      setChoosing(false);
      setPendingText('');
      setBoard({ id, title, sessionId: selectedSession });
      chatMessages.inputRef.current?.focus({ preventScroll: true });
    },
    [selectedSession, chatMessages.inputRef, setPendingText],
  );

  const composer = (
    <AiChatComposer
      inputRef={chatMessages.inputRef}
      input={input}
      sending={chatMessages.sending}
      stopping={chatMessages.stopping}
      disabled={continuationBlocked}
      disabledMessage={chatMessages.continuationBlockMessage}
      tools={
        modern ? (
          <div
            className="lf-tools"
            data-active={paipanSheetConfig.mode !== null || undefined}
          >
            <IconButton
              label={t('letfate.tools')}
              aria-haspopup="dialog"
              disabled={pastedBoardDisabled || Boolean(pendingPreview)}
              onClick={() =>
                selectedSession
                  ? openCurrentSessionPaipan()
                  : openPreChatPaipan()
              }
            >
              <Plus size={18} strokeWidth={1.8} />
              <span>{t('letfate.toolLabel')}</span>
            </IconButton>
          </div>
        ) : undefined
      }
      selectedSession={selectedSession}
      hasMessages={!showCenteredComposer}
      modelControl={modelControl}
      sendDisabled={
        modelSelection.blocked || Boolean(pendingPreview) || authLoading
      }
      paipanAction={
        !modern && selectedSession
          ? {
              loading: paipanCatalogState.loading,
              disabled:
                authLoading ||
                chatMessages.sending ||
                continuationBlocked ||
                paipanCatalogState.loading ||
                paipanCatalogState.items.length === 0,
              title: paipanActionTitle,
              onOpen: () => openCurrentSessionPaipan(),
            }
          : undefined
      }
      pasteChoiceOpen={Boolean(pasteChoice.text)}
      pasteChoicePreview={pasteChoice.text}
      onInputChange={handleInputChange}
      onPaste={handleComposerPaste}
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

  const selectedSessionCenteredComposer = (
    <div className="space-y-2.5">
      {composer}
      {onOpenGuide && <OnboardingGuideEntry onOpen={onOpenGuide} />}
    </div>
  );
  const newChatCenteredContent =
    newChatStartMode === 'choice' ? (
      <NewChatStartChoice
        onChoosePaipan={() => setNewChatStartMode('paipan')}
        onChoosePlain={() => setNewChatStartMode('plain')}
      />
    ) : newChatStartMode === 'paipan' ? (
      <div className="space-y-2.5">
        <NewChatBackButton onBack={() => setNewChatStartMode('choice')} />
        <PaipanSkillRail
          catalog={paipanCatalogState.items}
          loading={paipanCatalogState.loading}
          disabled={authLoading || chatMessages.sending}
          pastedBoardDisabled={pastedBoardDisabled}
          onSelectSkill={(skill) => openPreChatPaipan(skill)}
          onOpenSkillMarket={openSkillMarket}
          onOpenPastedBoard={handleOpenComposerPastedBoard}
        />
      </div>
    ) : (
      <div className="space-y-2.5">
        <NewChatBackButton onBack={() => setNewChatStartMode('choice')} />
        {composer}
        {onOpenGuide && <OnboardingGuideEntry onOpen={onOpenGuide} />}
      </div>
    );
  const centeredContent = selectedSession
    ? selectedSessionCenteredComposer
    : newChatCenteredContent;
  const emptyStateTitle = selectedSession
    ? t('aiChat.empty.defaultTitle')
    : newChatStartMode === 'choice'
      ? t('aiChat.start.title')
      : newChatStartMode === 'paipan'
        ? t('aiChat.start.paipanStepTitle')
        : t('aiChat.start.plainStepTitle');
  const emptyStateDescription = selectedSession
    ? t('aiChat.empty.defaultDescription')
    : newChatStartMode === 'choice'
      ? t('aiChat.start.description')
      : newChatStartMode === 'paipan'
        ? t('aiChat.start.paipanStepDescription')
        : t('aiChat.start.plainStepDescription');
  const emptyStateFrameClassName = !selectedSession
    ? newChatStartMode === 'choice'
      ? 'justify-center pb-12'
      : 'justify-start pb-8 pt-6 lg:pt-8'
    : undefined;

  return (
    <div
      className={
        modern
          ? 'lf-workspace' + (showCenteredComposer ? ' is-home' : '')
          : 'flex min-h-0 flex-1 flex-col pt-1.5 lg:pt-0'
      }
    >
      {modern && <Welcome active={showCenteredComposer} />}
      {!modern && selectedSession && (
        <SessionContextBar clientId={selectedSessionInfo?.client_id} />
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
          modern && showCenteredComposer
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
          {showCenteredComposer ? (
            modern ? null : (
              <AiChatEmptyState
                title={emptyStateTitle}
                description={emptyStateDescription}
                hint={
                  selectedSession ? t('aiChat.empty.selectedHint') : undefined
                }
                frameClassName={emptyStateFrameClassName}
              >
                {centeredContent}
              </AiChatEmptyState>
            )
          ) : (
            <Suspense fallback={<ChatLoadingState modern={modern} />}>
              <AiChatMessageList
                modern={modern}
                renderMessageContext={renderPastedBoardContext}
                onSelectBoard={
                  modern && !continuationBlocked ? onSelectBoard : undefined
                }
                messages={displayMessages}
                loading={chatMessages.loading}
                sending={chatMessages.sending}
                progressLabel={progressLabel}
                replySlow={chatMessages.replySlow}
                onRetry={handleRetrySending}
                selectedSession={selectedSession}
                switchingSession={switchingSession}
                loadingOlder={chatMessages.loadingOlder}
                showCenteredComposer={false}
                latestMessageNotice={latestMessageNotice}
                composer={null}
              />
            </Suspense>
          )}
          {!showCenteredComposer &&
            replyStatus &&
            (!modern || replyStatus === 'stopped') && (
              <AiChatFloatingStatus status={replyStatus} />
            )}
        </div>

        {!showCenteredComposer && chatMessages.showScrollToLatest && (
          <div
            className={`pointer-events-none absolute inset-x-0 z-20 flex justify-center px-3 ${replyStatus ? 'bottom-12' : 'bottom-3'}`}
          >
            <button
              type="button"
              data-lf-latest={modern || undefined}
              onClick={chatMessages.scrollToLatest}
              className="pointer-events-auto inline-flex min-h-9 items-center gap-1.5 rounded-full border border-hairline bg-surface-card/90 px-3 text-[12px] text-ink shadow-sm backdrop-blur-sm hover:border-primary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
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

      {modern ? (
        <ComposerDock home={showCenteredComposer}>
          {choosing && selectedSession && (
            <BoardPicker
              key={selectedSession}
              sessionId={selectedSession}
              select={onSelectBoard}
              close={() => setChoosing(false)}
            />
          )}
          {!choosing && pending && (
            <div className="lf-clarify">
              <div>
                <span className="truncate">{pending.question}</span>
                <Button
                  variant="ghost"
                  type="button"
                  size="sm"
                  onClick={() => {
                    setPendingText('');
                    setInput((current) => current || pending.question);
                  }}
                >
                  {t('common.cancel')}
                </Button>
              </div>
              <p role="status">
                {pending.field === 'method'
                  ? t('letfate.method')
                  : pending.field === 'year'
                    ? t('letfate.year')
                    : t('letfate.missing', { n: 3 - pending.values.length })}
              </p>
              {pending.field !== 'year' && (
                <div className="lf-choices">
                  {pending.values.map((n, i) => (
                    <span key={i}>{n}</span>
                  ))}
                  {pending.field === 'method' &&
                    ['报数', '大衍', '略筮'].map((command, index) => (
                      <Button
                        variant="ghost"
                        type="button"
                        key={command}
                        onClick={() => {
                          setInput(command + (index === 0 ? ' ' : ''));
                          chatMessages.inputRef.current?.focus();
                        }}
                      >
                        {t(
                          [
                            'letfate.numbers',
                            'letfate.dayan',
                            'letfate.lueshi',
                          ][index],
                        )}
                      </Button>
                    ))}
                </div>
              )}
            </div>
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
                onClick={() => setPendingPreview(undefined)}
              >
                {t('common.cancel')}
              </Button>
            </div>
          )}
          {selectedBoard && (
            <div className="lf-recover">
              <Button
                variant="secondary"
                type="button"
                aria-label={t('common.cancel') + ' · ' + selectedBoard.title}
                onClick={() => setBoard(undefined)}
              >
                {t('letfate.saved')} · {selectedBoard.title} ×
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
          {chatMessages.run.error && (
            <p role="alert" className="text-center text-sm text-error">
              {chatMessages.run.error}
            </p>
          )}
          {composer}
          {!showCenteredComposer && (
            <p className="lf-disclaimer">{t('aiChat.composer.aiDisclaimer')}</p>
          )}
        </ComposerDock>
      ) : (
        !showCenteredComposer && (
          <div className="shrink-0 pt-1.5 pb-1 safe-bottom">
            <div className="max-w-3xl mx-auto px-2.5 sm:px-3">
              {(chatMessages.sending || chatMessages.run.error) && (
                <p
                  role="status"
                  className={`mb-1.5 text-center text-[12px] ${chatMessages.run.error ? 'text-error' : 'text-muted'}`}
                >
                  {chatMessages.run.error ||
                    t(`aiChat.run.${chatMessages.run.phase}`)}
                </p>
              )}
              {composer}
              <p className="mt-1 flex items-center justify-center gap-1 text-center text-[10px] leading-3 text-muted/50 select-none">
                <Sparkles size={10} strokeWidth={1.8} aria-hidden="true" />
                <span>{t('aiChat.composer.aiDisclaimer')}</span>
              </p>
            </div>
          </div>
        )
      )}

      {paipanSheetConfig.mode !== null && (
        <PaipanSheet
          open={paipanSheetConfig.mode !== null}
          mode={paipanSheetConfig.mode ?? 'pre-chat'}
          catalog={paipanCatalogState.items}
          catalogLoading={paipanCatalogState.loading}
          sessionId={selectedSession || undefined}
          initialSkill={paipanSheetConfig.skill}
          recovered={paipanSheetConfig.recovered}
          allowClientProfiles={!modern}
          initialClientId={modern ? undefined : paipanSheetConfig.clientId}
          lockSkill={paipanSheetConfig.lockSkill}
          canCommit={
            chatAvailable &&
            (paipanSheetConfig.mode !== 'current-session' ||
              !continuationBlocked)
          }
          onClose={handleClosePaipanSheet}
          chooseFirst={modern}
          onPaste={
            modern
              ? () => {
                  handleClosePaipanSheet();
                  handleOpenComposerPastedBoard();
                }
              : undefined
          }
          onBoards={
            modern && selectedSession
              ? () => {
                  handleClosePaipanSheet();
                  setChoosing(true);
                }
              : undefined
          }
          onReload={() => setReload((n) => n + 1)}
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
            modelSelection.blocked
              ? modelSelection.error || t('modelChoice.blocked')
              : ''
          }
        />
      )}
    </div>
  );
}

/**
 * 空会话子步骤的返回操作，回到“是否排盘”的首步选择。
 *
 * @param props.onBack 返回回调。
 * @returns 紧凑返回按钮。
 */
function NewChatBackButton({ onBack }: { onBack: () => void }) {
  const { t } = useI18n();

  return (
    <button
      type="button"
      onClick={onBack}
      className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-[12px] font-medium text-muted transition-colors hover:bg-surface-soft hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
    >
      <ArrowLeft size={14} strokeWidth={1.9} />
      <span>{t('aiChat.start.back')}</span>
    </button>
  );
}

function AiChatFloatingStatus({ status }: { status: ReplyStatus }) {
  const { t } = useI18n();
  const statusLabel =
    status === 'completed'
      ? t('aiChat.home.answerCompleted')
      : status === 'failed'
        ? t('aiChat.run.failed')
        : t('aiChat.home.outputStopped');
  const StatusIcon =
    status === 'completed'
      ? CheckCircle2
      : status === 'failed'
        ? AlertCircle
        : CircleStop;

  return (
    <div className="pointer-events-none sticky bottom-2 z-10 mt-2 flex justify-center px-3">
      <span className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-hairline bg-surface-card/95 px-2.5 text-[11px] text-muted shadow-sm backdrop-blur transition-colors">
        <StatusIcon size={12} />
        <span>{statusLabel}</span>
      </span>
    </div>
  );
}

function OnboardingGuideEntry({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();

  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/8 px-3 py-2.5 text-left transition-colors hover:border-primary/35 hover:bg-primary/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
    >
      <span className="flex min-w-0 items-center gap-2">
        <Sparkles size={14} className="shrink-0 text-primary" />
        <span className="min-w-0">
          <span className="block text-[12px] font-semibold text-ink">
            {t('aiChat.guideEntry.title')}
          </span>
          <span className="block truncate text-[10px] text-muted">
            {t('aiChat.guideEntry.description')}
          </span>
        </span>
      </span>
      <ChevronRight size={14} className="shrink-0 text-primary" />
    </button>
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
