'use client';

import { PageHeader } from '@/components/ui/mobile-layout';

import { useEffect, useState } from 'react';
import { ChevronRight, ShieldCheck } from 'lucide-react';
import { ActionRow, BottomSheet } from '@fateclaw/chat-ui/ui';
import { AppShell } from '@/components/app-shell';
import { LanguageSwitcher } from '@/components/language-switcher';
import { TabAppearance } from '@/components/settings/tab-appearance';
import { TabSecurity } from '@/components/settings/tab-security';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { useI18n } from '@/lib/i18n';

export function ProfileWorkspace() {
  const { t } = useI18n();
  const { user } = useAuth();
  const [security, setSecurity] = useState(false);
  useEffect(() => {
    const sync = () => setSecurity(window.location.hash === '#security');
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const close = () => {
    setSecurity(false);
    if (window.location.hash === '#security')
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname + window.location.search,
      );
  };
  return (
    <AppShell requireAuth={false}>
      <div className="ui-page ui-settings-page">
        <PageHeader>
          <h1>{t('letfate.settings')}</h1>
        </PageHeader>
        <TabAppearance />
        <section className="ui-surface ui-list-group">
          <LanguageSwitcher row />
          {user && (
            <>
              <ActionRow
                icon={<ShieldCheck size={18} />}
                trailing={
                  <>
                    {user.phone_masked}
                    <ChevronRight size={16} />
                  </>
                }
                onClick={() => setSecurity(true)}
                aria-haspopup="dialog"
              >
                {t('letfate.security')}
              </ActionRow>
              {security && (
                <BottomSheet
                  open
                  title={t('letfate.security')}
                  onClose={close}
                  closeLabel={t('letfate.close')}
                >
                  <TabSecurity />
                </BottomSheet>
              )}
            </>
          )}
        </section>
      </div>
    </AppShell>
  );
}
