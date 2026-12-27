'use client';
import { useState } from 'react';
import { BottomSheet } from '@fateclaw/chat-ui/ui';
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
export function MeteredPriceButton(props: Props) {
  const [open, setOpen] = useState(false);
  const { t } = useI18n();
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-10 text-xs leading-relaxed text-muted hover:text-ink"
        aria-haspopup="dialog"
        aria-label={t('letfate.priceTitle')}
      >
        {t('letfate.priceButton')} ›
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
          </div>
        </BottomSheet>
      )}
    </>
  );
}
