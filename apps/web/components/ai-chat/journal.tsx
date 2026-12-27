'use client';
import { useEffect, useState, useRef } from 'react';
import { BottomSheet, Button, Input } from '@fateclaw/chat-ui/ui';
import type {
  MatterChangeDto,
  ReadingMatterDto,
} from '@fateclaw/contracts/chat';
import { chatSessionsApi } from '@/features/chat/api';
import { useI18n } from '@/lib/i18n';

function Matter({ item }: { item: ReadingMatterDto }) {
  const { formatDate } = useI18n();
  const href = '/ai-chat?sid=' + encodeURIComponent(item.session_id);
  return (
    <div className="space-y-3 break-words text-sm">
      <details>
        <summary className="cursor-pointer text-muted">
          当时的提问与解读 ·{' '}
          {formatDate(item.created_at, { dateStyle: 'medium' })}
        </summary>
        <p className="my-2 whitespace-pre-wrap font-medium">{item.question}</p>
        <p className="whitespace-pre-wrap leading-relaxed">{item.answer}</p>
      </details>
      <div className="flex flex-wrap gap-3 text-xs text-primary">
        <a
          href={
            href +
            '#receipt=' +
            encodeURIComponent(item.request_id) +
            '&reply=' +
            encodeURIComponent(item.reply_id)
          }
        >
          回到原回复 ›
        </a>
        {item.board_ids.map((id, i) => (
          <a key={id} href={href + '#board=' + encodeURIComponent(id)}>
            查看原盘{item.board_ids.length > 1 ? i + 1 : ''} ›
          </a>
        ))}
      </div>
      {item.updates.map((u) => (
        <div key={u.id} className="border-l-2 border-primary/40 pl-3">
          <time className="text-xs text-muted">
            {formatDate(u.created_at, {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
          </time>
          <p className="mt-1 whitespace-pre-wrap">{u.content}</p>
        </div>
      ))}
    </div>
  );
}

export function MatterDialog({ id, close }: { id: string; close: () => void }) {
  const { t } = useI18n();
  const [item, setItem] = useState<ReadingMatterDto>();
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [version, refresh] = useState(0);
  const submission = useRef<{ id: string; content: string } | undefined>(
    undefined,
  );
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void chatSessionsApi
      .matter(id, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setItem(result);
          setTitle(result.title);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('未能读取原问答');
      });
    return () => controller.abort();
  }, [id, version]);
  async function save(change: MatterChangeDto) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await chatSessionsApi.changeMatter(id, change);
      if (change.action === 'remove') {
        close();
        return;
      }
      submission.current = undefined;
      setContent('');
      setItem(undefined);
      refresh((v) => v + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <BottomSheet
      open
      onClose={close}
      title="事项进展"
      closeLabel={t('letfate.close')}
      busy={busy}
      size="md"
    >
      <div className="space-y-4 p-3 text-sm">
        {error && (
          <p role="alert">
            {error}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => refresh((v) => v + 1)}
            >
              刷新
            </Button>
          </p>
        )}
        {item ? (
          <>
            <Matter item={item} />
            {item.pinned ? (
              <>
                <strong className="block">{item.title}</strong>
                <label className="block">
                  后来发生了什么？
                  <textarea
                    className="mt-2 block w-full rounded-xl border border-hairline bg-surface-card p-3"
                    value={content}
                    maxLength={3000}
                    rows={4}
                    disabled={busy}
                    onChange={(e) => setContent(e.target.value)}
                  />
                </label>
                <Button
                  disabled={!content.trim() || busy}
                  onClick={() => {
                    const value = content.trim();
                    if (submission.current?.content !== value)
                      submission.current = {
                        id: crypto.randomUUID(),
                        content: value,
                      };
                    void save({ action: 'append', ...submission.current });
                  }}
                >
                  追加进展
                </Button>
                {remove ? (
                  <div className="rounded-xl bg-surface-soft p-3">
                    <p>移除此事项及所有进展？原对话会保留。</p>
                    <Button variant="ghost" onClick={() => setRemove(false)}>
                      取消
                    </Button>
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() => void save({ action: 'remove' })}
                    >
                      确认移除
                    </Button>
                  </div>
                ) : (
                  <Button variant="ghost" onClick={() => setRemove(true)}>
                    移除事项
                  </Button>
                )}
              </>
            ) : (
              <>
                <label className="block">
                  事项名称
                  <Input
                    value={title}
                    maxLength={80}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
                <Button
                  disabled={busy || !title.trim()}
                  onClick={() =>
                    void save({ action: 'pin', title: title.trim() })
                  }
                >
                  固定到历史事项
                </Button>
              </>
            )}
            <p className="text-xs leading-relaxed text-muted">
              仅自己可见。进展不会改写旧回复、加入分享或自动发起对话。
            </p>
          </>
        ) : (
          !error && <p role="status">{t('common.loading')}</p>
        )}
      </div>
    </BottomSheet>
  );
}

export function Journal() {
  const [page, setPage] = useState(0);
  const [items, setItems] = useState<ReadingMatterDto[]>();
  const [version, refresh] = useState(0);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<string>();
  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    setItems(undefined);
    setError(false);
    void chatSessionsApi
      .matters(page, controller.signal)
      .then((rows) => {
        if (live) setItems(rows);
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [page, version]);
  return (
    <section className="space-y-4">
      {open && (
        <MatterDialog
          id={open}
          close={() => {
            setOpen(undefined);
            refresh((x) => x + 1);
          }}
        />
      )}
      {error ? (
        <Button variant="ghost" onClick={() => refresh((x) => x + 1)}>
          加载失败，重试
        </Button>
      ) : !items ? (
        <p role="status">正在加载…</p>
      ) : !items.length ? (
        <p className="text-sm text-muted">
          {page
            ? '已到最后一页。'
            : '在对话的解读下方点「记进展」，把想跟进的事固定在这里。'}
        </p>
      ) : (
        items.map((item) => (
          <article
            key={item.request_id}
            className="space-y-2 rounded-xl border border-hairline bg-surface-card p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="min-w-0 break-words font-medium">{item.title}</h2>
              <Button
                className="shrink-0"
                variant="secondary"
                size="sm"
                onClick={() => setOpen(item.request_id)}
              >
                记进展
              </Button>
            </div>
            <Matter item={item} />
          </article>
        ))
      )}
      {page > 0 && (
        <Button variant="ghost" onClick={() => setPage(page - 1)}>
          上一页
        </Button>
      )}
      {items?.length === 20 && (
        <Button variant="ghost" onClick={() => setPage(page + 1)}>
          下一页
        </Button>
      )}
    </section>
  );
}
