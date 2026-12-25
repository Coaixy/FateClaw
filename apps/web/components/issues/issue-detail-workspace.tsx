'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Globe2,
  ArrowLeft,
  LockKeyhole,
  MessageSquare,
  Pencil,
} from 'lucide-react';
import type { IssueDetailDto } from '@fateclaw/contracts';
import { Button, Input, TextArea } from '@fateclaw/chat-ui/ui';
import { useI18n } from '@/lib/i18n';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { issuesApi } from '@/features/issues/api';
import { refreshIssueUnread } from '@/features/issues/use-issue-unread';
import { buildLoginHref } from '@/lib/auth-redirect';
import { IssueMarkdown } from './issue-markdown';
import {
  IssueStateBadge,
  issueAuthorText,
  issueEventText,
} from './issue-presenters';

export function IssueDetailWorkspace() {
  const { t, formatDate } = useI18n();
  const id = Number(useSearchParams().get('id'));
  const { user } = useAuth();
  const [data, setData] = useState<IssueDetailDto | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [body, setBody] = useState('');
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editingComment, setEditingComment] = useState<number | null>(null);
  const [commentBody, setCommentBody] = useState('');
  const [actionError, setActionError] = useState('');
  const request = useRef<{ body: string; key: string } | null>(null);

  useEffect(() => {
    setBody('');
    setActionError('');
    request.current = null;
  }, [id, user?.id]);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setLoading(true);
    setError('');
    setEditing(false);
    setEditingComment(null);
    if (!Number.isInteger(id) || id <= 0 || id > 2147483647) {
      setError(t('letfate.missingPost'));
      setLoading(false);
      return;
    }
    void issuesApi
      .detail(id, 0, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        // Loading the newest page stored the read marker; clear the sidebar badge now.
        const viewer = user?.id;
        if (viewer) void refreshIssueUnread(viewer);
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setError(
            error instanceof Error ? error.message : t('memory.loadFailed'),
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, user?.id, revision, t]);

  async function perform(work: () => Promise<unknown>, done?: () => void) {
    if (busy) return;
    setBusy(true);
    setActionError('');
    try {
      await work();
      done?.();
      setRevision((value) => value + 1);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : t('letfate.updateFailed'),
      );
    } finally {
      setBusy(false);
    }
  }
  async function more() {
    if (!data?.next_cursor || busy) return;
    setBusy(true);
    setActionError('');
    try {
      const older = await issuesApi.detail(id, data.next_cursor);
      setData((current) =>
        current
          ? { ...older, entries: [...older.entries, ...current.entries] }
          : older,
      );
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : t('memory.loadFailed'),
      );
    } finally {
      setBusy(false);
    }
  }
  function send() {
    const trimmed = body.trim();
    if (!trimmed) return;
    if (request.current?.body !== trimmed)
      request.current = { body: trimmed, key: crypto.randomUUID() };
    void perform(
      () => issuesApi.comment(id, trimmed, request.current!.key),
      () => {
        setBody('');
        request.current = null;
      },
    );
  }

  return (
    <AppShell requireAuth={false}>
      <div className="ui-page">
        <Link
          href="/issues#posts"
          className="ui-muted inline-flex w-fit min-h-11 items-center gap-2"
        >
          <ArrowLeft size={15} />
          {t('letfate.posts')}
        </Link>
        {loading ? (
          <p role="status" className="py-16 text-center text-sm text-muted">
            {t('common.loading')}
          </p>
        ) : error ? (
          <div className="rounded-xl border border-hairline p-8">
            <p role="alert" className="text-sm text-error">
              {error}
            </p>
            <button
              onClick={() => setRevision((value) => value + 1)}
              className="mt-4 text-sm text-primary"
            >
              {t('history.retry')}
            </button>
          </div>
        ) : (
          data && (
            <>
              <div className="ui-page-head">
                <h1 className="break-words min-w-0">{data.issue.title}</h1>
              </div>
              <div className="flex flex-wrap items-center gap-3 ui-muted">
                <IssueStateBadge issue={data.issue} />
                <span>{t('letfate.' + data.issue.kind)}</span>
                <time dateTime={data.issue.created_at}>
                  {formatDate(data.issue.created_at, { dateStyle: 'medium' })}
                </time>
              </div>
              <article className="border-b border-hairline pb-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-medium">
                    {t(
                      data.issue.author.is_self
                        ? 'letfate.sentByMe'
                        : 'letfate.author',
                    )}
                  </span>
                  {data.issue.author.is_self && !data.issue.locked && (
                    <button
                      className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted"
                      disabled={busy}
                      onClick={() => {
                        setEditTitle(data.issue.title);
                        setEditBody(data.body);
                        setEditing(!editing);
                      }}
                    >
                      <Pencil size={12} />
                      {t(editing ? 'common.cancel' : 'memory.edit')}
                    </button>
                  )}
                </div>
                {editing ? (
                  <form
                    className="mt-4 space-y-3"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void perform(
                        () =>
                          issuesApi.update(id, {
                            title: editTitle.trim(),
                            body: editBody.trim(),
                          }),
                        () => setEditing(false),
                      );
                    }}
                  >
                    <label className="block text-sm text-muted">
                      {t('letfate.titleField')}
                      <Input
                        required
                        maxLength={120}
                        className="mt-2"
                        value={editTitle}
                        onChange={(event) => setEditTitle(event.target.value)}
                      />
                    </label>
                    <label className="block text-sm text-muted">
                      {t('letfate.bodyField')}
                      <TextArea
                        required
                        maxLength={10000}
                        className="mt-2 min-h-48"
                        value={editBody}
                        onChange={(event) => setEditBody(event.target.value)}
                      />
                    </label>
                    <Button
                      type="submit"
                      disabled={busy || !editTitle.trim() || !editBody.trim()}
                    >
                      {t('common.save')}
                    </Button>
                  </form>
                ) : (
                  <IssueMarkdown>{data.body}</IssueMarkdown>
                )}
              </article>
              {data.entries.length > 0 && (
                <section aria-label={t('letfate.replies')}>
                  <h2 className="mb-5 flex items-center gap-2 text-sm font-medium">
                    <MessageSquare size={15} />
                    {t('letfate.replies')}
                  </h2>
                  {data.next_cursor !== null && (
                    <button
                      disabled={busy}
                      className="mb-5 w-full rounded-lg border border-hairline py-2.5 text-sm text-muted"
                      onClick={() => void more()}
                    >
                      {t('letfate.earlier')}
                    </button>
                  )}
                  {data.entries.map((entry) =>
                    entry.type === 'comment' ? (
                      <article
                        key={entry.id}
                        className={`mb-4 rounded-xl border p-5 ${entry.author.kind === 'official' ? 'border-primary/25 bg-primary/5' : 'border-hairline bg-canvas'}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-sm font-medium ${entry.author.kind === 'official' ? 'text-primary' : 'text-ink'}`}
                            >
                              {entry.author.is_self
                                ? t('memory.self')
                                : issueAuthorText(entry.author, t)}
                            </span>
                            <time
                              className="text-sm text-muted"
                              dateTime={entry.created_at}
                            >
                              {formatDate(entry.created_at, {
                                dateStyle: 'medium',
                                timeStyle: 'short',
                              })}
                            </time>
                            {entry.updated_at !== entry.created_at && (
                              <span className="text-sm text-muted">
                                {t('letfate.updated')}
                              </span>
                            )}
                          </div>
                          {entry.author.is_self && !data.issue.locked && (
                            <button
                              className="shrink-0 min-h-11 text-sm text-muted"
                              disabled={busy}
                              onClick={() => {
                                setEditingComment(
                                  editingComment === entry.id ? null : entry.id,
                                );
                                setCommentBody(entry.body ?? '');
                              }}
                            >
                              {t('memory.edit')}
                            </button>
                          )}
                        </div>
                        {editingComment === entry.id ? (
                          <form
                            className="mt-4 space-y-3"
                            onSubmit={(event) => {
                              event.preventDefault();
                              void perform(
                                () =>
                                  issuesApi.editComment(
                                    id,
                                    entry.id,
                                    commentBody.trim(),
                                  ),
                                () => setEditingComment(null),
                              );
                            }}
                          >
                            <TextArea
                              aria-label={t('memory.edit')}
                              className="min-h-28"
                              required
                              maxLength={2000}
                              value={commentBody}
                              onChange={(event) =>
                                setCommentBody(event.target.value)
                              }
                            />
                            <Button
                              type="submit"
                              disabled={busy || !commentBody.trim()}
                            >
                              {t('common.save')}
                            </Button>
                          </form>
                        ) : (
                          <IssueMarkdown>{entry.body ?? ''}</IssueMarkdown>
                        )}
                      </article>
                    ) : (
                      <p
                        key={entry.id}
                        className="mb-4 border-l border-hairline py-2 pl-5 text-sm leading-6 text-muted"
                      >
                        {issueAuthorText(entry.author, t)}{' '}
                        {issueEventText(entry, t)} ·{' '}
                        {formatDate(entry.created_at, {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </p>
                    ),
                  )}
                </section>
              )}
              {actionError && (
                <p
                  role="alert"
                  className="my-5 rounded-lg border border-error/20 bg-error/5 px-4 py-3 text-sm text-error"
                >
                  {actionError}
                </p>
              )}
              {data.issue.locked ? (
                <p className="mt-6 flex items-center gap-2 rounded-xl bg-surface-card p-5 text-sm text-muted">
                  <LockKeyhole size={15} />
                  {t('letfate.locked')}
                </p>
              ) : user ? (
                <form
                  className="ui-block"
                  onSubmit={(event) => {
                    event.preventDefault();
                    send();
                  }}
                >
                  <TextArea
                    id="issue-comment"
                    aria-label={t('letfate.reply')}
                    placeholder={t('letfate.writeReply')}
                    rows={4}
                    maxLength={2000}
                    required
                    value={body}
                    onChange={(event) => setBody(event.target.value)}
                  />
                  <div className="ui-submit">
                    {body.trim() && (
                      <p className="ui-disclosure" id="reply-scope">
                        <Globe2 size={16} aria-hidden="true" />
                        {t('letfate.anonymous')}
                      </p>
                    )}
                    <Button
                      aria-describedby={body.trim() ? 'reply-scope' : undefined}
                      type="submit"
                      disabled={busy || !body.trim()}
                    >
                      {t('letfate.reply')}
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="mt-8 rounded-xl bg-surface-card p-6 text-sm text-muted">
                  <Link
                    className="text-primary underline"
                    href={buildLoginHref(`/issues/detail?id=${id}`)}
                  >
                    {t('letfate.signedOut')}
                  </Link>
                </div>
              )}
            </>
          )
        )}
      </div>
    </AppShell>
  );
}
