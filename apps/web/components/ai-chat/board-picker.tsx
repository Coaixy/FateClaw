'use client';
import { useState, useEffect } from 'react';
import { chatSessionsApi } from '@/features/chat/api';
import { useI18n } from '@/lib/i18n';
import type { SessionBoardSummaryDto } from '@fateclaw/contracts/chat';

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
        <button type="button" className="lf-quick" onClick={close}>
          {t('common.cancel')}
        </button>
      </div>
      {error ? (
        <button
          type="button"
          className="lf-quick"
          onClick={() => setReload((n) => n + 1)}
        >
          {error} · {t('history.retry')}
        </button>
      ) : !items ? (
        <span role="status">{t('common.loading')}</span>
      ) : items.length === 0 ? (
        <p>{t('letfate.none')}</p>
      ) : (
        <ol className="max-h-40 overflow-auto">
          {items.map((item, i) => (
            <li key={item.source_message_id}>
              <button
                type="button"
                className="lf-link"
                onClick={() => select(item.source_message_id, item.title)}
              >
                <span className="text-muted tabular-nums text-xs">{i + 1}</span>
                <span className="truncate">{item.title}</span>
                {item.created_at && (
                  <time
                    className="ml-auto text-muted text-xs"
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
                )}
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
