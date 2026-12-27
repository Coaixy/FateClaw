'use client';
import { useEffect, useState, useRef } from 'react';
import type {
  MessageDto,
  ShareLinkDto,
  SharePreviewDto,
  ShareScopeDto,
  ChatSessionShareResponseDto,
} from '@fateclaw/contracts/chat';
import { BottomSheet, Button, Input, SheetActions } from '@fateclaw/chat-ui/ui';
import { chatSessionsApi } from '@/features/chat/api';
import { useI18n } from '@/lib/i18n';
import { parseToolContext } from '@/features/chat/utils/tool-context';
import { ArtifactRenderer } from '@/components/chat/artifact-renderer';

export type ShareDialogProps = {
  sessionId: string;
  createShare: (
    id: string,
    scope: ShareScopeDto,
    digest: string,
    signal: AbortSignal,
  ) => Promise<ChatSessionShareResponseDto>;
  onClose: () => void;
};
const isChart = (m: MessageDto) =>
  [
    'board_result',
    'user_pasted_board',
    'board_request',
    'visualization_result',
  ].includes(m.metadata?.kind ?? '');
const available = (m: MessageDto) =>
  !m.metadata?.kind ||
  ['final', 'error', 'assistant'].includes(m.metadata.kind) ||
  isChart(m);
const defaults: ShareScopeDto = {
  message_ids: [],
  mask_terms: [],
  include_questions: false,
  include_charts: false,
  hide_personal: true,
  follow: false,
  days: 7,
};
const pageSize = 80;
export function ShareScope({
  sessionId,
  createShare,
  onClose,
  onCreated,
}: ShareDialogProps & {
  onCreated: (response: ChatSessionShareResponseDto) => void;
}) {
  const { t, formatDate } = useI18n();
  const [list, setList] = useState<MessageDto[]>([]);
  const [links, setLinks] = useState<ShareLinkDto[]>([]);
  const [more, setMore] = useState(false);
  const [load, setLoad] = useState(0);
  const [scope, setScope] = useState(defaults);
  const [terms, setTerms] = useState('');
  const [preview, setPreview] = useState<SharePreviewDto>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const token = new AbortController();
    controller.current = token;
    setBusy(true);
    setError('');
    setPreview(undefined);
    setList([]);
    setLinks([]);
    void Promise.all([
      chatSessionsApi.messages(sessionId, pageSize),
      chatSessionsApi.shares(sessionId, token.signal),
    ])
      .then(([page, saved]) => {
        if (token.signal.aborted) return;
        setList(page.messages);
        setMore(page.messages.length === pageSize);
        setLinks(saved);
        const last = page.messages.findLast(
          (m) => m.is_bot_message && available(m) && !isChart(m),
        );
        setScope({ ...defaults, message_ids: last ? [last.id] : [] });
        setTerms('');
      })
      .catch(() => {
        if (!token.signal.aborted) setError('未能读取可分享的内容，请重试。');
      })
      .finally(() => {
        if (!token.signal.aborted) setBusy(false);
      });
    return () => token.abort();
  }, [sessionId, load]);
  const visible = list.filter(
    (m) =>
      available(m) &&
      (m.is_bot_message || scope.include_questions) &&
      (!isChart(m) || scope.include_charts),
  );
  const selected = {
    ...scope,
    message_ids: visible
      .filter((m) => scope.message_ids.includes(m.id))
      .map((m) => m.id),
  };
  function toggle(id: string) {
    setScope((prev) => ({
      ...prev,
      message_ids: prev.message_ids.includes(id)
        ? prev.message_ids.filter((x) => x !== id)
        : [...prev.message_ids, id],
    }));
  }
  async function run(action: (signal: AbortSignal) => Promise<void>) {
    const signal = controller.current?.signal;
    if (busy || !signal || signal.aborted) return;
    setBusy(true);
    setError('');
    try {
      await action(signal);
    } catch (e) {
      if (!signal.aborted)
        setError(e instanceof Error ? e.message : '操作失败，请重试。');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  const change = (patch: Partial<ShareScopeDto>) =>
    setScope((old) => ({ ...old, ...patch }));
  const check = (
    key: 'include_charts' | 'include_questions' | 'hide_personal' | 'follow',
    label: string,
    disabled = false,
  ) => (
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <input
        type="checkbox"
        disabled={disabled}
        checked={scope[key]}
        onChange={(e) =>
          change({
            [key]: e.target.checked,
            ...(key === 'hide_personal' && e.target.checked
              ? { include_charts: false }
              : {}),
          })
        }
      />
      {label}
    </label>
  );
  return (
    <BottomSheet
      open
      size="md"
      busy={busy}
      zIndex={140}
      title={preview ? '核对公开内容' : '分享范围与管理'}
      onClose={onClose}
      closeLabel={t('letfate.close')}
      footer={
        <SheetActions>
          {preview ? (
            <>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setPreview(undefined);
                  setError('');
                }}
              >
                返回修改
              </Button>
              <Button
                loading={busy}
                onClick={() =>
                  void run(async (signal) => {
                    const result = await createShare(
                      sessionId,
                      selected,
                      preview.digest,
                      signal,
                    );
                    if (!signal.aborted) onCreated(result);
                  })
                }
              >
                确认生成链接
              </Button>
            </>
          ) : (
            <Button
              loading={busy}
              disabled={
                !selected.message_ids.length ||
                selected.message_ids.length > 100
              }
              onClick={() =>
                void run(async (signal) => {
                  const result = await chatSessionsApi.previewShare(
                    sessionId,
                    selected,
                    signal,
                  );
                  if (!signal.aborted) setPreview(result);
                })
              }
            >
              预览分享（{selected.message_ids.length}）
            </Button>
          )}
        </SheetActions>
      }
    >
      <div className="space-y-4 px-2 py-3 text-sm">
        {error && (
          <div role="alert" className="text-error">
            {error}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setLoad((x) => x + 1)}
            >
              重新加载
            </Button>
          </div>
        )}
        {preview ? (
          <>
            <p className="rounded-xl bg-surface-soft p-3 leading-relaxed">
              任何持有链接的人均可在 {scope.days} 天内查看。
              {scope.follow
                ? '会继续同步新消息，后续内容无法提前预览。'
                : '仅展示以下内容，不会同步后续追问。'}
              请检查正文中是否还含有姓名、生辰等信息。
            </p>
            {preview.view.messages.map((m) => (
              <article
                key={m.id}
                className="space-y-1 border-b border-hairline pb-3"
              >
                <strong>{m.sender_name}</strong>
                <p className="whitespace-pre-wrap break-words">{m.content}</p>
                {m.tool_context && (
                  <ArtifactRenderer
                    entries={parseToolContext(m.tool_context)}
                  />
                )}
              </article>
            ))}
          </>
        ) : (
          <>
            {links.length > 0 && (
              <section
                aria-label="有效分享"
                className="rounded-xl bg-surface-soft p-3"
              >
                <strong>有效分享（{links.length}）</strong>
                {links.map((l) => (
                  <div
                    className="mt-2 flex items-center justify-between gap-2"
                    key={l.id}
                  >
                    <div className="min-w-0 text-xs leading-relaxed">
                      {l.legacy
                        ? '旧链接 · 已固定'
                        : (l.follow ? '持续同步' : '固定') +
                          ' · ' +
                          l.count +
                          ' 条'}{' '}
                      {l.include_questions ? '含提问' : '不含提问'}{' '}
                      {l.include_charts ? '含原盘' : '不含原盘'}
                      <p>
                        {formatDate(l.created_at, {
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}{' '}
                        创建{' '}
                        {l.expires_at &&
                          ' · ' +
                            formatDate(l.expires_at, {
                              month: '2-digit',
                              day: '2-digit',
                            }) +
                            ' 到期'}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await chatSessionsApi.revokeShare(sessionId, l.id);
                          setLinks((old) => old.filter((x) => x.id !== l.id));
                        })
                      }
                    >
                      撤销
                    </Button>
                  </div>
                ))}
              </section>
            )}
            <fieldset disabled={busy} className="min-w-0">
              <legend className="font-medium">新链接 · 隐私设置</legend>
              {check('include_questions', '允许分享提问')}
              {check('hide_personal', '遮盖常见日期、时间、手机号和邮箱')}
              <Input
                aria-label="另行隐藏的姓名或原文"
                placeholder="隐藏姓名或原文，用逗号分隔"
                value={terms}
                maxLength={400}
                onChange={(e) => {
                  const value = e.target.value;
                  setTerms(value);
                  const mask_terms = value
                    .split(/[,，]/)
                    .map((s) => s.trim())
                    .filter(Boolean);
                  change({
                    mask_terms,
                    ...(mask_terms.length ? { include_charts: false } : {}),
                  });
                }}
              />
              {check(
                'include_charts',
                '允许分享完整原盘和图表',
                scope.hide_personal || scope.mask_terms.length > 0,
              )}
              <p className="text-xs text-muted">
                原盘可能包含生辰。关闭遮盖并清空隐藏词后才能勾选。
              </p>
              <div className="my-3 flex items-center justify-between gap-2">
                <strong>选择消息（最多 100 条）</strong>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    change({
                      message_ids: selected.message_ids.length
                        ? []
                        : visible.slice(-100).map((m) => m.id),
                    })
                  }
                >
                  {selected.message_ids.length ? '取消全选' : '选择最近 100 条'}
                </Button>
              </div>
              <div className="max-h-60 overflow-auto rounded-xl border border-hairline p-2">
                {more && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void run(async () => {
                        const first = list[0];
                        const page = await chatSessionsApi.messages(
                          sessionId,
                          pageSize,
                          first.timestamp,
                          first.id,
                        );
                        setMore(page.messages.length === pageSize);
                        setList((old) => [...page.messages, ...old]);
                      })
                    }
                  >
                    更早消息
                  </Button>
                )}
                {!visible.length && (
                  <p className="p-2 text-muted">当前设置下没有可分享的消息。</p>
                )}
                {visible.map((m) => (
                  <label
                    key={m.id}
                    className="flex items-start gap-2 border-b border-hairline p-2 last:border-0"
                  >
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={scope.message_ids.includes(m.id)}
                      onChange={() => toggle(m.id)}
                    />
                    <span className="line-clamp-3 min-w-0 break-words">
                      {isChart(m) ? '盘面' : m.is_bot_message ? '守义' : '我'} ·{' '}
                      {m.content}
                    </span>
                  </label>
                ))}
              </div>
              <label className="mt-3 flex items-center justify-between">
                链接有效期
                <select
                  className="rounded-lg border border-hairline bg-surface-card p-2"
                  value={scope.days}
                  onChange={(e) =>
                    change({
                      days: Number(e.target.value) as ShareScopeDto['days'],
                    })
                  }
                >
                  {[1, 7, 30].map((n) => (
                    <option key={n} value={n}>
                      {n} 天
                    </option>
                  ))}
                </select>
              </label>
              {check('follow', '持续同步此后符合设置的消息')}
              <p className="text-xs text-muted">
                {scope.follow
                  ? '新回复无需确认就会加入分享。请留意敏感信息。'
                  : '链接固定在所选消息，后续对话不会公开。'}
              </p>
            </fieldset>
          </>
        )}
      </div>
    </BottomSheet>
  );
}
