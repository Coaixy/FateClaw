'use client';

import { PageHeader } from '@/components/ui/mobile-layout';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Ellipsis,
  Plus,
  Bookmark,
  Loader2,
  Info,
  Sparkles,
} from 'lucide-react';
import {
  ActionRow,
  Popover,
  SearchField,
  EmptyState,
} from '@fateclaw/chat-ui/ui';
import type {
  MemoryEvidenceDto,
  MemoryItemDto,
  MemoryListDto,
  MemorySettingsDto,
  MemoryStatusDto,
} from '@fateclaw/contracts/memory';

import { Button } from '@fateclaw/chat-ui/components/ui/button';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { memoryApi, type MemoryFilters } from '@/features/memory/api';
import { ApiError } from '@/lib/http/client';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
import { useConfirm } from '@/lib/use-confirm';
import { useToast } from '@fateclaw/chat-ui/lib/use-toast';
import { MemoryEditor, type MemoryEditorDraft } from './memory-editor';
import { MemorySessionLearningPanel } from './memory-session-learning-panel';
import { MemoryJobList } from './memory-job-list';
import { MemoryEvidencePanel } from './memory-evidence-panel';

export function MemoryWorkspace() {
  const { user } = useAuth();
  return <MemoryContent key={user?.id ?? 'anonymous'} />;
}

function MemoryContent() {
  const { t, formatDate } = useI18n();
  const { toast } = useToast();
  const { confirm } = useConfirm();
  const [settings, setSettings] = useState<MemorySettingsDto | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState('');
  const [list, setList] = useState<MemoryListDto | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState('');
  const [showJobs, setShowJobs] = useState(false);
  const [status, setStatus] = useState<MemoryStatusDto | null>(null);

  const [filters, setFilters] = useState<MemoryFilters>({
    status: 'active',
    q: '',
  });
  const [searchable, setSearchable] = useState(false);
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState('');
  const [actionError, setActionError] = useState('');
  const [editor, setEditor] = useState<MemoryEditorDraft | null>(null);
  const [evidenceItem, setEvidenceItem] = useState<MemoryItemDto | null>(null);
  const [evidence, setEvidence] = useState<MemoryEvidenceDto[]>([]);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [evidenceError, setEvidenceError] = useState('');
  const alive = useRef(true);
  const pendingRef = useRef('');
  const requests = useRef(new Map<string, AbortController>());

  const request = useCallback((key: string) => {
    requests.current.get(key)?.abort();
    const controller = new AbortController();
    requests.current.set(key, controller);
    return controller.signal;
  }, []);

  useEffect(() => {
    alive.current = true;
    const activeRequests = requests.current;
    return () => {
      alive.current = false;
      activeRequests.forEach((controller) => controller.abort());
    };
  }, []);

  const loadSettings = useCallback(async () => {
    const signal = request('settings');
    setSettingsLoading(true);
    try {
      const result = await memoryApi.settings(signal);
      if (signal.aborted) return;
      setSettings((previous) =>
        previous && previous.revision > result.revision ? previous : result,
      );
      setSettingsError('');
    } catch (error) {
      if (!signal.aborted)
        setSettingsError(
          error instanceof Error ? error.message : t('memory.loadFailed'),
        );
    } finally {
      if (!signal.aborted) setSettingsLoading(false);
    }
  }, [request, t]);

  const loadList = useCallback(
    async (cursor?: string) => {
      const signal = request('list');
      setListLoading(true);
      setListError('');
      try {
        const result = await memoryApi.list(
          { ...filters, limit: 30, cursor },
          signal,
        );
        if (signal.aborted) return;
        if (!filters.q && !cursor)
          setSearchable(!!result.next_cursor || result.items.length > 5);
        setList((previous) =>
          cursor && previous
            ? {
                ...result,
                items: [
                  ...previous.items,
                  ...result.items.filter(
                    (item) =>
                      !previous.items.some(
                        (existing) => existing.id === item.id,
                      ),
                  ),
                ],
              }
            : result,
        );
      } catch (error) {
        if (!signal.aborted)
          setListError(
            error instanceof Error ? error.message : t('memory.loadFailed'),
          );
      } finally {
        if (!signal.aborted) setListLoading(false);
      }
    },
    [filters, request, t],
  );

  const loadStatus = useCallback(async () => {
    const signal = request('status');
    setStatusLoading(true);
    setStatusError('');

    try {
      const result = await memoryApi.status(signal);
      if (signal.aborted) return;
      setStatus(result);
    } catch (error) {
      if (!signal.aborted)
        setStatusError(
          error instanceof Error
            ? error.message
            : t('memory.statusUnavailable'),
        );
    } finally {
      if (!signal.aborted) setStatusLoading(false);
    }
  }, [request, t]);

  useEffect(() => {
    void loadSettings();
    void loadStatus();
  }, [loadSettings, loadStatus]);
  useEffect(() => {
    setList(null);
    void loadList();
  }, [loadList]);

  const hasPendingJobs = Boolean(
    status?.pending_jobs ||
    status?.recent_jobs.some((job) => job.state === 'running'),
  );
  const wasPending = useRef(false);
  useEffect(() => {
    if (!hasPendingJobs && wasPending.current) {
      void loadList();
    }
    wasPending.current = hasPendingJobs;
  }, [hasPendingJobs, loadList]);
  useEffect(() => {
    if (!hasPendingJobs) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await loadStatus();
      if (stopped) return;
      await loadList();
      if (!stopped) timer = setTimeout(() => void poll(), 5_000);
    };
    timer = setTimeout(() => void poll(), 5_000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [hasPendingJobs, loadList, loadStatus]);

  const perform = async (
    key: string,
    work: (signal: AbortSignal) => Promise<void>,
    success?: string,
  ) => {
    if (pendingRef.current) return false;
    pendingRef.current = key;
    setPending(key);
    setActionError('');
    const signal = request('action');
    try {
      await work(signal);
      if (signal.aborted) return false;
      if (success) toast('success', success);
      return true;
    } catch (error) {
      if (signal.aborted) return false;
      if (error instanceof ApiError && error.status === 409) {
        setActionError(t('memory.conflict'));
        void loadSettings();
        void loadList();
      } else {
        setActionError(
          error instanceof Error ? error.message : t('memory.actionFailed'),
        );
      }
      return false;
    } finally {
      pendingRef.current = '';
      if (alive.current) setPending('');
    }
  };

  const toggleSetting = (
    key: 'learning_enabled' | 'recall_enabled' | 'chat_editing_enabled',
  ) => {
    if (!settings) return;
    void perform(`settings:${key}`, async (signal) => {
      const result = await memoryApi.updateSettings(
        {
          [key]: !settings[key],
          revision: settings.revision,
        },
        signal,
      );
      if (!signal.aborted) setSettings(result);
    });
  };

  const saveEditor = async () => {
    if (!editor?.content.trim()) return;
    const success = await perform('save', async (signal) => {
      if (editor.item)
        await memoryApi.update(
          editor.item.id,
          editor.content.trim(),
          editor.item.revision,
          signal,
        );
      else
        await memoryApi.create(
          {
            content: editor.content.trim(),
            kind: editor.kind,
            subject_id: editor.subjectId || undefined,
          },
          signal,
        );
    });
    if (success && alive.current) {
      setEditor(null);
      void loadList();
      void loadStatus();
    }
  };

  const forgetItem = async (item: MemoryItemDto) => {
    if (
      !(await confirm({
        title: t('memory.forgetTitle'),
        message: t('memory.forgetDescription'),
        variant: 'danger',
        confirmLabel: t('memory.forget'),
      }))
    )
      return;
    const success = await perform(
      `forget:${item.id}`,
      async (signal) => {
        await memoryApi.forget(item.id, item.revision, signal);
      },
      t('memory.forgotten'),
    );
    if (success && alive.current) {
      void loadList();
      void loadStatus();
    }
  };

  const loadEvidence = useCallback(
    async (item: MemoryItemDto) => {
      const signal = request('evidence');
      setEvidenceLoading(true);
      setEvidenceError('');
      try {
        const result = await memoryApi.evidence(item.id, signal);
        if (!signal.aborted) setEvidence(result.evidence);
      } catch (error) {
        if (!signal.aborted)
          setEvidenceError(
            error instanceof Error ? error.message : t('memory.loadFailed'),
          );
      } finally {
        if (!signal.aborted) setEvidenceLoading(false);
      }
    },
    [request, t],
  );

  const excludeSource = async (sourceId: string) => {
    const success = await perform(
      `source:${sourceId}`,
      async (signal) => {
        await memoryApi.excludeSource(sourceId, signal);
      },
      t('memory.sourceExcluded'),
    );
    if (success && alive.current) {
      if (evidenceItem) void loadEvidence(evidenceItem);
      void loadList();
      void loadStatus();
    }
  };

  const clearMemory = async () => {
    if (
      !(await confirm({
        title: t('memory.clearTitle'),
        message: t('memory.clearDescription'),
        variant: 'danger',
        confirmLabel: t('memory.clear'),
      }))
    )
      return;
    const success = await perform(
      'clear',
      async (signal) => {
        const result = await memoryApi.clear(false, signal);
        if (!signal.aborted) setSettings(result);
      },
      t('memory.cleared'),
    );
    if (success && alive.current) {
      void loadList();
      void loadStatus();
    }
  };

  useEffect(() => {
    const timer = setTimeout(
      () =>
        setFilters((prev) =>
          prev.q === query.trim() ? prev : { ...prev, q: query.trim() },
        ),
      200,
    );
    return () => clearTimeout(timer);
  }, [query]);
  const currentItems =
    list?.items.filter((item) => !item.excluded_from_recall) ?? [];
  const archivedItems =
    list?.items.filter((item) => item.excluded_from_recall) ?? [];
  const rows = (items: MemoryItemDto[]) => (
    <ul className="divide-y divide-hairline">
      {items.map((item) => (
        <li
          key={item.id}
          className="flex items-start justify-between py-3 gap-4"
        >
          <div className="min-w-0">
            <p className="whitespace-pre-wrap break-words">{item.content}</p>
            <p className="ui-muted mt-1">
              {!item.subject_id.startsWith('self:') &&
                item.subject_name + ' · '}
              {formatDate(item.observed_at, { dateStyle: 'medium' })}
            </p>
          </div>
          <Popover
            compact
            title={t('memory.navigation')}
            label={t('letfate.more') + ' · ' + item.content.slice(0, 20)}
            trigger={<Ellipsis size={18} />}
          >
            {(close) => (
              <>
                <ActionRow
                  disabled={!!pending}
                  onClick={() => {
                    close();
                    setActionError('');
                    setEditor({
                      item,
                      content: item.content,
                      kind: item.kind,
                      subjectId: item.subject_id,
                    });
                  }}
                >
                  {t('memory.edit')}
                </ActionRow>
                {item.evidence_count > 0 && (
                  <ActionRow
                    disabled={!!pending}
                    onClick={() => {
                      close();
                      setActionError('');
                      setEvidence([]);
                      setEvidenceItem(item);
                      void loadEvidence(item);
                    }}
                  >
                    {t('memory.evidenceTitle')}
                  </ActionRow>
                )}
                <ActionRow
                  disabled={!!pending}
                  onClick={() => {
                    close();
                    void forgetItem(item);
                  }}
                >
                  {t('memory.forget')}
                </ActionRow>
              </>
            )}
          </Popover>
        </li>
      ))}
    </ul>
  );
  const enabled = !!settings?.learning_enabled;
  return (
    <div className="ui-page lf-memory">
      <PageHeader>
        <h1>{t('memory.navigation')}</h1>
        <Button
          type="button"
          disabled={!!pending}
          variant="secondary"
          icon={<Plus size={16} />}
          onClick={() => {
            setActionError('');
            setEditor({ item: null, content: '', kind: 'fact', subjectId: '' });
          }}
        >
          {t('memory.create')}
        </Button>
      </PageHeader>
      <section className="ui-surface lf-auto">
        <span className="ui-stone">
          <Sparkles size={19} />
        </span>
        <h2>{t('memory.settings.learning_enabled')}</h2>
        <Popover
          label={t('letfate.memoryDetails')}
          title={t('memory.settings.learning_enabled')}
          trigger={<Info size={16} />}
        >
          {() => (
            <p className="ui-muted p-3">
              {t(enabled ? 'letfate.memoryOn' : 'letfate.memoryOff')}
            </p>
          )}
        </Popover>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={t('memory.settings.learning_enabled')}
          aria-description={t(
            enabled ? 'letfate.memoryOn' : 'letfate.memoryOff',
          )}
          disabled={settingsLoading || !settings || !!pending}
          onClick={() => toggleSetting('learning_enabled')}
          className="ui-switch"
        >
          <span />
        </button>
      </section>
      {enabled && settings && (
        <section className="ui-surface divide-y divide-hairline">
          {(['recall_enabled', 'chat_editing_enabled'] as const).map((key) => (
            <div
              key={key}
              className="flex items-center justify-between gap-4 p-4"
            >
              <div>
                <h3 className="text-base font-medium">
                  {t('memory.settings.' + key)}
                </h3>
                <p
                  className="mt-1 text-sm leading-relaxed text-muted"
                  id={'hint-' + key}
                >
                  {t('memory.settingsHints.' + key)}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label={t('memory.settings.' + key)}
                aria-describedby={'hint-' + key}
                className="ui-switch shrink-0"
                aria-busy={pending === 'settings:' + key}
                aria-checked={settings[key]}
                disabled={settingsLoading || !!pending}
                onClick={() => toggleSetting(key)}
              >
                <span />
              </button>
            </div>
          ))}
        </section>
      )}
      {settings && enabled && (
        <MemorySessionLearningPanel
          disabled={!!pending || settingsLoading}
          refreshKey={settings.epoch}
        />
      )}
      {settingsError && (
        <div role="alert" className="text-sm text-error">
          {settingsError}
          <Button variant="ghost" onClick={() => void loadSettings()}>
            {t('memory.retry')}
          </Button>
        </div>
      )}
      {actionError && !editor && !evidenceItem && (
        <p role="alert" className="text-sm text-error">
          {actionError}
        </p>
      )}
      {(searchable || query || filters.q) && (
        <SearchField
          label={t('memory.searchPlaceholder')}
          value={query}
          onChange={setQuery}
        />
      )}
      {listError ? (
        <div role="alert" className="text-sm text-error">
          {listError}
          <Button variant="ghost" onClick={() => void loadList()}>
            {t('memory.retry')}
          </Button>
        </div>
      ) : !list && listLoading ? (
        <div className="ui-blank" role="status">
          <Loader2 className="animate-spin" aria-label={t('common.loading')} />
        </div>
      ) : list?.items.length ? (
        <section
          className="ui-surface ui-list-group"
          aria-label={t('memory.itemsTitle')}
        >
          {currentItems.length > 0 && rows(currentItems)}
          {archivedItems.length > 0 && (
            <details open={filters.q ? true : undefined}>
              <summary className="cursor-pointer py-3 text-sm font-medium text-muted">
                {t('memory.inactiveTitle')} · {archivedItems.length}
              </summary>
              <p className="ui-muted mb-2">{t('memory.inactiveHint')}</p>
              {rows(archivedItems)}
            </details>
          )}
          {list.next_cursor && (
            <Button
              variant="secondary"
              loading={listLoading}
              onClick={() => void loadList(list.next_cursor ?? undefined)}
            >
              {t('memory.loadMore')}
            </Button>
          )}
        </section>
      ) : filters.q ? (
        <EmptyState icon={<Bookmark />}>{t('memory.empty')}</EmptyState>
      ) : (
        <div className="lf-memory-empty">
          <div aria-hidden="true" />
          <p>{t('letfate.emptyMemory')}</p>
        </div>
      )}
      {!filters.q &&
        (!!statusError || !!status?.recent_jobs.length || hasPendingJobs) && (
          <details
            className="ui-surface lf-memory-jobs"
            open={showJobs}
            onToggle={(event) => setShowJobs(event.currentTarget.open)}
          >
            <summary className="cursor-pointer p-4 text-sm font-medium">
              {t('memory.jobsTitle')}
              <span className="ml-2 text-muted">
                {statusError
                  ? t('memory.statusUnavailable')
                  : status?.failed_jobs
                    ? t('memory.failedCount', { count: status.failed_jobs })
                    : t('memory.pendingCount', {
                        count: status?.pending_jobs ?? 0,
                      })}
              </span>
            </summary>
            {showJobs && (
              <MemoryJobList
                status={status}
                loading={statusLoading}
                error={statusError}
                pending={pending}
                onRefresh={() => void loadStatus()}
                onJobAction={(job, action) =>
                  void perform('job:' + job.id, async (signal) => {
                    if (action === 'pause')
                      await memoryApi.pauseJob(job.id, signal);
                    else await memoryApi.resumeJob(job.id, signal);
                    if (!signal.aborted) await loadStatus();
                  })
                }
              />
            )}
          </details>
        )}
      {!filters.q &&
        (!!list?.items.length || hasPendingJobs || !!status?.active_items) && (
          <Button
            type="button"
            variant="ghost"
            disabled={!!pending}
            className="justify-self-start text-error"
            onClick={() => void clearMemory()}
          >
            {t('memory.clear')}
          </Button>
        )}
      <MemoryEditor
        draft={editor}
        latest={list?.items.find((item) => item.id === editor?.item?.id)}
        saving={pending === 'save'}
        error={actionError}
        onChange={(draft) => {
          setActionError('');
          setEditor(draft);
        }}
        onClose={() => {
          if (!pendingRef.current) {
            setEditor(null);
            setActionError('');
          }
        }}
        onSave={() => void saveEditor()}
      />
      <MemoryEvidencePanel
        item={evidenceItem}
        evidence={evidence}
        loading={evidenceLoading}
        error={evidenceError || actionError}
        pending={pending}
        onClose={() => {
          requests.current.get('evidence')?.abort();
          setEvidenceItem(null);
          setActionError('');
        }}
        onRetry={() => {
          setActionError('');
          if (evidenceItem) void loadEvidence(evidenceItem);
        }}
        onExclude={(sourceId) => void excludeSource(sourceId)}
      />
    </div>
  );
}
