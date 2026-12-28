'use client';

import { Check } from 'lucide-react';
import { useId } from 'react';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
import { useTheme } from '@/lib/use-theme';

export function TabAppearance() {
  const { t } = useI18n();
  const { mode, setMode } = useTheme();
  const name = useId();
  return (
    <fieldset className="lf-themes">
      <legend>{t('letfate.theme')}</legend>
      <div>
        {(['light', 'dark', 'system'] as const).map((option) => (
          <label key={option}>
            <input
              type="radio"
              name={name}
              checked={mode === option}
              value={option}
              onChange={() => setMode(option)}
            />
            <span
              className="lf-sample"
              data-theme={option}
              aria-hidden="true"
            />
            <span className="lf-sample-label">
              {mode === option && (
                <Check size={15} strokeWidth={2.4} aria-hidden="true" />
              )}
              {t('sidebar.themes.' + option)}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
