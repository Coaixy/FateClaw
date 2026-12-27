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

export function useAvailableBoards(sessionId?: string) {
  const [result, setResult] = useState<{
    sessionId: string;
    boards: SessionBoardSummaryDto[];
  }>();
  useEffect(() => {
    if (!sessionId) {
      setResult(undefined);
      return;
    }
    let current = true;
    void chatSessionsApi
      .boards(sessionId)
      .then(({ boards }) => {
        if (current) setResult({ sessionId, boards });
      })
      .catch(() => {
        if (current) setResult(undefined);
      });
    return () => {
      current = false;
    };
  }, [sessionId]);
  return result?.sessionId === sessionId ? result?.boards : undefined;
}

export function BoardPicker({
  sessionId,
  items,
  select,
  close,
}: {
  sessionId: string;
  items: SessionBoardSummaryDto[];
  select: (id: string, title: string, compareId?: string) => void;
  close: () => void;
}) {
  const { t, formatDate } = useI18n();
  const [comparing, setComparing] = useState(false);
  const [first, setFirst] = useState<string>();
  const [second, setSecond] = useState<string>();
  return (
    <div className="lf-clarify" role="group" aria-label={t('letfate.choose')}>
      <div>
        <strong>
          {comparing ? (first ? '选择乙盘' : '选择甲盘') : t('letfate.choose')}
        </strong>
        {items.length > 1 && (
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
                  <small className="block text-muted">{item.chart_time}</small>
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
    </div>
  );
}
