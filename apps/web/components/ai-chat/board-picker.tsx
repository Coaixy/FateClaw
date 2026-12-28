'use client';
import {
  ActionRow,
  Button,
  SearchField,
  BottomSheet,
} from '@fateclaw/chat-ui/ui';
import { BoardComparison } from './board-comparison';
import { useState, useEffect } from 'react';
import { chatSessionsApi } from '@/features/chat/api';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
import {
  boardLabel,
  type SessionBoardSummaryDto,
  type BoardSearchDto,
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
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<BoardSearchDto>({});
  const [items, setItems] = useState<SessionBoardSummaryDto[]>([]);
  const [next, setNext] = useState<BoardSearchDto['before']>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError(false);
    void Promise.all([
      chatSessionsApi.searchBoards(filter, controller.signal),
      sessionId && !filter.before && !filter.query && !filter.bookmarked
        ? chatSessionsApi.boards(sessionId, controller.signal)
        : undefined,
    ])
      .then(([page, current]) => {
        if (controller.signal.aborted) return;
        setItems((prior) =>
          Array.from(
            new Map(
              [
                ...(filter.before ? prior : (current?.boards ?? [])),
                ...page.items,
              ].map((x) => [x.version_id, x]),
            ).values(),
          ),
        );
        setNext(page.next);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [filter, sessionId]);
  const [comparing, setComparing] = useState(false);
  const [first, setFirst] = useState<string>();
  const [second, setSecond] = useState<string>();
  return (
    <BottomSheet
      open
      title={t('letfate.library')}
      onClose={close}
      closeLabel={t('letfate.close')}
      size="lg"
    >
      <div className="lf-board-picker">
        <form
          className="mb-3 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setItems([]);
            setNext(undefined);
            setFilter({ query: query.trim(), bookmarked: filter.bookmarked });
          }}
        >
          <div className="min-w-0 flex-1">
            <SearchField
              label={t('letfate.searchCharts')}
              value={query}
              onChange={(v) => setQuery(v.slice(0, 128))}
            />
          </div>
          <Button size="sm" type="submit" disabled={busy}>
            {t('letfate.find')}
          </Button>
        </form>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={!!filter.bookmarked}
              onChange={() => {
                setItems([]);
                setNext(undefined);
                setFilter({
                  query: query.trim(),
                  bookmarked: !filter.bookmarked,
                });
              }}
            />
            {t('letfate.bookmarked')}
          </label>
          <strong>
            {comparing
              ? first
                ? t('letfate.selectB')
                : t('letfate.selectA')
              : t('letfate.choose')}
          </strong>
          <Button
            size="sm"
            aria-pressed={comparing}
            variant="secondary"
            onClick={() => {
              setComparing(!comparing);
              setFirst(undefined);
              setSecond(undefined);
            }}
          >
            {comparing ? t('letfate.single') : t('letfate.compare')}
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
        <ol className="grid gap-2 sm:grid-cols-2">
          {items.map((item, i) => (
            <li
              className="rounded-xl border border-hairline bg-surface-card transition-colors hover:border-ink/40 focus-within:ring-2 focus-within:ring-ink/50 active:bg-surface-soft"
              key={item.version_id}
            >
              <ActionRow
                disabled={busy}
                aria-pressed={comparing ? first === item.version_id : undefined}
                onClick={() => {
                  if (!comparing)
                    return select(item.version_id, boardLabel(item));
                  if (!first || first === item.version_id)
                    setFirst(first ? undefined : item.version_id);
                  else setSecond(item.version_id);
                }}
              >
                <span className="lf-board-rank">
                  {first === item.version_id ? 'A' : i + 1}
                </span>
                <span className="min-w-0 text-left">
                  <span className="block font-medium">
                    {item.title}
                    {item.generation
                      ? ' · ' + t('letfate.version', { n: item.generation })
                      : ''}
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
                        className="block text-muted text-xs"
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
        {busy && (
          <p role="status" className="py-4 text-muted">
            {t('common.loading')}
          </p>
        )}
        {error && (
          <p role="alert">
            {t('letfate.loadBoardsFailed')}
            <Button variant="ghost" onClick={() => setFilter({ ...filter })}>
              {t('history.retry')}
            </Button>
          </p>
        )}
        {!items.length && !error && !busy && (
          <p className="py-6 text-muted">{t('letfate.emptyLibrary')}</p>
        )}
        {next && !error && !busy && (
          <Button
            variant="secondary"
            onClick={() => setFilter({ ...filter, before: next })}
          >
            {t('letfate.olderCharts')}
          </Button>
        )}
      </div>
    </BottomSheet>
  );
}
