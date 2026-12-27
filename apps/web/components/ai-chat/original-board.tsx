'use client';
import { Bookmark } from './bookmark';
import { BoardRevision } from './board-revision';
import { useEffect, useState } from 'react';
import { boardLabel, type OriginalBoardDto } from '@fateclaw/contracts/chat';
import { BottomSheet, Button, SheetActions } from '@fateclaw/chat-ui/ui';
import { ArtifactRenderer } from '@/components/chat/artifact-renderer';
import { chatSessionsApi } from '@/features/chat/api';
import { useI18n } from '@/lib/i18n';

export function OriginalBoard({
  sessionId,
  messageId,
  close,
  revise,
  open,
  select,
}: {
  sessionId: string;
  messageId: string;
  close: () => void;
  revise?: (source: OriginalBoardDto) => void;
  open?: (id: string) => void;
  select?: (id: string, title: string) => void;
}) {
  const { t } = useI18n();
  const [board, setBoard] = useState<OriginalBoardDto>();
  const [error, setError] = useState(false);
  const [reload, refresh] = useState(0);
  useEffect(() => {
    let live = true;
    setError(false);
    void chatSessionsApi
      .board(sessionId, messageId)
      .then((data) => {
        if (live) setBoard(data);
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
    };
  }, [sessionId, messageId, reload]);
  return (
    <BottomSheet
      open
      variant="fullscreen-sheet"
      size="lg"
      fillHeight
      title={board?.summary.title || t('letfate.original')}
      onClose={close}
      closeLabel={t('letfate.close')}
      footer={
        board && select ? (
          <SheetActions>
            {revise && !board.entry.skill.startsWith('user-pasted-board::') && (
              <Button
                variant="secondary"
                onClick={() => {
                  close();
                  revise(board);
                }}
              >
                修改参数
              </Button>
            )}
            <Button
              onClick={() => {
                close();
                select(messageId, boardLabel(board.summary));
              }}
            >
              {t('letfate.useBoard')}
            </Button>
          </SheetActions>
        ) : undefined
      }
    >
      {error ? (
        <div role="alert">
          {t('aiChat.loadPaipanFailed')}{' '}
          <Button variant="ghost" onClick={() => refresh((x) => x + 1)}>
            {t('history.retry')}
          </Button>
        </div>
      ) : board ? (
        <div className="lf-board-view" data-original-chart>
          {!sessionId.startsWith('session-temp-') && (
            <Bookmark session={sessionId} id={messageId} />
          )}
          {board.entry.receipt && (
            <details className="mb-2 text-left text-xs text-muted">
              <summary>计算记录</summary>
              <p className="break-all py-1">
                {board.entry.receipt.engine} · {board.entry.receipt.digest}
              </p>
            </details>
          )}
          <BoardRevision
            entry={board.entry}
            before={board.parent_input}
            open={open}
          />
          <p className="mb-3 text-center text-sm text-muted">
            {[board.summary.detail, board.summary.chart_time]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {board.entry.skill.startsWith('user-pasted-board::') ? (
            <p className="whitespace-pre-wrap break-words">
              {board.entry.output}
            </p>
          ) : (
            <ArtifactRenderer entries={[board.entry]} fitViewportHeight />
          )}
        </div>
      ) : (
        <p role="status">{t('common.loading')}</p>
      )}
    </BottomSheet>
  );
}
