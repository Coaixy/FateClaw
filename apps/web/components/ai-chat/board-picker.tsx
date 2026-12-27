'use client';
import { ActionRow, Button } from '@fateclaw/chat-ui/ui';
import { useState, useEffect } from 'react';
import { chatSessionsApi } from '@/features/chat/api';
import { useI18n } from '@/lib/i18n';
import {
  boardLabel,
  type SessionBoardSummaryDto,
} from '@fateclaw/contracts/chat';

export function BoardPicker({
  sessionId,
  select,
  close,
}: {
  sessionId: string;
  select: (id: string, title: string) => void;
  close: () => void;
}) {
  const { t, formatDate } = useI18n();
  const [items, setItems] = useState<SessionBoardSummaryDto[]>();
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let current = true;
    setItems(undefined);
    setError('');
    void chatSessionsApi
      .boards(sessionId)
      .then((result) => {
        if (current) setItems(result.boards);
      })
      .catch((err) => {
        if (current)
          setError(
            err instanceof Error ? err.message : t('aiChat.loadPaipanFailed'),
          );
      });
    return () => {
      current = false;
    };
  }, [sessionId, reload, t]);
  return (
    <div className="lf-clarify" role="group" aria-label={t('letfate.choose')}>
      <div>
        <strong>{t('letfate.choose')}</strong>
        <Button variant="ghost" size="sm" type="button" onClick={close}>
          {t('common.cancel')}
        </Button>
      </div>
      {error ? (
        <Button
          variant="ghost"
          size="sm"
          type="button"

          onClick={() => setReload((n) => n + 1)}
        >
          {error} · {t('history.retry')}
        </Button>
      ) : !items ? (
        <span role="status">{t('common.loading')}</span>
      ) : items.length === 0 ? (
        <p>{t('letfate.none')}</p>
      ) : (
        <ol className="max-h-40 overflow-auto">
          {items.map((item, i) => (
            <li key={item.source_message_id}>
              <ActionRow
                onClick={() => select(item.source_message_id, boardLabel(item))}
              >
                <span className="text-muted tabular-nums text-xs mr-2">
                  {i + 1}
                </span>
                <span className="min-w-0 text-left">
                  <span className="block font-medium">
                    {item.title}
                    {item.generation ? ' · 第 ' + item.generation + ' 版' : ''}
                  </span>
                  {item.detail && (
                    <small className="block text-muted">{item.detail}</small>
                  )}
                  {item.chart_time ? (
                    <small className="block text-muted">
                      {item.chart_time}
                    </small>
                  ) : (
                    item.created_at && (
                      <time
                        className="ml-2 text-muted text-xs"
                        dateTime={item.created_at}
                      >
                        {formatDate(item.created_at, {
                          year: 'numeric',
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </time>
                    )
                  )}
                </span>
              </ActionRow>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
