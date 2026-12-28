'use client';
import { AppShell } from '@/components/app-shell';
import { PageHeader } from '@/components/ui/mobile-layout';
import { UserSoulCard } from '@/components/workspace/user-soul-card';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';

export default function PersonaPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  return (
    <AppShell>
      <div className="ui-page ui-settings-page">
        <PageHeader>
          <h1>{t('pages.persona.title')}</h1>
        </PageHeader>
        <p className="text-sm leading-relaxed text-muted">
          {t('pages.persona.description')}
        </p>
        <section className="ui-surface p-4 sm:p-6">
          {user && <UserSoulCard key={user.id} />}
        </section>
      </div>
    </AppShell>
  );
}
