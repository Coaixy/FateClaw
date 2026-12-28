'use client';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { CHART_TITLES } from '@fateclaw/contracts/agent';
import {
  boardLabel,
  type BoardSearchPageDto,
  type BoardSearchDto,
} from '@fateclaw/contracts/chat';
import { ActionRow, Button, Input, SearchField } from '@fateclaw/chat-ui/ui';
import { chatSessionsApi } from '@/features/chat/api';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';

export function BoardSearch() {
  const { t, formatDate } = useI18n();
  const router = useRouter();
  const [form, setForm] = useState({
    query: '',
    skill: '',
    from: '',
    to: '',
    bookmarked: false,
    tag: '',
  });
  const [request, setRequest] = useState<BoardSearchDto>({});
  const [page, setPage] = useState<BoardSearchPageDto>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError('');
    if (!request.before) setPage(undefined);
    void chatSessionsApi
      .searchBoards(request, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted)
          setPage((prev) => ({
            ...result,
            items: request.before
              ? [...(prev?.items ?? []), ...result.items]
              : result.items,
          }));
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : '未能加载盘面');
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [request]);
  return (
    <section className="ui-block" aria-label="盘面检索">
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setRequest({
            query: form.query.trim(),
            bookmarked: form.bookmarked,
            tag: form.tag.trim() || undefined,
            skill: form.skill || undefined,
            from: form.from || undefined,
            to: form.to || undefined,
          });
        }}
      >
        <SearchField
          label="卦名、提问或关键词"
          value={form.query}
          onChange={(query) => setForm({ ...form, query: query.slice(0, 128) })}
        />
        <div className="flex items-center gap-3">
          <label className="flex shrink-0 items-center gap-1 text-sm">
            <input
              type="checkbox"
              checked={form.bookmarked}
              onChange={(e) =>
                setForm({ ...form, bookmarked: e.target.checked })
              }
            />
            只看收藏
          </label>
          <Input
            className="min-w-0"
            maxLength={24}
            aria-label="按标签筛选"
            placeholder="按标签筛选"
            value={form.tag}
            onChange={(e) => setForm({ ...form, tag: e.target.value })}
          />
        </div>
        <label className="text-sm text-muted">
          术数
          <select
            value={form.skill}
            onChange={(e) => setForm({ ...form, skill: e.target.value })}
            className="mt-1 block min-h-11 w-full rounded-xl border border-hairline bg-surface-card px-3 text-ink"
          >
            <option value="">全部术数</option>
            {Object.entries(CHART_TITLES).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
            <option value="pasted">自贴盘面</option>
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          {(['from', 'to'] as const).map((k, i) => (
            <label key={k} className="min-w-0 text-sm text-muted">
              {i ? '保存至' : '保存自'}（北京时间）
              <Input
                className="mt-1 block min-w-0"
                type="date"
                value={form[k]}
                onChange={(e) => setForm({ ...form, [k]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <Button loading={busy} type="submit">
          查找盘面
        </Button>
      </form>
      {error && (
        <p role="alert">
          {error}
          <Button variant="ghost" onClick={() => setRequest({ ...request })}>
            {t('history.retry')}
          </Button>
        </p>
      )}
      {page?.items.length === 0 && !busy && !error && (
        <p className="ui-muted">
          {page.next
            ? '这批记录中未匹配到盘面，可继续查找。'
            : '没有符合条件的盘面。'}
        </p>
      )}
      {page?.items.map((item) => (
        <ActionRow
          key={item.version_id}
          onClick={() =>
            router.push(
              '/ai-chat' +
                (item.session_id
                  ? '?sid=' + encodeURIComponent(item.session_id)
                  : '') +
                '#board=' +
                encodeURIComponent(item.version_id),
            )
          }
        >
          <span className="block whitespace-normal break-words text-left text-sm leading-relaxed">
            {item.bookmark ? '★ ' : ''}
            {boardLabel(item)}
            {item.bookmark && (
              <small className="line-clamp-2 block text-muted">
                {item.bookmark.tags.map((x) => '#' + x).join(' ')}{' '}
                {item.bookmark.note}
              </small>
            )}
          </span>
          <small className="block truncate text-left text-muted">
            {item.session_id ? item.session_title : t('letfate.library')} ·{' '}
            {item.created_at &&
              formatDate(item.created_at, {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                timeZone: 'Asia/Shanghai',
              })}
          </small>
        </ActionRow>
      ))}
      {page?.next && !error && (
        <Button
          loading={busy}
          variant="secondary"
          onClick={() => setRequest({ ...request, before: page.next })}
        >
          继续查找更早的盘面
        </Button>
      )}
    </section>
  );
}
