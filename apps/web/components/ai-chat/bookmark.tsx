'use client';
import { useEffect, useState } from 'react';
import { Button, Input } from '@fateclaw/chat-ui/ui';
import { chatSessionsApi } from '@/features/chat/api';
import type { ChartBookmarkDto } from '@fateclaw/contracts/chat';

export function Bookmark({ session, id }: { session: string; id: string }) {
  const [saved, setSaved] = useState<ChartBookmarkDto | null>();
  const [tags, setTags] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [version, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void chatSessionsApi
      .bookmark(session, id, controller.signal)
      .then(({ bookmark }) => {
        if (controller.signal.aborted) return;
        setSaved(bookmark);
        setTags(bookmark?.tags.join('，') ?? '');
        setNote(bookmark?.note ?? '');
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('未能加载收藏');
      });
    return () => controller.abort();
  }, [id, session, version]);
  async function save(remove = false) {
    if (busy || saved === undefined) return;
    const values = [
      ...new Set(
        tags
          .split(/[,，]/)
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
    if (!remove && (values.length > 12 || values.some((v) => v.length > 24))) {
      setError('最多 12 个标签，每个不超过 24 字。');
      return;
    }
    setBusy(true);
    setError('');
    const revision = saved?.revision ?? 0;
    try {
      await chatSessionsApi.changeBookmark(
        session,
        id,
        remove ? { remove: true, revision } : { tags: values, note, revision },
      );
      setSaved(remove ? null : { tags: values, note, revision: revision + 1 });
      if (remove) {
        setTags('');
        setNote('');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="mb-3 rounded-xl bg-surface-soft p-3 text-left text-sm">
      <summary className="cursor-pointer break-words">
        {saved ? '★ 已收藏 · 编辑笔记' : '☆ 收藏与笔记'}{' '}
        {saved?.tags.map((t) => '#' + t).join(' ')}
      </summary>
      <p className="my-2 text-xs text-muted">
        仅自己可见，可在历史的「盘面」中查找。
      </p>
      {error && (
        <p role="alert">
          {error}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => refresh((x) => x + 1)}
          >
            刷新
          </Button>
        </p>
      )}
      <fieldset className="space-y-2" disabled={busy || saved === undefined}>
        <Input
          aria-label="收藏标签"
          value={tags}
          maxLength={300}
          placeholder="标签，用逗号分隔"
          onChange={(e) => setTags(e.target.value)}
        />
        <textarea
          className="w-full rounded-xl border border-hairline bg-surface-card p-3"
          aria-label="盘面笔记"
          placeholder="添加笔记"
          rows={3}
          value={note}
          maxLength={2000}
          onChange={(e) => setNote(e.target.value)}
        />
        <Button size="sm" onClick={() => void save()}>
          {saved ? '保存笔记' : '收藏此盘'}
        </Button>
        {saved && (
          <Button size="sm" variant="ghost" onClick={() => void save(true)}>
            取消收藏并删除笔记
          </Button>
        )}
      </fieldset>
    </details>
  );
}
