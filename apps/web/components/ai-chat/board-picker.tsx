'use client';
import { ActionRow, Button } from '@fateclaw/chat-ui/ui';
import { BoardComparison } from './board-comparison';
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
  select: (id: string, title: string, compareId?: string) => void;
  close: () => void;
}) {
  const { t, formatDate } = useI18n();
  const [items, setItems] = useState<SessionBoardSummaryDto[]>();
  const [error, setError] = useState('');
  const [comparing, setComparing] = useState(false);
  const [first, setFirst] = useState<string>();
  const [second, setSecond] = useState<string>();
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
        <strong>
          {comparing ? (first ? '选择乙盘' : '选择甲盘') : t('letfate.choose')}
        </strong>
        {(items?.length ?? 0) > 1 && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setComparing(!comparing);
              setFirst(undefined);
              setSecond(undefined);
            }}
          >
            {comparing ? '单选' : '两盘对照'}
          </Button>
        )}
        <Button variant="ghost" size="sm" type="button" onClick={close}>
          {t('common.cancel')}
        </Button>
      </div>
      {first && second && (
        <BoardComparison
          key={first + second}
          sessionId={sessionId}
          first={first}
          second={second}
          close={() => setSecond(undefined)}
          select={select}
        />
      )}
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
                aria-pressed={
                  comparing ? first === item.source_message_id : undefined
                }
                onClick={() => {
                  if (!comparing)
                    return select(item.source_message_id, boardLabel(item));
                  if (!first || first === item.source_message_id)
                    setFirst(first ? undefined : item.source_message_id);
                  else setSecond(item.source_message_id);
                }}
              >
                <span className="text-muted tabular-nums text-xs mr-2">
                  {first === item.source_message_id ? '甲' : i + 1}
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
