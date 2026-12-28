'use client';

import { Check, ChevronDown, Languages } from 'lucide-react';
import { ActionRow, Popover, PreferenceRow } from '@fateclaw/chat-ui/ui';
import { LOCALE_OPTIONS, useI18n } from '@fateclaw/chat-ui/lib/i18n';

export function LanguageSwitcher({
  row = false,
  collapseOnDesktop = false,
}: {
  row?: boolean;
  compact?: boolean;
  collapseOnDesktop?: boolean;
  menuPlacement?: 'top' | 'bottom';
}) {
  const { locale, setLocale, t } = useI18n();
  const options = LOCALE_OPTIONS.map((option) => ({
    value: option.value,
    label: t(option.labelKey),
  }));
  const current = options.find((option) => option.value === locale)?.label;
  if (row)
    return (
      <PreferenceRow
        label={t('language.label')}
        ariaLabel={t('language.switchLabel')}
        icon={<Languages size={18} />}
        value={locale}
        options={options}
        onChange={setLocale}
      />
    );
  return (
    <Popover
      compact
      label={t('language.switchLabel')}
      title={t('language.label')}
      trigger={
        <>
          <Languages size={17} />
          {!collapseOnDesktop && (
            <>
              {current}
              <ChevronDown size={14} />
            </>
          )}
        </>
      }
    >
      {(close) =>
        options.map((option) => (
          <ActionRow
            key={option.value}
            aria-pressed={option.value === locale}
            trailing={option.value === locale ? <Check size={16} /> : null}
            onClick={() => {
              setLocale(option.value);
              close();
            }}
          >
            {option.label}
          </ActionRow>
        ))
      }
    </Popover>
  );
}
