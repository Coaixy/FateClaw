import type { Locale } from '@fateclaw/chat-ui/lib/i18n';

export function getUserIdentityLabel(
  input: { phone?: string | null },
  locale?: Locale,
): string {
  if (input.phone) {
    return input.phone;
  }

  if (locale === 'en') {
    return 'No phone linked';
  }

  return locale === 'zh-TW' ? '未綁定手機號' : '未绑定手机号';
}
