'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { validTurnLimit } from '@fateclaw/contracts/chat';
import { Input, Button } from '@fateclaw/chat-ui/ui';
import { useTurnLimit } from '@/features/chat/hooks/use-turn-draft';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
import { formatCoins } from '@fateclaw/chat-ui/lib/soft-currency';
import type { OfficialModelPricingInput } from './model-pricing';
import { OfficialModelPriceTags } from './official-model-price-tags';

export function MeteredPricing({
  owner,
  model,
  notice,
}: {
  owner: string;
  model?: OfficialModelPricingInput | null;
  notice?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const { limit, setLimit, maxChargeCoins, invalidLimit } = useTurnLimit(owner);
  const [draft, setDraft] = useState<string>();
  const value = draft ?? limit;
  const valid =
    !value ||
    (/^\d+(?:\.\d{1,2})?$/.test(value) && validTurnLimit(Number(value)));

  return (
    <details
      className="group mt-3 rounded-2xl border border-hairline bg-surface-card px-4 text-sm"
      open={invalidLimit || undefined}
      onToggle={(event) => {
        if (!event.currentTarget.open) setDraft(undefined);
      }}
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <span className="flex-1 font-medium">{t('letfate.priceTitle')}</span>
        {maxChargeCoins !== undefined && !invalidLimit && (
          <span className="text-muted">
            {t('letfate.readingLimitValue', {
              amount: formatCoins(maxChargeCoins, locale),
            })}
          </span>
        )}
        <ChevronDown
          aria-hidden="true"
          size={17}
          className="text-muted group-open:rotate-180"
        />
      </summary>
      <div className="space-y-3 border-t border-hairline pt-3 pb-4">
        {notice}
        {model &&
        Number.isFinite(model.input_token_price_per_million_coins) &&
        Number.isFinite(model.output_token_price_per_million_coins) ? (
          <OfficialModelPriceTags model={model} />
        ) : (
          !notice && <p className="text-muted">{t('letfate.noPrice')}</p>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid || value === limit) return;
            setLimit(value ? Number(value).toFixed(2) : '');
            setDraft(undefined);
            const panel = event.currentTarget.closest('details');
            if (panel) {
              panel.open = false;
              panel.querySelector('summary')?.focus();
            }
          }}
        >
          <label className="mb-2 block" htmlFor="reading-limit">
            {t('letfate.readingLimit')}
          </label>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(5rem,max-content)] items-stretch gap-2">
            <Input
              id="reading-limit"
              inputMode="decimal"
              maxLength={10}
              value={value}
              placeholder={t('letfate.noLimit')}
              aria-invalid={!valid}
              onChange={(event) => setDraft(event.target.value.trim())}
            />
            <Button
              type="submit"
              className="shrink-0 whitespace-nowrap"
              disabled={!valid || value === limit}
            >
              {t('common.save')}
            </Button>
          </div>
          {!valid && (
            <p className="mt-1 text-error" role="alert">
              {t('letfate.limitRange')}
            </p>
          )}
        </form>
      </div>
    </details>
  );
}
