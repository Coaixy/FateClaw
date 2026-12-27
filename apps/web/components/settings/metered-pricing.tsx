'use client';
import { validTurnLimit } from '@fateclaw/contracts/chat';
import { useState } from 'react';
import { BottomSheet, Input, Button } from '@fateclaw/chat-ui/ui';
import { useI18n } from '@/lib/i18n';
import type { OfficialModelPricingInput } from './model-pricing';
import { OfficialModelPriceTags } from './official-model-price-tags';

type Props = { model?: OfficialModelPricingInput | null; guest?: boolean };
export function MeteredPricing({ model, guest }: Props) {
  const { t } = useI18n();
  return (
    <div className="space-y-2 text-xs leading-relaxed text-muted">
      <p>{t('letfate.priceManual')}</p>
      {model &&
      Number.isFinite(model.input_token_price_per_million_coins) &&
      Number.isFinite(model.output_token_price_per_million_coins) ? (
        <OfficialModelPriceTags model={model} />
      ) : (
        <p>{t(guest ? 'letfate.priceLogin' : 'letfate.noPrice')}</p>
      )}
      <p>{t('letfate.priceRules')}</p>
    </div>
  );
}
export function MeteredPriceButton({
  limit,
  onLimit,
  ...props
}: Props & { limit: string; onLimit: (value: string) => void }) {
  const [draft, setDraft] = useState(limit);
  const valid =
    !draft ||
    (/^\d+(?:\.\d{1,2})?$/.test(draft) && validTurnLimit(Number(draft)));
  const [open, setOpen] = useState(false);
  const { t } = useI18n();
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setDraft(limit);
          setOpen(true);
        }}
        className="min-h-10 text-xs leading-relaxed text-muted hover:text-ink"
        aria-haspopup="dialog"
        aria-label={t('letfate.priceTitle')}
      >
        {limit ? '上限 ' + limit + ' 积分' : t('letfate.priceButton')} ›
      </button>
      {open && (
        <BottomSheet
          open
          title={t('letfate.priceTitle')}
          closeLabel={t('letfate.close')}
          onClose={() => setOpen(false)}
          size="sm"
        >
          <div className="px-3 py-4">
            <MeteredPricing {...props} />
            {!props.guest && (
              <div className="mt-4 border-t border-hairline pt-4">
                <label className="block text-sm">
                  单轮上限（积分）
                  <Input
                    inputMode="decimal"
                    maxLength={10}
                    value={draft}
                    placeholder="不限"
                    aria-invalid={!valid}
                    onChange={(e) => setDraft(e.target.value.trim())}
                    className="mt-2"
                  />
                </label>
                <p className="my-2 text-xs leading-relaxed text-muted">
                  此设备上的当前账号每轮独立生效，含补问和重试。超限会缩短回复或停止，清空即取消。已发送的请求沿用发送时的设置。
                </p>
                {!valid && (
                  <p className="text-xs text-error" role="alert">
                    请输入 0.01 至 1000000，最多两位小数。
                  </p>
                )}
                <Button
                  type="button"
                  className="mt-3 w-full"
                  disabled={!valid}
                  onClick={() => {
                    onLimit(draft ? Number(draft).toFixed(2) : '');
                    setOpen(false);
                  }}
                >
                  保存设置
                </Button>
              </div>
            )}
          </div>
        </BottomSheet>
      )}
    </>
  );
}
