'use client';

import Link from 'next/link';
import { flushSync } from 'react-dom';
import {
  memo,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Copy,
  Wallet,
  Globe,
  Loader2,
  RotateCcw,
  Search,
} from 'lucide-react';

import { BrandSeal } from '../brand/brand-marks';
import { AiChatEmptyState } from './ai-chat-start';
import { ArtifactDebug } from '../chat/artifact-debug';
import { ChartSummary, chartSummary } from './chart-summary';
import { InteractiveBoard } from '../reading/interactive-board';
import { boardData, boardTerms } from '../reading/board-data';
import {
  type BoardBinding,
  bindReading,
  createThread,
  OriginalText,
  ReadingContext,
  ThreadContext,
} from '../reading/thread';
import { BottomSheet } from '../ui/bottom-sheet';
import { Button } from '../ui/button';
import { SheetActions } from '../ui/controls';
import { ArtifactRenderer } from '../chat/artifact-renderer';
import { ChatLoadingState } from '../chat/chat-loading-state';
import { CollapsibleMessage } from '../chat/collapsible-message';
import { MessageFooter } from '../chat/message-footer';
import {
  boardIdentity,
  boardLabel,
  type MessageDto as Message,
} from '@fateclaw/contracts/chat';
import type {
  ToolResultItemDto,
  ToolResultPreviewDto,
} from '@fateclaw/contracts/chat';
import { useI18n } from '../../lib/i18n';
import { sanitizeToolPath } from '../../features/chat/utils/tool-path';
import {
  PAIPAN_SKILLS,
  visibleQuestionHistory,
  type QuestionDisplayMessage,
  canHostToolTraceFooter,
  formatChatCostLabels,
  formatChatDuration,
  hasFinalAssistantAfterLatestUser,
  isKnowledgeTrajectoryMessage,
  isStreamingAssistantMessage,
  isThinkingMessage,
  isTrajectoryBlockMessage,
} from '../../features/chat/utils/display';
import {
  expandTurnSteps,
  placeBoardSteps,
  composeReplies,
  type ComposedReply,
} from '../../features/chat/utils/compose-replies';
import { parseToolContext } from '../../features/chat/utils/tool-context';
import { splitFinalTurnMarker } from '../../features/chat/utils/markers';
import {
  parseVisualizationArtifact,
  replaceVisualizationReferences,
  visualizationReferences,
} from '@fateclaw/contracts/visualization';
import {
  VisualizationContext,
  VisualizationPlaceholder,
} from '../chat/visualization-context';

// 楷体笔画比无衬线细，宽屏下需要更大的字号才有同等的阅读体量；窄屏则收紧字号与
// 行距，避免一屏只能放下两句话。Markdown 内的标题走 em，会随这档字号一起缩放。
const MESSAGE_BODY_TEXT =
  'text-[14px] leading-[1.75] sm:text-base lg:text-[18px]';

export const AiChatMessageList = memo(function AiChatMessageList({
  messages,
  liveRequestId,
  newBoardId,
  loading,
  sending,
  progressLabel,
  replySlow,
  onRetry,
  selectedSession,
  switchingSession,
  showCenteredComposer,
  latestMessageNotice,
  loadingOlder,
  composer,
  emptyStateTitle,
  emptyStateDescription,
  emptyStateHint,
  emptyStateFrameClassName,
  emptyStateMaxWidthClassName,
  readOnly = false,
  modern,
  onMatter,
  onOpenMemory,
  onOpenBoard,
  onSelectBoard,
  onRestoreQuestion,
  questionCard,
  renderMessageContext,
}: {
  messages: Message[];
  liveRequestId?: string;
  newBoardId?: string;
  loading: boolean;
  sending: boolean;
  progressLabel: string | null;
  /** WS 长时间静默时为 true，驱动"回复较慢"提示 + 重试入口。 */
  replySlow?: boolean;
  onRetry?: () => void;
  selectedSession: string;
  switchingSession: boolean;
  showCenteredComposer: boolean;
  latestMessageNotice?: 'arrears' | null;
  loadingOlder?: boolean;
  composer: React.ReactNode;
  emptyStateTitle?: string;
  emptyStateDescription?: string;
  emptyStateHint?: string;
  emptyStateFrameClassName?: string;
  emptyStateMaxWidthClassName?: string;
  readOnly?: boolean;
  modern?: boolean;
  onMatter?: (id: string) => void;
  onOpenMemory?: (request: string) => void;
  onOpenBoard?: (id: string) => void;
  onSelectBoard?: (id: string, title: string) => void;
  onRestoreQuestion?: (question: string) => void;
  questionCard?: React.ReactNode;
  renderMessageContext?: (message: Message) => React.ReactNode;
}) {
  const { t } = useI18n();
  const latestMessageNoticeRef = useRef<HTMLDivElement | null>(null);
  const thread = useMemo(() => createThread(), [selectedSession]);
  const byId = useMemo(
    () => new Map(messages.map((m) => [m.id, m])),
    [messages],
  );
  const visualizationContexts = JSON.stringify(
    messages
      .filter((message) => message.is_bot_message && message.tool_context)
      .map((message) => [
        message.id,
        message.metadata?.kind,
        message.tool_context,
      ]),
  );
  const { visualizationEntries, boards, labels } = useMemo(() => {
    const labels = new Map<string, string>();
    const boards = new Map<string, BoardBinding>();
    const entries = new Map<
      string,
      ReturnType<typeof parseToolContext>[number]
    >();
    for (const [id, kind, raw] of JSON.parse(visualizationContexts) as [
      string,
      string | null,
      string,
    ][]) {
      for (const entry of parseToolContext(raw)) {
        if (modern && kind === 'board_result' && !boards.has(id)) {
          if (PAIPAN_SKILLS.has(entry.skill))
            labels.set(
              id,
              boardLabel(
                boardIdentity(
                  entry.skill,
                  entry.artifactData,
                  entry.artifactTitle,
                ),
              ),
            );
          const data = boardData(entry);
          if (data) boards.set(id, { id, data, terms: boardTerms(data) });
        }
        if (entry.artifactType !== 'visualization') continue;
        const artifact = parseVisualizationArtifact(entry.artifactData);
        if (artifact) entries.set(artifact.id, entry);
      }
    }
    return { visualizationEntries: entries, boards, labels };
  }, [visualizationContexts, modern]);
  const visualizationContext = useMemo(
    () => ({ entries: visualizationEntries, pending: sending }),
    [visualizationEntries, sending],
  );
  const generatingVisualization =
    sending &&
    messages.some(
      (message) =>
        message.metadata?.kind === 'tool_trace' &&
        message.metadata.tool_name === 'render_visualization' &&
        message.metadata.tool_status === 'running',
    );
  const { rows, pendingTrajectory, hasCompletedAssistantTurn } = useMemo(
    () => ({
      ...buildDisplayRows(messages, sending, modern),
      hasCompletedAssistantTurn: hasFinalAssistantAfterLatestUser(messages),
    }),
    [messages, sending, modern],
  );

  useEffect(() => {
    if (!latestMessageNotice) return;

    const frame = window.requestAnimationFrame(() => {
      latestMessageNoticeRef.current?.scrollIntoView({ block: 'nearest' });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [latestMessageNotice]);

  if (showCenteredComposer) {
    const title = emptyStateTitle ?? t('aiChat.empty.defaultTitle');
    const description =
      emptyStateDescription ?? t('aiChat.empty.defaultDescription');
    const hint =
      emptyStateHint ??
      (selectedSession
        ? t('aiChat.empty.selectedHint')
        : t('aiChat.empty.newHint'));

    return (
      <AiChatEmptyState
        title={title}
        description={description}
        hint={hint}
        frameClassName={emptyStateFrameClassName}
        maxWidthClassName={emptyStateMaxWidthClassName}
      >
        {composer}
      </AiChatEmptyState>
    );
  }

  if (loading && messages.length === 0 && !sending) {
    return <ChatLoadingState modern={modern} count={3} />;
  }

  if (switchingSession) {
    return <ChatLoadingState modern={modern} count={4} />;
  }

  // A previous turn's thinking or streaming rows must not hide the current one.
  const lastRow = rows.at(-1);
  const waiting = sending && !hasCompletedAssistantTurn;
  const process = lastRow?.trajectoryOnly
    ? lastRow
    : lastRow?.message.metadata?.kind === 'board_result' &&
        rows.at(-2)?.trajectoryOnly
      ? rows.at(-2)
      : undefined;
  const showStreamingTrajectory =
    waiting &&
    !process &&
    (pendingTrajectory.length > 0 ||
      !lastRow ||
      !isStreamingAssistantMessage(lastRow.message));

  // Only offer the last plain question. Chart requests and pasted boards
  // carry extra context that cannot be restored from their text alone.
  const retryMessage = lastRow?.message;
  const failedRequest =
    retryMessage?.metadata?.kind === 'error'
      ? retryMessage.metadata.request_id
      : undefined;
  const savedId =
    failedRequest &&
    (retryMessage?.metadata?.retry_board_message_id ??
      messages.find(
        (m) =>
          m.metadata?.request_id === failedRequest &&
          m.metadata.kind === 'board_result' &&
          m.is_bot_message,
      )?.id);
  const originalQuestion =
    failedRequest &&
    messages.find(
      (m) =>
        !m.is_bot_message &&
        m.metadata?.request_id === failedRequest &&
        !m.metadata.kind &&
        !m.metadata.answer_to,
    )?.content;
  const retryBoard =
    modern &&
    !readOnly &&
    !sending &&
    savedId &&
    onSelectBoard &&
    onRestoreQuestion
      ? () => {
          onSelectBoard(savedId, labels.get(savedId) ?? t('letfate.original'));
          onRestoreQuestion(
            [t('letfate.retryPrompt'), originalQuestion]
              .filter(Boolean)
              .join('\n'),
          );
        }
      : undefined;
  const priorRow = rows.at(-2);
  const question = (priorRow?.trajectoryOnly ? rows.at(-3) : priorRow)?.message;
  const restoreQuestion =
    modern &&
    !readOnly &&
    !sending &&
    onRestoreQuestion &&
    rows.at(-1)?.message.metadata?.kind === 'error' &&
    question &&
    !question.is_bot_message &&
    !question.metadata?.kind &&
    question.content.trim()
      ? () => onRestoreQuestion(question.content)
      : undefined;

  return (
    <ThreadContext value={modern ? thread : null}>
      <VisualizationContext value={visualizationContext}>
        <div className="chat-content space-y-6 pb-4 sm:space-y-8">
          {loadingOlder && (
            <div className="flex justify-center py-1.5">
              <Loader2 size={15} className="animate-spin text-muted" />
            </div>
          )}
          {rows.map((row, index) => {
            if (modern && row.trajectoryOnly) {
              const active = waiting && row === process;
              return (
                <div
                  key={traceKey(rows[index - 1], selectedSession)}
                  className="lf-process mx-auto w-full"
                  data-active={active || undefined}
                  data-casting={
                    (active &&
                      row.trajectory.some(
                        (m) =>
                          m.metadata?.tool_name === 'create_paipan' &&
                          m.metadata.tool_status === 'running',
                      )) ||
                    undefined
                  }
                >
                  <TrajectoryTimeline
                    modern
                    blocks={row.trajectory}
                    completed={!active}
                  />
                </div>
              );
            }
            return row.trajectoryOnly ? (
              <div
                key={row.message.id}
                className="mx-auto flex w-full max-w-3xl justify-start px-2.5 sm:px-3 animate-message-in"
              >
                <div className="flex min-w-0 w-full flex-col items-start">
                  {renderMessageContext &&
                    row.trajectory.map((message) => (
                      <div key={message.id}>
                        {renderMessageContext(message)}
                      </div>
                    ))}
                  <TrajectoryTimeline blocks={row.trajectory} completed />
                </div>
              </div>
            ) : (
              <AiChatMessageRow
                key={row.message.id}
                message={row.message}
                comparisonLabels={row.message.metadata?.reading?.boardMessageIds?.map(
                  (id) => labels.get(id) ?? '',
                )}
                basis={labels.get(
                  row.message.metadata?.reading?.boardMessageId ?? '',
                )}
                onOpenMemory={onOpenMemory}
                onMatter={onMatter}
                onOpenBoard={onOpenBoard}
                board={boards.get(row.message.id)}
                reference={boards.get(
                  row.message.metadata?.reading?.boardMessageId ?? '',
                )}
                sourceUser={byId.get(
                  row.message.metadata?.reading?.userMessageId ?? '',
                )}
                live={
                  !readOnly &&
                  (newBoardId === row.message.id ||
                    (!!liveRequestId &&
                      row.message.metadata?.request_id === liveRequestId))
                }
                questionCard={
                  modern &&
                  !readOnly &&
                  !sending &&
                  row === lastRow &&
                  row.message.is_bot_message &&
                  row.message.metadata?.kind === 'final' ? (
                    questionCard && row.message.beforeCard ? (
                      <>
                        <div className="lf-message-body mb-4">
                          <CollapsibleMessage
                            isBot
                            content={row.message.beforeCard}
                          />
                        </div>
                        {questionCard}
                      </>
                    ) : (
                      questionCard
                    )
                  ) : undefined
                }
                trajectory={row.trajectory}
                animationIndex={Math.min(index, 4)}
                readOnly={readOnly}
                modern={modern}
                hasProcessHeader={
                  modern &&
                  (rows[index - 1]?.trajectoryOnly ||
                    (rows[index - 1]?.message.metadata?.kind ===
                      'board_result' &&
                      rows[index - 2]?.trajectoryOnly))
                }
                onSelectBoard={onSelectBoard}
                retryBoard={index === rows.length - 1 ? retryBoard : undefined}
                restoreQuestion={
                  index === rows.length - 1 ? restoreQuestion : undefined
                }
                renderMessageContext={renderMessageContext}
              />
            );
          })}

          {rows.length > 0 && latestMessageNotice && (
            <LatestMessageBillingNotice containerRef={latestMessageNoticeRef} />
          )}

          {showStreamingTrajectory &&
            (modern ? (
              <div className="lf-thinking mx-auto px-4" role="status">
                <AssistantByline />
                <span className="lf-live-label">
                  {progressLabel || t('letfate.thinkingNow')}
                </span>
              </div>
            ) : (
              <StreamingTrajectory
                progressLabel={progressLabel}
                pendingTrajectory={pendingTrajectory}
              />
            ))}

          {generatingVisualization && (
            <div className="mx-auto w-full max-w-3xl px-2.5 sm:px-3">
              <VisualizationPlaceholder loading />
            </div>
          )}
          {sending && replySlow && onRetry && (
            <ReplySlowNotice onRetry={onRetry} />
          )}
        </div>
      </VisualizationContext>
    </ThreadContext>
  );
});

function AssistantByline() {
  const { t } = useI18n();
  return (
    <span className="lf-byline">
      <BrandSeal className="lf-author-mark" />
      {t('common.appName')}
    </span>
  );
}

type DisplayRow = {
  message: ComposedReply;
  trajectory: Message[];
  trajectoryOnly?: boolean;
};

// A streamed snapshot and its saved counterpart have different ids. Anchor
// the disclosure to the preceding row so it stays open as the reply arrives.
function traceKey(previous: DisplayRow | undefined, session: string) {
  return `process:${session}:${previous?.message.id ?? 'start'}`;
}

/** Keep the modern disclosure in its own row before, during and after streaming. */
function buildDisplayRows(
  messages: Message[],
  sending: boolean,
  separateTrajectory = false,
) {
  if (separateTrajectory)
    messages = placeBoardSteps(
      expandTurnSteps(
        composeReplies(visibleQuestionHistory(messages), sending),
      ),
    );
  const rows: DisplayRow[] = [];
  const referenced = new Set(
    messages
      .filter((message) => message.is_bot_message)
      .flatMap((message) => visualizationReferences(message.content)),
  );
  let pending: Message[] = [];

  // Preserve orphaned steps even if another user turn arrives without an answer.
  const flushPendingAsRow = () => {
    if (pending.length === 0) return;
    rows.push({
      message: pending[pending.length - 1],
      trajectory: pending,
      trajectoryOnly: true,
    });
    pending = [];
  };

  for (const message of messages) {
    if (
      message.metadata?.kind === 'visualization_result' &&
      referenced.has(message.id)
    )
      continue;
    if (message.is_bot_message && isTrajectoryBlockMessage(message)) {
      pending.push(message);
      continue;
    }

    if (!message.is_bot_message) {
      flushPendingAsRow();
      rows.push({ message, trajectory: [] });
      continue;
    }

    const canHost = canHostToolTraceFooter(message);
    if (separateTrajectory && canHost) flushPendingAsRow();
    rows.push({ message, trajectory: canHost ? pending : [] });
    if (canHost) {
      pending = [];
    }
  }

  if (separateTrajectory || !sending) flushPendingAsRow();
  return { rows, pendingTrajectory: pending };
}

function LatestMessageBillingNotice({
  containerRef,
}: {
  containerRef: React.Ref<HTMLDivElement>;
}) {
  const { t } = useI18n();

  return (
    <div
      ref={containerRef}
      className="mx-auto flex w-full max-w-3xl justify-start px-2.5 sm:px-3 animate-message-in"
    >
      <div className="flex min-w-0 max-w-[88%] flex-col items-start sm:max-w-[78%]">
        <div
          role="status"
          aria-live="polite"
          className="max-w-full rounded-xl border border-error/25 bg-error/8 px-3 py-2 text-error shadow-sm"
        >
          <div className="flex items-start gap-2">
            <AlertCircle
              size={15}
              strokeWidth={1.8}
              aria-hidden="true"
              className="mt-1 shrink-0"
            />
            <div className="min-w-0">
              <p className="text-[12px] font-semibold leading-5">
                {t('aiChat.messageList.billingNoticeArrearsTitle')}
              </p>
              <p className="mt-0.5 text-[12px] leading-5 text-ink/70">
                {t('aiChat.messageList.billingNoticeArrearsDescription')}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Link
                  href="/wallet"
                  className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-[12px] font-medium text-on-primary shadow-sm transition-colors hover:bg-primary-active"
                >
                  <Wallet size={12} aria-hidden="true" />
                  {t('letfate.allowance')}
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function shouldShowWalletRecovery(content: string) {
  return /余额已欠费|积分已欠费|充值后继续使用|补充积分后继续使用|余额不足|积分不足|欠费/.test(
    content,
  );
}

interface AiChatMessageRowProps {
  message: QuestionDisplayMessage;
  board?: BoardBinding;
  comparisonLabels?: string[];
  basis?: string;
  reference?: BoardBinding;
  sourceUser?: Message;
  live: boolean;
  questionCard?: React.ReactNode;
  trajectory: Message[];
  animationIndex: number;
  readOnly: boolean;
  modern?: boolean;
  hasProcessHeader?: boolean;
  onMatter?: (id: string) => void;
  onOpenMemory?: (request: string) => void;
  onOpenBoard?: (id: string) => void;
  onSelectBoard?: (id: string, title: string) => void;
  retryBoard?: () => void;
  restoreQuestion?: () => void;
  renderMessageContext?: (message: Message) => React.ReactNode;
}

function areMessageRowsEqual(
  previous: AiChatMessageRowProps,
  next: AiChatMessageRowProps,
): boolean {
  return (
    previous.message === next.message &&
    previous.live === next.live &&
    previous.board === next.board &&
    previous.comparisonLabels === next.comparisonLabels &&
    previous.basis === next.basis &&
    previous.onMatter === next.onMatter &&
    previous.onOpenMemory === next.onOpenMemory &&
    previous.onOpenBoard === next.onOpenBoard &&
    previous.reference === next.reference &&
    previous.sourceUser === next.sourceUser &&
    previous.questionCard === next.questionCard &&
    previous.animationIndex === next.animationIndex &&
    previous.readOnly === next.readOnly &&
    previous.modern === next.modern &&
    previous.hasProcessHeader === next.hasProcessHeader &&
    previous.onSelectBoard === next.onSelectBoard &&
    previous.retryBoard === next.retryBoard &&
    previous.restoreQuestion === next.restoreQuestion &&
    previous.renderMessageContext === next.renderMessageContext &&
    previous.trajectory.length === next.trajectory.length &&
    previous.trajectory.every(
      (message, index) => message === next.trajectory[index],
    )
  );
}

const AiChatMessageRow = memo(function AiChatMessageRow({
  message,
  board,
  comparisonLabels,
  basis,
  reference,
  sourceUser,
  live,
  questionCard,
  trajectory,
  animationIndex,
  readOnly,
  modern,
  hasProcessHeader,
  onMatter,
  onOpenMemory,
  onOpenBoard,
  onSelectBoard,
  retryBoard,
  restoreQuestion,
  renderMessageContext,
}: AiChatMessageRowProps) {
  const { locale, t } = useI18n();
  const isBot = !!message.is_bot_message;
  const isStreaming = isStreamingAssistantMessage(message);
  const messageMetadata =
    !!message.metadata &&
    typeof message.metadata === 'object' &&
    !Array.isArray(message.metadata)
      ? message.metadata
      : null;
  const isErrorMessage = isBot && messageMetadata?.kind === 'error';
  const isFinalMessage = messageMetadata?.kind === 'final' || isErrorMessage;
  const { body: displayContent } = isBot
    ? splitFinalTurnMarker(message.content)
    : { body: message.content };
  const inlineStep =
    modern &&
    isBot &&
    messageMetadata?.rule === true &&
    messageMetadata.kind === 'final' &&
    (!messageMetadata.billing_status ||
      messageMetadata.billing_status === 'settled') &&
    !messageMetadata.actual_charge_coins;
  const durationLabel = isBot
    ? formatChatDuration(messageMetadata?.duration_ms, t)
    : null;
  const costLabels = isBot
    ? messageMetadata?.pool_key === 'benefit'
      ? [
          t(
            messageMetadata.benefit_status === 'released'
              ? 'modelChoice.refunded'
              : 'modelChoice.freeReply',
          ),
        ]
      : formatChatCostLabels(messageMetadata, locale, t)
    : [];
  const toolContext = isBot ? parseToolContext(message.tool_context) : [];
  const chart = toolContext.find((entry) => PAIPAN_SKILLS.has(entry.skill));
  const [openChart, setOpenChart] = useState(false);
  const info =
    modern && chart
      ? chartSummary(
          chart.skill,
          chart.artifactData,
          chart.artifactTitle || t('letfate.charts'),
        )
      : null;
  const showWalletRecovery =
    !readOnly &&
    isErrorMessage &&
    (messageMetadata.outcome === 'insufficient_balance' ||
      (!messageMetadata.outcome && shouldShowWalletRecovery(displayContent)));
  // Final replies settle any tool status still marked as running.
  const trajectoryNode =
    isBot && trajectory.length > 0 ? (
      <TrajectoryTimeline blocks={trajectory} completed={isFinalMessage} />
    ) : null;
  const messageColumnClass = isBot
    ? 'w-full items-start'
    : 'max-w-[88%] items-end sm:max-w-[74%]';

  if (
    (chart || messageMetadata?.kind === 'visualization_result') &&
    !isFinalMessage
  ) {
    return (
      <div
        className={`w-full max-w-6xl mx-auto px-2.5 sm:px-3 ${board ? 'lf-board-row' : 'animate-message-in'}`}
        style={{
          animationDelay: `${modern ? Math.min(animationIndex * 24, 96) : Math.min(animationIndex * 50, 200)}ms`,
        }}
      >
        {renderMessageContext?.(message)}
        {trajectoryNode && <div className="mb-2">{trajectoryNode}</div>}
        {info && chart ? (
          <>
            {board ? (
              <InteractiveBoard
                binding={board}
                live={live}
                onOpen={() => setOpenChart(true)}
              />
            ) : (
              <ChartSummary
                skill={chart.skill}
                info={info}
                onOpen={() => setOpenChart(true)}
              />
            )}
            {onOpenBoard && !readOnly && (
              <button
                className="mt-1 px-1 py-2 text-xs text-muted hover:text-ink"
                type="button"
                onClick={() => onOpenBoard(message.id)}
              >
                {chart.revision
                  ? '第 ' + chart.revision.generation + ' 版 · 查看变化与修改'
                  : '查看原盘与修改参数'}{' '}
                ›
              </button>
            )}
            {openChart && (
              <BottomSheet
                open
                title={info.title}
                size="lg"
                variant="fullscreen-sheet"
                fillHeight
                onClose={() => setOpenChart(false)}
                closeLabel={t('letfate.close')}
                footer={
                  !readOnly && onSelectBoard ? (
                    <SheetActions>
                      <Button
                        type="button"
                        onClick={() => {
                          // Restore focus before selecting the chart so the input
                          // can request the mobile keyboard in this tap.
                          flushSync(() => setOpenChart(false));
                          onSelectBoard(message.id, boardLabel(info));
                        }}
                      >
                        {t('letfate.useBoard')}
                      </Button>
                    </SheetActions>
                  ) : undefined
                }
              >
                <div className="lf-board-view" data-original-chart>
                  <ChartMarkers skill={chart.skill} />
                  <ArtifactRenderer entries={toolContext} fitViewportHeight />
                </div>
              </BottomSheet>
            )}
          </>
        ) : (
          <>
            <ArtifactRenderer entries={toolContext} />
            <ArtifactDebug entries={toolContext} />
          </>
        )}
        <MessageFooter
          isBot={isBot}
          durationLabel={durationLabel}
          costLabels={costLabels}
        />
      </div>
    );
  }

  if (modern && isErrorMessage) {
    return (
      <div
        className="mx-auto w-full animate-message-in"
        data-lf-role="assistant"
      >
        {renderMessageContext?.(message)}
        {!hasProcessHeader && <AssistantByline />}
        {trajectoryNode}
        <ReplyFailure
          content={displayContent}
          costLabels={
            messageMetadata.pool_key !== 'benefit' &&
            messageMetadata.actual_charge_coins === 0
              ? [t('letfate.notCharged')]
              : costLabels
          }
          showWalletRecovery={showWalletRecovery}
          retryBoard={retryBoard}
          restoreQuestion={restoreQuestion}
        />
      </div>
    );
  }

  return (
    <div
      className={`mx-auto flex w-full max-w-3xl px-2.5 sm:px-3 animate-message-in ${
        isBot ? 'justify-start' : 'justify-end'
      }`}
      style={{
        animationDelay: `${modern ? Math.min(animationIndex * 24, 96) : Math.min(animationIndex * 50, 200)}ms`,
      }}
    >
      <div
        data-lf-role={modern ? (isBot ? 'assistant' : 'user') : undefined}
        className={`flex min-w-0 flex-col ${messageColumnClass}`}
      >
        {renderMessageContext?.(message)}
        {modern && isBot && !hasProcessHeader && <AssistantByline />}
        {trajectoryNode && <div className="mb-2 w-full">{trajectoryNode}</div>}

        <div
          className={`group relative min-w-0 max-w-full ${isBot ? 'w-full' : ''}`}
        >
          {questionCard ?? (
            <div
              role={isErrorMessage ? 'alert' : undefined}
              className={`${modern ? 'lf-message-body ' : ''}min-w-0 [overflow-wrap:anywhere] ${
                isBot
                  ? isErrorMessage
                    ? `rounded-xl border border-error/30 bg-error/8 px-3.5 py-2.5 ${MESSAGE_BODY_TEXT} text-error`
                    : `${MESSAGE_BODY_TEXT} text-ink`
                  : `rounded-2xl bg-surface-soft px-4 py-2.5 ${MESSAGE_BODY_TEXT} text-ink`
              }`}
            >
              {!isBot && message.answerSummary ? (
                <>
                  <p>{message.answerSummary}</p>
                  <details className="lf-original-answer">
                    <summary>
                      <ChevronRight size={14} aria-hidden="true" />
                      {t('questions.originalAnswer')}
                    </summary>
                    <CollapsibleMessage
                      content={displayContent}
                      isBot={false}
                    />
                  </details>
                </>
              ) : modern && !isBot && !messageMetadata?.kind ? (
                <OriginalText message={message} />
              ) : (
                <ReadingContext
                  value={
                    modern && isBot && !isErrorMessage
                      ? bindReading(
                          messageMetadata?.reading,
                          messageMetadata?.request_id,
                          live,
                          reference,
                          sourceUser,
                        )
                      : null
                  }
                >
                  <CollapsibleMessage
                    content={displayContent}
                    isBot={isBot}
                    isStreaming={isStreaming}
                  />
                </ReadingContext>
              )}
            </div>
          )}
          {showWalletRecovery ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <Link
                href="/wallet"
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-[12px] font-medium text-on-primary shadow-sm transition-colors hover:bg-primary-active"
              >
                <Wallet size={12} />
                {t('letfate.allowance')}
              </Link>
            </div>
          ) : null}
        </div>

        {isBot && !isFinalMessage && toolContext.length > 0 && (
          <div className="w-full max-w-full sm:max-w-[90%] mt-1">
            <ArtifactRenderer
              entries={toolContext.filter(
                (entry) => entry.artifactType !== 'visualization',
              )}
            />
            <ArtifactDebug entries={toolContext} />
          </div>
        )}

        {modern &&
          !readOnly &&
          onOpenBoard &&
          isFinalMessage &&
          !isErrorMessage &&
          messageMetadata?.reading?.boardMessageId && (
            <button
              type="button"
              className="my-1 block max-w-full rounded-lg bg-surface-soft px-3 py-2 text-left text-xs leading-relaxed text-muted hover:text-ink"
              onClick={() =>
                onOpenBoard(messageMetadata.reading!.boardMessageId!)
              }
            >
              {t('letfate.boardBasis')} · {basis || t('letfate.original')} ›
            </button>
          )}
        {modern &&
          !readOnly &&
          onOpenBoard &&
          isFinalMessage &&
          !isErrorMessage &&
          messageMetadata?.reading?.boardMessageIds?.map((id, i) => (
            <button
              key={id}
              type="button"
              className="my-1 block max-w-full rounded-lg bg-surface-soft px-3 py-2 text-left text-xs leading-relaxed text-muted hover:text-ink"
              onClick={() => onOpenBoard(id)}
            >
              {t('letfate.boardBasis')} ·{' '}
              {i === 0 ? '甲盘' : i === 1 ? '乙盘' : i + 1} ·{' '}
              {comparisonLabels?.[i] || t('letfate.original')} ›
            </button>
          ))}
        {modern &&
          !readOnly &&
          isBot &&
          isFinalMessage &&
          onOpenMemory &&
          messageMetadata?.request_id &&
          !!messageMetadata.memory_references?.length && (
            <button
              type="button"
              className="my-1 block py-2 text-xs text-muted hover:text-ink"
              onClick={() => onOpenMemory(messageMetadata.request_id!)}
            >
              本轮参考的记忆与来源（{messageMetadata.memory_references.length}）
              ›
            </button>
          )}
        {!inlineStep && (
          <div className={modern ? 'lf-reply-meta' : 'contents'}>
            <MessageFooter
              isBot={isBot}
              durationLabel={durationLabel}
              costLabels={costLabels}
            />
            {modern &&
              !readOnly &&
              isBot &&
              onMatter &&
              messageMetadata?.kind === 'final' &&
              messageMetadata.outcome === 'success' &&
              messageMetadata.request_id &&
              !messageMetadata.questions?.length && (
                <button
                  type="button"
                  className="min-h-8 px-1 text-xs text-muted hover:text-ink"
                  onClick={() => onMatter(messageMetadata.request_id!)}
                >
                  记进展
                </button>
              )}
            {isBot &&
              !questionCard &&
              !isErrorMessage &&
              !isStreaming &&
              displayContent.trim() && (
                <CopyAnswerButton content={displayContent} />
              )}
          </div>
        )}
      </div>
    </div>
  );
}, areMessageRowsEqual);

function ReplyFailure({
  content,
  costLabels,
  showWalletRecovery,
  retryBoard,
  restoreQuestion,
}: {
  content: string;
  costLabels: string[];
  showWalletRecovery: boolean;
  retryBoard?: () => void;
  restoreQuestion?: () => void;
}) {
  const { t } = useI18n();
  const generic =
    /^(?:抱歉，)?AI\s*服务暂时不可用(?:，请稍后重试)?[。！]?$/.test(
      content.trim(),
    );
  return (
    <div className="lf-reply-failure">
      <p role="alert">
        {generic || !content.trim() ? t('letfate.noReply') : content}
      </p>
      <div>
        {costLabels.map((label) => (
          <span key={label}>{label}</span>
        ))}
        {showWalletRecovery ? (
          <Link href="/wallet">{t('letfate.allowance')}</Link>
        ) : retryBoard ? (
          <button type="button" onClick={retryBoard}>
            <RotateCcw size={15} aria-hidden="true" />
            {t('letfate.retryBoard')}
          </button>
        ) : restoreQuestion ? (
          <button type="button" onClick={restoreQuestion}>
            <RotateCcw size={15} aria-hidden="true" />
            {t('letfate.restoreQuestion')}
          </button>
        ) : null}
      </div>
      {retryBoard && !showWalletRecovery && (
        <p className="mt-1 text-xs text-muted">{t('letfate.retryHint')}</p>
      )}
    </div>
  );
}

function CopyAnswerButton({ content }: { content: string }) {
  const { t } = useI18n();
  const { entries } = useContext(VisualizationContext);
  const [state, setState] = useState<'idle' | 'copying' | 'copied' | 'failed'>(
    'idle',
  );

  useEffect(() => setState('idle'), [content]);

  const copyAnswer = async () => {
    setState('copying');
    try {
      await navigator.clipboard.writeText(
        replaceVisualizationReferences(content, (id) => {
          const entry = entries.get(id);
          return entry
            ? `${entry.artifactTitle}\n${entry.output}`
            : t('visualization.unavailable');
        }),
      );
      setState('copied');
    } catch {
      setState('failed');
    }
  };

  return (
    <div className="mt-1">
      <button
        type="button"
        onClick={copyAnswer}
        disabled={state === 'copying'}
        aria-label={t('aiChat.messageList.copyAnswer')}
        className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-1.5 text-[11px] text-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-50"
      >
        {state === 'copied' ? (
          <CheckCircle2 size={12} aria-hidden="true" />
        ) : (
          <Copy size={12} aria-hidden="true" />
        )}
        <span className="copy-label">
          {t(
            state === 'copied'
              ? 'aiChat.messageList.answerCopied'
              : 'aiChat.messageList.copyAnswer',
          )}
        </span>
      </button>
      <span role="status" aria-live="polite" className="sr-only">
        {state === 'copied' ? t('aiChat.messageList.answerCopied') : ''}
      </span>
      {state === 'failed' && (
        <p role="alert" className="text-[11px] text-error">
          {t('artifact.copyFailed')}
        </p>
      )}
    </div>
  );
}

type ToolTraceStatus = 'running' | 'completed' | 'failed' | undefined;

type TrajectoryNode =
  | { id: string; type: 'thinking'; content: string }
  | {
      id: string;
      type: 'tool';
      label: string;
      query?: string;
      path?: string;
      status: ToolTraceStatus;
      result?: ToolResultPreviewDto | null;
    }
  | { id: string; type: 'knowledge'; text: string; stage?: string };

function readMetadataRecord(message: Message): Record<string, unknown> | null {
  return message.metadata &&
    typeof message.metadata === 'object' &&
    !Array.isArray(message.metadata)
    ? (message.metadata as Record<string, unknown>)
    : null;
}

/** 把一条过程消息解析成时间线节点视图模型。 */
function readTrajectoryNode(message: Message): TrajectoryNode {
  const metadata = readMetadataRecord(message);

  if (isThinkingMessage(message)) {
    return { id: message.id, type: 'thinking', content: message.content };
  }

  if (isKnowledgeTrajectoryMessage(message)) {
    return {
      id: message.id,
      type: 'knowledge',
      text: message.content,
      stage: typeof metadata?.stage === 'string' ? metadata.stage : undefined,
    };
  }

  const rawStatus = metadata?.tool_status;
  const status: ToolTraceStatus =
    rawStatus === 'running' ||
    rawStatus === 'completed' ||
    rawStatus === 'failed'
      ? rawStatus
      : undefined;
  const result =
    metadata?.tool_result &&
    typeof metadata.tool_result === 'object' &&
    !Array.isArray(metadata.tool_result)
      ? (metadata.tool_result as ToolResultPreviewDto)
      : null;

  return {
    id: message.id,
    type: 'tool',
    label:
      (typeof metadata?.tool_name === 'string' && metadata.tool_name) ||
      (typeof metadata?.tool_label === 'string' && metadata.tool_label) ||
      'tool',
    query:
      typeof metadata?.query_text === 'string'
        ? metadata.query_text
        : undefined,
    path:
      typeof metadata?.tool_path === 'string'
        ? sanitizeToolPath(metadata.tool_path)
        : undefined,
    status,
    result,
  };
}

/**
 * assistant 回合的过程时间线：左侧竖线 + 图标节点，思考/工具/检索按时序穿插。
 *
 * @param blocks 过程消息（思考 / 工具调用 / 知识检索），保持原始顺序。
 * @param completed 回答已是最终态时，把仍标记「运行中」的工具按完成展示。
 */
type ThinkingNode = Extract<TrajectoryNode, { type: 'thinking' }>;
type TrajectoryChildNode = Exclude<TrajectoryNode, { type: 'thinking' }>;
type TrajectoryGroup = {
  thinking: ThinkingNode | null;
  children: TrajectoryChildNode[];
};

/**
 * 按思考分组：每个思考块是一组的父级，其后的工具/检索作为子内容挂在该思考下
 * （层级上思考 > 工具）。思考之前出现的工具/检索归入一个无思考头的组，平铺在顶层。
 */
function groupTrajectoryNodes(nodes: TrajectoryNode[]): TrajectoryGroup[] {
  const groups: TrajectoryGroup[] = [];
  let current: TrajectoryGroup | null = null;
  for (const node of nodes) {
    if (node.type === 'thinking') {
      current = { thinking: node, children: [] };
      groups.push(current);
    } else {
      if (!current) {
        current = { thinking: null, children: [] };
        groups.push(current);
      }
      current.children.push(node);
    }
  }
  return groups;
}

/** 渲染一个子节点（工具调用 / 知识检索）。 */
function renderTrajectoryChild(node: TrajectoryChildNode, completed: boolean) {
  if (node.type === 'knowledge') {
    return <KnowledgeNode key={node.id} text={node.text} stage={node.stage} />;
  }
  return <ToolNode key={node.id} node={node} completed={completed} />;
}

const TrajectoryTimeline = memo(
  function TrajectoryTimeline({
    blocks,
    completed = false,
    modern = false,
  }: {
    blocks: Message[];
    completed?: boolean;
    modern?: boolean;
  }) {
    return (
      <TrajectoryProcessGroup
        nodes={blocks.map(readTrajectoryNode)}
        completed={completed}
        modern={modern}
      />
    );
  },
  (previous, next) =>
    previous.completed === next.completed &&
    previous.modern === next.modern &&
    previous.blocks.length === next.blocks.length &&
    previous.blocks.every((block, index) => block === next.blocks[index]),
);

/** The canvas masks the timeline behind each step icon. */
function TimelineBullet({
  children,
  tone = 'muted',
}: {
  children: React.ReactNode;
  tone?: 'muted' | 'primary' | 'error';
}) {
  const toneClass =
    tone === 'primary'
      ? 'text-primary'
      : tone === 'error'
        ? 'text-error'
        : 'text-muted-soft';
  return (
    <span
      aria-hidden="true"
      className={`absolute -left-[24px] top-1 flex h-4 w-4 items-center justify-center bg-canvas ${toneClass}`}
    >
      {children}
    </span>
  );
}

function TrajectoryProcessGroup({
  nodes,
  completed,
  modern,
}: {
  nodes: TrajectoryNode[];
  completed: boolean;
  modern: boolean;
}) {
  const { t } = useI18n();
  const live = modern && !completed;
  // User choices take precedence over the live preview, including during reconciliation.
  const [manualOpen, setManualOpen] = useState<boolean>();
  const expanded = manualOpen ?? live;
  const viewport = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const detailsId = useId();
  const groups = expanded ? groupTrajectoryNodes(nodes) : [];
  const toolNodes = nodes.filter(
    (node): node is Extract<TrajectoryNode, { type: 'tool' }> =>
      node.type === 'tool',
  );
  const hasFailed = toolNodes.some((node) => node.status === 'failed');
  const label = live
    ? toolNodes.some((node) => node.status === 'running')
      ? t('letfate.usingTools')
      : t('letfate.thinkingNow')
    : t('aiChat.messageList.processTrace');

  useLayoutEffect(() => {
    const el = viewport.current;
    if (live && expanded && el && follow.current)
      el.scrollTop = el.scrollHeight;
  }, [live, expanded, nodes]);

  return (
    <div className="min-w-0 w-full">
      <div className={modern ? 'lf-process-head' : 'contents'}>
        {modern && <AssistantByline />}
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => {
            follow.current = true;
            setManualOpen(!expanded);
          }}
          className="inline-flex min-h-8 max-w-full cursor-pointer items-center gap-1.5 rounded-sm py-1 text-left text-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
        >
          {hasFailed && (
            <AlertCircle
              size={13}
              strokeWidth={1.8}
              className="shrink-0 text-error"
              aria-label={t('aiChat.messageList.toolStatusFailed')}
            />
          )}
          <span
            className="truncate text-[12px] font-medium"
            role={live ? 'status' : undefined}
          >
            {label}
          </span>
          <span className="shrink-0 text-[11px] text-muted-soft">
            ·{' '}
            {t('aiChat.messageList.processStepCount', {
              count: nodes.length,
            })}
          </span>
          <ChevronRight
            size={13}
            strokeWidth={1.8}
            aria-hidden="true"
            className={`shrink-0 text-muted-soft transition-transform duration-200 motion-reduce:transition-none ${
              expanded ? 'rotate-90' : ''
            }`}
          />
        </button>
      </div>

      <div
        ref={viewport}
        className={modern ? 'lf-process-body' : undefined}
        id={detailsId}
        hidden={!expanded}
        onScroll={
          live
            ? (event) => {
                const el = event.currentTarget;
                follow.current =
                  el.scrollHeight - el.clientHeight - el.scrollTop < 16;
                if (!follow.current) setManualOpen(true);
              }
            : undefined
        }
      >
        {expanded && (
          <div className="chat-process-steps mb-1 ml-1.5 mt-1 flex flex-col gap-3 border-l border-hairline/70 pl-4">
            {groups.map((group, index) => (
              <div
                key={group.thinking?.id ?? group.children[0]?.id ?? index}
                className="flex min-w-0 flex-col gap-2"
              >
                {group.thinking && (
                  <p className="whitespace-pre-wrap break-words text-[12px] leading-6 text-muted">
                    {group.thinking.content.trim() ||
                      t('aiChat.messageList.thinkingFallback')}
                  </p>
                )}
                {group.children.length > 0 && (
                  <div className="flex min-w-0 flex-col gap-2.5">
                    {group.children.map((child) =>
                      renderTrajectoryChild(child, completed),
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** 知识检索轨迹节点。 */
function KnowledgeNode({ text, stage }: { text: string; stage?: string }) {
  const isHit = stage === 'knowledge_hit';
  return (
    <div className="relative">
      <TimelineBullet tone={isHit ? 'primary' : 'muted'}>
        <Search size={11} strokeWidth={1.8} />
      </TimelineBullet>
      <span
        className={`text-[12px] leading-6 ${
          isHit ? 'font-medium text-primary' : 'text-muted'
        }`}
      >
        {text}
      </span>
    </div>
  );
}

// 这些工具有友好中文标签（见 i18n aiChat.messageList.toolLabels）；未知工具回退裸名。
const FRIENDLY_TOOL_NAMES = new Set([
  'grep',
  'read',
  'read_soul',
  'edit_soul',
  'search_memory',
  'get_memory_source',
  'remember_memory',
  'update_memory',
  'forget_memory',
  'reverse_ganzhi',
  'get_ganzhi_by_datetime',
  'get_current_time',
  'get_session_board',
  'paipan_catalog',
  'create_paipan',
  'ask_user',
  'render_visualization',
  'consider_answer',
]);

/** 老数据可能把原始 JSON 包装存进了 text，遇到 JSON 直接不展示，避免脏卡片。 */
function looksLikeRawJson(value: string): boolean {
  return /^\s*[{[]/.test(value);
}

/** 工具调用节点：标题 + 结果计数 + 来源列表（无结果数据时降级为简化行）。 */
function ToolNode({
  node,
  completed,
}: {
  node: Extract<TrajectoryNode, { type: 'tool' }>;
  completed: boolean;
}) {
  const { t } = useI18n();
  const status =
    completed && node.status === 'running' ? 'completed' : node.status;
  const result = node.result ?? undefined;
  const friendlyLabel = FRIENDLY_TOOL_NAMES.has(node.label)
    ? t(`aiChat.messageList.toolLabels.${node.label}`)
    : node.label;
  const title = node.query || result?.query || friendlyLabel;
  const items = result?.items ?? [];
  const count =
    typeof result?.count === 'number'
      ? result.count
      : items.length > 0
        ? items.length
        : undefined;

  const tone =
    status === 'failed' ? 'error' : status === 'running' ? 'primary' : 'muted';

  return (
    <div className="relative">
      <TimelineBullet tone={tone}>
        {status === 'running' ? (
          <Loader2 size={11} className="animate-spin" />
        ) : status === 'failed' ? (
          <AlertCircle size={11} strokeWidth={1.8} />
        ) : status === 'completed' ? (
          <CheckCircle2 size={11} strokeWidth={1.8} />
        ) : (
          <Globe size={11} strokeWidth={1.8} />
        )}
      </TimelineBullet>

      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[12px] leading-6 text-ink">
          {title}
        </span>
        {typeof count === 'number' && (
          <span className="shrink-0 text-[11px] text-muted-soft">
            {t('aiChat.messageList.resultsCount', { count })}
          </span>
        )}
      </div>

      {node.path && !node.query && (
        <div className="mt-0.5 truncate font-mono text-[10px] text-muted-soft">
          {node.path}
        </div>
      )}

      {items.length > 0 ? (
        <ToolResultSources items={items} />
      ) : result?.text && !looksLikeRawJson(result.text) ? (
        <div className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-[11px] leading-5 text-muted">
          {result.text}
        </div>
      ) : null}
    </div>
  );
}

export const ToolResultSources = memo(function ToolResultSources({
  items,
}: {
  items: ToolResultItemDto[];
}) {
  return (
    <div className="mt-1.5 max-h-44 overflow-y-auto rounded-lg border border-hairline bg-surface-card/60">
      {items.map((item, index) => {
        let url: URL | null = null;
        try {
          const parsed = new URL(item.url ?? '');
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            url = parsed;
          }
        } catch {
          // A source without an absolute web URL remains readable as plain text.
        }
        const content = (
          <>
            <span className="flex min-w-0 items-center gap-2">
              <Globe
                size={12}
                strokeWidth={1.8}
                className="shrink-0 text-muted-soft"
                aria-hidden="true"
              />
              <span className="min-w-0 truncate text-[12px] text-ink">
                {item.title}
              </span>
            </span>
            {(url?.hostname || item.domain) && (
              <span className="shrink-0 truncate text-[11px] text-muted-soft">
                {url?.hostname || item.domain}
              </span>
            )}
          </>
        );
        const rowClassName =
          'flex items-center justify-between gap-3 border-b border-hairline/60 px-2.5 py-1.5 last:border-b-0';

        return url ? (
          <a
            key={index}
            href={url.href}
            target="_blank"
            rel="noopener noreferrer"
            className={`${rowClassName} hover:bg-surface-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/30`}
          >
            {content}
          </a>
        ) : (
          <div key={index} className={rowClassName}>
            {content}
          </div>
        );
      })}
    </div>
  );
});

/** 流式态：回答还没开始输出时，展示已累积的过程时间线 + "正在回复"提示。 */
function StreamingTrajectory({
  progressLabel,
  pendingTrajectory,
}: {
  progressLabel: string | null;
  pendingTrajectory: Message[];
}) {
  const { t } = useI18n();
  const statusLabel = progressLabel
    ? t('aiChat.messageList.progressSuffix', { label: progressLabel })
    : t('aiChat.messageList.aiReplying');

  return (
    <div className="mx-auto flex w-full max-w-3xl justify-start px-2.5 sm:px-3 animate-message-in">
      <div className="flex min-w-0 w-full flex-col items-start gap-1">
        {pendingTrajectory.length > 0 && (
          <TrajectoryTimeline blocks={pendingTrajectory} />
        )}
        <div
          role="status"
          className="flex min-h-6 items-center gap-2 text-[12px] leading-6 text-muted"
        >
          <Loader2
            size={12}
            strokeWidth={1.8}
            className="shrink-0 animate-spin text-primary motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span>{statusLabel}</span>
        </div>
      </div>
    </div>
  );
}

/**
 * WS 长时间静默时的兜底提示：不管当前是"过程时间线还没结束"还是"已经开始流式
 * 吐字但中途卡住"，只要还在等待中且长时间没有新事件，都会出现，视觉上参照
 * LatestMessageBillingNotice（同一个内嵌提示条 + 操作按钮结构）。
 */
function ReplySlowNotice({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();

  return (
    <div className="mx-auto flex w-full max-w-3xl justify-start px-2.5 sm:px-3 animate-message-in">
      <div className="flex min-w-0 max-w-[88%] flex-col items-start sm:max-w-[78%]">
        <div
          role="status"
          aria-live="polite"
          className="max-w-full rounded-xl border border-hairline bg-surface-card/60 px-3 py-2 shadow-sm"
        >
          <div className="flex items-start gap-2">
            <AlertCircle
              size={15}
              strokeWidth={1.8}
              aria-hidden="true"
              className="mt-1 shrink-0 text-muted-soft"
            />
            <div className="min-w-0">
              <p className="text-[12px] leading-5 text-ink/70">
                {t('letfate.waiting')}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex h-8 items-center justify-center rounded-lg bg-primary px-3 text-[12px] font-medium text-on-primary shadow-sm transition-colors hover:bg-primary-active"
                >
                  {t('letfate.sync')}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ChartMarkers({ skill }: { skill: string }) {
  const { t } = useI18n();
  const [active, setActive] = useState('');
  const actions =
    skill === 'iching-paipan'
      ? [
          ['shi', '[data-lf-line="世"]'],
          ['ying', '[data-lf-line="应"]'],
        ]
      : skill === 'qimen-paipan'
        ? [
            ['star', '[data-lf-star]'],
            ['door', '[data-lf-door]'],
          ]
        : [];
  if (!actions.length) return null;
  return (
    <div className="lf-markers">
      {actions.map(([name, selector]) => (
        <button
          type="button"
          key={name}
          aria-pressed={active === name}
          onClick={(event) => {
            const root = event.currentTarget.closest('[data-original-chart]');
            if (!root) return;
            root
              .querySelectorAll('[data-lf-highlight]')
              .forEach((el) => el.removeAttribute('data-lf-highlight'));
            if (active === name) {
              setActive('');
              return;
            }
            const matches = Array.from(
              root.querySelectorAll<HTMLElement>(selector),
            );
            matches.forEach((el) => (el.dataset.lfHighlight = 'true'));
            const target = matches.find((el) => el.getClientRects().length);
            if (target) {
              setActive(name);
              target.scrollIntoView({
                block: 'center',
                behavior: matchMedia('(prefers-reduced-motion:reduce)').matches
                  ? 'instant'
                  : 'smooth',
              });
            }
          }}
        >
          {t('letfate.' + name)}
        </button>
      ))}
    </div>
  );
}
