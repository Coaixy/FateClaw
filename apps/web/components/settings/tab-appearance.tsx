'use client';

import { SunMoon } from 'lucide-react';
import { PreferenceRow } from '@fateclaw/chat-ui/ui';
import { LanguageSwitcher } from '@/components/language-switcher';
import { useI18n } from '@/lib/i18n';
import { useTheme } from '@/lib/use-theme';

export function TabAppearance() {
  const { t } = useI18n();
  const { mode, setMode } = useTheme();
  return (
    <section className="ui-settings">
      <LanguageSwitcher row />
      <PreferenceRow
        icon={<SunMoon size={18} />}
        label={t('letfate.theme')}
        value={mode}
        onChange={setMode}
        options={(['system', 'light', 'dark'] as const).map((value) => ({
          value,
          label: t('sidebar.themes.' + value),
        }))}
      />
    </section>
  );
}
