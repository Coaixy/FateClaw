'use client';
import { useEffect, useState } from 'react';
import { boardLabel, type OriginalBoardDto } from '@fateclaw/contracts/chat';
import { BottomSheet, Button, SheetActions } from '@fateclaw/chat-ui/ui';
import { chatSessionsApi } from '@/features/chat/api';
import { ArtifactRenderer } from '@/components/chat/artifact-renderer';
import { useI18n } from '@/lib/i18n';

export function BoardComparison({
  sessionId,
  first,
  second,
  close,
  select,
}: {
  sessionId: string;
  first: string;
  second: string;
  close: () => void;
  select: (id: string, title: string, compareId: string) => void;
}) {
  const { t } = useI18n();
  const [items, setItems] = useState<OriginalBoardDto[]>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    setItems(undefined);
    void Promise.all(
      [first, second].map((id) => chatSessionsApi.board(sessionId, id)),
    )
      .then((result) => {
        if (live) setItems(result);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [first, second, sessionId, retry]);
  return (
    <BottomSheet
      open
      variant="fullscreen-sheet"
      fillHeight
      size="lg"
      title="原盘对照"
      onClose={close}
      closeLabel={t('letfate.close')}
      footer={
        <SheetActions>
          <Button variant="secondary" onClick={close}>
            重选
          </Button>
          <Button
            disabled={!items}
            onClick={() => {
              if (items)
                select(
                  first,
                  items.map((x) => boardLabel(x.summary)).join(' / '),
                  second,
                );
            }}
          >
            用两张盘提问
          </Button>
        </SheetActions>
      }
    >
      {failed ? (
        <div role="alert">
          未能读取两张原盘。
          <Button variant="ghost" onClick={() => setRetry((x) => x + 1)}>
            {t('history.retry')}
          </Button>
        </div>
      ) : !items ? (
        <p role="status">{t('common.loading')}</p>
      ) : (
        <div className="grid items-start gap-5 md:grid-cols-2">
          {items.map(({ entry, summary }, index) => (
            <section key={summary.source_message_id} className="min-w-0">
              <h3 className="mb-3 text-sm leading-relaxed">
                <strong>
                  {index === 0 ? '甲盘' : '乙盘'} · {summary.title}
                </strong>
                <br />
                {[summary.detail, summary.chart_time]
                  .filter(Boolean)
                  .join(' · ')}
              </h3>
              {entry.skill.startsWith('user-pasted-board::') ? (
                <p className="whitespace-pre-wrap break-words">
                  {entry.output}
                </p>
              ) : (
                <ArtifactRenderer entries={[entry]} />
              )}
            </section>
          ))}
        </div>
      )}
    </BottomSheet>
  );
}
