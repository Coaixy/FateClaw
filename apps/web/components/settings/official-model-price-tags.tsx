import { officialModelPriceParts } from './model-pricing';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';

type OfficialModelPriceTagsProps = {
  model: {
    input_token_price_per_million_coins: number;
    output_token_price_per_million_coins: number;
  };
};

export function OfficialModelPriceTags({ model }: OfficialModelPriceTagsProps) {
  const { locale, t } = useI18n();

  return (
    <dl className="grid gap-2">
      {officialModelPriceParts(model, locale, t).map((part) => (
        <div
          key={part.label}
          className="flex flex-wrap justify-between gap-x-1"
        >
          <dt className="text-muted">{part.label}</dt>
          <dd className="tabular-nums text-ink">
            {part.coins} / {t('pages.modelSettings.perMillionToken')}
          </dd>
        </div>
      ))}
    </dl>
  );
}
