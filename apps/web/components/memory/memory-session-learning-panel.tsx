'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, MessageCircle, RefreshCw } from 'lucide-react';
import type { MemorySessionSettingsDto } from '@fateclaw/contracts/memory';

import { Button } from '@fateclaw/chat-ui/components/ui/button';
import { memoryApi } from '@/features/memory/api';
import { ApiError } from '@/lib/http/client';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';

export function MemorySessionLearningPanel({
  disabled,
  refreshKey,
}: {
  disabled: boolean;
  refreshKey: number;
}) {
  const { t, formatNumber } = useI18n();
  const [sessions, setSessions] = useState<MemorySessionSettingsDto[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [pending, setPending] = useState('');
  const read = useRef<AbortController | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const alive = useRef(true);

  const load = useCallback(
    async (next?: string) => {
      read.current?.abort();
      const controller = new AbortController();
      read.current = controller;
      setLoading(true);
      setError('');
      try {
        const result = await memoryApi.sessions(
          { cursor: next, limit: 30 },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setSessions((previous) => {
          const updated = result.sessions.map((session) => {
            const current = previous.find((entry) => entry.id === session.id);
            return current && current.revision > session.revision
              ? current
              : session;
          });
          return next
            ? [
                ...previous,
                ...updated.filter(
                  (session) =>
                    !previous.some((entry) => entry.id === session.id),
                ),
              ]
            : updated;
        });
        setCursor(result.next_cursor);
      } catch (err) {
        if (!controller.signal.aborted)
          setError(err instanceof Error ? err.message : t('memory.loadFailed'));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      read.current?.abort();
      mutation.current?.abort();
    };
  }, []);
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const toggle = async (session: MemorySessionSettingsDto) => {
    if (disabled || mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setPending(session.id);
    setActionError('');
    try {
      const saved = await memoryApi.updateSessionSettings(
        session.id,
        {
          learning_enabled: !session.learning_enabled,
          revision: session.revision,
        },
        controller.signal,
      );
      if (!controller.signal.aborted)
        setSessions((previous) =>
          previous.map((entry) => (entry.id === saved.id ? saved : entry)),
        );
    } catch (err) {
      if (controller.signal.aborted) return;
      setActionError(
        err instanceof ApiError && err.status === 409
          ? t('memory.sessions.conflict')
          : err instanceof Error
            ? err.message
            : t('memory.actionFailed'),
      );
      if (err instanceof ApiError && err.status === 409) void load();
    } finally {
      mutation.current = null;
      if (alive.current) setPending('');
    }
  };

  return (
    <details className="ui-surface lf-memory-jobs">
      <summary className="cursor-pointer px-4 py-4 text-sm font-medium sm:px-5">
        <MessageCircle size={14} className="mr-2 inline text-primary" />
        {t('memory.sessions.title')}
        <span className="ml-2 text-[13px] font-normal text-muted">
          {loading && !sessions.length
            ? t('memory.loading')
            : formatNumber(sessions.length)}
        </span>
      </summary>
      <div className="space-y-3 border-t border-hairline/60 px-4 pb-4 pt-3 sm:px-5">
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 flex-1 text-[13px] leading-5 text-muted">
            {t('memory.sessions.description')}
          </p>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            loading={loading}
            disabled={disabled || Boolean(pending)}
            icon={<RefreshCw size={12} />}
            className="shrink-0 whitespace-nowrap"
            onClick={() => void load()}
          >
            {t('memory.refresh')}
          </Button>
        </div>
        {(error || actionError) && (
          <p role="alert" className="text-sm text-error">
            {actionError || error}
          </p>
        )}
        {!loading && !error && sessions.length === 0 && (
          <p className="py-3 text-sm text-muted">
            {t('memory.noConversations')}
          </p>
        )}
        <ul className="max-h-72 divide-y divide-hairline/60 overflow-y-auto">
          {sessions.map((session) => (
            <li
              key={session.id}
              className="flex items-center justify-between gap-4 py-3"
            >
              <Link
                href={`/ai-chat?sid=${encodeURIComponent(session.id)}`}
                className="min-w-0 truncate text-sm text-ink underline-offset-4 hover:underline focus-visible:underline active:opacity-80"
                title={session.title}
              >
                {session.title}
              </Link>
              <button
                type="button"
                role="switch"
                aria-label={t('memory.sessions.switch', {
                  title: session.title,
                })}
                aria-checked={session.learning_enabled}
                disabled={disabled || Boolean(pending) || loading}
                onClick={() => void toggle(session)}
                className="ui-switch shrink-0"
                aria-busy={pending === session.id}
              >
                {pending === session.id ? (
                  <Loader2 size={16} className="mx-auto animate-spin" />
                ) : (
                  <span />
                )}
              </button>
            </li>
          ))}
        </ul>
        {cursor && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            loading={loading}
            disabled={disabled || Boolean(pending)}
            onClick={() => void load(cursor)}
          >
            {t('memory.loadMore')}
          </Button>
        )}
      </div>
    </details>
  );
}
