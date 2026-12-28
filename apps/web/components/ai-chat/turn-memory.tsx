'use client';
import { useEffect, useState } from 'react';
import { BottomSheet, Button } from '@fateclaw/chat-ui/ui';
import type {
  MemoryExcerpt,
  MemoryEvidenceDto,
} from '@fateclaw/contracts/memory';
import { memoryApi } from '@/features/memory/api';
import { MemoryEvidenceList } from '@/components/memory/memory-evidence-panel';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';

export function TurnMemory({
  request,
  close,
}: {
  request: string;
  close: () => void;
}) {
  const { t } = useI18n();
  const [version, refresh] = useState(0);
  const [items, setItems] = useState<MemoryExcerpt[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setItems(undefined);
    setError('');
    void memoryApi
      .turn(request, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setItems(result.excerpts);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError('记忆来源不可用或访问设置已变化。');
      });
    return () => controller.abort();
  }, [request, version]);
  return (
    <BottomSheet
      open
      title="本轮参考的记忆"
      onClose={close}
      closeLabel={t('letfate.close')}
      size="md"
    >
      <div className="space-y-4 p-3 text-sm">
        <p className="leading-relaxed text-muted">
          以下片段曾提供给本轮
          AI。已撤回或更正的内容不再展示，编辑不会改写旧回复。
        </p>
        {error ? (
          <div role="alert">
            {error}
            <Button variant="ghost" onClick={() => refresh((x) => x + 1)}>
              {t('history.retry')}
            </Button>
          </div>
        ) : !items ? (
          <p role="status">{t('common.loading')}</p>
        ) : !items.length ? (
          <p>这些来源已更正、遗忘或停用。</p>
        ) : (
          items.map((item, i) => (
            <Reference
              key={i}
              item={item}
              reload={() => refresh((n) => n + 1)}
            />
          ))
        )}
        <a className="inline-block py-2 text-primary underline" href="/memory">
          管理全部记忆
        </a>
      </div>
    </BottomSheet>
  );
}
function Reference({
  item,
  reload,
}: {
  item: MemoryExcerpt;
  reload: () => void;
}) {
  const { reference: ref } = item;
  const [draft, setDraft] = useState(item.text);
  const [action, setAction] = useState<'edit' | 'remove'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [evidence, setEvidence] = useState<MemoryEvidenceDto[]>();
  const fact = ref.kind === 'item';
  const editable = fact && !ref.offset && !item.nextReference;
  async function apply(what: 'edit' | 'remove' | 'proof') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (what === 'proof') {
        setEvidence((await memoryApi.evidence(ref.id)).evidence);
        return;
      }
      if (what === 'edit')
        await memoryApi.update(ref.id, draft.trim(), ref.revision);
      else if (fact) await memoryApi.forget(ref.id, ref.revision);
      else await memoryApi.excludeSource(ref.id);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重新打开核对。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="space-y-2 rounded-xl border border-hairline p-3">
      <p className="text-xs text-muted">
        {fact ? '记忆条目' : '历史原话'}
        {item.observedAt
          ? ' · ' + new Date(item.observedAt).toLocaleDateString()
          : ''}
      </p>
      <p className="whitespace-pre-wrap break-words leading-relaxed">
        {item.text}
      </p>
      {error && (
        <p role="alert" className="text-error">
          {error}
        </p>
      )}
      {evidence && <MemoryEvidenceList evidence={evidence} pending="" />}
      {item.sourceSessionId && (
        <a
          href={'/ai-chat?sid=' + encodeURIComponent(item.sourceSessionId)}
          className="text-xs text-primary"
        >
          打开来源对话
        </a>
      )}
      {action === 'edit' && (
        <textarea
          value={draft}
          aria-label="更正记忆"
          className="w-full rounded-xl border border-hairline p-2"
          rows={3}
          onChange={(e) => setDraft(e.target.value)}
        />
      )}
      {action === 'remove' && (
        <p>
          {fact
            ? '遗忘后不会再用于新回复，确认遗忘？'
            : '不再使用这条来源，确认排除？'}
        </p>
      )}
      <div className="flex flex-wrap gap-1">
        {action ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setAction(undefined)}
            >
              取消
            </Button>
            <Button
              size="sm"
              loading={busy}
              disabled={
                action === 'edit' && (!draft.trim() || draft === item.text)
              }
              onClick={() => void apply(action)}
            >
              确认
            </Button>
          </>
        ) : (
          <>
            {fact && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void apply('proof')}
              >
                查看来源
              </Button>
            )}
            {editable && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setAction('edit')}
              >
                更正
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setAction('remove')}
            >
              {fact ? '遗忘' : '排除来源'}
            </Button>
          </>
        )}
      </div>
    </article>
  );
}
