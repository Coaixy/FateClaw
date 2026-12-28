'use client';

import { PageHeader } from '@/components/ui/mobile-layout';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ChevronRight,
  History,
  MessageSquare,
  Globe2,
  PencilLine,
  Send,
  SlidersHorizontal,
} from 'lucide-react';
import type { IssueKind, PublicIssueListDto } from '@fateclaw/contracts';
import {
  BottomSheet,
  EmptyState,
  Button,
  ChoiceGroup,
  Input,
  TextArea,
  SheetActions,
  SearchField,
  IconButton,
  Pagination,
} from '@fateclaw/chat-ui/ui';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { issuesApi } from '@/features/issues/api';
import { buildLoginHref } from '@/lib/auth-redirect';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
import { IssueStateBadge } from './issue-presenters';

export function IssuesWorkspace() {
  const { user, loading } = useAuth();
  const { t } = useI18n();
  const [history, setHistory] = useState(false);
  useEffect(() => {
    const sync = () => setHistory(window.location.hash === '#posts');
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const list = history || (!loading && !user);
  return (
    <AppShell requireAuth={false}>
      <div className="ui-page lf-feedback">
        <PageHeader>
          <h1>{t(list ? 'letfate.posts' : 'letfate.feedback')}</h1>
          {!loading &&
            (user ? (
              <Button
                type="button"
                variant="ghost"
                icon={list ? <PencilLine size={16} /> : <History size={16} />}
                onClick={() => {
                  window.history.replaceState(
                    window.history.state,
                    '',
                    window.location.pathname + (list ? '' : '#posts'),
                  );
                  setHistory(!list);
                }}
              >
                {t(list ? 'letfate.writeFeedback' : 'letfate.posts')}
              </Button>
            ) : (
              <Link href={buildLoginHref('/issues')} className="ui-muted">
                {t('letfate.signedOut')}
              </Link>
            ))}
        </PageHeader>
        {user && (
          <div hidden={list}>
            <FeedbackForm key={user.id} />
          </div>
        )}
        {list && <FeedbackList key={user?.id ?? 'guest'} signedIn={!!user} />}
      </div>
    </AppShell>
  );
}

export function FeedbackForm() {
  const { t } = useI18n();
  const router = useRouter();
  const [kind, setKind] = useState<IssueKind>('bug');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<{ payload: string; key: string } | null>(null);
  const valid = Boolean(title.trim() && body.trim());
  async function submit() {
    if (!valid || busy) return;
    setBusy(true);
    setError('');
    const input = { kind, title: title.trim(), body: body.trim() };
    const payload = JSON.stringify(input);
    try {
      if (request.current?.payload !== payload)
        request.current = { payload, key: crypto.randomUUID() };
      const result = await issuesApi.create({
        ...input,
        request_key: request.current.key,
      });
      router.push('/issues/detail?id=' + result.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('letfate.feedbackFailed'),
      );
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <fieldset disabled={busy} className="ui-block lf-feedback-form">
        <ChoiceGroup
          title={t('letfate.type')}
          hideTitle
          value={kind}
          onChange={setKind}
          options={(['bug', 'feature'] as const).map((value) => ({
            value,
            label: t('letfate.' + value),
          }))}
        />
        <div className="ui-surface lf-feedback-paper">
          <Input
            aria-label={t('letfate.titleField')}
            placeholder={t('letfate.titleField')}
            maxLength={120}
            required
            value={title}
            onChange={(e) => setTitle(e.currentTarget.value)}
          />
          <TextArea
            aria-label={t('letfate.bodyField')}
            placeholder={t(
              kind === 'bug' ? 'letfate.describe' : 'letfate.suggest',
            )}
            rows={6}
            maxLength={10000}
            required
            value={body}
            onChange={(e) => setBody(e.currentTarget.value)}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-error">
            {error}
          </p>
        )}
        <div className="ui-submit">
          {(title.trim() || body.trim()) && (
            <p className="ui-disclosure" id="publish-scope">
              <Globe2 size={16} aria-hidden="true" />
              {t('letfate.anonymous')}
            </p>
          )}
          <Button
            aria-describedby={valid ? 'publish-scope' : undefined}
            icon={<Send size={16} aria-hidden />}
            type="submit"
            disabled={!valid}
            loading={busy}
          >
            {t('letfate.publish')}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

const defaults = { state: '', kind: '', label: '', mine: false, unread: false };
type Filters = typeof defaults;
function FeedbackFilters({
  filters,
  signedIn,
  apply,
  close,
}: {
  filters: Filters;
  signedIn: boolean;
  apply: (next: Filters) => void;
  close: () => void;
}) {
  const [draft, setDraft] = useState(filters);
  const { t } = useI18n();
  const group = (
    key: 'state' | 'kind' | 'label',
    name: string,
    choices: string[],
  ) => (
    <ChoiceGroup
      title={t('letfate.' + name)}
      value={draft[key]}
      options={['', ...choices].map((value) => ({
        value,
        label: t('letfate.' + (value || 'all')),
      }))}
      onChange={(value) => setDraft((prev) => ({ ...prev, [key]: value }))}
    />
  );
  return (
    <BottomSheet
      open
      title={t('letfate.filters')}
      closeLabel={t('letfate.close')}
      onClose={close}
      footer={
        <SheetActions>
          <Button
            variant="ghost"
            type="button"
            onClick={() => setDraft(defaults)}
          >
            {t('letfate.reset')}
          </Button>
          <Button type="button" onClick={() => apply(draft)}>
            {t('common.done')}
          </Button>
        </SheetActions>
      }
    >
      <div className="ui-form">
        {signedIn && (
          <div className="flex flex-wrap gap-5">
            {(['mine', 'unread'] as const).map((key) => (
              <label
                key={key}
                className="inline-flex items-center gap-2 min-h-11"
              >
                <input
                  type="checkbox"
                  className="size-4 accent-ink"
                  checked={draft[key]}
                  onChange={(e) =>
                    setDraft({ ...draft, [key]: e.currentTarget.checked })
                  }
                />
                {t(key === 'mine' ? 'letfate.sentByMe' : 'letfate.newReplies')}
              </label>
            ))}
          </div>
        )}
        {group('state', 'status', ['open', 'closed'])}
        {group('kind', 'type', ['bug', 'feature'])}
        {group('label', 'progress', [
          'needs_info',
          'confirmed',
          'planned',
          'in_progress',
        ])}
      </div>
    </BottomSheet>
  );
}

export function FeedbackList({ signedIn }: { signedIn: boolean }) {
  const { t, formatDate } = useI18n();
  const [data, setData] = useState<PublicIssueListDto | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState(defaults);
  const [hasRecords, setHasRecords] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const active = Object.values(filters).some(Boolean);
  const filtered = active || !!q;
  useEffect(() => {
    if (search.trim() === q) return;
    const timer = setTimeout(() => {
      setQ(search.trim());
      setPage(1);
    }, 220);
    return () => clearTimeout(timer);
  }, [q, search]);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page) });
    if (q) params.set('q', q);
    for (const [key, value] of Object.entries(filters))
      if (value) params.set(key, String(value));
    setError('');
    setData(null);
    void issuesApi
      .list(params, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        if (result.total || !filtered) setHasRecords(result.total > 0);
      })
      .catch((err) => {
        if (!controller.signal.aborted)
          setError(err instanceof Error ? err.message : t('memory.loadFailed'));
      });
    return () => controller.abort();
  }, [filtered, filters, page, q, revision, t]);

  const reset = () => {
    setSearch('');
    setQ('');
    setFilters(defaults);
    setPage(1);
  };
  const pages = data ? Math.ceil(data.total / data.page_size) : 0;
  return (
    <section className="ui-block" aria-label={t('letfate.posts')}>
      {(hasRecords || filtered || !!search || page > 1) && (
        <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <SearchField
              label={t('letfate.searchFeedback')}
              value={search}
              onChange={(value) => setSearch(value.slice(0, 100))}
            />
          </div>
          <IconButton
            label={t('letfate.filters')}
            aria-haspopup="dialog"
            aria-pressed={active}
            onClick={() => setShowFilters(true)}
          >
            <SlidersHorizontal size={18} />
          </IconButton>
        </div>
      )}
      {showFilters && (
        <FeedbackFilters
          filters={filters}
          signedIn={signedIn}
          apply={(next) => {
            setPage(1);
            setFilters(next);
            setShowFilters(false);
          }}
          close={() => setShowFilters(false)}
        />
      )}
      {error ? (
        <div role="alert" className="ui-blank">
          {error}
          <Button variant="ghost" onClick={() => setRevision((n) => n + 1)}>
            {t('history.retry')}
          </Button>
        </div>
      ) : !data ? (
        <p role="status" className="ui-blank">
          {t('common.loading')}
        </p>
      ) : !data.items.length ? (
        <div className="text-center">
          <EmptyState icon={<MessageSquare />}>
            {t(filtered ? 'letfate.emptyResults' : 'letfate.noFeedback')}
          </EmptyState>
          {(filtered || page > 1) && (
            <Button variant="ghost" onClick={reset}>
              {t('letfate.reset')}
            </Button>
          )}
        </div>
      ) : (
        <ul className="ui-surface ui-list-group divide-y divide-hairline">
          {data.items.map((issue) => (
            <li key={issue.id}>
              <Link
                className="flex items-center justify-between gap-4 py-4"
                href={'/issues/detail?id=' + issue.id}
              >
                <div className="min-w-0">
                  <h2 className="break-words text-[16px] font-medium">
                    {issue.title}
                  </h2>
                  <div className="ui-muted flex flex-wrap gap-x-3 gap-y-1 mt-1">
                    <IssueStateBadge issue={issue} />
                    <time dateTime={issue.created_at}>
                      {formatDate(issue.created_at, {
                        month: 'short',
                        day: 'numeric',
                      })}
                    </time>
                    {issue.author.is_self && (
                      <span>{t('letfate.sentByMe')}</span>
                    )}
                    {data.unread_ids.includes(issue.id) && (
                      <span className="text-primary">
                        {t('letfate.newReplies')}
                      </span>
                    )}
                  </div>
                </div>
                <span className="ui-muted flex items-center gap-2">
                  {issue.comment_count > 0 && (
                    <>
                      <MessageSquare size={15} />
                      {issue.comment_count}
                    </>
                  )}
                  <ChevronRight size={16} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Pagination
        page={page}
        pages={pages}
        previousLabel={t('sidebar.previousPage')}
        nextLabel={t('sidebar.nextPage')}
        onChange={setPage}
      />
    </section>
  );
}
