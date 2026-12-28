'use client';

import Link from 'next/link';
import { MessageCircle, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';

import { AiChatMessageList } from '@fateclaw/chat-ui/components/ai-chat/ai-chat-message-list';
import { AppShell } from '@/components/app-shell';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
import { chatSessionsApi, type SharedChatSession } from '@/features/chat/api';
import { filterProgressMessages } from '@fateclaw/chat-ui/features/chat/utils/display';

type SharedResult = SharedChatSession | 'invalid' | 'unavailable';

const modern = true;

export function SharedChatSessionView() {
  const token = useSearchParams().get('token')?.trim() ?? '';
  return <SharedConversation key={token} token={token} />;
}

function SharedConversation({ token }: { token: string }) {
  const { t, formatDate } = useI18n();
  const [result, setResult] = useState<SharedResult | null>(
    token ? null : 'invalid',
  );

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    void chatSessionsApi
      .shared(token, { signal: controller.signal })
      .then(setResult)
      .catch(() => {
        if (!controller.signal.aborted) setResult('unavailable');
      });
    return () => controller.abort();
  }, [token]);

  const session = typeof result === 'object' ? result : null;
  const error = typeof result === 'string' ? result : null;
  const loading = result === null;
  const messages = session ? filterProgressMessages(session.messages) : [];
  return (
    <AppShell wide={!modern} noPadding={!modern} requireAuth={false}>
      <div
        className={
          modern ? 'lf-shared' : 'flex min-h-0 flex-1 flex-col pt-2 lg:pt-0'
        }
      >
        <header className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 border-b border-hairline pb-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm text-muted">
              <Share2 size={15} aria-hidden="true" />
              {t('sharedChat.title')}
              {session && (
                <time dateTime={session.updated_at}>
                  {formatDate(session.updated_at, { dateStyle: 'medium' })}
                </time>
              )}
            </div>
            {session?.title && (
              <h1 className="mt-2 line-clamp-2 text-xl font-semibold [overflow-wrap:anywhere]">
                {session.title}
              </h1>
            )}
          </div>
          {!modern && (
            <Link
              href="/ai-chat"
              className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl bg-primary px-3 text-sm text-on-primary"
            >
              <MessageCircle size={16} aria-hidden="true" />
              {t('hub.newChat')}
            </Link>
          )}
        </header>
        <div
          data-artifact-viewport
          className={
            modern
              ? 'pt-6'
              : 'relative min-h-0 flex-1 overflow-y-auto overscroll-contain py-5'
          }
        >
          {error ? (
            <p role="alert" className="py-8 text-center text-muted">
              {t('sharedChat.' + error)}
            </p>
          ) : !loading && !messages.length ? (
            <p className="py-8 text-center text-muted">
              {t('sharedChat.empty')}
            </p>
          ) : (
            <AiChatMessageList
              messages={messages}
              loading={loading}
              sending={false}
              progressLabel={null}
              selectedSession={session?.id ?? ''}
              switchingSession={false}
              showCenteredComposer={false}
              composer={null}
              modern={modern}
              readOnly
            />
          )}
        </div>
      </div>
    </AppShell>
  );
}
