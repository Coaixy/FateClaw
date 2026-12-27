'use client';
import { useEffect, useState } from 'react';
import { BottomSheet, Button } from '@fateclaw/chat-ui/ui';
import { chatSessionsApi, type Message } from '@/features/chat/api';
import { CollapsibleMessage } from '@/components/chat/collapsible-message';
import { useI18n } from '@/lib/i18n';
import { formatChatCostLabels } from '@/features/chat/utils/display';

export function BilledReply({
  session,
  request,
  reply,
  close,
}: {
  session: string;
  request: string;
  reply: string;
  close: () => void;
}) {
  const { t, locale } = useI18n();
  const [item, setItem] = useState<Message | null>();
  const [retry, refresh] = useState(0);
  useEffect(() => {
    let live = true;
    setItem(undefined);
    void chatSessionsApi
      .turn(session, request, 0, 0)
      .then((result) => {
        const row = result.message;
        if (live)
          setItem(
            result.request_id === request &&
              row?.id === reply &&
              row.metadata?.request_id === request &&
              row.is_bot_message
              ? row
              : null,
          );
      })
      .catch(() => {
        if (live) setItem(null);
      });
    return () => {
      live = false;
    };
  }, [session, request, reply, retry]);
  const rates = item?.metadata?.metered_rates;
  return (
    <BottomSheet
      open
      title="账单对应回复"
      size="md"
      onClose={close}
      closeLabel={t('letfate.close')}
    >
      <div className="space-y-3 px-2 py-4">
        <p className="break-all text-xs text-muted">请求号 {request}</p>
        {item === undefined ? (
          <p role="status">{t('common.loading')}</p>
        ) : item === null ? (
          <div role="alert">
            无法查看对应回复，请检查会话是否已归档。
            <Button variant="ghost" onClick={() => refresh((x) => x + 1)}>
              {t('history.retry')}
            </Button>
          </div>
        ) : (
          <>
            <div className="rounded-xl bg-surface-soft p-3 text-sm leading-relaxed">
              {formatChatCostLabels(item.metadata, locale, t).join(' · ')}
              {rates && (
                <p>
                  当时单价（每百万 Token） · 输入 {rates.input} 积分 · 输出{' '}
                  {rates.output} 积分
                </p>
              )}
              {item.metadata?.max_charge_coins !== undefined && (
                <p>本轮上限 {item.metadata.max_charge_coins} 积分</p>
              )}
            </div>
            <CollapsibleMessage content={item.content} isBot />
            <Button variant="secondary" onClick={close}>
              返回对应会话
            </Button>
          </>
        )}
      </div>
    </BottomSheet>
  );
}
