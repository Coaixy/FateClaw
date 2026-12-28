'use client';

import { ActionRow, LinkRow } from '@fateclaw/chat-ui/ui';
import {
  Bookmark,
  LogOut,
  MessageSquare,
  Settings2,
  Wallet,
} from 'lucide-react';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
import { getUserIdentityLabel } from '@/lib/user-identity';

export function UserMenuDropdown({
  user,
  balanceLabel,
  onNavigate,
  onLogout,
  avatar,
  sheet = false,
}: {
  user: { phone: string | null };
  balanceLabel: string;
  onNavigate: () => void;
  onLogout: () => void;
  avatar: React.ReactNode;
  sheet?: boolean;
}) {
  const { locale, t } = useI18n();
  return (
    <nav
      className={sheet ? 'ui-account-sheet' : 'ui-popover ui-user-menu'}
      aria-label={t('topBar.personalMenu')}
    >
      {!sheet && (
        <div className="flex items-center gap-3 px-3 py-3 text-sm font-medium border-b border-hairline mb-1">
          {avatar}
          <span className="truncate">{getUserIdentityLabel(user, locale)}</span>
        </div>
      )}
      <div className="min-h-0 overflow-y-auto">
        <LinkRow
          href="/memory"
          icon={<Bookmark size={18} />}
          onClick={onNavigate}
        >
          {t('memory.navigation')}
        </LinkRow>
        <LinkRow
          href="/wallet"
          icon={<Wallet size={18} />}
          trailing={balanceLabel}
          onClick={onNavigate}
        >
          {t('letfate.allowance')}
        </LinkRow>
        <LinkRow
          href="/profile"
          icon={<Settings2 size={18} />}
          onClick={onNavigate}
        >
          {t('letfate.settings')}
        </LinkRow>
        <LinkRow
          href="/issues"
          icon={<MessageSquare size={18} />}
          onClick={onNavigate}
        >
          {t('letfate.feedback')}
        </LinkRow>
      </div>
      <div className="border-t border-hairline mt-1 pt-1">
        <ActionRow icon={<LogOut size={18} />} onClick={onLogout}>
          {t('userMenu.logout')}
        </ActionRow>
      </div>
    </nav>
  );
}
