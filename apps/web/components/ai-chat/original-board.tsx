'use client';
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
  select,
}: {
  sessionId: string;
  messageId: string;
  close: () => void;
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
